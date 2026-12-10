/**
 * Sharing: explicit grants, revocation, and access requests. Authority is the workspace owner's (or an
 * owner-role grantee's): checked here, server-side, on every call. Grants are scoped to one workspace, have
 * an optional expiry, and stop working the moment they are revoked (every read re-evaluates them).
 */
import { fail, s } from "@feltdb/feltkit";
import { INVITATION_DEFAULT_TTL_MS, INVITATION_MAX_TTL_MS, ROLE_LEVEL, atLeast, colorFor, effectiveLevel, urnFor, type GrantRole } from "../shared/model.js";
import { grantOut, invitationOut } from "./_contracts.js";
import { accessRequests, app, grants, invitations, presence, workspaces } from "./app.js";
import { actorOf, newRid, record, requireWorkspace, strip, insertDoc, type WorkspaceDoc } from "./_access.js";

/**
 * Ends the presence of a principal in a workspace they can no longer read (after a revocation). A public
 * workspace stays readable, so presence there is left alone.
 */
async function endPresenceIfNoAccess(ctx: any, w: WorkspaceDoc, principalId: string): Promise<number> {
  const remaining = (await ctx.db.find(grants, { workspaceRid: w.rid, principalId })) as any[];
  if (effectiveLevel(w, remaining, principalId, Date.now()) !== "none") return 0;
  const leases = (await ctx.db.find(presence, { workspaceRid: w.rid }, { limit: 500 })).filter((l: any) => l.holder === principalId);
  for (const l of leases) await ctx.presence.end(presence, l.id);
  return leases.length;
}

/** SHA-256 of an invitation token, hex. Only this is stored. */
async function hashToken(token: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function presentInvitation(i: any, now: number) {
  const { tokenHash: _h, ...rest } = strip(i) as any;
  const state = i.status === "pending" && i.expiresAt <= now ? "expired" : i.status;
  return { ...rest, state };
}

const MAX_TTL_MS = 365 * 24 * 3_600_000;

export const list = app.query({
  access: "workspaces.read",
  args: { ref: s.string() },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const gs = await ctx.db.find(grants, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "asc" }] });
    const rs = await ctx.db.find(accessRequests, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "desc" }] });
    return { ownerId: w.ownerId, visibility: w.visibility, grants: gs.map((g) => ({ grantId: g.id, ...strip(g) })), requests: rs.map((r) => ({ requestId: r.id, ...strip(r) })) };
  },
});

export const grant = app.mutation({
  access: "workspaces.share",
  args: { ref: s.string(), principalId: s.string({ minLength: 1, maxLength: 200 }), role: s.enum(["viewer", "editor", "owner"]), ttlMs: s.optional(s.number()), note: s.optional(s.string({ maxLength: 500 })) },
  returns: grantOut,
  capability: { name: "workspace.grant", description: "Give a person or agent (by principal id) viewer, editor or owner access to a workspace, optionally expiring." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "admin");
    if (args.principalId === w.ownerId) fail("FAILED_PRECONDITION", "That principal owns the workspace.");
    if (args.ttlMs !== undefined && (!Number.isFinite(args.ttlMs) || args.ttlMs < 60_000 || args.ttlMs > MAX_TTL_MS)) fail("INVALID_ARGUMENT", "ttlMs is between one minute and one year.");
    const now = Date.now();
    // One active grant per principal: a new grant replaces (revokes) the previous one.
    for (const g of await ctx.db.find(grants, { workspaceRid: w.rid, principalId: args.principalId })) {
      if (g.revokedAt === undefined) await ctx.db.patch(grants, g.id, { revokedAt: now, revokedBy: me.id });
    }
    const g = await insertDoc(ctx, grants, { workspaceRid: w.rid, principalId: args.principalId, role: args.role, grantedBy: me.id, createdAt: now, via: "direct" as const, ...(args.ttlMs ? { expiresAt: now + args.ttlMs } : {}), ...(args.note ? { note: args.note } : {}) });
    await record(ctx, w.rid, "grant.created", { kind: "workspace", rid: w.rid }, undefined, g);
    return { grantId: g.id, ...strip(g) };
  },
});

