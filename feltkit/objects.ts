/**
 * Workspace objects: typed content at a position on a canvas. Stable identity (rid) independent of where
 * the object sits. Every write records the actor and the before/after in the workspace history.
 */
import { fail, s } from "@feltdb/feltkit";
import { DEFAULT_SIZE, OBJECT_TYPES, atLeast, decideUpdate, geometryProblem, initialRevisions, normalizeContent, paths, summarize, urnFor, type ObjectType } from "../shared/model.js";
import { type Out, changeOut, objectOut } from "./_contracts.js";
import { hostFeatures } from "./_host.js";
import { app, canvases, changes, objects, packageInstances, workspaces } from "./app.js";
import { actorOf, clampLimit, levelOn, newRid, pick, presentChange, record, requireWorkspace, strip, insertDoc, removeConnectors } from "./_access.js";

/** What content points at must be in this workspace: a package instance it shows, a comment it replies to. */
async function checkReferences(ctx: any, workspaceRid: string, content: Record<string, unknown>) {
  // A reply belongs to a comment of the same workspace.
  if (typeof content.parent === "string") {
    const [parent] = await ctx.db.find(objects, { rid: content.parent }, { limit: 1 });
    if (!parent || parent.workspaceRid !== workspaceRid || parent.type !== "comment") fail("INVALID_ARGUMENT", `No comment ${content.parent} in this workspace.`);
  }
  // An uploaded file is one of this workspace's own.
  if (typeof content.file === "string") {
    if (!hostFeatures.media) fail("FAILED_PRECONDITION", "This installation does not take uploaded files.");
    await hostFeatures.media.check(ctx, workspaceRid, content.file);
  }
  if (typeof content.instance !== "string") return;
  const [pi] = await ctx.db.find(packageInstances, { rid: content.instance }, { limit: 1 });
  if (!pi || pi.workspaceRid !== workspaceRid) fail("INVALID_ARGUMENT", `No package instance ${content.instance} in this workspace.`);
}

export function presentObject(o: any, workspaceRef: string): Out<typeof objectOut> {
  const { revs, ...rest } = strip(o) as any;
  return { id: urnFor("object", o.rid), ...rest, revision: o.revision, revisions: revs, summary: summarize(o.type as ObjectType, o.content), path: paths.object(workspaceRef, o.rid) };
}

/**
 * NOT_FOUND for an object that is not there. When its history shows it was deleted and the caller may read
 * the workspace, the error says so (when, by whom, at which revision), so a client can tell "deleted while
 * you were editing" from "never existed". Otherwise it says nothing more.
 */
async function missing(ctx: any, rid: string): Promise<never> {
  const [gone] = await ctx.db.find(changes, { subjectRid: rid, op: "object.deleted" }, { limit: 1 });
  if (gone) {
    const [w] = await ctx.db.find(workspaces, { rid: gone.workspaceRid }, { limit: 1 });
    if (w && atLeast(await levelOn(ctx, w), "read")) {
      fail("NOT_FOUND", `Object ${rid} was deleted.`, { reason: "deleted", rid, deletedAt: gone.at, deletedBy: gone.actor, lastRevision: gone.fromRevision ?? null });
    }
  }
  fail("NOT_FOUND", `No object ${rid}.`, { reason: "not_found", rid });
}

/** Paginated, for agents and the REST API. Ordered by rid (stable across pages). */
export const list = app.query({
  access: "public",
  args: { ref: s.string(), canvas: s.optional(s.string()), type: s.optional(s.enum(OBJECT_TYPES)), cursor: s.optional(s.string()), limit: s.optional(s.number()) },
  returns: s.object({ items: s.array(objectOut), cursor: s.nullable(s.string()) }),
  capability: { name: "object.list", description: "Objects in a workspace, optionally of one canvas or type, a page at a time (cursor)." },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 100, 500);
    const where: { field: string; eq: unknown }[] = args.canvas ? [{ field: "canvasRid", eq: args.canvas }] : [{ field: "workspaceRid", eq: w.rid }];
    if (args.type) where.push({ field: "type", eq: args.type });
    const page = await ctx.db.query(objects, { where, orderBy: [{ field: "rid", direction: "asc" }], limit, ...(args.cursor ? { cursor: args.cursor } : {}) });
    // A canvas rid from another workspace yields nothing: filter defensively by workspace as well.
    const items = page.records.filter((o) => o.workspaceRid === w.rid).map((o) => presentObject(o, w.slug ?? w.rid));
    return { items, cursor: page.exhausted ? null : (page.nextCursor ?? null) };
  },
});

