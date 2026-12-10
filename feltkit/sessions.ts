/**
 * Sessions (Slice 3, ADR 013): a bounded period of collaborative work in a workspace (a workshop, a planning
 * meeting, a review). Planned → active → completed. A session references canvases and artifacts; decisions and
 * commitments name the session they came from (the session does not copy them). Work outside sessions is normal.
 */
import { fail, s } from "@feltdb/feltkit";
import { SESSION_STATUSES, paths, sessionTransition, urnFor } from "../shared/model.js";
import { changeOut, pageOf, refIn, sessionOut, type Out } from "./_contracts.js";
import { app, canvases, commitments, decisions, sessions } from "./app.js";
import { actorOf, clampLimit, insertDoc, newRid, pick, presentChange, record, requireWorkspace, strip } from "./_access.js";
import { changedFields, checkRevision, loadRecord, namedPrincipal, presentRefs, resolveRefs, resolvedRefs, text, timestamp, type RefInput } from "./_continuity.js";
import { changes } from "./app.js";

export function presentSession(x: any, ref: string, refs?: Out<typeof sessionOut>["refs"]): Out<typeof sessionOut> {
  return { id: urnFor("session", x.rid), ...(strip(x) as any), refs: refs ?? presentRefs(ref, x.refs), path: paths.session(ref, x.rid) };
}

async function checkCanvases(ctx: any, workspaceRid: string, rids: string[]): Promise<string[]> {
  const unique = [...new Set(rids)];
  if (unique.length > 50) fail("INVALID_ARGUMENT", "At most 50 canvases.");
  for (const rid of unique) {
    const [c] = await ctx.db.find(canvases, { rid }, { limit: 1 });
    if (!c || c.workspaceRid !== workspaceRid) fail("INVALID_ARGUMENT", `No canvas ${rid} in this workspace.`);
  }
  return unique;
}

async function checkParticipants(ctx: any, w: any, ids: string[], existing: any[] = []) {
  const unique = [...new Set(ids)];
  if (unique.length > 200) fail("INVALID_ARGUMENT", "At most 200 participants.");
  const out = [];
  // A participant already listed stays listed even if their access has since ended (it records who took part).
  for (const id of unique) out.push(existing.find((p) => p.id === id) ?? (await namedPrincipal(ctx, w, id, "session participant")));
  return out;
}

function checkSchedule(start: number | undefined, end: number | undefined) {
  if (start !== undefined && end !== undefined && end < start) fail("INVALID_ARGUMENT", "scheduledEnd is before scheduledStart.");
}

export const list = app.query({
  access: "public",
  args: { ref: s.string(), status: s.optional(s.enum(SESSION_STATUSES)), cursor: s.optional(s.string()), limit: s.optional(s.number()) },
  returns: pageOf(sessionOut),
  capability: { name: "session.list", description: "Sessions of a workspace (workshops, planning, reviews), newest first, optionally by status (planned, active, completed). Page with cursor." },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 50, 200);
    const page = await ctx.db.query(sessions, {
      where: [{ field: "workspaceRid", eq: w.rid }, ...(args.status ? [{ field: "status", eq: args.status }] : [])],
      orderBy: [{ field: "createdAt", direction: "desc" }],
      limit,
      ...(args.cursor ? { cursor: args.cursor } : {}),
    });
    const ref = w.slug ?? w.rid;
    return { items: page.records.map((x) => presentSession(x, ref)), cursor: page.exhausted ? null : (page.nextCursor ?? null) };
  },
});