export const revoke = app.mutation({
  access: "workspaces.share",
  args: { ref: s.string(), grantId: s.string() },
  returns: grantOut,
  capability: { name: "workspace.revoke", description: "Revoke a grant. It stops working on the next call." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { ref, grantId }) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const g = await ctx.db.get(grants, grantId);
    if (!g || g.workspaceRid !== w.rid) fail("NOT_FOUND", "No such grant on this workspace.");
    if (g.revokedAt !== undefined) return { grantId, ...strip(g) };
    const next = await ctx.db.patch(grants, g.id, { revokedAt: Date.now(), revokedBy: me.id });
    await record(ctx, w.rid, "grant.revoked", { kind: "workspace", rid: w.rid }, g, next);
    // Their presence ends now (not at lease expiry), in this same transaction.
    await endPresenceIfNoAccess(ctx, w, g.principalId);
    return { grantId, ...strip(next) };
  },
});

/**
 * Any authenticated principal — person or agent, registered here or not — may ask. Existence of a private
 * workspace is the only thing this reveals; its contents are not.
 */
export const requestAccess = app.mutation({
  access: "workspaces.request",
  args: { ref: s.string(), role: s.optional(s.enum(["viewer", "editor"])), message: s.optional(s.string({ maxLength: 1000 })) },
  returns: s.object({ status: s.enum(["pending", "already_granted"]), requestId: s.optional(s.string()), workspace: s.optional(s.string()), level: s.optional(s.string()) }),
  capability: { name: "workspace.requestaccess", description: "Ask a workspace's owner for viewer or editor access. The owner approves or denies." },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w, level } = await requireWorkspace(ctx, args.ref, "none");
    const role = args.role ?? "viewer";
    if (atLeast(level, role === "viewer" ? "read" : "write")) return { status: "already_granted" as const, level };
    const pending = (await ctx.db.find(accessRequests, { workspaceRid: w.rid, principalId: me.id })).find((r) => r.status === "pending");
    if (pending) return { status: "pending" as const, requestId: pending.id };
    const r = await insertDoc(ctx, accessRequests, { workspaceRid: w.rid, principalId: me.id, principalType: me.type, ...(me.displayName ? { displayName: me.displayName } : {}), role, message: args.message ?? "", status: "pending" as const, createdAt: Date.now() });
    return { status: "pending" as const, requestId: r.id, workspace: urnFor("workspace", w.rid) };
  },
});

export const decide = app.mutation({
  access: "workspaces.share",
  args: { ref: s.string(), requestId: s.string(), approve: s.boolean(), role: s.optional(s.enum(["viewer", "editor"])) },
  returns: s.object({ status: s.enum(["approved", "denied"]), grantId: s.optional(s.string()) }),
  capability: { name: "workspace.decideaccess", description: "Approve (creating a grant) or deny an access request." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "admin");
    const r = await ctx.db.get(accessRequests, args.requestId);
    if (!r || r.workspaceRid !== w.rid) fail("NOT_FOUND", "No such request on this workspace.");
    if (r.status !== "pending") fail("FAILED_PRECONDITION", `This request was already ${r.status}.`);
    const now = Date.now();
    await ctx.db.patch(accessRequests, r.id, { status: args.approve ? "approved" : "denied", decidedAt: now, decidedBy: me.id });
    if (!args.approve) return { status: "denied" as const };
    for (const g of await ctx.db.find(grants, { workspaceRid: w.rid, principalId: r.principalId })) {
      if (g.revokedAt === undefined) await ctx.db.patch(grants, g.id, { revokedAt: now, revokedBy: me.id });
    }
    const g = await insertDoc(ctx, grants, { workspaceRid: w.rid, principalId: r.principalId, principalType: r.principalType, ...(r.displayName ? { displayName: r.displayName } : {}), role: args.role ?? r.role, grantedBy: me.id, createdAt: now, via: "request" as const, note: `access request ${r.id}` });
    await record(ctx, w.rid, "grant.created", { kind: "workspace", rid: w.rid }, undefined, g);
    return { status: "approved" as const, grantId: g.id };
  },
});

/** The caller's own pending/decided requests (so a requester can see where they stand). */
export const myRequests = app.query({
  access: "workspaces.request",
  args: { ref: s.string() },
  handler: async (ctx, { ref }) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w, level } = await requireWorkspace(ctx, ref, "none");
    const rs = await ctx.db.find(accessRequests, { workspaceRid: w.rid, principalId: me.id }, { orderBy: [{ field: "createdAt", direction: "desc" }] });
    return { level, requests: rs.map((r) => ({ requestId: r.id, status: r.status, role: r.role, createdAt: r.createdAt })) };
  },
});

