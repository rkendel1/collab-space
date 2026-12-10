/**
 * Sharing: explicit grants, revocation, and access requests. Authority is the workspace owner's (or an
 * owner-role grantee's): checked here, server-side, on every call. Grants are scoped to one workspace, have
 * an optional expiry, and stop working the moment they are revoked (every read re-evaluates them).
 */
import { fail, s } from "@feltdb/feltkit";
import { atLeast, urnFor } from "../shared/model.js";
import { grantOut } from "./_contracts.js";
import { accessRequests, app, grants } from "./app.js";
import { record, requireWorkspace, strip, insertDoc } from "./_access.js";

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
    const g = await insertDoc(ctx, grants, { workspaceRid: w.rid, principalId: args.principalId, role: args.role, grantedBy: me.id, createdAt: now, ...(args.ttlMs ? { expiresAt: now + args.ttlMs } : {}), ...(args.note ? { note: args.note } : {}) });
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
    const g = await insertDoc(ctx, grants, { workspaceRid: w.rid, principalId: r.principalId, role: args.role ?? r.role, grantedBy: me.id, createdAt: now, note: `access request ${r.id}` });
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
