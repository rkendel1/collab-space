/**
 * Workspace objects: typed content at a position on a canvas. Stable identity (rid) independent of where
 * the object sits. Every write records the actor and the before/after in the workspace history.
 */
import { fail, s } from "@feltdb/feltkit";
import { DEFAULT_SIZE, OBJECT_TYPES, geometryProblem, normalizeContent, paths, summarize, urnFor, type ObjectType } from "../shared/model.js";
import { type Out, objectOut } from "./_contracts.js";
import { app, canvases, objects } from "./app.js";
import { actorOf, clampLimit, newRid, record, requireWorkspace, strip, insertDoc } from "./_access.js";

export function presentObject(o: any, workspaceRef: string): Out<typeof objectOut> {
  return { id: urnFor("object", o.rid), ...(strip(o) as any), ...(typeof o.__version === "number" ? { version: o.__version } : {}), summary: summarize(o.type as ObjectType, o.content), path: paths.object(workspaceRef, o.rid) };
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
  capability: { name: "object.get", description: "One object by its rid." },
  handler: async (ctx, { rid }) => {
    const [o] = await ctx.db.find(objects, { rid }, { limit: 1 });
    if (!o) fail("NOT_FOUND", `No object ${rid}.`);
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
  capability: { name: "object.create", description: "Place a new object (note, link, image, card or app placeholder) on a canvas." },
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
    const top = await ctx.db.query(objects, { where: [{ field: "canvasRid", eq: c.rid }], orderBy: [{ field: "z", direction: "desc" }], limit: 1 });
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "object");
    const o = await insertDoc(ctx, objects, { rid, workspaceRid: w.rid, canvasRid: c.rid, type: args.type, ...geo, z: (top.records[0]?.z ?? 0) + 1, content: normalized.content, createdAt: now, createdBy: by, updatedAt: now, updatedBy: by });
    await record(ctx, w.rid, "object.created", { kind: "object", rid }, undefined, o);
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
    /** Optimistic concurrency: the __version the caller last saw. A mismatch is CONFLICT. */
    expectedVersion: s.optional(s.number()),
  },
  returns: objectOut,
  capability: { name: "object.update", description: "Move, resize, re-layer, move to another canvas of the same workspace, or replace the content of an object." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const [o] = await ctx.db.find(objects, { rid: args.rid }, { limit: 1 });
    if (!o) fail("NOT_FOUND", `No object ${args.rid}.`);
    const { workspace: w } = await requireWorkspace(ctx, o.workspaceRid, "write");
    if (args.expectedVersion !== undefined && args.expectedVersion !== o.__version) fail("CONFLICT", "The object changed since you read it.", { current: o.__version });
    const patch: Record<string, unknown> = {};
    for (const k of ["x", "y", "w", "h"] as const) if (args[k] !== undefined) patch[k] = args[k];
    const problem = geometryProblem(patch);
    if (problem) fail("INVALID_ARGUMENT", problem);
    if (args.z !== undefined) {
      if (!Number.isFinite(args.z)) fail("INVALID_ARGUMENT", "z is a finite number.");
      patch.z = args.z;
    }
    if (args.canvas !== undefined && args.canvas !== o.canvasRid) {
      const [c] = await ctx.db.find(canvases, { rid: args.canvas }, { limit: 1 });
      if (!c || c.workspaceRid !== w.rid) fail("NOT_FOUND", `No canvas ${args.canvas} in this workspace.`);
      patch.canvasRid = c.rid;
    }
    if (args.content !== undefined) {
      const normalized = normalizeContent(o.type as ObjectType, args.content);
      if ("problem" in normalized) fail("INVALID_ARGUMENT", normalized.problem);
      patch.content = normalized.content;
    }
    if (!Object.keys(patch).length) return presentObject(o, w.slug ?? w.rid);
    const next = await ctx.db.patch(objects, o.id, { ...patch, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "object.updated", { kind: "object", rid: o.rid }, o, next);
    return presentObject(next, w.slug ?? w.rid);
  },
});

export const remove = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string() },
  returns: s.object({ deleted: s.string() }),
  capability: { name: "object.delete", description: "Delete an object. Its last state stays in the workspace history." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { rid }) => {
    const [o] = await ctx.db.find(objects, { rid }, { limit: 1 });
    if (!o) fail("NOT_FOUND", `No object ${rid}.`);
    const { workspace: w } = await requireWorkspace(ctx, o.workspaceRid, "write");
    await ctx.db.delete(objects, o.id);
    await record(ctx, w.rid, "object.deleted", { kind: "object", rid }, o, undefined);
    return { deleted: rid };
  },
});
