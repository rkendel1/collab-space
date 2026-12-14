/**
 * Resolution and authorization shared by every function module. Not a function module (leading "_").
 *
 * Identity is FeltKit's (ctx.auth.principal, verified by the server). Coarse permissions are FeltKit roles
 * (`access:` on each function). Per-workspace authority is decided here, from FeltDB records, on every call:
 * the owner, active grants, and public visibility. A URL, a slug or a rid is never a credential.
 */
import { fail } from "@feltdb/feltkit";
import type { Doc } from "@feltdb/feltkit";
import { atLeast, effectiveLevel, isRid, RID_PREFIX, type AccessLevel, type ResourceKind } from "../shared/model.js";
import { changes, relationships, grants, slugAliases, workspaces } from "./app.js";

type Ctx = {
  db: { get: any; find: any; query: any; count: any };
  auth: { principal: { id: string; type: string; displayName?: string; roles: string[] } | null };
  requestId?: string;
};
export type WorkspaceDoc = Doc<typeof workspaces.shape>;

export type Actor = { id: string; type: "user" | "agent" | "service" | "anonymous"; displayName?: string };

/** The verified caller as recorded on writes: id, type (person, agent, service) and display name. Never a credential. */
export function actorOf(ctx: Ctx): Actor {
  const p = ctx.auth.principal;
  if (!p) return { id: "anonymous", type: "anonymous" };
  return { id: p.id, type: p.type as Actor["type"], ...(p.displayName ? { displayName: p.displayName } : {}) };
}

/** A new resource id: prefix + 22 base64url characters (128 random bits from FeltKit's CSPRNG). */
export async function newRid(ctx: { crypto: { token(bytes?: number): Promise<string> } }, kind: ResourceKind): Promise<string> {
  return RID_PREFIX[kind] + (await ctx.crypto.token(16));
}

/**
 * Finds a workspace by rid, current slug, or former slug. Returns the record and whether `ref` was a
 * former slug (callers redirect to the canonical address). null when nothing matches.
 */
export async function findWorkspace(ctx: Ctx, ref: string): Promise<{ workspace: WorkspaceDoc; viaAlias: boolean } | null> {
  if (isRid("workspace", ref)) {
    const [w] = await ctx.db.find(workspaces, { rid: ref }, { limit: 1 });
    return w ? { workspace: w, viaAlias: false } : null;
  }
  const [bySlug] = await ctx.db.find(workspaces, { slug: ref }, { limit: 1 });
  if (bySlug) return { workspace: bySlug, viaAlias: false };
  const [alias] = await ctx.db.find(slugAliases, { slug: ref }, { limit: 1 });
  if (!alias) return null;
  const [w] = await ctx.db.find(workspaces, { rid: alias.workspaceRid }, { limit: 1 });
  return w ? { workspace: w, viaAlias: true } : null;
}

export async function levelOn(ctx: Ctx, workspace: WorkspaceDoc): Promise<AccessLevel> {
  const principal = ctx.auth.principal;
  if (!principal) return effectiveLevel(workspace, [], null, Date.now());
  const mine = await ctx.db.find(grants, { workspaceRid: workspace.rid, principalId: principal.id });
  return effectiveLevel(workspace, mine, principal.id, Date.now());
}

/**
 * The workspace `ref` names, if the caller holds at least `needed` there. Otherwise:
 *  - unknown ref                       → NOT_FOUND
 *  - anonymous, private workspace      → UNAUTHORIZED (sign in, then request access)
 *  - signed in, insufficient level     → FORBIDDEN, with how to request access
 * Every refusal is FeltKit's structured error, recorded in the activity log by the platform.
 */