/** Everything on one canvas (bounded), for the canvas view's live query. */
export const onCanvas = app.query({
  access: "public",
  args: { ref: s.string(), canvas: s.string() },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const items = await ctx.db.find(objects, { canvasRid: args.canvas }, { orderBy: [{ field: "z", direction: "asc" }], limit: 5000 });
    return items.filter((o) => o.workspaceRid === w.rid).map((o) => presentObject(o, w.slug ?? w.rid));
  },
});

export const get = app.query({
  access: "public",
  args: { rid: s.string() },
  returns: objectOut,
  capability: { name: "object.get", description: "One object by its rid, with its current revision." },
  handler: async (ctx, { rid }) => {
    const [o] = await ctx.db.find(objects, { rid }, { limit: 1 });
    if (!o) return missing(ctx, rid);
    const { workspace: w } = await requireWorkspace(ctx, o.workspaceRid, "read");
    return presentObject(o, w.slug ?? w.rid);
  },
});

export const create = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    canvas: s.string(),
    type: s.enum(OBJECT_TYPES),
    x: s.number(),
    y: s.number(),
    w: s.optional(s.number()),
    h: s.optional(s.number()),
    content: s.optional(s.record(s.unknown())),
  },
  returns: objectOut,
  capability: { name: "object.create", description: "Place a new object on a canvas: note, card, text, shape, frame, table, link, image, drawing, stamp, comment, embedded web app or app placeholder." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const [c] = await ctx.db.find(canvases, { rid: args.canvas }, { limit: 1 });
    if (!c || c.workspaceRid !== w.rid) fail("NOT_FOUND", `No canvas ${args.canvas} in this workspace.`);
    const size = { w: args.w ?? DEFAULT_SIZE[args.type].w, h: args.h ?? DEFAULT_SIZE[args.type].h };
    const geo = { x: args.x, y: args.y, ...size };
    const problem = geometryProblem(geo);
    if (problem) fail("INVALID_ARGUMENT", problem);
    const normalized = normalizeContent(args.type, args.content ?? {});
    if ("problem" in normalized) fail("INVALID_ARGUMENT", normalized.problem);
    await checkReferences(ctx, w.rid, normalized.content);
    const top = await ctx.db.query(objects, { where: [{ field: "canvasRid", eq: c.rid }], orderBy: [{ field: "z", direction: "desc" }], limit: 1 });
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "object");
    const o = await insertDoc(ctx, objects, { rid, workspaceRid: w.rid, canvasRid: c.rid, type: args.type, ...geo, z: (top.records[0]?.z ?? 0) + 1, content: normalized.content, revision: 1, revs: initialRevisions(1), createdAt: now, createdBy: by, updatedAt: now, updatedBy: by });
    await record(ctx, w.rid, "object.created", { kind: "object", rid }, undefined, o, { toRevision: 1 });
    if (o.type === "comment") await hostFeatures.mentions?.onComment(ctx, w, o, "");
    return presentObject(o, w.slug ?? w.rid);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: {
    rid: s.string(),
    x: s.optional(s.number()),
    y: s.optional(s.number()),
    w: s.optional(s.number()),
    h: s.optional(s.number()),
    z: s.optional(s.number()),
    canvas: s.optional(s.string()),
    content: s.optional(s.record(s.unknown())),
    /** The revision you read. Required: an update never applies to a state its caller has not seen (ADR 008). */
    baseRevision: s.number(),
  },
  returns: objectOut,
  capability: {
    name: "object.update",
    description:
      "Move, resize, re-layer, move to another canvas, or replace the content of an object, based on the revision you read (baseRevision). If a field you change was changed by someone else after that revision, nothing is written and the error is CONFLICT with details.reason \"stale_revision\" and details.current (the object now).",
  },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, args) => {
    const [o] = await ctx.db.find(objects, { rid: args.rid }, { limit: 1 });
    if (!o) return missing(ctx, args.rid);
    const { workspace: w } = await requireWorkspace(ctx, o.workspaceRid, "write");
    const ref = w.slug ?? w.rid;
    // Validate first: a bad request is INVALID_ARGUMENT whatever the revision.
    const requested: Record<string, unknown> = {};
    for (const k of ["x", "y", "w", "h"] as const) if (args[k] !== undefined) requested[k] = args[k];
    const problem = geometryProblem(requested);
    if (problem) fail("INVALID_ARGUMENT", problem);
    if (args.z !== undefined) {
      if (!Number.isFinite(args.z)) fail("INVALID_ARGUMENT", "z is a finite number.");
      requested.z = args.z;
    }
    if (args.canvas !== undefined) {
      const [c] = await ctx.db.find(canvases, { rid: args.canvas }, { limit: 1 });
      if (!c || c.workspaceRid !== w.rid) fail("INVALID_ARGUMENT", `No canvas ${args.canvas} in this workspace.`);
      requested.canvasRid = c.rid;
    }
    if (args.content !== undefined) {
      const normalized = normalizeContent(o.type as ObjectType, args.content);
      if ("problem" in normalized) fail("INVALID_ARGUMENT", normalized.problem);
      await checkReferences(ctx, w.rid, normalized.content);
      requested.content = normalized.content;
    }
    // The decision reads `o`; FeltDB fences that read at commit (ifVersion), so a change committed by
    // anyone between this read and the commit makes this call fail with CONFLICT and write nothing.
    const decision = decideUpdate(o as any, requested, args.baseRevision);
    if (decision.kind === "invalid") fail("INVALID_ARGUMENT", decision.problem);
    if (decision.kind === "noop") return presentObject(o, ref);
    if (decision.kind === "stale") {
      fail("CONFLICT", `This object changed after revision ${args.baseRevision} (${decision.groups.join(", ")}): it is at revision ${o.revision}. Nothing was written.`, {
        reason: "stale_revision",
        rid: o.rid,
        baseRevision: args.baseRevision,
        revision: o.revision,
        conflictingFields: decision.groups,
        lastChangedBy: o.updatedBy,
        current: presentObject(o, ref),
      });
    }
    const changed = decision.fields;
    const next = await ctx.db.patch(objects, o.id, { ...pick(requested, changed), revision: decision.revision, revs: decision.revs, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "object.updated", { kind: "object", rid: o.rid }, pick(o, changed), pick(next, changed), { fromRevision: o.revision, toRevision: decision.revision, fields: changed });
    if (o.type === "comment" && changed.includes("content")) await hostFeatures.mentions?.onComment(ctx, w, next, String((o.content as any).text ?? ""));
    return presentObject(next, ref);
  },
});

