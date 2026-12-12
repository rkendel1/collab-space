/**
 * Domain tests. Each createTestApp() is its own FeltDB instance on disk: real storage, real transactions,
 * real authorization (FeltKit's roles and this app's grants). Nothing is mocked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";

const scout = { id: "agent:scout", type: "agent" as const, roles: ["agent"] };
const bob = { id: "bob", type: "user" as const, roles: ["member"] };

async function seed(t: Awaited<ReturnType<typeof createTestApp>>, visibility: "private" | "public" = "private") {
  const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Launch Plan", description: "Q1 launch", visibility });
  const { items } = await t.as("ada").query(api.canvases.list, { ref: ws.rid });
  return { ws, canvas: items[0]! };
}

test("create a workspace: stable rid, slug, default canvas, owner", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t);
    assert.match(ws.rid, /^ws_[A-Za-z0-9_-]{22}$/);
    assert.equal(ws.id, `urn:collab-space:workspace:${ws.rid}`);
    assert.equal(ws.slug, "launch-plan");
    assert.equal(ws.ownerId, "ada");
    assert.equal(ws.paths.canonical, "/w/launch-plan");
    assert.equal(ws.paths.permalink, `/w/${ws.rid}`);
    assert.equal(canvas.name, "Main");
    assert.equal(ws.config.defaultCanvas, canvas.rid);
    // Same workspace by rid and by slug.
    const byRid = await t.as("ada").query(api.workspaces.get, { ref: ws.rid });
    const bySlug = await t.as("ada").query(api.workspaces.get, { ref: "launch-plan" });
    assert.equal(byRid.rid, bySlug.rid);
    // A second workspace with the same name gets a distinct slug.
    const again = await t.as("ada").mutation(api.workspaces.create, { name: "Launch Plan" });
    assert.equal(again.slug, "launch-plan-2");
  } finally {
    await t.close();
  }
});

test("objects: create, move, resize, layer, edit, delete — with history and provenance", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t);
    const ada = t.as("ada");
    const note = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 10, y: 20, content: { text: "hello", color: "yellow" } });
    const link = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "link", x: 300, y: 20, content: { url: "https://example.com", title: "Example" } });
    const card = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "card", x: 0, y: 300, content: { title: "Goal", body: "Ship" } });
    const appInst = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "app", x: 600, y: 0, content: { appId: "feltkit.tasks", appVersion: "0.1.0", capabilities: ["tasks.read"], config: { project: "launch" } } });
    assert.match(note.rid, /^ob_/);
    assert.deepEqual([note.w, note.h], [220, 160]);
    assert.equal(link.z > note.z, true, "new objects go on top");
    assert.deepEqual(appInst.content, { appId: "feltkit.tasks", appVersion: "0.1.0", manifest: null, config: { project: "launch" }, stateRef: null, capabilities: ["tasks.read"], status: "placeholder" });

    const moved = await ada.mutation(api.objects.update, { rid: note.rid, x: 500, y: 600, w: 300, h: 200, baseRevision: note.revision });
    assert.deepEqual([moved.x, moved.y, moved.w, moved.h, moved.rid], [500, 600, 300, 200, note.rid], "identity is independent of position");
    assert.equal(moved.revision, 2);
    await ada.mutation(api.objects.update, { rid: note.rid, content: { text: "edited" }, baseRevision: moved.revision });
    await ada.mutation(api.objects.remove, { rid: card.rid, baseRevision: card.revision });

    const onCanvas = await ada.query(api.objects.onCanvas, { ref: ws.rid, canvas: canvas.rid });
    assert.deepEqual(onCanvas.map((o) => o.rid).sort(), [note.rid, link.rid, appInst.rid].sort());
    assert.equal((await ada.query(api.objects.get, { rid: note.rid })).content.text, "edited");
    await assert.rejects(ada.query(api.objects.get, { rid: card.rid }), { code: "NOT_FOUND" });

    // Invalid content and geometry are refused server-side.
    await assert.rejects(ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "link", x: 0, y: 0, content: { url: "javascript:alert(1)" } }), { code: "INVALID_ARGUMENT" });
    await assert.rejects(ada.mutation(api.objects.update, { rid: note.rid, w: 1, baseRevision: 3 }), { code: "INVALID_ARGUMENT" });

    const h = await ada.query(api.workspaces.history, { ref: ws.rid });
    const ops = h.items.map((c) => c.op);
    assert.deepEqual(ops, ["workspace.created", "canvas.created", "object.created", "object.created", "object.created", "object.created", "object.updated", "object.updated", "object.deleted"]);
    assert.deepEqual(h.items.map((c) => c.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9], "history is gap-free and ordered");
    const deleted = h.items.at(-1)!;
    assert.equal((deleted.before as any).content.title, "Goal", "a deleted object's last state is kept");
    assert.deepEqual([deleted.actor.id, deleted.actor.type], ["ada", "user"]);
  } finally {
    await t.close();
  }
});

test("canvases: create, switch, rename, delete (never the last one)", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t);
    const ada = t.as("ada");
    const second = await ada.mutation(api.canvases.create, { ref: ws.rid, name: "Research" });
    await ada.mutation(api.objects.create, { ref: ws.rid, canvas: second.rid, type: "note", x: 0, y: 0 });
    await ada.mutation(api.canvases.update, { rid: second.rid, name: "Research notes", viewport: { x: -100, y: 50, zoom: 1.5 } });
    let { items } = await ada.query(api.canvases.list, { ref: ws.rid });
    assert.deepEqual(items.map((c) => c.name), ["Main", "Research notes"]);
    assert.deepEqual(items[1]!.viewport, { x: -100, y: 50, zoom: 1.5 });
    const removed = await ada.mutation(api.canvases.remove, { rid: second.rid });
    assert.equal(removed.objectsDeleted, 1);
    await assert.rejects(ada.mutation(api.canvases.remove, { rid: canvas.rid }), { code: "FAILED_PRECONDITION" });
    ({ items } = await ada.query(api.canvases.list, { ref: ws.rid }));
    assert.equal(items.length, 1);
  } finally {
    await t.close();
  }
});

test("authorization: private by default; a URL grants nothing; writes are refused server-side", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t);
    // Anonymous and unrelated principals: no read, no write — by rid, by slug.
    for (const ref of [ws.rid, ws.slug!]) {
      await assert.rejects(t.query(api.workspaces.get, { ref }), { code: "UNAUTHORIZED" });
      await assert.rejects(t.as("lin").query(api.workspaces.get, { ref }), { code: "FORBIDDEN" });
      await assert.rejects(t.as(scout).query(api.objects.list, { ref }), { code: "FORBIDDEN" });
    }
    await assert.rejects(t.as("lin").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 }), { code: "FORBIDDEN" });
    await assert.rejects(t.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 }), { code: "UNAUTHORIZED" });
    // Describe never leaks a private workspace's name or contents.
    const d = await t.query(api.workspaces.describe, { ref: ws.rid });
    assert.equal(d.status, "access_required");
    assert.equal(JSON.stringify(d).includes("Launch Plan"), false);
    // Agents cannot own workspaces.
    await assert.rejects(t.as(scout).mutation(api.workspaces.create, { name: "Mine" }), { code: "FORBIDDEN" });
  } finally {
    await t.close();
  }
});

test("public read-only: readable anonymously and by any agent, never writable without a grant", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t, "public");
    await t.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "public note" } });
    const anon = await t.query(api.objects.list, { ref: ws.slug! });
    assert.equal(anon.items[0]!.content.text, "public note");
    assert.equal((await t.as(scout).query(api.workspaces.get, { ref: ws.rid })).access.level, "read");
    await assert.rejects(t.as(scout).mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 }), { code: "FORBIDDEN" });
    await assert.rejects(t.as("lin").mutation(api.workspaces.update, { ref: ws.rid, name: "x" }), { code: "FORBIDDEN" });
    // Turning it private closes it immediately.
    await t.as("ada").mutation(api.workspaces.update, { ref: ws.rid, visibility: "private" });
    await assert.rejects(t.query(api.objects.list, { ref: ws.rid }), { code: "UNAUTHORIZED" });
  } finally {
    await t.close();
  }
});

test("sharing: request → approve → write; revoke stops it on the next call", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await seed(t);
    // An agent that took no part in creating the workspace asks for access.
    const req = await t.as(scout).mutation(api.sharing.requestAccess, { ref: ws.rid, role: "editor", message: "I summarize boards." });
    assert.equal(req.status, "pending");
    assert.equal((await t.as(scout).mutation(api.sharing.requestAccess, { ref: ws.rid, role: "editor" })).status, "pending", "no duplicates");
    await assert.rejects(t.as("lin").query(api.sharing.list, { ref: ws.rid }), { code: "FORBIDDEN" }, "only the owner sees requests");
    await assert.rejects(t.as(scout).mutation(api.sharing.decide, { ref: ws.rid, requestId: req.requestId!, approve: true }), { code: "FORBIDDEN" }, "agents cannot approve themselves");
    const { requests } = await t.as("ada").query(api.sharing.list, { ref: ws.rid });
    assert.equal(requests[0]!.principalId, "agent:scout");
    const decision = await t.as("ada").mutation(api.sharing.decide, { ref: ws.rid, requestId: req.requestId!, approve: true });
    assert.equal(decision.status, "approved");

    const made = await t.as(scout).mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 1, y: 2, content: { text: "from the agent" } });
    assert.deepEqual(made.createdBy, { id: "agent:scout", type: "agent" }, "agent changes are ordinary, attributed changes");
    assert.equal((await t.as("ada").query(api.objects.get, { rid: made.rid })).content.text, "from the agent");

    await t.as("ada").mutation(api.sharing.revoke, { ref: ws.rid, grantId: decision.grantId! });
    await assert.rejects(t.as(scout).query(api.objects.get, { rid: made.rid }), { code: "FORBIDDEN" });
    await assert.rejects(t.as(scout).mutation(api.objects.update, { rid: made.rid, x: 9, baseRevision: made.revision }), { code: "FORBIDDEN" });

    // A viewer grant reads but cannot write.
    await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: "bob", role: "viewer" });
    assert.equal((await t.as(bob).query(api.objects.list, { ref: ws.rid })).items.length, 1);
    await assert.rejects(t.as(bob).mutation(api.objects.remove, { rid: made.rid, baseRevision: made.revision }), { code: "FORBIDDEN" });
    assert.deepEqual((await t.as(bob).query(api.workspaces.mine)).map((w) => w.rid), [ws.rid], "shared workspaces appear in the grantee's list");
  } finally {
    await t.close();
  }
});

test("addresses survive renaming: a former slug still resolves (and is never reassigned)", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await seed(t);
    const renamed = await t.as("ada").mutation(api.workspaces.update, { ref: ws.rid, slug: "q1-launch" });
    assert.equal(renamed.paths.canonical, "/w/q1-launch");
    const old = await t.as("ada").query(api.workspaces.get, { ref: "launch-plan" });
    assert.equal(old.rid, ws.rid);
    assert.equal(old.resolvedFromAlias, true);
    const d = await t.as("ada").query(api.workspaces.describe, { ref: "launch-plan" });
    assert.equal(d.status, "ok");
    assert.equal(d.identity.canonicalPath, "/w/q1-launch");
    // Nobody else can take the old slug.
    const other = await t.as("lin").mutation(api.workspaces.create, { name: "Other" });
    await assert.rejects(t.as("lin").mutation(api.workspaces.update, { ref: other.rid, slug: "launch-plan" }), { code: "CONFLICT" });
    // Changing the slug changes no identity.
    assert.equal(renamed.rid, ws.rid);
    assert.equal(renamed.id, ws.id);
  } finally {
    await t.close();
  }
});

test("state survives an application restart (same FeltDB storage, new process instance)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collab-restart-"));
  const storage = { kind: "local", path: join(dir, "state") } as any;
  let rid = "";
  let noteRid = "";
  const first = await createTestApp({ storage });
  try {
    const { ws, canvas } = await seed(first);
    rid = ws.rid;
    noteRid = (await first.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 42, y: 43, content: { text: "durable" } })).rid;
    await first.as("ada").mutation(api.objects.update, { rid: noteRid, x: 100, baseRevision: 1 });
  } finally {
    await first.close();
  }
  const second = await createTestApp({ storage });
  try {
    const o = await second.as("ada").query(api.objects.get, { rid: noteRid });
    assert.deepEqual([o.x, o.y, o.content.text, o.workspaceRid, o.revision], [100, 43, "durable", rid, 2]);
    // Revisions and history survive the restart, and the revision check still holds after it.
    await assert.rejects(second.as("ada").mutation(api.objects.update, { rid: noteRid, x: 5, baseRevision: 1 }), { code: "CONFLICT" });
    const oh = await second.as("ada").query(api.objects.history, { rid: noteRid });
    assert.deepEqual(oh.items.map((c) => [c.op, c.fromRevision ?? null, c.toRevision ?? null]), [["object.created", null, 1], ["object.updated", 1, 2]]);
    assert.equal((await second.as("ada").query(api.workspaces.history, { ref: rid })).items.length, 4);
  } finally {
    await second.close();
  }
});

test("portability: export from one deployment, import into another — same identities, provenance kept", async () => {
  const a = await createTestApp();
  const b = await createTestApp({ publicUrl: "https://spaces.example.org" });
  try {
    const { ws, canvas } = await seed(a, "public");
    const n = await a.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 1, y: 1, content: { text: "travels" } });
    const c = await a.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "card", x: 1, y: 1, content: { title: "too" } });
    await a.as("ada").mutation(api.relationships.create, { ref: ws.rid, from: n.rid, to: c.rid, kind: "references" });
    await a.as("ada").mutation(api.workspaces.update, { ref: ws.rid, slug: "moved-launch" });
    await assert.rejects(a.as("lin").query(api.workspaces.exportWorkspace, { ref: ws.rid }), { code: "FORBIDDEN" }, "only the owner exports");
    const doc = await a.as("ada").query(api.workspaces.exportWorkspace, { ref: ws.rid });
    assert.equal(doc.format, "collab-space.workspace/4");
    assert.deepEqual(doc.identity.aliases, ["launch-plan"]);

    // A different deployment, a different person: the workspace keeps its identity.
    const imported = await b.as("lin").mutation(api.workspaces.importWorkspace, { document: JSON.parse(JSON.stringify(doc)) });
    assert.equal(imported.rid, ws.rid);
    assert.equal(imported.id, ws.id);
    assert.equal(imported.ownerId, "lin");
    assert.equal(imported.importedFrom!.originalOwner, "ada");
    assert.equal((await b.query(api.objects.get, { rid: n.rid })).content.text, "travels");
    assert.equal((await b.query(api.workspaces.get, { ref: "launch-plan" })).rid, ws.rid, "former slugs travel too");
    const rel = await b.query(api.relationships.list, { ref: ws.rid });
    assert.equal(rel.relationships[0]!.kind, "references");
    const hist = await b.query(api.workspaces.history, { ref: ws.rid });
    assert.equal(hist.items[0]!.op, "workspace.created");
    assert.deepEqual(hist.items[0]!.actor, { id: "ada", type: "user", displayName: "Ada Lovelace" }, "provenance survives the move");
    assert.equal(hist.items.at(-1)!.op, "workspace.imported");
    await assert.rejects(b.as("lin").mutation(api.workspaces.importWorkspace, { document: doc as any }), { code: "CONFLICT" }, "importing twice is refused");
  } finally {
    await a.close();
    await b.close();
  }
});

test("import: a document can only restore its own workspace; nothing in it lands in, or points into, another one", async () => {
  const t = await createTestApp();
  try {
    // Ada's private workspace, which Lin can name (its rid) but not read.
    const { ws: victim, canvas } = await seed(t);
    await t.as("ada").mutation(api.objects.create, { ref: victim.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "board only" } });
    const before = (await t.as("ada").query(api.workspaces.history, { ref: victim.rid })).items.length;
    // Lin exports her own workspace and re-imports it under a fresh rid with planted records.
    const own = await t.as("lin").mutation(api.workspaces.create, { name: "Lin's", visibility: "private" });
    const base = await t.as("lin").query(api.workspaces.exportWorkspace, { ref: own.rid });
    // Every id in the document gets a per-attempt suffix, so each attempt is a new, otherwise valid workspace.
    const ids = new Set<string>();
    const walk = (v: any): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (typeof x === "string" && (k === "rid" || k === "id" || k.endsWith("Rid"))) ids.add(x); else walk(x); } };
    walk(base);
    const fresh = (tag: string) => {
      let text = JSON.stringify(base);
      for (const id of [...ids].sort((a, b) => b.length - a.length)) text = text.split(`"${id}"`).join(`"${id === own.rid ? "ws_planted" : id}${tag}"`).split(`:${id}"`).join(`:${id === own.rid ? "ws_planted" : id}${tag}"`);
      const d = JSON.parse(text);
      d.workspace.slug = `planted-${tag}`; d.identity.slug = `planted-${tag}`; d.identity.aliases = [];
      return d;
    };
    const forged = { id: "ada", type: "user", displayName: "Ada Lovelace" };
    const plants: Array<[string, (d: any) => void]> = [
      ["history into another workspace", (d) => d.history.push({ ...d.history[0], workspaceRid: victim.rid, op: "workspace.deleted", actor: forged, resource: { kind: "workspace", rid: victim.rid } })],
      ["a relationship into another workspace", (d) => d.relationships.push({ rid: "rel_planted1", workspaceRid: victim.rid, from: "obj_a", to: "obj_b", kind: "references", createdAt: 1, createdBy: forged })],
      ["a consumer of a decision it does not carry", (d) => d.decisionConsumers.push({ key: "k_planted", workspaceRid: d.workspace.rid, decisionRid: "dec_elsewhere", consumer: "x", lastReadRevision: 1, recordedAt: 1 })],
    ];
    let i = 0;
    for (const [what, plant] of plants) {
      const d = fresh(String(i++)); plant(d);
      await assert.rejects(t.as("lin").mutation(api.workspaces.importWorkspace, { document: d }), (e: any) => e.code === "INVALID_ARGUMENT", what);
    }
    const after = await t.as("ada").query(api.workspaces.history, { ref: victim.rid });
    assert.equal(after.items.length, before, "the victim's history is untouched");
    assert.equal((await t.as("ada").query(api.relationships.list, { ref: victim.rid })).relationships.length, 0, "and its relationships");
    // The unmodified document still imports.
    assert.equal((await t.as("lin").mutation(api.workspaces.importWorkspace, { document: fresh("ok") })).rid, "ws_plantedok");
  } finally { await t.close(); }
});

test("discovery: someone who cannot read a private workspace learns its id, never its name-derived address", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await seed(t);
    await t.as("ada").mutation(api.workspaces.update, { ref: ws.rid, slug: "acquire-initech" });
    const outsider = await t.as("lin").query(api.workspaces.describe, { ref: ws.rid });
    assert.equal(outsider.status, "access_required");
    assert.equal(outsider.identity!.canonicalPath, outsider.identity!.permalinkPath, "only the permalink");
    assert.doesNotMatch(JSON.stringify(outsider), /initech|launch-plan/, "neither the current slug nor a former one");
    const viaOld = await t.as("lin").query(api.workspaces.describe, { ref: "launch-plan" });
    assert.doesNotMatch(viaOld.identity!.canonicalPath, /initech/, "a former slug does not lead an outsider to the new one");
    const owner = await t.as("ada").query(api.workspaces.describe, { ref: ws.rid });
    assert.match(owner.identity!.canonicalPath, /acquire-initech/, "readers keep the readable address");
  } finally { await t.close(); }
});