export async function requireWorkspace(ctx: Ctx, ref: string, needed: AccessLevel): Promise<{ workspace: WorkspaceDoc; level: AccessLevel; viaAlias: boolean }> {
  const found = await findWorkspace(ctx, ref);
  if (!found) fail("NOT_FOUND", `No workspace is addressed by "${ref}".`);
  const level = await levelOn(ctx, found.workspace);
  if (!atLeast(level, needed)) {
    const rid = found.workspace.rid;
    const details = { workspace: rid, level, needed, requestAccess: { capability: "workspace.requestaccess", function: "sharing:requestAccess", rest: `POST /v1/workspaces/${rid}/access-requests` } };
    if (!ctx.auth.principal) fail("UNAUTHORIZED", "This workspace is not public. Authenticate, then request access.", details);
    fail("FORBIDDEN", needed === "read" ? "You do not have access to this workspace. You can request it." : `This needs ${needed} access to the workspace; you have ${level}.`, details);
  }
  return { workspace: found.workspace, level, viaAlias: found.viaAlias };
}

/**
 * Appends to the workspace's history, in the mutation's own transaction (it commits with the change or not
 * at all), ordered by a FeltDB sequence per workspace. Only committed changes are here: a refused or
 * conflicting call writes nothing (those are in FeltKit's activity log). `revision` and `fields` are given
 * for object changes; before/after then hold only those fields.
 */
export async function record(
  ctx: Ctx & { db: { insert: any; sequence(name: string): Promise<number> } },
  workspaceRid: string,
  op: string,
  resource: { kind: ResourceKind; rid: string },
  before?: unknown,
  after?: unknown,
  extra: { fromRevision?: number; toRevision?: number; fields?: string[] } = {},
): Promise<void> {
  const seq = await ctx.db.sequence(`changes:${workspaceRid}`);
  await ctx.db.insert(changes, {
    workspaceRid,
    seq,
    op,
    resource,
    subjectRid: resource.rid,
    actor: actorOf(ctx),
    at: Date.now(),
    ...(extra.fromRevision === undefined ? {} : { fromRevision: extra.fromRevision }),
    ...(extra.toRevision === undefined ? {} : { toRevision: extra.toRevision }),
    ...(extra.fields ? { fields: extra.fields } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(before === undefined ? {} : { before: strip(before) }),
    ...(after === undefined ? {} : { after: strip(after) }),
  });
}

/** A history record as published (storage id, version and index field removed). */
export function presentChange(c: Record<string, unknown>): any {
  const { subjectRid: _s, ...rest } = strip(c) as Record<string, unknown>;
  return rest;
}

/** The fields of `record` named in `fields` (history keeps only what changed). */
export function pick(record: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f, record[f]]));
}

/** A connector cannot outlive either end: removes (and records) the relationships that touch deleted objects. */
export async function removeConnectors(ctx: any, workspaceRid: string, objectRids: readonly string[]): Promise<void> {
  if (!objectRids.length) return;
  const gone = new Set(objectRids);
  for (const r of await ctx.db.find(relationships, { workspaceRid })) {
    if (!gone.has(r.from) && !gone.has(r.to)) continue;
    await ctx.db.delete(relationships, r.id);
    await record(ctx, workspaceRid, "relationship.deleted", { kind: "relationship", rid: r.rid }, r, undefined);
  }
}

/** A record as published: storage internals (FeltDB id, version) removed. */
export function strip<T>(record: T): Omit<T, "id" | "__version"> {
  if (!record || typeof record !== "object") return record as any;
  const { id: _id, __version: _v, ...rest } = record as Record<string, unknown>;
  return rest as Omit<T, "id" | "__version">;
}

export function clampLimit(limit: number | undefined, def = 100, max = 500): number {
  if (limit === undefined) return def;
  if (!Number.isInteger(limit) || limit < 1) fail("INVALID_ARGUMENT", "limit is a positive integer.");
  return Math.min(limit, max);
}

/** Inserts and returns the record as written (ctx.db.insert returns only the new id). */
export async function insertDoc<T extends Record<string, unknown>>(ctx: { db: { insert: any } }, collection: unknown, fields: T): Promise<T & { id: string }> {
  const id: string = await ctx.db.insert(collection, fields);
  return { ...fields, id };
}
