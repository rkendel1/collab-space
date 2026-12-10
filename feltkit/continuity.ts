/**
 * Continuity views (Slice 3, ADR 015): deterministic, permission-filtered projections of the durable records,
 * for a person returning to a workspace or an agent arriving at it for the first time. Nothing here is stored
 * except a principal's own checkpoint ("seen up to seq N"). No narrative, no model output: ids, statuses,
 * revisions, actors, timestamps and references, bounded, with the list calls to page further.
 */
import { fail, s } from "@feltdb/feltkit";
import { OUTSTANDING, atLeast, urnFor } from "../shared/model.js";
import { changeOut, commitmentOut, decisionOut, principalRefOut, sessionOut } from "./_contracts.js";
import { app, changes, checkpoints, commitments, decisions, sessions, workspaces } from "./app.js";
import { clampLimit, levelOn, presentChange, requireWorkspace } from "./_access.js";
import { eligiblePrincipals } from "./_continuity.js";
import { presentSession } from "./sessions.js";
import { presentDecision } from "./decisions.js";
import { presentCommitment } from "./commitments.js";

const CONTINUITY_KINDS = ["session", "decision", "commitment"];

/** The latest history seq of a workspace (0 when it has none): the checkpoint a caller can resume from. */
async function headSeq(ctx: any, workspaceRid: string): Promise<{ seq: number; at: number | null }> {
  const page = await ctx.db.query(changes, { where: [{ field: "workspaceRid", eq: workspaceRid }], orderBy: [{ field: "seq", direction: "desc" }], limit: 1 });
  const last = page.records[0];
  return last ? { seq: last.seq, at: last.at } : { seq: 0, at: null };
}

async function newest(ctx: any, collection: any, workspaceRid: string, where: any[], limit: number) {
  const page = await ctx.db.query(collection, { where: [{ field: "workspaceRid", eq: workspaceRid }, ...where], orderBy: [{ field: "createdAt", direction: "desc" }], limit: limit + 1 });
  return { records: page.records.slice(0, limit), more: page.records.length > limit };
}

/** Changes after `since`, oldest first, bounded; with the seq to continue from when there are more. */
async function changesAfter(ctx: any, workspaceRid: string, since: number, limit: number) {
  const page = await ctx.db.query(changes, { where: [{ field: "workspaceRid", eq: workspaceRid }, { field: "seq", gt: since }], orderBy: [{ field: "seq", direction: "asc" }], limit: limit + 1 });
  const records = page.records.slice(0, limit);
  return { items: records.map(presentChange), next: page.records.length > limit ? records[records.length - 1]!.seq : null };
}

const section = <S extends Parameters<typeof s.array>[0]>(item: S) => s.object({ items: s.array(item), more: s.boolean(), list: s.string() });
const changesOut = s.object({ since: s.number(), items: s.array(changeOut), next: s.nullable(s.number()) });

