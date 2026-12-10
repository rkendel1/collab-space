/**
 * Decisions (Slice 3, ADR 014): explicit records, never inferred. Anyone with write access (person or agent)
 * may propose one (or promote one from another product, feltkit/promotions.ts); it becomes accepted or rejected only by a separate, explicit call that records who decided,
 * when and why. An accepted decision is superseded only by another accepted decision, and stays readable.
 * The statement of an accepted decision is never edited in place: a change of mind is a new decision.
 */
import { fail, s } from "@feltdb/feltkit";
import { DECISION_STATUSES, decisionTransition, paths, urnFor } from "../shared/model.js";
import { decisionStanding } from "../shared/crossproduct.js";
import { decisionOut, pageOf, refIn, type Out } from "./_contracts.js";
import { app, decisions, sessions } from "./app.js";
import { actorOf, clampLimit, insertDoc, newRid, pick, record, requireWorkspace, strip } from "./_access.js";
import { changedFields, checkRevision, loadRecord, namedPrincipal, presentRefs, resolveRefs, resolvedRefs, text, type RefInput } from "./_continuity.js";

export function presentDecision(x: any, ref: string, refs?: Out<typeof decisionOut>["refs"]): Out<typeof decisionOut> {
  return { id: urnFor("decision", x.rid), ...(strip(x) as any), refs: refs ?? presentRefs(ref, x.refs), path: paths.decision(ref, x.rid), standing: decisionStanding(x.status) };
}

/**
 * Accepting, rejecting and superseding are people's acts (Slice 4, ADR 018): an agent or another product may propose
 * and cite evidence, never decide. Holding write access is still required; this narrows who among them may decide.
 */
function requirePerson(ctx: any, act: string) {
  const p = ctx.auth.principal;
  if (p && p.type !== "user") fail("FORBIDDEN", `Only a person can ${act} a decision. Agents and other products propose; people decide.`, { reason: "person_required", principalType: p.type });
}

export async function checkSession(ctx: any, workspaceRid: string, rid: string): Promise<string> {
  const [x] = await ctx.db.find(sessions, { rid }, { limit: 1 });
  if (!x || x.workspaceRid !== workspaceRid) fail("INVALID_ARGUMENT", `No session ${rid} in this workspace.`);
  return rid;
}

export const list = app.query({
  access: "public",
  args: { ref: s.string(), status: s.optional(s.enum(DECISION_STATUSES)), session: s.optional(s.string()), cursor: s.optional(s.string()), limit: s.optional(s.number()) },
  returns: pageOf(decisionOut),
  capability: { name: "decision.list", description: "Decisions of a workspace, newest first, optionally by status (proposed, accepted, rejected, superseded) or session. Page with cursor." },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 50, 200);
    const page = await ctx.db.query(decisions, {
      where: [{ field: "workspaceRid", eq: w.rid }, ...(args.status ? [{ field: "status", eq: args.status }] : []), ...(args.session ? [{ field: "sessionRid", eq: args.session }] : [])],
      orderBy: [{ field: "createdAt", direction: "desc" }],
      limit,
      ...(args.cursor ? { cursor: args.cursor } : {}),
    });
    const ref = w.slug ?? w.rid;
    return { items: page.records.map((x) => presentDecision(x, ref)), cursor: page.exhausted ? null : (page.nextCursor ?? null) };
  },
});

export const get = app.query({
  access: "public",
  args: { rid: s.string() },
  returns: decisionOut,
  capability: { name: "decision.get", description: "One decision with its evidence, each reference saying what became of its target (current, changed, deleted, missing)." },
  handler: async (ctx, { rid }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", rid, "read");
    return presentDecision(rec, ref, await resolvedRefs(ctx, w, rec.refs));
  },
});

export const propose = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    title: s.string({ maxLength: 200 }),
    statement: s.optional(s.string({ maxLength: 4000 })),
    session: s.optional(s.string()),
    /** Principal id of the decision's owner: must hold access to the workspace. */
    owner: s.optional(s.string()),
    refs: s.optional(s.array(refIn)),
  },
  returns: decisionOut,
  capability: { name: "decision.propose", description: "Propose a decision (title, statement, optional session, owner and evidence references). It is recorded as proposed; accepting it is a separate, explicit call." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "decision");
    const doc = await insertDoc(ctx, decisions, {
      rid,
      workspaceRid: w.rid,
      ...(args.session ? { sessionRid: await checkSession(ctx, w.rid, args.session) } : {}),
      title: text(args.title, "title", 200, true),
      statement: text(args.statement ?? "", "statement", 4000, false),
      status: "proposed" as const,
      ...(args.owner ? { owner: await namedPrincipal(ctx, w, args.owner, "decision owner") } : {}),
      refs: await resolveRefs(ctx, w, (args.refs ?? []) as RefInput[]),
      revision: 1,
      createdAt: now,
      createdBy: by,
      updatedAt: now,
      updatedBy: by,
    });
    await record(ctx, w.rid, "decision.proposed", { kind: "decision", rid }, undefined, doc, { toRevision: 1 });
    return presentDecision(doc, w.slug ?? w.rid);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: {
    rid: s.string(),
    baseRevision: s.number(),
    /** Title and statement change only while the decision is proposed. */
    title: s.optional(s.string({ maxLength: 200 })),
    statement: s.optional(s.string({ maxLength: 4000 })),
    session: s.optional(s.nullable(s.string())),
    owner: s.optional(s.nullable(s.string())),
    /** The full list of references: those kept keep their attribution; new ones are checked and attributed to you. */
    refs: s.optional(s.array(refIn)),
  },
  returns: decisionOut,
  capability: { name: "decision.update", description: "Change a decision's owner, session or evidence (and, while proposed, its title and statement), based on the revision you read (baseRevision; stale → CONFLICT stale_revision)." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, args) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", args.rid, "write");
    checkRevision("decision", rec, args.baseRevision, () => presentDecision(rec, ref));
    const next: Record<string, unknown> = {};
    if (args.title !== undefined) next.title = text(args.title, "title", 200, true);
    if (args.statement !== undefined) next.statement = text(args.statement, "statement", 4000, false);
    if (rec.status !== "proposed" && changedFields(rec, next).length) {
      fail("FAILED_PRECONDITION", `The decision is ${rec.status}: its title and statement no longer change. Propose a new decision (and supersede this one).`, { reason: "decision_closed", status: rec.status });
    }
    if (args.session !== undefined) next.sessionRid = args.session === null ? undefined : await checkSession(ctx, w.rid, args.session);
    if (args.owner !== undefined) next.owner = args.owner === null ? undefined : rec.owner?.id === args.owner ? rec.owner : await namedPrincipal(ctx, w, args.owner, "decision owner");
    if (args.refs !== undefined) next.refs = await resolveRefs(ctx, w, args.refs as RefInput[], rec.refs);
    const fields = changedFields(rec, next);
    if (!fields.length) return presentDecision(rec, ref);
    const revision = rec.revision + 1;
    const after = await ctx.db.patch(decisions, rec.id, { ...Object.fromEntries(fields.map((f) => [f, next[f]])), revision, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "decision.updated", { kind: "decision", rid: rec.rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
    return presentDecision(after, ref);
  },
});

