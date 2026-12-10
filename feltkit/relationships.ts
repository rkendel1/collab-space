/**
 * Relationships: containment (workspace → canvas → object, derived from the records) plus explicit typed
 * edges between objects ("references", "depends-on", …). Connectors on the canvas arrive in Slice 5; the
 * resource exists now so agents can read and write structure without a visual.
 */
import { fail, s } from "@feltdb/feltkit";
import { urnFor } from "../shared/model.js";
import { relationshipOut } from "./_contracts.js";
import { app, canvases, objects, relationships } from "./app.js";
import { actorOf, newRid, record, requireWorkspace, strip, insertDoc } from "./_access.js";

export const list = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: s.object({ containment: s.array(s.object({ from: s.string(), to: s.string(), kind: s.string() })), relationships: s.array(relationshipOut) }),
  capability: { name: "relationship.list", description: "A workspace's structure: containment edges and explicit relationships between objects." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const cs = await ctx.db.find(canvases, { workspaceRid: w.rid });
    const os = await ctx.db.find(objects, { workspaceRid: w.rid }, { limit: 5000 });
    const contains = [
      ...cs.map((c) => ({ from: urnFor("workspace", w.rid), to: urnFor("canvas", c.rid), kind: "contains" })),
      ...os.map((o) => ({ from: urnFor("canvas", o.canvasRid), to: urnFor("object", o.rid), kind: "contains" })),
    ];
    const explicit = (await ctx.db.find(relationships, { workspaceRid: w.rid })).map((r) => ({ id: urnFor("relationship", r.rid), ...strip(r), from: urnFor("object", r.from), to: urnFor("object", r.to) }));
    return { containment: contains, relationships: explicit };
  },
});

export const create = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), from: s.string(), to: s.string(), kind: s.string({ minLength: 1, maxLength: 64 }) },
  returns: relationshipOut,
  capability: { name: "relationship.create", description: "Relate two objects of the same workspace (from → to, of a kind)." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    for (const end of [args.from, args.to]) {
      const [o] = await ctx.db.find(objects, { rid: end }, { limit: 1 });
      if (!o || o.workspaceRid !== w.rid) fail("NOT_FOUND", `No object ${end} in this workspace.`);
    }
    if (!/^[a-z][a-z0-9-]*$/.test(args.kind)) fail("INVALID_ARGUMENT", "kind is lowercase words joined by hyphens.");
    const rid = await newRid(ctx, "relationship");
    const r = await insertDoc(ctx, relationships, { rid, workspaceRid: w.rid, from: args.from, to: args.to, kind: args.kind, createdAt: Date.now(), createdBy: actorOf(ctx) });
    await record(ctx, w.rid, "relationship.created", { kind: "relationship", rid }, undefined, r);
    return { id: urnFor("relationship", rid), ...strip(r) };
  },
});

export const remove = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string() },
  returns: s.object({ deleted: s.string() }),
  capability: { name: "relationship.delete", description: "Remove an explicit relationship." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, { rid }) => {
    const [r] = await ctx.db.find(relationships, { rid }, { limit: 1 });
    if (!r) fail("NOT_FOUND", `No relationship ${rid}.`);
    await requireWorkspace(ctx, r.workspaceRid, "write");
    await ctx.db.delete(relationships, r.id);
    await record(ctx, r.workspaceRid, "relationship.deleted", { kind: "relationship", rid }, r, undefined);
    return { deleted: rid };
  },
});
