/**
 * Shared rules of the continuity records (sessions, decisions, commitments). Not a function module.
 *
 * - Named principals (assignee, owner, participant) must hold access to the workspace when they are named:
 *   no invented people, no free-text owners.
 * - Evidence references are pointers (kind, rid, revision or seq), checked to exist in the same workspace when
 *   added, attributed to whoever added them, and kept when what they point at later changes or is deleted.
 * - Updates name the revision they are based on; a stale one is refused with the current record.
 */
import { fail } from "@feltdb/feltkit";
import { MAX_REFS, REF_KINDS, ROLE_LEVEL, isRid, paths, revisionProblem, sameValue, urnFor, type RefKind, type RefRelation } from "../shared/model.js";
import { canvases, changes, commitments, decisions, grants, objects, sessions } from "./app.js";
import { actorOf, requireWorkspace, type Actor, type WorkspaceDoc } from "./_access.js";

export type PrincipalRef = { id: string; type: string; displayName?: string };
export type StoredRef = { kind: RefKind; rid: string; revision?: number; seq?: number; relation: RefRelation; note?: string; addedBy: Actor; addedAt: number };
export type RefInput = { kind: RefKind; rid: string; seq?: number; relation?: RefRelation; note?: string };

const COLLECTION = { session: sessions, decision: decisions, commitment: commitments } as const;
export type ContinuityKind = keyof typeof COLLECTION;

/**
 * The people and agents who hold access to the workspace now: its owner and every active grant (any role).
 * These, and only these, can be named as an assignee, owner or session participant.
 */
export async function eligiblePrincipals(ctx: any, w: WorkspaceDoc): Promise<(PrincipalRef & { role: string })[]> {
  const now = Date.now();
  const owner = { id: w.ownerId, type: "user", ...(w.createdBy.id === w.ownerId && w.createdBy.displayName ? { displayName: w.createdBy.displayName } : {}), role: "owner" };
  const active = ((await ctx.db.find(grants, { workspaceRid: w.rid })) as any[]).filter((g) => g.revokedAt === undefined && (g.expiresAt === undefined || g.expiresAt > now) && ROLE_LEVEL[g.role as "viewer"]);
  const seen = new Set([owner.id]);
  const out: (PrincipalRef & { role: string })[] = [owner];
  for (const g of active) {
    if (seen.has(g.principalId)) continue;
    seen.add(g.principalId);
    out.push({ id: g.principalId, type: g.principalType ?? (g.principalId.startsWith("agent:") ? "agent" : "user"), ...(g.displayName ? { displayName: g.displayName } : {}), role: g.role });
  }
  return out;
}

/** The principal `id` as a participant of the workspace, or INVALID_ARGUMENT naming who can be named. */
export async function namedPrincipal(ctx: any, w: WorkspaceDoc, id: string, what: string): Promise<PrincipalRef> {
  const eligible = await eligiblePrincipals(ctx, w);
  const found = eligible.find((p) => p.id === id);
  if (!found) fail("INVALID_ARGUMENT", `${id} cannot be the ${what}: only the workspace's owner and principals with an active grant can be named.`, { reason: "not_a_participant", principalId: id });
  const { role: _r, ...ref } = found;
  return ref;
}

/** The record (session, decision or commitment) with this rid, and its workspace if the caller holds `needed` there. */
export async function loadRecord(ctx: any, kind: ContinuityKind, rid: string, needed: "read" | "write") {
  const [rec] = (await ctx.db.find(COLLECTION[kind], { rid }, { limit: 1 })) as any[];
  if (!rec) fail("NOT_FOUND", `No ${kind} ${rid}.`, { reason: "not_found", rid });
  const { workspace, level } = await requireWorkspace(ctx, rec.workspaceRid, needed);
  return { rec, workspace, level, ref: workspace.slug ?? workspace.rid };
}

/** Refuses an update based on a revision other than the current one: CONFLICT stale_revision with the current record. */
export function checkRevision(kind: ContinuityKind, rec: any, base: number, current: () => unknown): void {
  const problem = revisionProblem(rec.revision, base);
  if (!problem) return;
  if (problem.kind === "invalid") fail("INVALID_ARGUMENT", problem.problem);
  fail("CONFLICT", `This ${kind} changed after revision ${base}: it is at revision ${rec.revision}. Nothing was written.`, {
    reason: "stale_revision",
    rid: rec.rid,
    baseRevision: base,
    revision: rec.revision,
    lastChangedBy: rec.updatedBy,
    current: current(),
  });
}

/** The fields whose values differ (history keeps only these). */
export function changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((k) => !sameValue(before[k], after[k]));
}

/**
 * Validates and stores evidence references. Existing references (same kind, rid, seq and relation) keep their
 * original attribution and revision; new ones are checked to exist in this workspace and stamped with the caller
 * and the referenced record's current revision. A reference to a record that is gone can be kept, never added.
 */