async function decide(ctx: any, rid: string, base: number, to: "accepted" | "rejected", note: string | undefined) {
  const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", rid, "write");
  requirePerson(ctx, to === "accepted" ? "accept" : "reject");
  checkRevision("decision", rec, base, () => presentDecision(rec, ref));
  const problem = decisionTransition(rec.status, to);
  if (problem) fail("FAILED_PRECONDITION", problem, { reason: "invalid_transition", status: rec.status });
  const now = Date.now();
  const by = actorOf(ctx);
  const why = note === undefined ? undefined : text(note, "note", 2000, false) || undefined;
  const patch = { status: to, decidedAt: now, decidedBy: by, ...(why ? { decisionNote: why } : {}) };
  const revision = rec.revision + 1;
  const after = await ctx.db.patch(decisions, rec.id, { ...patch, revision, updatedAt: now, updatedBy: by });
  const fields = Object.keys(patch);
  await record(ctx, w.rid, `decision.${to}`, { kind: "decision", rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
  return presentDecision(after, ref);
}

export const accept = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number(), note: s.optional(s.string({ maxLength: 2000 })) },
  returns: decisionOut,
  capability: { name: "decision.accept", description: "Accept a proposed decision: the explicit act that makes it accepted, recorded with who, when and an optional note. Based on the revision you read." },
  retry: { sequenceConflicts: 10 },
  handler: (ctx, a) => decide(ctx, a.rid, a.baseRevision, "accepted", a.note),
});

export const reject = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number(), note: s.optional(s.string({ maxLength: 2000 })) },
  returns: decisionOut,
  capability: { name: "decision.reject", description: "Reject a proposed decision, recorded with who, when and an optional note. It stays readable." },
  retry: { sequenceConflicts: 10 },
  handler: (ctx, a) => decide(ctx, a.rid, a.baseRevision, "rejected", a.note),
});

export const supersede = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number(), by: s.string() },
  returns: s.object({ superseded: decisionOut, by: decisionOut }),
  capability: { name: "decision.supersede", description: "Mark an accepted decision as superseded by another accepted decision of the same workspace. Both are linked; the old one stays readable with its evidence." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, baseRevision, by: byRid }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", rid, "write");
    requirePerson(ctx, "supersede");
    checkRevision("decision", rec, baseRevision, () => presentDecision(rec, ref));
    if (byRid === rid) fail("INVALID_ARGUMENT", "A decision cannot supersede itself.");
    const problem = decisionTransition(rec.status, "superseded");
    if (problem) fail("FAILED_PRECONDITION", problem, { reason: "invalid_transition", status: rec.status });
    const [next] = await ctx.db.find(decisions, { rid: byRid }, { limit: 1 });
    if (!next || next.workspaceRid !== w.rid) fail("INVALID_ARGUMENT", `No decision ${byRid} in this workspace.`);
    if (next.status !== "accepted") fail("FAILED_PRECONDITION", `The superseding decision must be accepted first (it is ${next.status}).`, { reason: "superseding_not_accepted", status: next.status });
    if (next.supersedes && next.supersedes !== rid) fail("FAILED_PRECONDITION", `${byRid} already supersedes ${next.supersedes}.`);
    const now = Date.now();
    const actor = actorOf(ctx);
    const oldAfter = await ctx.db.patch(decisions, rec.id, { status: "superseded", supersededBy: byRid, supersededAt: now, revision: rec.revision + 1, updatedAt: now, updatedBy: actor });
    await record(ctx, w.rid, "decision.superseded", { kind: "decision", rid }, pick(rec, ["status", "supersededBy"]), pick(oldAfter, ["status", "supersededBy"]), { fromRevision: rec.revision, toRevision: rec.revision + 1, fields: ["status", "supersededBy", "supersededAt"] });
    const newAfter = await ctx.db.patch(decisions, next.id, { supersedes: rid, revision: next.revision + 1, updatedAt: now, updatedBy: actor });
    await record(ctx, w.rid, "decision.updated", { kind: "decision", rid: byRid }, { supersedes: next.supersedes }, { supersedes: rid }, { fromRevision: next.revision, toRevision: next.revision + 1, fields: ["supersedes"] });
    return { superseded: presentDecision(oldAfter, ref), by: presentDecision(newAfter, ref) };
  },
});
