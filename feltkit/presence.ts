/**
 * Presence and cursors (Slice 2, ADR 010). Who is in a workspace is a FeltKit lease per connection (a browser
 * tab, an agent's session): joined, renewed by a heartbeat, ended on leave, on expiry, when the session ends,
 * or when the holder's access is revoked. Cursor positions are transient channel messages, never stored.
 *
 * Nothing here is workspace content: no revision, no history record, no export. Identity comes from the
 * verified principal only; no session reference or credential is ever returned.
 *
 * FeltKit's runtime only (ADR 019): leases and channels have no AppBoundry host interface, so this module, and the
 * presence collection and cursor channel it declares, are not part of the artifact (artifact/feltkit has no
 * presence.ts). It registers itself in feltkit/_host.ts so that sharing.ts ends a revoked principal's presence and
 * workspace capabilities list presence operations only where presence exists.
 */
import { fail, s } from "@feltdb/feltkit";
import { GEOMETRY, colorFor, effectiveLevel } from "../shared/model.js";
import { app, grants, workspaces } from "./app.js";
import { requireWorkspace } from "./_access.js";
import { hostFeatures } from "./_host.js";

/**
 * Presence (Slice 2, ADR 010): who is in a workspace now, as FeltKit leases. One lease per browser tab or
 * agent connection (key: workspace + connection), held by the verified principal, bound to its session,
 * ending when not renewed within ttlMs, when its session ends, or when the holder's access is revoked.
 * Ended leases are deleted (history: false): presence is never workspace content.
 */
export const PRESENCE_TTL_MS = 30_000;
export const presence = app.presence(
  "presence",
  {
    workspaceRid: s.string(),
    connection: s.string({ minLength: 8, maxLength: 64 }),
    displayName: s.string({ maxLength: 120 }),
    client: s.enum(["browser", "agent", "api"]),
    canvasRid: s.optional(s.string()),
    activity: s.enum(["viewing", "selecting", "editing", "moving", "idle"]),
    objectRid: s.optional(s.string()),
    /** Server time of the last non-idle report. */
    activeAt: s.number(),
  },
  { ttlMs: PRESENCE_TTL_MS, history: false, indexes: [{ fields: ["workspaceRid"] }] },
);

/**
 * Live cursors (ADR 010): transient messages scoped to one workspace, never written to FeltDB. Receiving one
 * needs read access to that workspace, checked when subscribing and again before every delivery, so a
 * revoked participant receives nothing more. The sender's identity is set by the server, never the client.
 */
export const cursors = app.channel("workspace.cursor", {
  message: s.object({
    connection: s.string(),
    principalId: s.string(),
    principalType: s.string(),
    displayName: s.string(),
    canvasRid: s.string(),
    x: s.number(),
    y: s.number(),
  }),
  access: { send: "workspaces.read", receive: "workspaces.read" },
  authorize: { receive: async ({ principal, scope, db }) => (principal ? canRead(db, principal.id, scope) : false) },
  maxBytes: 1024,
  // A browser sends at most ~12 per second; this bounds a misbehaving sender, per principal.
  quota: { per: "principal", limit: 2400, windowMs: 60_000 },
  description: "Cursor positions in a workspace, in canvas coordinates.",
});

async function canRead(db: any, principalId: string, workspaceRid: string): Promise<boolean> {
  const [w] = await db.find(workspaces, { rid: workspaceRid }, { limit: 1 });
  if (!w) return false;
  const mine = await db.find(grants, { workspaceRid, principalId });
  return effectiveLevel(w, mine, principalId, Date.now()) !== "none";
}

/**
 * Ends the presence of a principal in a workspace they can no longer read (after a revocation), in the revoking
 * transaction. A public workspace stays readable, so presence there is left alone.
 */
hostFeatures.presence = {
  endIfNoAccess: async (ctx, w, principalId) => {
    const remaining = (await ctx.db.find(grants, { workspaceRid: w.rid, principalId })) as any[];
    if (effectiveLevel(w as any, remaining, principalId, Date.now()) !== "none") return 0;
    const leases = (await ctx.db.find(presence, { workspaceRid: w.rid }, { limit: 500 })).filter((l: any) => l.holder === principalId);
    for (const l of leases) await ctx.presence.end(presence, l.id);
    return leases.length;
  },
};

const ACTIVITIES = ["viewing", "selecting", "editing", "moving", "idle"] as const;
const connection = s.string({ minLength: 8, maxLength: 64 });

const participantOut = s.object({
  lease: s.string(),
  principalId: s.string(),
  type: s.string(),
  displayName: s.string(),
  color: s.string(),
  connection: s.string(),
  client: s.string(),
  canvasRid: s.nullable(s.string()),
  activity: s.string(),
  objectRid: s.nullable(s.string()),
  since: s.number(),
  lastSeenAt: s.number(),
  activeAt: s.number(),
  expiresAt: s.nullable(s.number()),
});

function present(l: any) {
  return {
    lease: l.id,
    principalId: l.holder,
    type: l.holderType,
    displayName: l.displayName,
    color: colorFor(l.holder),
    connection: l.connection,
    client: l.client,
    canvasRid: l.canvasRid ?? null,
    activity: l.activity,
    objectRid: l.objectRid ?? null,
    since: l.startedAt,
    lastSeenAt: l.renewedAt,
    activeAt: l.activeAt,
    expiresAt: l.expiresAt ?? null,
  };
}

