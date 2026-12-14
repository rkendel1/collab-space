/** Canvases: named, ordered, infinite coordinate planes inside a workspace. */
import { fail, s } from "@feltdb/feltkit";
import { paths, urnFor } from "../shared/model.js";
import { type Out, canvasOut } from "./_contracts.js";
import { app, canvases, objects } from "./app.js";
import { actorOf, newRid, record, requireWorkspace, strip, insertDoc, removeConnectors } from "./_access.js";

function present(c: any, workspaceRef: string): Out<typeof canvasOut> {
  return { id: urnFor("canvas", c.rid), ...(strip(c) as any), path: paths.canvas(workspaceRef, c.rid) };
}

export const list = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: s.object({ items: s.array(canvasOut) }),
  capability: { name: "canvas.list", description: "The canvases of a workspace, in order." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const items = await ctx.db.find(canvases, { workspaceRid: w.rid }, { orderBy: [{ field: "position", direction: "asc" }] });
    return { items: items.map((c) => present(c, w.slug ?? w.rid)) };
  },
});

export const create = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), name: s.string({ minLength: 1, maxLength: 120 }) },
  returns: canvasOut,
  capability: { name: "canvas.create", description: "Add a canvas to a workspace." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { ref, name }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "write");
    const existing = await ctx.db.find(canvases, { workspaceRid: w.rid });
    if (existing.length >= 100) fail("FAILED_PRECONDITION", "A workspace has at most 100 canvases.");
    const now = Date.now();
    const rid = await newRid(ctx, "canvas");
    const c = await insertDoc(ctx, canvases, { rid, workspaceRid: w.rid, name: name.trim(), position: Math.max(-1, ...existing.map((e) => e.position)) + 1, coordinates: "infinite" as const, viewport: { x: 0, y: 0, zoom: 1 }, createdAt: now, createdBy: actorOf(ctx), updatedAt: now });
    await record(ctx, w.rid, "canvas.created", { kind: "canvas", rid }, undefined, c);
    return present(c, w.slug ?? w.rid);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), name: s.optional(s.string({ minLength: 1, maxLength: 120 })), viewport: s.optional(s.object({ x: s.number(), y: s.number(), zoom: s.number({ minimum: 0.05, maximum: 8 }) })) },
  returns: canvasOut,
  capability: { name: "canvas.update", description: "Rename a canvas or set its default viewport." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const [c] = await ctx.db.find(canvases, { rid: args.rid }, { limit: 1 });
    if (!c) fail("NOT_FOUND", `No canvas ${args.rid}.`);
    const { workspace: w } = await requireWorkspace(ctx, c.workspaceRid, "write");
    const next = await ctx.db.patch(canvases, c.id, { ...(args.name ? { name: args.name.trim() } : {}), ...(args.viewport ? { viewport: args.viewport } : {}), updatedAt: Date.now() });
    await record(ctx, w.rid, "canvas.updated", { kind: "canvas", rid: c.rid }, c, next);
    return present(next, w.slug ?? w.rid);
  },
});

export const remove = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string() },
  returns: s.object({ deleted: s.string(), objectsDeleted: s.number() }),
  capability: { name: "canvas.delete", description: "Delete a canvas and its objects. A workspace keeps at least one canvas." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { rid }) => {
    const [c] = await ctx.db.find(canvases, { rid }, { limit: 1 });
    if (!c) fail("NOT_FOUND", `No canvas ${rid}.`);
    const { workspace: w } = await requireWorkspace(ctx, c.workspaceRid, "write");
    if ((await ctx.db.count(canvases, { workspaceRid: w.rid })) <= 1) fail("FAILED_PRECONDITION", "A workspace keeps at least one canvas.");
    const contents = await ctx.db.find(objects, { canvasRid: rid });
    for (const o of contents) {
      await ctx.db.delete(objects, o.id);
      await record(ctx, w.rid, "object.deleted", { kind: "object", rid: o.rid }, o, undefined);
    }
    await removeConnectors(ctx, w.rid, contents.map((o) => o.rid));
    await ctx.db.delete(canvases, c.id);
    await record(ctx, w.rid, "canvas.deleted", { kind: "canvas", rid }, c, undefined);
    return { deleted: rid, objectsDeleted: contents.length };
  },
});