/* ------------------------------------------------------------------ participants (Slice 2) */

const participantEntry = s.object({
  principalId: s.string(),
  type: s.nullable(s.string()),
  displayName: s.nullable(s.string()),
  color: s.string(),
  role: s.enum(["owner", "editor", "viewer"]),
  isOwner: s.boolean(),
  grantId: s.nullable(s.string()),
  via: s.nullable(s.string()),
  since: s.number(),
  expiresAt: s.nullable(s.number()),
});

/** Everyone with access now: the owner and every active grant, with how they got it. Owner-level callers. */
export const participants = app.query({
  access: "workspaces.read",
  args: { ref: s.string() },
  returns: s.object({ workspace: s.string(), participants: s.array(participantEntry) }),
  capability: { name: "workspace.participants", description: "Who has access to a workspace (owner and active grants): role, how granted, since when, until when. Owner access needed." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const now = Date.now();
    const owner = { principalId: w.ownerId, type: "user", displayName: w.createdBy.id === w.ownerId ? (w.createdBy.displayName ?? null) : null, color: colorFor(w.ownerId), role: "owner" as const, isOwner: true, grantId: null, via: null, since: w.createdAt, expiresAt: null };
    const active = (await ctx.db.find(grants, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "asc" }] })).filter((g) => g.revokedAt === undefined && (g.expiresAt === undefined || g.expiresAt > now));
    const rest = active.map((g) => ({ principalId: g.principalId, type: g.principalType ?? null, displayName: g.displayName ?? null, color: colorFor(g.principalId), role: g.role, isOwner: false, grantId: g.id, via: g.via ?? null, since: g.createdAt, expiresAt: g.expiresAt ?? null }));
    return { workspace: w.rid, participants: [owner, ...rest] };
  },
});

export const changeRole = app.mutation({
  access: "workspaces.share",
  args: { ref: s.string(), grantId: s.string(), role: s.enum(["viewer", "editor", "owner"]) },
  returns: grantOut,
  capability: { name: "workspace.changerole", description: "Change the role of an active grant (viewer, editor, owner). Takes effect on the grantee's next call." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { ref, grantId, role }) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const g = await ctx.db.get(grants, grantId);
    if (!g || g.workspaceRid !== w.rid) fail("NOT_FOUND", "No such grant on this workspace.");
    if (g.revokedAt !== undefined || (g.expiresAt !== undefined && g.expiresAt <= Date.now())) fail("FAILED_PRECONDITION", "This grant is no longer active.");
    if (g.role === role) return { grantId, ...strip(g) };
    const next = await ctx.db.patch(grants, g.id, { role, changedAt: Date.now(), changedBy: me.id });
    await record(ctx, w.rid, "grant.changed", { kind: "workspace", rid: w.rid }, { role: g.role, principalId: g.principalId }, { role, principalId: g.principalId });
    return { grantId, ...strip(next) };
  },
});

/* ------------------------------------------------------------------ invitations (Slice 2, ADR 011) */

const invitationState = s.enum(["pending", "accepted", "revoked", "expired"]);

export const invite = app.mutation({
  access: "workspaces.share",
  args: {
    ref: s.string(),
    role: s.enum(["viewer", "editor"]),
    /** Default 7 days; at most 30. */
    ttlMs: s.optional(s.number()),
    /** Only this principal may accept (a user or agent id). Omit for "whoever opens the link first". */
    intendedFor: s.optional(s.string({ minLength: 1, maxLength: 200 })),
    note: s.optional(s.string({ maxLength: 500 })),
  },
  returns: s.object({ invitation: invitationOut, token: s.string(), path: s.string() }),
  capability: { name: "workspace.invite", description: "Create a single-use, expiring invitation link for viewer or editor access. The token is returned once and never stored (only its hash)." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    if (me.type !== "user") fail("FORBIDDEN", "Invitations are issued by people.");
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "admin");
    const ttl = args.ttlMs ?? INVITATION_DEFAULT_TTL_MS;
    if (!Number.isFinite(ttl) || ttl < 60_000 || ttl > INVITATION_MAX_TTL_MS) fail("INVALID_ARGUMENT", "ttlMs is between one minute and 30 days.");
    if (args.intendedFor === w.ownerId) fail("FAILED_PRECONDITION", "That principal owns the workspace.");
    const token = await ctx.crypto.token(32);
    const now = Date.now();
    const i = await insertDoc(ctx, invitations, {
      rid: await newRid(ctx, "invitation"),
      workspaceRid: w.rid,
      tokenHash: await hashToken(token),
      role: args.role,
      ...(args.intendedFor ? { intendedFor: args.intendedFor } : {}),
      ...(args.note ? { note: args.note } : {}),
      status: "pending" as const,
      createdAt: now,
      createdBy: actorOf(ctx),
      expiresAt: now + ttl,
    });
    await record(ctx, w.rid, "invitation.created", { kind: "invitation", rid: i.rid }, undefined, { role: i.role, intendedFor: i.intendedFor ?? null, expiresAt: i.expiresAt });
    // The fragment (#) keeps the token out of server logs and Referer headers.
    return { invitation: presentInvitation(i, now), token, path: `/invite#${token}` };
  },
});

