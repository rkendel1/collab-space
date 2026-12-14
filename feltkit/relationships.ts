/**
 * Relationships: containment (workspace → canvas → object, derived from the records) plus explicit typed
 * edges between objects ("references", "depends-on", …). The canvas draws each explicit edge as a connector;
 * label, style and sides only say how it is drawn, so agents can ignore them.
 */
import { fail, s } from "@feltdb/feltkit";
import { SIDES, normalizeConnectorStyle, urnFor } from "../shared/model.js";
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

/** The connectors of one canvas (both ends on it), for the canvas view's live query. Ends are object rids. */
export const onCanvas = app.query({
  access: "public",
  args: { ref: s.string(), canvas: s.string() },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "read");
    const here = new Set((await ctx.db.find(objects, { canvasRid: args.canvas }, { limit: 5000 })).filter((o) => o.workspaceRid === w.rid).map((o) => o.rid));
    return (await ctx.db.find(relationships, { workspaceRid: w.rid }, { limit: 5000 })).filter((r) => here.has(r.from) && here.has(r.to)).map((r) => strip(r));
  },
});

async function checkEnds(ctx: any, workspaceRid: string, from: string, to: string) {
  for (const end of [from, to]) {
    const [o] = await ctx.db.find(objects, { rid: end }, { limit: 1 });
    if (!o || o.workspaceRid !== workspaceRid) fail("NOT_FOUND", `No object ${end} in this workspace.`);
  }
}
function checkKind(kind: string) {
  if (!/^[a-z][a-z0-9-]*$/.test(kind)) fail("INVALID_ARGUMENT", "kind is lowercase words joined by hyphens.");
}
function checkedStyle(raw: unknown) {
  const result = normalizeConnectorStyle(raw);
  if ("problem" in result) fail("INVALID_ARGUMENT", result.problem);
  return result.style as Record<string, unknown>;
}
const present = (r: any) => ({ id: urnFor("relationship", r.rid), ...strip(r) }) as any;

const drawing = {
  label: s.optional(s.string({ maxLength: 200 })),
  style: s.optional(s.record(s.unknown())),
  fromSide: s.optional(s.enum(SIDES)),
  toSide: s.optional(s.enum(SIDES)),
};

export const create = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), from: s.string(), to: s.string(), kind: s.string({ minLength: 1, maxLength: 64 }), ...drawing },
  returns: relationshipOut,
  capability: { name: "relationship.create", description: "Relate two objects of the same workspace (from → to, of a kind). Drawn on the canvas as a connector; label, style {line, start, end, dashed, color, width} and fromSide/toSide say how." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    await checkEnds(ctx, w.rid, args.from, args.to);
    checkKind(args.kind);
    const rid = await newRid(ctx, "relationship");
    const extra = {
      ...(args.label ? { label: args.label } : {}),
      ...(args.style ? { style: checkedStyle(args.style) } : {}),
      ...(args.fromSide ? { fromSide: args.fromSide } : {}),
      ...(args.toSide ? { toSide: args.toSide } : {}),
    };
    const r = await insertDoc(ctx, relationships, { rid, workspaceRid: w.rid, from: args.from, to: args.to, kind: args.kind, ...extra, createdAt: Date.now(), createdBy: actorOf(ctx) });
    await record(ctx, w.rid, "relationship.created", { kind: "relationship", rid }, undefined, r);
    return present(r);
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: { rid: s.string(), from: s.optional(s.string()), to: s.optional(s.string()), kind: s.optional(s.string({ minLength: 1, maxLength: 64 })), ...drawing },
  returns: relationshipOut,
  capability: { name: "relationship.update", description: "Change a relationship: its ends, kind, label or how it is drawn. A field you give replaces the stored one (the last write wins)." },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const [r] = await ctx.db.find(relationships, { rid: args.rid }, { limit: 1 });
    if (!r) fail("NOT_FOUND", `No relationship ${args.rid}.`);
    const { workspace: w } = await requireWorkspace(ctx, r.workspaceRid, "write");
    await checkEnds(ctx, w.rid, args.from ?? r.from, args.to ?? r.to);
    if (args.kind !== undefined) checkKind(args.kind);
    const patch: Record<string, unknown> = {};
    for (const k of ["from", "to", "kind", "label", "fromSide", "toSide"] as const) if (args[k] !== undefined) patch[k] = args[k];
    if (args.style !== undefined) patch.style = checkedStyle(args.style);
    const next = await ctx.db.patch(relationships, r.id, { ...patch, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "relationship.updated", { kind: "relationship", rid: r.rid }, r, next);
    return present(next);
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