export const remove = app.mutation({
  access: "workspaces.write",
  args: {
    rid: s.string(),
    /** The revision you read. A delete based on an older revision is a CONFLICT (stale_revision). */
    baseRevision: s.number(),
  },
  returns: s.object({ deleted: s.string(), revision: s.number() }),
  capability: { name: "object.delete", description: "Delete an object you have seen at its current revision (baseRevision). Its last state stays in the workspace history." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, baseRevision }) => {
    const [o] = await ctx.db.find(objects, { rid }, { limit: 1 });
    if (!o) return missing(ctx, rid);
    const { workspace: w } = await requireWorkspace(ctx, o.workspaceRid, "write");
    if (!Number.isInteger(baseRevision) || baseRevision < 1 || baseRevision > o.revision) fail("INVALID_ARGUMENT", `baseRevision must be a revision of this object (1–${o.revision}).`);
    if (baseRevision < o.revision) {
      fail("CONFLICT", `This object changed after revision ${baseRevision}: it is at revision ${o.revision}. Nothing was deleted.`, {
        reason: "stale_revision",
        rid,
        baseRevision,
        revision: o.revision,
        conflictingFields: [],
        lastChangedBy: o.updatedBy,
        current: presentObject(o, w.slug ?? w.rid),
      });
    }
    await ctx.db.delete(objects, o.id);
    await record(ctx, w.rid, "object.deleted", { kind: "object", rid }, o, undefined, { fromRevision: o.revision });
    await removeConnectors(ctx, w.rid, [rid]);
    return { deleted: rid, revision: o.revision };
  },
});

/** One object's history, oldest first: every committed change with its actor and revisions. Survives deletion. */
export const history = app.query({
  access: "public",
  args: { rid: s.string(), after: s.optional(s.number()), limit: s.optional(s.number()) },
  returns: s.object({ items: s.array(changeOut), next: s.nullable(s.number()) }),
  capability: { name: "object.history", description: "Every committed change to one object (also after it was deleted): who (person or agent), when, which revision to which, and which fields." },
  handler: async (ctx, args) => {
    const [first] = await ctx.db.find(changes, { subjectRid: args.rid }, { limit: 1 });
    if (!first) fail("NOT_FOUND", `No object ${args.rid}.`);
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