export async function resolveRefs(ctx: any, w: WorkspaceDoc, input: RefInput[], existing: StoredRef[] = []): Promise<StoredRef[]> {
  if (input.length > MAX_REFS) fail("INVALID_ARGUMENT", `At most ${MAX_REFS} references.`);
  const key = (r: { kind: string; rid: string; seq?: number; relation?: string }) => `${r.kind}|${r.rid}|${r.seq ?? ""}|${r.relation ?? "supports"}`;
  const kept = new Map(existing.map((r) => [key(r), r]));
  const out: StoredRef[] = [];
  const seen = new Set<string>();
  const by = actorOf(ctx);
  const now = Date.now();
  for (const r of input) {
    if (!(REF_KINDS as readonly string[]).includes(r.kind)) fail("INVALID_ARGUMENT", `Unknown reference kind ${r.kind}.`);
    const k = key(r);
    if (seen.has(k)) continue;
    seen.add(k);
    const note = r.note?.trim() ? r.note.trim().slice(0, 500) : undefined;
    const prior = kept.get(k);
    if (prior) {
      out.push({ ...prior, ...(note !== undefined ? { note } : {}) });
      continue;
    }
    const target = await refTarget(ctx, w, r);
    if (!target.exists) fail("INVALID_ARGUMENT", `${r.kind} ${r.rid}${r.seq !== undefined ? ` (seq ${r.seq})` : ""} is not in this workspace.`, { reason: "reference_not_found", kind: r.kind, rid: r.rid });
    out.push({ kind: r.kind, rid: r.rid, ...(target.revision !== undefined ? { revision: target.revision } : {}), ...(r.kind === "change" ? { seq: r.seq! } : {}), relation: r.relation ?? "supports", ...(note ? { note } : {}), addedBy: by, addedAt: now });
  }
  return out;
}

/** Whether a referenced record exists in this workspace now, and its current revision. */
async function refTarget(ctx: any, w: WorkspaceDoc, r: { kind: RefKind; rid: string; seq?: number }): Promise<{ exists: boolean; revision?: number; deleted?: { at: number; by: Actor } }> {
  if (r.kind === "change") {
    if (r.seq === undefined || !Number.isInteger(r.seq)) fail("INVALID_ARGUMENT", "A change reference names its history entry (seq).");
    const [c] = (await ctx.db.find(changes, { workspaceRid: w.rid, seq: r.seq }, { limit: 1 })) as any[];
    return { exists: Boolean(c && c.resource?.rid === r.rid) };
  }
  if (!isRid(r.kind, r.rid)) return { exists: false };
  const collection = { object: objects, canvas: canvases, session: sessions, decision: decisions, commitment: commitments }[r.kind];
  const [rec] = (await ctx.db.find(collection, { rid: r.rid }, { limit: 1 })) as any[];
  if (rec && rec.workspaceRid === w.rid) return { exists: true, ...(typeof rec.revision === "number" ? { revision: rec.revision } : {}) };
  if (r.kind === "object" || r.kind === "canvas") {
    const [gone] = (await ctx.db.find(changes, { subjectRid: r.rid, op: `${r.kind}.deleted` }, { limit: 1 })) as any[];
    if (gone && gone.workspaceRid === w.rid) return { exists: false, deleted: { at: gone.at, by: gone.actor } };
  }
  return { exists: false };
}

/** Where a reference points: its URN, its address in the app, and its history endpoint. */
export function refLinks(ref: string, r: StoredRef) {
  if (r.kind === "change") return { id: `urn:collab-space:change:${r.rid}#${r.seq}`, path: null as string | null };
  const path =
    r.kind === "object" ? paths.object(ref, r.rid) : r.kind === "canvas" ? paths.canvas(ref, r.rid) : r.kind === "session" ? paths.session(ref, r.rid) : r.kind === "decision" ? paths.decision(ref, r.rid) : paths.commitment(ref, r.rid);
  return { id: urnFor(r.kind, r.rid), path };
}

/** References as published in lists: the stored pointer plus its URN and address (no lookups). */
export function presentRefs(ref: string, refs: StoredRef[] | undefined) {
  return (refs ?? []).map((r) => ({ ...r, ...refLinks(ref, r) }));
}

/**
 * References as published for one record: each also says what became of its target — current (unchanged since
 * referenced), changed (newer revision), deleted (with when and by whom; its history is still readable), or
 * missing. Bounded by MAX_REFS.
 */
export async function resolvedRefs(ctx: any, w: WorkspaceDoc, refs: StoredRef[] | undefined) {
  const ref = w.slug ?? w.rid;
  const out = [];
  for (const r of refs ?? []) {
    const t = await refTarget(ctx, w, r);
    const state: "current" | "changed" | "deleted" | "missing" = t.exists ? (r.revision !== undefined && t.revision !== undefined && t.revision !== r.revision ? "changed" : "current") : t.deleted ? "deleted" : "missing";
    out.push({ ...r, ...refLinks(ref, r), state, ...(t.revision !== undefined ? { currentRevision: t.revision } : {}), ...(t.deleted ? { deletedAt: t.deleted.at, deletedBy: t.deleted.by } : {}) });
  }
  return out;
}

/** Inputs shared by the continuity mutations: a trimmed string of bounded length, or INVALID_ARGUMENT. */
export function text(value: string, name: string, max: number, required: boolean): string {
  const v = value.trim();
  if (required && !v) fail("INVALID_ARGUMENT", `${name} is required.`);
  if (v.length > max) fail("INVALID_ARGUMENT", `${name} is at most ${max} characters.`);
  return v;
}

export function timestamp(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value < 0) fail("INVALID_ARGUMENT", `${name} is a time in milliseconds since 1970.`);
  return value;
}