function nameOf(p: { id: string; displayName?: string }): string {
  return (p.displayName ?? "").trim() || p.id;
}

/** Fields of a lease from a heartbeat: canvas, activity, the object being selected or edited. */
function stateFields(args: { canvas?: string | null; activity?: (typeof ACTIVITIES)[number]; object?: string | null }, now: number, previousActiveAt?: number) {
  const activity = args.activity ?? "viewing";
  return {
    ...(args.canvas ? { canvasRid: args.canvas } : {}),
    activity,
    ...(args.object ? { objectRid: args.object } : {}),
    activeAt: activity === "idle" ? (previousActiveAt ?? now) : now,
  };
}

export const join = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), connection, client: s.optional(s.enum(["browser", "agent", "api"])), canvas: s.optional(s.string()), activity: s.optional(s.enum(ACTIVITIES)), object: s.optional(s.string()) },
  returns: s.object({ lease: s.string(), workspace: s.string(), ttlMs: s.number(), expiresAt: s.nullable(s.number()), heartbeatMs: s.number(), color: s.string() }),
  capability: { name: "presence.join", description: "Appear in a workspace's participant list (needs read access). Renew with presence.heartbeat before ttlMs passes; one presence per connection id." },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const now = Date.now();
    const client = args.client ?? (me.type === "agent" ? "agent" : "browser");
    // key: one live lease per holder and connection; joining again from the same tab replaces the earlier one.
    const lease = await ctx.presence.join(presence, { workspaceRid: w.rid, connection: args.connection, displayName: nameOf(me), client, ...stateFields(args, now) }, { key: `${w.rid}.${args.connection}` });
    return { lease: lease.id, workspace: w.rid, ttlMs: PRESENCE_TTL_MS, expiresAt: lease.expiresAt, heartbeatMs: Math.floor(PRESENCE_TTL_MS / 3), color: colorFor(me.id) };
  },
});

export const heartbeat = app.mutation({
  access: "workspaces.read",
  args: { lease: s.string(), canvas: s.optional(s.nullable(s.string())), activity: s.optional(s.enum(ACTIVITIES)), object: s.optional(s.nullable(s.string())) },
  returns: s.object({ lease: s.string(), expiresAt: s.nullable(s.number()) }),
  capability: { name: "presence.heartbeat", description: "Renew your presence and say what you are doing (canvas, activity, object). NOT_FOUND once it ended: join again." },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const l = await ctx.db.get(presence, args.lease);
    // Ended, expired, replaced or someone else's: the caller joins again (which also re-checks access).
    if (!l || (l as any).holder !== me.id) fail("NOT_FOUND", "No live presence with this id: join again.", { reason: "presence_ended" });
    await requireWorkspace(ctx, l.workspaceRid, "read");
    const fields: Record<string, unknown> = { ...stateFields(args, Date.now(), l.activeAt) };
    // An explicit null clears the canvas or object.
    if (args.canvas === null) fields.canvasRid = undefined;
    if (args.object === null || (args.object === undefined && args.activity !== undefined && args.activity !== "selecting" && args.activity !== "editing")) fields.objectRid = undefined;
    const r = await ctx.presence.renew(presence, l.id, fields);
    return { lease: r.id, expiresAt: r.expiresAt };
  },
});

export const leave = app.mutation({
  access: "workspaces.read",
  args: { lease: s.string() },
  returns: s.object({ ended: s.boolean() }),
  capability: { name: "presence.leave", description: "Leave a workspace's participant list now (otherwise presence ends ttlMs after the last heartbeat)." },
  handler: async (ctx, { lease }) => {
    const me = ctx.auth.requirePrincipal();
    const l = await ctx.db.get(presence, lease);
    if (!l || (l as any).holder !== me.id) return { ended: false };
    await ctx.presence.end(presence, l.id);
    return { ended: true };
  },
});

/** Who is here now: live leases only (FeltKit leaves out ended and expired ones). A live query. */
export const list = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: s.object({ workspace: s.string(), participants: s.array(participantOut) }),
  capability: { name: "presence.list", description: "Who is in a workspace now: people and agents, their connections, canvas, activity and last heartbeat." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const leases = await ctx.db.find(presence, { workspaceRid: w.rid }, { limit: 500 });
    return { workspace: w.rid, participants: leases.map(present).sort((a, b) => a.since - b.since) };
  },
});

/**
 * A cursor position, sent to everyone who may read the workspace and is subscribed now. Not stored, not in
 * history, no revision. The server names the sender (principal, type, display name).
 */
export const cursor = app.mutation({
  access: "workspaces.read",
  args: { ref: s.string(), connection, canvas: s.string(), x: s.number(), y: s.number() },
  returns: s.object({ sent: s.boolean() }),
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    if (![args.x, args.y].every((v) => Number.isFinite(v) && v >= GEOMETRY.min && v <= GEOMETRY.max)) fail("INVALID_ARGUMENT", "x and y are canvas coordinates.");
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    await ctx.channels.send(cursors, w.rid, { connection: args.connection, principalId: me.id, principalType: me.type, displayName: nameOf(me), canvasRid: args.canvas, x: Math.round(args.x), y: Math.round(args.y) });
    return { sent: true };
  },
});