export const get = app.query({
  access: "public",
  args: { rid: s.string() },
  returns: s.object({ session: sessionOut, decisions: s.array(s.object({ rid: s.string(), title: s.string(), status: s.string(), revision: s.number() })), commitments: s.array(s.object({ rid: s.string(), title: s.string(), status: s.string(), assignee: s.optional(s.object({ id: s.string(), type: s.string(), displayName: s.optional(s.string()) })), dueDate: s.optional(s.string()), revision: s.number() })) }),
  capability: { name: "session.get", description: "One session with its references (and what became of each), and the decisions and commitments recorded in it (first 200 of each)." },
  handler: async (ctx, { rid }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "session", rid, "read");
    const ds = await ctx.db.find(decisions, { sessionRid: rid }, { limit: 200 });
    const cs = await ctx.db.find(commitments, { sessionRid: rid }, { limit: 200 });
    return {
      session: presentSession(rec, ref, await resolvedRefs(ctx, w, rec.refs)),
      decisions: ds.filter((d) => d.workspaceRid === w.rid).map((d) => ({ rid: d.rid, title: d.title, status: d.status, revision: d.revision })),
      commitments: cs.filter((c) => c.workspaceRid === w.rid).map((c) => ({ rid: c.rid, title: c.title, status: c.status, ...(c.assignee ? { assignee: c.assignee } : {}), ...(c.dueDate ? { dueDate: c.dueDate } : {}), revision: c.revision })),
    };
  },
});

export const create = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    title: s.string({ maxLength: 200 }),
    description: s.optional(s.string({ maxLength: 4000 })),
    scheduledStart: s.optional(s.number()),
    scheduledEnd: s.optional(s.number()),
    canvases: s.optional(s.array(s.string())),
    /** Principal ids: each must hold access to the workspace. The creator is always a participant. */
    participants: s.optional(s.array(s.string())),
    refs: s.optional(s.array(refIn)),
  },
  returns: sessionOut,
  capability: { name: "session.create", description: "Plan a session (workshop, planning, review) in a workspace: title, schedule, canvases, participants (who hold access) and references. It starts as planned." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const me = ctx.auth.requirePrincipal();
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const scheduledStart = timestamp(args.scheduledStart, "scheduledStart");
    const scheduledEnd = timestamp(args.scheduledEnd, "scheduledEnd");
    checkSchedule(scheduledStart, scheduledEnd);
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "session");
    const doc = await insertDoc(ctx, sessions, {
      rid,
      workspaceRid: w.rid,
      title: text(args.title, "title", 200, true),
      description: text(args.description ?? "", "description", 4000, false),
      status: "planned" as const,
      ...(scheduledStart !== undefined ? { scheduledStart } : {}),
      ...(scheduledEnd !== undefined ? { scheduledEnd } : {}),
      canvasRids: await checkCanvases(ctx, w.rid, args.canvases ?? []),
      participants: await checkParticipants(ctx, w, [me.id, ...(args.participants ?? [])]),
      refs: await resolveRefs(ctx, w, (args.refs ?? []) as RefInput[]),
      revision: 1,
      createdAt: now,
      createdBy: by,
      updatedAt: now,
      updatedBy: by,
    });
    await record(ctx, w.rid, "session.created", { kind: "session", rid }, undefined, doc, { toRevision: 1 });
    return presentSession(doc, w.slug ?? w.rid);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: {
    rid: s.string(),
    baseRevision: s.number(),
    title: s.optional(s.string({ maxLength: 200 })),
    description: s.optional(s.string({ maxLength: 4000 })),
    scheduledStart: s.optional(s.nullable(s.number())),
    scheduledEnd: s.optional(s.nullable(s.number())),
    canvases: s.optional(s.array(s.string())),
    participants: s.optional(s.array(s.string())),
    /** The full list of references: those kept keep their attribution; new ones are checked and attributed to you. */
    refs: s.optional(s.array(refIn)),
  },
  returns: sessionOut,
  capability: { name: "session.update", description: "Change a session's title, description, schedule, canvases, participants or references, based on the revision you read (baseRevision; stale → CONFLICT stale_revision with the current session)." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, args) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "session", args.rid, "write");
    checkRevision("session", rec, args.baseRevision, () => presentSession(rec, ref));
    const next: Record<string, unknown> = {};
    if (args.title !== undefined) next.title = text(args.title, "title", 200, true);
    if (args.description !== undefined) next.description = text(args.description, "description", 4000, false);
    if (args.scheduledStart !== undefined) next.scheduledStart = args.scheduledStart === null ? undefined : timestamp(args.scheduledStart, "scheduledStart");
    if (args.scheduledEnd !== undefined) next.scheduledEnd = args.scheduledEnd === null ? undefined : timestamp(args.scheduledEnd, "scheduledEnd");
    checkSchedule((next.scheduledStart ?? rec.scheduledStart) as number | undefined, (next.scheduledEnd ?? rec.scheduledEnd) as number | undefined);
    if (args.canvases !== undefined) next.canvasRids = await checkCanvases(ctx, w.rid, args.canvases);
    if (args.participants !== undefined) next.participants = await checkParticipants(ctx, w, args.participants, rec.participants);
    if (args.refs !== undefined) next.refs = await resolveRefs(ctx, w, args.refs as RefInput[], rec.refs);
    const fields = changedFields(rec, next);
    if (!fields.length) return presentSession(rec, ref);
    const revision = rec.revision + 1;
    const patch = Object.fromEntries(fields.map((f) => [f, next[f]]));
    const after = await ctx.db.patch(sessions, rec.id, { ...patch, revision, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "session.updated", { kind: "session", rid: rec.rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
    return presentSession(after, ref);
  },
});

