/** Canvas item types and connectors: what is stored, what is refused, and what is removed with what. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { OBJECT_TYPES, SHAPE_KINDS, normalizeContent, type ObjectType } from "../shared/model.js";
import { mergeContent } from "../shared/merge.js";
import { shapePath } from "../src/canvas/shapes.js";
import { align, route } from "../src/canvas/geometry.js";

const content = (type: ObjectType, raw: unknown) => {
  const r = normalizeContent(type, raw);
  return "problem" in r ? null : r.content;
};

test("item content: each type stores a documented shape; unknown keys are dropped, bad values refused", () => {
  assert.deepEqual(content("shape", { nonsense: 1 }), { shape: "rectangle", text: "" });
  assert.deepEqual(content("shape", { shape: "star", text: "x", color: "red", dashed: true }), { shape: "star", text: "x", color: "red", dashed: true });
  assert.equal(content("shape", { shape: "blob" }), null);
  assert.deepEqual(content("stamp", { emoji: "👍" }), { emoji: "👍" });
  assert.equal(content("stamp", {}), null);
  assert.equal(content("draw", { points: [[0, 0]] }), null, "a stroke has at least two points");
  assert.equal(content("draw", { points: [[0, 0], [2, 1]] }), null, "points are fractions of the box");
  assert.equal(content("embed", { url: "javascript:alert(1)" }), null);
  assert.equal(content("comment", { parent: "nonsense" }), null);
  // Common fields on any item.
  assert.deepEqual(content("note", { text: "a", link: "/w/x/o/y", group: "g1", locked: true, rotation: -90 }), { text: "a", link: "/w/x/o/y", group: "g1", locked: true, rotation: 270 });
  assert.equal(content("note", { link: "javascript:alert(1)" }), null);
  assert.equal(content("note", { link: "//evil.example" }), null);
  assert.deepEqual(content("app", { instance: "pi_AAAAAAAAAAAAAAAAAAAAAA", locked: true }), null, "a package instance object holds only the instance id");
  assert.ok(OBJECT_TYPES.includes("frame"));
});

test("table and shape text merge line by line like notes", () => {
  const merged = mergeContent("table", { text: "a|b\nc|d\ne|f" }, { text: "A|b\nc|d\ne|f" }, { text: "a|b\nc|d\ne|F" });
  assert.deepEqual(merged, { clean: true, content: { text: "A|b\nc|d\ne|F" } });
});

test("every shape has a finite outline, and connectors and alignment are computed from boxes", () => {
  for (const kind of SHAPE_KINDS) assert.doesNotMatch(shapePath(kind, 180, 120), /NaN|undefined|Infinity/, kind);
  const a = { x: 0, y: 0, w: 100, h: 50 };
  const b = { x: 300, y: 0, w: 100, h: 50 };
  const r = route(a, b, { style: { line: "straight" } });
  assert.deepEqual([r.start, r.end], [{ x: 100, y: 25 }, { x: 300, y: 25 }], "facing sides");
  assert.doesNotMatch(route(a, b, { fromSide: "top", toSide: "left", style: { line: "elbow" } }).d, /C|NaN/);
  assert.deepEqual(align([{ rid: "a", ...a }, { rid: "b", ...b, y: 90 }], "top"), [{ rid: "b", x: 300, y: 0 }]);
});

test("connectors: created, styled, updated, and removed with either end or its canvas", async () => {
  const t = await createTestApp();
  try {
    const ada = t.as("ada");
    const ws = await ada.mutation(api.workspaces.create, { name: "Board" });
    const canvas = (await ada.query(api.canvases.list, { ref: ws.rid })).items[0]!;
    const make = (cv: string) => ada.mutation(api.objects.create, { ref: ws.rid, canvas: cv, type: "shape", x: 0, y: 0, content: { shape: "diamond" } });
    const [a, b, c] = [await make(canvas.rid), await make(canvas.rid), await make(canvas.rid)];
    const ab = await ada.mutation(api.relationships.create, { ref: ws.rid, from: a.rid, to: b.rid, kind: "connects", style: { line: "elbow", junk: 1 }, fromSide: "right" });
    assert.deepEqual(ab.style, { line: "elbow" }, "unknown style keys are dropped");
    await ada.mutation(api.relationships.create, { ref: ws.rid, from: b.rid, to: c.rid, kind: "depends-on" });
    await assert.rejects(ada.mutation(api.relationships.update, { rid: ab.rid, style: { width: 99 } }), { code: "INVALID_ARGUMENT" });
    const labelled = await ada.mutation(api.relationships.update, { rid: ab.rid, label: "blocks" });
    assert.deepEqual([labelled.label, labelled.style, labelled.fromSide], ["blocks", { line: "elbow" }, "right"]);
    assert.equal((await ada.query(api.relationships.onCanvas, { ref: ws.rid, canvas: canvas.rid })).length, 2);

    await ada.mutation(api.objects.remove, { rid: a.rid, baseRevision: a.revision });
    assert.deepEqual((await ada.query(api.relationships.list, { ref: ws.rid })).relationships.map((r) => r.kind), ["depends-on"]);
    const history = (await ada.query(api.workspaces.history, { ref: ws.rid })).items.map((h) => h.op);
    assert.ok(history.includes("relationship.updated") && history.includes("relationship.deleted"));

    const other = await ada.mutation(api.canvases.create, { ref: ws.rid, name: "Other" });
    const [d, e] = [await make(other.rid), await make(other.rid)];
    await ada.mutation(api.relationships.create, { ref: ws.rid, from: d.rid, to: e.rid, kind: "connects" });
    await ada.mutation(api.canvases.remove, { rid: other.rid });
    assert.equal((await ada.query(api.relationships.list, { ref: ws.rid })).relationships.length, 1);

    // A stranger can neither see nor change them.
    await assert.rejects(t.as("lin").query(api.relationships.onCanvas, { ref: ws.rid, canvas: canvas.rid }));
    await assert.rejects(t.as("lin").mutation(api.relationships.update, { rid: ab.rid, label: "x" }));
  } finally {
    await t.close();
  }
});

test("comments: a reply names a comment of the same workspace; its author is the verified caller", async () => {
  const t = await createTestApp();
  try {
    const ada = t.as("ada");
    const ws = await ada.mutation(api.workspaces.create, { name: "Comments" });
    const canvas = (await ada.query(api.canvases.list, { ref: ws.rid })).items[0]!;
    const add = (type: "comment" | "note", c: Record<string, unknown>) => ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type, x: 0, y: 0, content: c });
    const root = await add("comment", { text: "why?", author: "someone else" });
    assert.equal(root.createdBy.id, "ada");
    assert.equal("author" in root.content, false);
    assert.equal((await add("comment", { text: "because", parent: root.rid })).content.parent, root.rid);
    const note = await add("note", { text: "n" });
    await assert.rejects(add("comment", { text: "x", parent: note.rid }), { code: "INVALID_ARGUMENT" });
  } finally {
    await t.close();
  }
});