export const invitationList = app.query({
  access: "workspaces.read",
  args: { ref: s.string() },
  returns: s.object({ items: s.array(invitationOut) }),
  capability: { name: "workspace.invitations", description: "A workspace's invitations: pending, accepted (by whom), revoked, expired. Never their tokens. Owner access needed." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const now = Date.now();
    const items = await ctx.db.find(invitations, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "desc" }], limit: 200 });
    return { items: items.map((i) => presentInvitation(i, now)) };
  },
});

export const revokeInvitation = app.mutation({
  access: "workspaces.share",
  args: { ref: s.string(), invitation: s.string() },
  returns: invitationOut,
  capability: { name: "workspace.revokeinvitation", description: "Revoke a pending invitation: its link stops working. An accepted one is revoked by revoking its grant." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "admin");
    const [i] = await ctx.db.find(invitations, { rid: args.invitation }, { limit: 1 });
    if (!i || i.workspaceRid !== w.rid) fail("NOT_FOUND", "No such invitation on this workspace.");
    if (i.status !== "pending") fail("FAILED_PRECONDITION", `This invitation was already ${i.status}.`, { reason: i.status });
    const next = await ctx.db.patch(invitations, i.id, { status: "revoked" as const, revokedAt: Date.now(), revokedBy: me.id });
    await record(ctx, w.rid, "invitation.revoked", { kind: "invitation", rid: i.rid }, { status: "pending" }, { status: "revoked" });
    return presentInvitation(next, Date.now());
  },
});

/** Why an invitation cannot be used now, or null. */
async function unusable(ctx: any, i: any, me: { id: string }, now: number): Promise<{ code: "FAILED_PRECONDITION" | "FORBIDDEN"; reason: string; message: string } | null> {
  if (i.status === "accepted") return { code: "FAILED_PRECONDITION", reason: "already_used", message: "This invitation was already used." };
  if (i.status === "revoked") return { code: "FAILED_PRECONDITION", reason: "revoked", message: "This invitation was revoked." };
  if (i.expiresAt <= now) return { code: "FAILED_PRECONDITION", reason: "expired", message: "This invitation has expired." };
  if (i.intendedFor && i.intendedFor !== me.id) return { code: "FORBIDDEN", reason: "wrong_identity", message: "This invitation is for someone else. Sign in as the person it was sent to." };
  // The inviter's authority must still hold: an invitation cannot outlive the access of whoever issued it.
  const [w] = await ctx.db.find(workspaces, { rid: i.workspaceRid }, { limit: 1 });
  if (!w) return { code: "FAILED_PRECONDITION", reason: "workspace_gone", message: "The workspace no longer exists." };
  const inviterGrants = await ctx.db.find(grants, { workspaceRid: w.rid, principalId: i.createdBy.id });
  if (effectiveLevel(w, inviterGrants, i.createdBy.id, now) !== "admin") return { code: "FAILED_PRECONDITION", reason: "inviter_lost_access", message: "Whoever sent this invitation can no longer share the workspace." };
  return null;
}