export const view = app.query({
  access: "public",
  args: {
    ref: s.string(),
    /** A history seq (a checkpoint from an earlier visit): include the changes after it. */
    since: s.optional(s.number()),
    /** Items per section (default 20, at most 100); each section says whether there are more. */
    limit: s.optional(s.number()),
  },
  returns: s.object({
    workspace: s.object({ id: s.string(), rid: s.string(), slug: s.nullable(s.string()), name: s.string(), description: s.string(), visibility: s.string(), level: s.string() }),
    checkpoint: s.object({ seq: s.number(), at: s.nullable(s.number()) }),
    sessions: s.object({ active: section(sessionOut), planned: section(sessionOut), completed: section(sessionOut) }),
    decisions: s.object({ accepted: section(decisionOut), proposed: section(decisionOut), counts: s.object({ proposed: s.number(), accepted: s.number(), rejected: s.number(), superseded: s.number() }) }),
    commitments: s.object({ outstanding: section(commitmentOut), counts: s.object({ open: s.number(), in_progress: s.number(), blocked: s.number(), completed: s.number(), cancelled: s.number() }) }),
    changes: s.nullable(changesOut),
    generatedAt: s.number(),
  }),
  capability: {
    name: "workspace.continuity",
    description:
      "Where a workspace stands, for a returning person or a newly arrived agent: active, planned and recent sessions; accepted and proposed decisions; outstanding commitments with assignees and due dates; counts; the current checkpoint (history seq); and, with since=<seq>, the changes after it. Structured records only, filtered by your access, bounded per section (list calls page further).",
  },
  handler: async (ctx, args) => {
    const { workspace: w, level } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 20, 100);
    const ref = w.slug ?? w.rid;
    const api = `/v1/workspaces/${w.rid}`;
    const sec = async (collection: any, where: any[], present: (x: any, ref: string) => any, list: string) => {
      const r = await newest(ctx, collection, w.rid, where, limit);
      return { items: r.records.map((x: any) => present(x, ref)), more: r.more, list };
    };
    const count = (collection: any, status: string) => ctx.db.count(collection, { workspaceRid: w.rid, status });
    if (args.since !== undefined && (!Number.isInteger(args.since) || args.since < 0)) fail("INVALID_ARGUMENT", "since is a history seq (a non-negative integer).");
    return {
      workspace: { id: urnFor("workspace", w.rid), rid: w.rid, slug: w.slug ?? null, name: w.name, description: w.description, visibility: w.visibility, level },
      checkpoint: await headSeq(ctx, w.rid),
      sessions: {
        active: await sec(sessions, [{ field: "status", eq: "active" }], presentSession, `${api}/sessions?status=active`),
        planned: await sec(sessions, [{ field: "status", eq: "planned" }], presentSession, `${api}/sessions?status=planned`),
        completed: await sec(sessions, [{ field: "status", eq: "completed" }], presentSession, `${api}/sessions?status=completed`),
      },
      decisions: {
        accepted: await sec(decisions, [{ field: "status", eq: "accepted" }], presentDecision, `${api}/decisions?status=accepted`),
        proposed: await sec(decisions, [{ field: "status", eq: "proposed" }], presentDecision, `${api}/decisions?status=proposed`),
        counts: { proposed: await count(decisions, "proposed"), accepted: await count(decisions, "accepted"), rejected: await count(decisions, "rejected"), superseded: await count(decisions, "superseded") },
      },
      commitments: {
        outstanding: await sec(commitments, [{ field: "status", in: [...OUTSTANDING] }], presentCommitment, `${api}/commitments?outstanding=true`),
        counts: { open: await count(commitments, "open"), in_progress: await count(commitments, "in_progress"), blocked: await count(commitments, "blocked"), completed: await count(commitments, "completed"), cancelled: await count(commitments, "cancelled") },
      },
      changes: args.since === undefined ? null : { since: args.since, ...(await changesAfter(ctx, w.rid, args.since, Math.max(limit, 100))) },
      generatedAt: Date.now(),
    };
  },
});

const SCAN = 500;

export const mine = app.query({
  access: "workspaces.read",
  args: {
    ref: s.string(),
    /** Overrides your stored checkpoint: report changes after this seq. */
    since: s.optional(s.number()),
  },
  returns: s.object({
    principal: principalRefOut,
    checkpoint: s.nullable(s.object({ seq: s.number(), at: s.number() })),
    head: s.object({ seq: s.number(), at: s.nullable(s.number()) }),
    assignedToMe: s.array(commitmentOut),
    outstanding: s.number(),
    overdue: s.array(s.string()),
    createdByMe: s.array(commitmentOut),
    sessions: s.array(sessionOut),
    decisions: s.array(decisionOut),
    changesSince: s.object({ since: s.number(), items: s.array(changeOut), other: s.number(), next: s.nullable(s.number()) }),
    bounded: s.object({ scanned: s.number(), complete: s.boolean() }),
  }),
  capability: {
    name: "workspace.mywork",
    description:
      "Your own view of a workspace: commitments assigned to you (and which are overdue), commitments you created, sessions you took part in, decisions you own, proposed or decided, and the session/decision/commitment changes since your checkpoint (or since=<seq>). Derived from the workspace's records; nothing is copied per person.",
  },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const ref = w.slug ?? w.rid;
    const [cp] = await ctx.db.find(checkpoints, { workspaceRid: w.rid, principalId: me.id }, { limit: 1 });
    const since = args.since ?? cp?.seq ?? 0;
    if (!Number.isInteger(since) || since < 0) fail("INVALID_ARGUMENT", "since is a history seq (a non-negative integer).");
    const today = new Date().toISOString().slice(0, 10);
    const assigned = (await ctx.db.find(commitments, { workspaceRid: w.rid, assigneeId: me.id }, { orderBy: [{ field: "createdAt", direction: "desc" }], limit: 200 })) as any[];
    const allCommitments = (await ctx.db.find(commitments, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "desc" }], limit: SCAN })) as any[];
    const allSessions = (await ctx.db.find(sessions, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "desc" }], limit: SCAN })) as any[];
    const allDecisions = (await ctx.db.find(decisions, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "desc" }], limit: SCAN })) as any[];
    const mySessions = allSessions.filter((x) => x.participants.some((p: any) => p.id === me.id));
    const attended = new Set(mySessions.map((x) => x.rid));
    const myDecisions = allDecisions.filter((d) => d.owner?.id === me.id || d.createdBy.id === me.id || d.decidedBy?.id === me.id || (d.sessionRid && attended.has(d.sessionRid)));
    const open = assigned.filter((c) => (OUTSTANDING as string[]).includes(c.status));
    const page = await ctx.db.query(changes, { where: [{ field: "workspaceRid", eq: w.rid }, { field: "seq", gt: since }], orderBy: [{ field: "seq", direction: "asc" }], limit: SCAN + 1 });
    const scanned = page.records.slice(0, SCAN);
    const relevant = scanned.filter((c: any) => CONTINUITY_KINDS.includes(c.resource.kind)).slice(0, 200);
    return {
      principal: { id: me.id, type: me.type, ...(me.displayName ? { displayName: me.displayName } : {}) },
      checkpoint: cp ? { seq: cp.seq, at: cp.at } : null,
      head: await headSeq(ctx, w.rid),
      assignedToMe: assigned.map((c) => presentCommitment(c, ref)),
      outstanding: open.length,
      overdue: open.filter((c) => c.dueDate && c.dueDate < today).map((c) => c.rid),
      createdByMe: allCommitments.filter((c) => c.createdBy.id === me.id).map((c) => presentCommitment(c, ref)),
      sessions: mySessions.map((x) => presentSession(x, ref)),
      decisions: myDecisions.map((d) => presentDecision(d, ref)),
      changesSince: { since, items: relevant.map(presentChange), other: scanned.length - relevant.length, next: page.records.length > SCAN ? scanned[scanned.length - 1]!.seq : null },
      bounded: { scanned: SCAN, complete: allCommitments.length < SCAN && allSessions.length < SCAN && allDecisions.length < SCAN },
    };
  },
});

