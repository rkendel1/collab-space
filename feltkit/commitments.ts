/**
 * Commitments (Slice 3, ADR 014): explicit work someone (person or agent) has taken on. An assignee is always a
 * principal holding access to the workspace when assigned: never inferred from text. Status changes and
 * reassignments are separate, attributed calls; history keeps every one. Commitments outlive their session.
 */
import { fail, s } from "@feltdb/feltkit";
import { COMMITMENT_STATUSES, commitmentTransition, dueDateProblem, paths, urnFor } from "../shared/model.js";
import { commitmentOut, pageOf, refIn, type Out } from "./_contracts.js";
import { app, commitments } from "./app.js";
import { actorOf, clampLimit, insertDoc, newRid, pick, record, requireWorkspace, strip } from "./_access.js";
import { changedFields, checkRevision, loadRecord, namedPrincipal, presentRefs, resolveRefs, resolvedRefs, text, type RefInput } from "./_continuity.js";
import { checkSession } from "./decisions.js";

export function presentCommitment(x: any, ref: string, refs?: Out<typeof commitmentOut>["refs"]): Out<typeof commitmentOut> {
  const { assigneeId: _a, ...rest } = strip(x) as any;
  return { id: urnFor("commitment", x.rid), ...rest, refs: refs ?? presentRefs(ref, x.refs), path: paths.commitment(ref, x.rid) };
}

function due(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const problem = dueDateProblem(value);
  if (problem) fail("INVALID_ARGUMENT", problem);
  return value;
}

export const list = app.query({
  access: "public",
  args: {
    ref: s.string(),
    status: s.optional(s.enum(COMMITMENT_STATUSES)),
    /** Only outstanding ones (open, in_progress, blocked). */
    outstanding: s.optional(s.boolean()),
    assignee: s.optional(s.string()),
    session: s.optional(s.string()),
    cursor: s.optional(s.string()),
    limit: s.optional(s.number()),
  },
  returns: pageOf(commitmentOut),
  capability: { name: "commitment.list", description: "Commitments of a workspace, newest first, optionally by status, outstanding only, assignee (principal id) or session. Page with cursor." },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 50, 200);
    const where: any[] = [{ field: "workspaceRid", eq: w.rid }];
    if (args.status) where.push({ field: "status", eq: args.status });
    else if (args.outstanding) where.push({ field: "status", in: ["open", "in_progress", "blocked"] });
    if (args.assignee) where.push({ field: "assigneeId", eq: args.assignee });
    if (args.session) where.push({ field: "sessionRid", eq: args.session });
    const page = await ctx.db.query(commitments, { where, orderBy: [{ field: "createdAt", direction: "desc" }], limit, ...(args.cursor ? { cursor: args.cursor } : {}) });
    const ref = w.slug ?? w.rid;
    return { items: page.records.map((x) => presentCommitment(x, ref)), cursor: page.exhausted ? null : (page.nextCursor ?? null) };
  },
});

export const get = app.query({
  access: "public",
  args: { rid: s.string() },
  returns: commitmentOut,
  capability: { name: "commitment.get", description: "One commitment with its references, each saying what became of its target." },
  handler: async (ctx, { rid }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "commitment", rid, "read");
    return presentCommitment(rec, ref, await resolvedRefs(ctx, w, rec.refs));
  },
});