/** What an invitation offers, before accepting it: workspace, role, who sent it, and whether it is usable by you. */
export const inspectInvitation = app.query({
  access: "workspaces.request",
  args: { token: s.string({ minLength: 16, maxLength: 200 }) },
  returns: s.object({
    workspace: s.object({ rid: s.string(), name: s.string(), path: s.string() }),
    role: s.string(),
    invitedBy: s.object({ id: s.string(), displayName: s.nullable(s.string()) }),
    expiresAt: s.number(),
    state: invitationState,
    usable: s.boolean(),
    reason: s.nullable(s.string()),
    yourLevel: s.string(),
  }),
  handler: async (ctx, { token }) => {
    const me = ctx.auth.requirePrincipal();
    const [i] = await ctx.db.find(invitations, { tokenHash: await hashToken(token) }, { limit: 1 });
    if (!i) fail("NOT_FOUND", "This invitation link is not valid.", { reason: "unknown_invitation" });
    const now = Date.now();
    const [w] = await ctx.db.find(workspaces, { rid: i.workspaceRid }, { limit: 1 });
    if (!w) fail("NOT_FOUND", "The workspace no longer exists.", { reason: "workspace_gone" });
    const problem = await unusable(ctx, i, me, now);
    const mine = await ctx.db.find(grants, { workspaceRid: w.rid, principalId: me.id });
    return {
      workspace: { rid: w.rid, name: w.name, path: `/w/${w.slug ?? w.rid}` },
      role: i.role,
      invitedBy: { id: i.createdBy.id, displayName: i.createdBy.displayName ?? null },
      expiresAt: i.expiresAt,
      state: presentInvitation(i, now).state,
      usable: problem === null,
      reason: problem?.reason ?? null,
      yourLevel: effectiveLevel(w, mine, me.id, now),
    };
  },
});

/**
 * Accept an invitation: once, before it expires, as the intended principal when it names one. Creates the
 * grant in the same transaction that marks the invitation used. Never lowers an existing access, and never
 * gives more than the invitation's role (viewer or editor). Two simultaneous accepts: one commits.
 */
export const acceptInvitation = app.mutation({
  access: "workspaces.request",
  args: { token: s.string({ minLength: 16, maxLength: 200 }) },
  returns: s.object({ status: s.enum(["accepted", "already_has_access"]), workspace: s.string(), path: s.string(), role: s.string(), grantId: s.nullable(s.string()) }),
  capability: { name: "workspace.acceptinvitation", description: "Accept an invitation (its token): grants its role on the workspace, once." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { token }) => {
    const me = ctx.auth.requirePrincipal();
    const [i] = await ctx.db.find(invitations, { tokenHash: await hashToken(token) }, { limit: 1 });
    if (!i) fail("NOT_FOUND", "This invitation link is not valid.", { reason: "unknown_invitation" });
    const now = Date.now();
    const problem = await unusable(ctx, i, me, now);
    if (problem) fail(problem.code, problem.message, { reason: problem.reason });
    const [w] = await ctx.db.find(workspaces, { rid: i.workspaceRid }, { limit: 1 });
    const path = `/w/${w!.slug ?? w!.rid}`;
    const mine = await ctx.db.find(grants, { workspaceRid: w!.rid, principalId: me.id });
    const level = effectiveLevel(w!, mine, me.id, now);
    // Already at least this access (owner, or a grant as high): nothing changes and the link stays unused.
    if (atLeast(level, ROLE_LEVEL[i.role as GrantRole])) return { status: "already_has_access" as const, workspace: w!.rid, path, role: i.role, grantId: null };
    for (const g of mine) if (g.revokedAt === undefined) await ctx.db.patch(grants, g.id, { revokedAt: now, revokedBy: `invitation:${i.rid}` });
    const g = await insertDoc(ctx, grants, {
      workspaceRid: w!.rid,
      principalId: me.id,
      principalType: me.type,
      ...(me.displayName ? { displayName: me.displayName } : {}),
      role: i.role,
      grantedBy: i.createdBy.id,
      createdAt: now,
      via: "invitation" as const,
      invitationRid: i.rid,
    });
    await ctx.db.patch(invitations, i.id, { status: "accepted" as const, acceptedAt: now, acceptedBy: actorOf(ctx), grantId: g.id });
    await record(ctx, w!.rid, "invitation.accepted", { kind: "invitation", rid: i.rid }, { status: "pending" }, { status: "accepted", grantId: g.id });
    await record(ctx, w!.rid, "grant.created", { kind: "workspace", rid: w!.rid }, undefined, g);
    return { status: "accepted" as const, workspace: w!.rid, path, role: i.role, grantId: g.id };
  },
});