export const checkpoint = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), seq: s.optional(s.number()) },
  returns: s.object({ workspaceRid: s.string(), principalId: s.string(), seq: s.number(), at: s.number() }),
  capability: { name: "workspace.checkpoint", description: "Mark the workspace as seen up to a history seq (default: the latest). Your own record; later, my-work reports what changed after it." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const head = (await headSeq(ctx, w.rid)).seq;
    if (args.seq !== undefined && (!Number.isInteger(args.seq) || args.seq < 0 || args.seq > head)) fail("INVALID_ARGUMENT", `seq is a history seq of this workspace (0–${head}).`);
    const seq = args.seq ?? head;
    const at = Date.now();
    const [cp] = await ctx.db.find(checkpoints, { workspaceRid: w.rid, principalId: me.id }, { limit: 1 });
    if (cp) await ctx.db.patch(checkpoints, cp.id, { seq, at });
    else await ctx.db.insert(checkpoints, { workspaceRid: w.rid, principalId: me.id, seq, at });
    return { workspaceRid: w.rid, principalId: me.id, seq, at };
  },
});

export const assignees = app.query({
  access: "workspaces.read",
  args: { ref: s.string() },
  returns: s.object({ items: s.array(s.object({ id: s.string(), type: s.string(), displayName: s.optional(s.string()), role: s.string() })) }),
  capability: { name: "workspace.assignees", description: "Who can be named as an assignee, decision owner or session participant: the owner and every principal with an active grant. Needs write access." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "write");
    return { items: await eligiblePrincipals(ctx, w) };
  },
});

/** Commitments assigned to the caller in every workspace they can still read (outstanding first). */
export const assignedToMe = app.query({
  access: "workspaces.read",
  args: { limit: s.optional(s.number()) },
  returns: s.object({ items: s.array(s.object({ workspace: s.object({ rid: s.string(), name: s.string() }), commitment: commitmentOut })) }),
  capability: { name: "commitment.assignedtome", description: "Your outstanding commitments across the workspaces you can still read." },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const limit = clampLimit(args.limit, 50, 200);
    const mine = (await ctx.db.find(commitments, { assigneeId: me.id }, { limit: SCAN })) as any[];
    const out = [];
    const access = new Map<string, any>();
    for (const c of mine.filter((c) => (OUTSTANDING as string[]).includes(c.status))) {
      if (!access.has(c.workspaceRid)) {
        const [w] = await ctx.db.find(workspaces, { rid: c.workspaceRid }, { limit: 1 });
        access.set(c.workspaceRid, w && atLeast(await levelOn(ctx, w), "read") ? w : null);
      }
      const w = access.get(c.workspaceRid);
      if (w) out.push({ workspace: { rid: w.rid, name: w.name }, commitment: presentCommitment(c, w.slug ?? w.rid) });
      if (out.length >= limit) break;
    }
    return { items: out };
  },
});
