/**
 * Running a session together: a shared countdown timer and dot voting, per canvas.
 *
 * The timer is one record (when it ends, or how much is left while paused), so everyone sees the same time. A vote
 * round gives each person a number of votes; who voted for what is never returned to anyone else, and totals are
 * shown only once the round is closed. Neither is workspace content: no history, not exported.
 *
 * FeltKit's runtime only: not part of the artifact.
 */
import { fail, s } from "@feltdb/feltkit";
import { app, canvases, objects } from "./app.js";
import { actorOf, requireWorkspace } from "./_access.js";

export const timers = app.collection(
  "timers",
  { workspaceRid: s.string(), canvasRid: s.string(), durationMs: s.number(), endsAt: s.optional(s.number()), remainingMs: s.optional(s.number()), by: s.string() },
  { unique: [["canvasRid"]] },
);

export const voteRounds = app.collection(
  "vote_rounds",
  { workspaceRid: s.string(), canvasRid: s.string(), votesPerPerson: s.number(), status: s.enum(["open", "closed"]), startedBy: s.string() },
  { unique: [["canvasRid"]] },
);

/** One per person and round: a cast patches it, so two casts at once cannot exceed the allowance. */
export const ballots = app.collection(
  "ballots",
  { roundId: s.string(), principalId: s.string(), votes: s.record(s.number()) },
  { unique: [["roundId", "principalId"]], indexes: [{ fields: ["roundId"] }] },
);

const MAX_TIMER_MS = 4 * 60 * 60 * 1000;

async function canvasIn(ctx: any, workspaceRid: string, canvasRid: string) {
  const [c] = await ctx.db.find(canvases, { rid: canvasRid }, { limit: 1 });
  if (!c || c.workspaceRid !== workspaceRid) fail("NOT_FOUND", `No canvas ${canvasRid} in this workspace.`);
  return c;
}

export const timer = app.query({
  access: "public",
  args: { ref: s.string(), canvas: s.string() },
  returns: s.object({ timer: s.nullable(s.object({ durationMs: s.number(), endsAt: s.nullable(s.number()), remainingMs: s.nullable(s.number()), by: s.string() })) }),
  capability: { name: "timer.get", description: "The shared timer of a canvas: endsAt while running (milliseconds since the epoch), remainingMs while paused, null when there is none." },
  handler: async (ctx, { ref, canvas }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    await canvasIn(ctx, w.rid, canvas);
    const [t] = await ctx.db.find(timers, { canvasRid: canvas }, { limit: 1 });
    return { timer: t ? { durationMs: t.durationMs, endsAt: t.endsAt ?? null, remainingMs: t.remainingMs ?? null, by: t.by } : null };
  },
});

export const setTimer = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), canvas: s.string(), action: s.enum(["start", "pause", "resume", "add", "stop"]), durationMs: s.optional(s.number()) },
  returns: s.object({ done: s.boolean() }),
  capability: { name: "timer.set", description: "Start (with durationMs), pause, resume, add time to (durationMs) or stop the shared timer of a canvas." },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    await canvasIn(ctx, w.rid, args.canvas);
    const [t] = await ctx.db.find(timers, { canvasRid: args.canvas }, { limit: 1 });
    const now = Date.now();
    const ms = args.durationMs ?? 0;
    if ((args.action === "start" || args.action === "add") && !(ms >= 1000 && ms <= MAX_TIMER_MS)) fail("INVALID_ARGUMENT", "durationMs is between one second and four hours.");
    if (args.action !== "start" && !t) return { done: false };
    const by = actorOf(ctx).displayName ?? actorOf(ctx).id;
    if (args.action === "stop") await ctx.db.delete(timers, t!.id);
    else if (args.action === "start") {
      const fields = { durationMs: ms, endsAt: now + ms, remainingMs: undefined, by };
      if (t) await ctx.db.patch(timers, t.id, fields);
      else await ctx.db.insert(timers, { workspaceRid: w.rid, canvasRid: args.canvas, durationMs: ms, endsAt: now + ms, by });
    } else if (args.action === "pause" && t!.endsAt !== undefined) await ctx.db.patch(timers, t!.id, { endsAt: undefined, remainingMs: Math.max(0, t!.endsAt - now), by });
    else if (args.action === "resume" && t!.remainingMs !== undefined) await ctx.db.patch(timers, t!.id, { endsAt: now + t!.remainingMs, remainingMs: undefined, by });
    else if (args.action === "add") await ctx.db.patch(timers, t!.id, t!.endsAt !== undefined ? { endsAt: Math.max(now, t!.endsAt) + ms, by } : { remainingMs: (t!.remainingMs ?? 0) + ms, by });
    return { done: true };
  },
});

