/**
 * Video calls: one call per workspace, peer to peer between browsers (WebRTC). The server only keeps who is in the
 * call (a FeltKit presence lease) and carries the connection set-up messages between two participants (a transient
 * channel, never stored). Audio and video never pass through this application.
 *
 *   COLLAB_SPACE_ICE_SERVERS  JSON array of RTCIceServer (STUN/TURN). Unset: browsers can only reach each other
 *                             directly, which works on one network and often not across the internet.
 *
 * FeltKit's runtime only: not part of the artifact.
 */
import { fail, s } from "@feltdb/feltkit";
import { effectiveLevel } from "../shared/model.js";
import { app, grants, workspaces } from "./app.js";
import { requireWorkspace } from "./_access.js";

const TTL_MS = 20_000;
export const MAX_CALL = 8;

export const calls = app.presence(
  "calls",
  { workspaceRid: s.string(), connection: s.string({ minLength: 8, maxLength: 64 }), displayName: s.string({ maxLength: 120 }) },
  { ttlMs: TTL_MS, history: false, indexes: [{ fields: ["workspaceRid"] }] },
);

export const signals = app.channel("workspace.signal", {
  message: s.object({ from: s.string(), to: s.string(), data: s.string() }),
  access: { send: "workspaces.read", receive: "workspaces.read" },
  // The scope is "<workspace>.<principal>": only that principal receives, and only while they can read the workspace.
  authorize: {
    receive: async ({ principal, scope, db }) => {
      const dot = scope.indexOf(".");
      const workspaceRid = scope.slice(0, dot);
      if (!principal || scope.slice(dot + 1) !== principal.id) return false;
      const [w] = await db.find(workspaces, { rid: workspaceRid }, { limit: 1 });
      if (!w) return false;
      return effectiveLevel(w, await db.find(grants, { workspaceRid, principalId: principal.id }), principal.id, Date.now()) !== "none";
    },
  },
  maxBytes: 32_768,
  quota: { per: "principal", limit: 1200, windowMs: 60_000 },
  description: "WebRTC set-up messages between two participants of a workspace's call.",
});

function iceServers(): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(process.env.COLLAB_SPACE_ICE_SERVERS || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const join = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), connection: s.string({ minLength: 8, maxLength: 64 }) },
  returns: s.object({ lease: s.string(), workspace: s.string(), principalId: s.string(), heartbeatMs: s.number(), iceServers: s.array(s.record(s.unknown())) }),
  handler: async (ctx, { ref, connection }) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const others = (await ctx.db.find(calls, { workspaceRid: w.rid }, { limit: 100 })).filter((l: any) => l.connection !== connection);
    if (others.length >= MAX_CALL) fail("FAILED_PRECONDITION", `The call is full (${MAX_CALL} participants).`);
    const lease = await ctx.presence.join(calls, { workspaceRid: w.rid, connection, displayName: (me.displayName ?? "").trim() || me.id }, { key: `${w.rid}.${connection}` });
    return { lease: lease.id, workspace: w.rid, principalId: me.id, heartbeatMs: Math.floor(TTL_MS / 3), iceServers: iceServers() };
  },
});

export const heartbeat = app.mutation({
  access: "workspaces.read",
  args: { lease: s.string() },
  returns: s.object({ lease: s.string() }),
  handler: async (ctx, { lease }) => {
    const me = ctx.auth.requirePrincipal();
    const l = await ctx.db.get(calls, lease);
    if (!l || (l as any).holder !== me.id) fail("NOT_FOUND", "You are no longer in the call.", { reason: "presence_ended" });
    await requireWorkspace(ctx, l.workspaceRid, "read");
    await ctx.presence.renew(calls, l.id);
    return { lease: l.id };
  },
});

export const leave = app.mutation({
  access: "workspaces.read",
  args: { lease: s.string() },
  returns: s.object({ ended: s.boolean() }),
  handler: async (ctx, { lease }) => {
    const me = ctx.auth.requirePrincipal();
    const l = await ctx.db.get(calls, lease);
    if (!l || (l as any).holder !== me.id) return { ended: false };
    await ctx.presence.end(calls, l.id);
    return { ended: true };
  },
});

export const participants = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: s.array(s.object({ connection: s.string(), principalId: s.string(), displayName: s.string(), since: s.number() })),
  capability: { name: "call.participants", description: "Who is in a workspace's video call now." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    if (!ctx.auth.principal) return [];
    const leases = await ctx.db.find(calls, { workspaceRid: w.rid }, { limit: 100 });
    // Someone whose access was revoked drops out, so the others close their connection to them.
    const all = await ctx.db.find(grants, { workspaceRid: w.rid });
    return leases
      .filter((l: any) => effectiveLevel(w, all.filter((g: any) => g.principalId === l.holder), l.holder, Date.now()) !== "none")
      .map((l: any) => ({ connection: l.connection, principalId: l.holder, displayName: l.displayName, since: l.startedAt }))
      .sort((a, b) => a.since - b.since);
  },
});

export const signal = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), from: s.string(), to: s.string(), data: s.string({ maxLength: 30_000 }) },
  returns: s.object({ sent: s.boolean() }),
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const leases = await ctx.db.find(calls, { workspaceRid: w.rid }, { limit: 100 });
    // Both ends are in the call, and "from" is the caller's own connection.
    const from = leases.find((l: any) => l.connection === args.from && l.holder === me.id);
    const to = leases.find((l: any) => l.connection === args.to);
    if (!from || !to) return { sent: false };
    await ctx.channels.send(signals, `${w.rid}.${(to as any).holder}`, { from: args.from, to: args.to, data: args.data });
    return { sent: true };
  },
});