async function transition(ctx: any, rid: string, base: number, to: "active" | "completed") {
  const { rec, workspace: w, ref } = await loadRecord(ctx, "session", rid, "write");
  checkRevision("session", rec, base, () => presentSession(rec, ref));
  const problem = sessionTransition(rec.status, to);
  if (problem) fail("FAILED_PRECONDITION", problem, { reason: "invalid_transition", status: rec.status });
  const now = Date.now();
  const by = actorOf(ctx);
  const patch = to === "active" ? { status: to, startedAt: now, startedBy: by } : { status: to, endedAt: now, endedBy: by };
  const revision = rec.revision + 1;
  const after = await ctx.db.patch(sessions, rec.id, { ...patch, revision, updatedAt: now, updatedBy: by });
  const fields = Object.keys(patch);
  await record(ctx, w.rid, to === "active" ? "session.started" : "session.completed", { kind: "session", rid }, pick(rec, fields), pick(after, fields), { fromRevision: rec.revision, toRevision: revision, fields });
  return presentSession(after, ref);
}

export const start = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number() },
  returns: sessionOut,
  capability: { name: "session.start", description: "Start a planned session (records who started it and when)." },
  retry: { sequenceConflicts: 10 },
  handler: (ctx, { rid, baseRevision }) => transition(ctx, rid, baseRevision, "active"),
});

export const complete = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), baseRevision: s.number() },
  returns: sessionOut,
  capability: { name: "session.complete", description: "Complete an active session. Its decisions and commitments stay where they are, and outstanding commitments stay outstanding." },
  retry: { sequenceConflicts: 10 },
  handler: (ctx, { rid, baseRevision }) => transition(ctx, rid, baseRevision, "completed"),
});

/** One continuity record's history (session, decision or commitment), oldest first. */
export const history = app.query({
  access: "public",
  args: { rid: s.string(), after: s.optional(s.number()), limit: s.optional(s.number()) },
  returns: s.object({ items: s.array(changeOut), next: s.nullable(s.number()) }),
  capability: { name: "record.history", description: "Every committed change to one session, decision or commitment: who (person or agent), when, which revision to which, and which fields." },
  handler: async (ctx, args) => {
    const [first] = await ctx.db.find(changes, { subjectRid: args.rid }, { limit: 1 });
    if (!first || !["session", "decision", "commitment"].includes(first.resource.kind)) fail("NOT_FOUND", `No session, decision or commitment ${args.rid}.`);
    await requireWorkspace(ctx, first.workspaceRid, "read");
    const limit = clampLimit(args.limit, 100, 500);
    const page = await ctx.db.query(changes, {
      where: [{ field: "subjectRid", eq: args.rid }, ...(args.after !== undefined ? [{ field: "seq", gt: args.after }] : [])],
      orderBy: [{ field: "seq", direction: "asc" }],
      limit,
    });
    const items = page.records.map(presentChange);
    return { items, next: items.length === limit ? items[items.length - 1]!.seq : null };
  },
});