const roundOut = s.object({
  round: s.nullable(
    s.object({
      id: s.string(),
      status: s.enum(["open", "closed"]),
      votesPerPerson: s.number(),
      voters: s.number(),
      /** The caller's own votes, by object. */
      mine: s.record(s.number()),
      used: s.number(),
      /** Everyone's votes by object: only once the round is closed. */
      totals: s.nullable(s.record(s.number())),
    }),
  ),
});

const sum = (votes: Record<string, number>) => Object.values(votes).reduce((a, b) => a + b, 0);

export const votes = app.query({
  access: "public",
  args: { ref: s.string(), canvas: s.string() },
  returns: roundOut,
  capability: { name: "vote.get", description: "The vote on a canvas: your own votes while it is open, everyone's totals once it is closed." },
  handler: async (ctx, { ref, canvas }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    await canvasIn(ctx, w.rid, canvas);
    const [r] = await ctx.db.find(voteRounds, { canvasRid: canvas }, { limit: 1 });
    if (!r) return { round: null };
    const all = await ctx.db.find(ballots, { roundId: r.id }, { limit: 1000 });
    const mine: Record<string, number> = (all.find((b) => b.principalId === ctx.auth.principal?.id)?.votes as Record<string, number>) ?? {};
    let totals: Record<string, number> | null = null;
    if (r.status === "closed") {
      totals = {};
      for (const b of all) for (const [rid, n] of Object.entries(b.votes as Record<string, number>)) totals[rid] = (totals[rid] ?? 0) + n;
    }
    return { round: { id: r.id, status: r.status, votesPerPerson: r.votesPerPerson, voters: all.filter((b) => sum(b.votes as Record<string, number>) > 0).length, mine, used: sum(mine), totals } };
  },
});

export const runVote = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), canvas: s.string(), action: s.enum(["start", "close", "clear"]), votesPerPerson: s.optional(s.number()) },
  returns: s.object({ done: s.boolean() }),
  capability: { name: "vote.run", description: "Start a vote on a canvas (votesPerPerson each), close it to show the totals, or clear it." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    await canvasIn(ctx, w.rid, args.canvas);
    const [r] = await ctx.db.find(voteRounds, { canvasRid: args.canvas }, { limit: 1 });
    if (args.action === "close") {
      if (!r) return { done: false };
      await ctx.db.patch(voteRounds, r.id, { status: "closed" });
      return { done: true };
    }
    const n = args.votesPerPerson ?? 3;
    if (args.action === "start" && !(Number.isInteger(n) && n >= 1 && n <= 20)) fail("INVALID_ARGUMENT", "votesPerPerson is between 1 and 20.");
    if (r) {
      for (const b of await ctx.db.find(ballots, { roundId: r.id }, { limit: 1000 })) await ctx.db.delete(ballots, b.id);
      await ctx.db.delete(voteRounds, r.id);
    }
    if (args.action === "start") await ctx.db.insert(voteRounds, { workspaceRid: w.rid, canvasRid: args.canvas, votesPerPerson: n, status: "open", startedBy: actorOf(ctx).id });
    return { done: true };
  },
});

export const vote = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), canvas: s.string(), object: s.string(), delta: s.number() },
  returns: s.object({ used: s.number() }),
  capability: { name: "vote.cast", description: "Give (delta 1) or take back (delta -1) one of your votes on an object. Anyone with access to the workspace may vote." },
  retry: { sequenceConflicts: 5 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    await canvasIn(ctx, w.rid, args.canvas);
    if (args.delta !== 1 && args.delta !== -1) fail("INVALID_ARGUMENT", "delta is 1 or -1.");
    const [r] = await ctx.db.find(voteRounds, { canvasRid: args.canvas }, { limit: 1 });
    if (!r || r.status !== "open") fail("FAILED_PRECONDITION", "There is no open vote on this canvas.");
    const [o] = await ctx.db.find(objects, { rid: args.object }, { limit: 1 });
    if (!o || o.canvasRid !== args.canvas) fail("NOT_FOUND", `No object ${args.object} on this canvas.`);
    const [b] = await ctx.db.find(ballots, { roundId: r.id, principalId: me.id }, { limit: 1 });
    const mine = { ...((b?.votes as Record<string, number>) ?? {}) };
    const next = (mine[args.object] ?? 0) + args.delta;
    if (next < 0) return { used: sum(mine) };
    if (args.delta > 0 && sum(mine) >= r.votesPerPerson) fail("FAILED_PRECONDITION", `You have used all ${r.votesPerPerson} votes.`);
    if (next === 0) delete mine[args.object];
    else mine[args.object] = next;
    if (b) await ctx.db.patch(ballots, b.id, { votes: mine });
    else await ctx.db.insert(ballots, { roundId: r.id, principalId: me.id, votes: mine });
    return { used: sum(mine) };
  },
});