export const create = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    title: s.string({ maxLength: 200 }),
    description: s.optional(s.string({ maxLength: 4000 })),
    session: s.optional(s.string()),
    /** Principal id: must hold access to the workspace. Omit for unassigned. */
    assignee: s.optional(s.string()),
    /** YYYY-MM-DD. */
    dueDate: s.optional(s.string()),
    refs: s.optional(s.array(refIn)),
  },
  returns: commitmentOut,
  capability: { name: "commitment.create", description: "Record a commitment (title, description, optional session, assignee who holds access, due date YYYY-MM-DD, references to decisions or evidence). It starts open." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "commitment");
    const assignee = args.assignee ? await namedPrincipal(ctx, w, args.assignee, "assignee") : undefined;
    const dueDate = due(args.dueDate);
    const doc = await insertDoc(ctx, commitments, {
      rid,
      workspaceRid: w.rid,
      ...(args.session ? { sessionRid: await checkSession(ctx, w.rid, args.session) } : {}),
      title: text(args.title, "title", 200, true),
      description: text(args.description ?? "", "description", 4000, false),
      status: "open" as const,
      ...(assignee ? { assignee, assigneeId: assignee.id } : {}),
      ...(dueDate ? { dueDate } : {}),
      refs: await resolveRefs(ctx, w, (args.refs ?? []) as RefInput[]),
      statusChangedAt: now,
      statusChangedBy: by,
      revision: 1,
      createdAt: now,
      createdBy: by,
      updatedAt: now,
      updatedBy: by,
    });
    await record(ctx, w.rid, "commitment.created", { kind: "commitment", rid }, undefined, doc, { toRevision: 1 });
    return presentCommitment(doc, w.slug ?? w.rid);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: {
    rid: s.string(),
    baseRevision: s.number(),
    title: s.optional(s.string({ maxLength: 200 })),
    description: s.optional(s.string({ maxLength: 4000 })),
    dueDate: s.optional(s.nullable(s.string())),
    session: s.optional(s.nullable(s.string())),
    refs: s.optional(s.array(refIn)),
  },
  returns: commitmentOut,
  capability: { name: "commitment.update", description: "Change a commitment's title, description, due date, session or references, based on the revision you read (baseRevision; stale → CONFLICT stale_revision). Status and assignee have their own calls." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, args) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "commitment", args.rid, "write");
    checkRevision("commitment", rec, args.baseRevision, () => presentCommitment(rec, ref));
    const next: Record<string, unknown> = {};
    if (args.title !== undefined) next.title = text(args.title, "title", 200, true);
    if (args.description !== undefined) next.description = text(args.description, "description", 4000, false);
    if (args.dueDate !== undefined) next.dueDate = args.dueDate === null ? undefined : due(args.dueDate);
    if (args.session !== undefined) next.sessionRid = args.session === null ? undefined : await checkSession(ctx, w.rid, args.session);
    if (args.refs !== undefined) next.refs = await resolveRefs(ctx, w, args.refs as RefInput[], rec.refs);
    const fields = changedFields(rec, next);
    if (!fields.length) return presentCommitment(rec, ref);
    const revision = rec.revision + 1;
    const after = await ctx.db.patch(commitments, rec.id, { ...Object.fromEntries(fields.map((f) => [f, next[f]])), revision, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "commitment.updated", { kind: "commitment", rid: rec.rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
    return presentCommitment(after, ref);
  },
});

export const setStatus = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number(), status: s.enum(COMMITMENT_STATUSES), note: s.optional(s.string({ maxLength: 2000 })) },
  returns: commitmentOut,
  capability: { name: "commitment.status", description: "Move a commitment to open, in_progress, blocked, completed or cancelled (a finished one can only be reopened), with an optional note; recorded with who and when." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, baseRevision, status, note }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "commitment", rid, "write");
    checkRevision("commitment", rec, baseRevision, () => presentCommitment(rec, ref));
    const problem = commitmentTransition(rec.status, status);
    if (problem) fail("FAILED_PRECONDITION", problem, { reason: "invalid_transition", status: rec.status });
    const now = Date.now();
    const by = actorOf(ctx);
    const why = note === undefined ? undefined : text(note, "note", 2000, false) || undefined;
    const patch = { status, statusChangedAt: now, statusChangedBy: by, statusNote: why };
    const revision = rec.revision + 1;
    const after = await ctx.db.patch(commitments, rec.id, { ...patch, revision, updatedAt: now, updatedBy: by });
    const fields = ["status", "statusNote"];
    await record(ctx, w.rid, "commitment.status_changed", { kind: "commitment", rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
    return presentCommitment(after, ref);
  },
});

export const assign = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number(), assignee: s.nullable(s.string()) },
  returns: commitmentOut,
  capability: { name: "commitment.assign", description: "Assign a commitment to a person or agent who holds access to the workspace, or unassign it (null). The previous assignee is kept in the history." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, baseRevision, assignee }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "commitment", rid, "write");
    checkRevision("commitment", rec, baseRevision, () => presentCommitment(rec, ref));
    if ((rec.assignee?.id ?? null) === assignee) return presentCommitment(rec, ref);
    const named = assignee === null ? undefined : await namedPrincipal(ctx, w, assignee, "assignee");
    const now = Date.now();
    const revision = rec.revision + 1;
    const after = await ctx.db.patch(commitments, rec.id, { assignee: named, assigneeId: named?.id, revision, updatedAt: now, updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "commitment.assigned", { kind: "commitment", rid }, { assignee: rec.assignee ?? null }, { assignee: named ?? null }, { fromRevision: rec.revision, toRevision: revision, fields: ["assignee"] });
    return presentCommitment(after, ref);
  },
});
