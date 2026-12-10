/**
 * Package composition (ADR 016): a package is an independent artifact (appboundry.app/1); a workspace holds a
 * reference to it and an instance configuration, never the package. The fixture is the manifest.json of
 * packages/checklist built with `feltkit build --target appboundry` (reproducible: packages/checklist/test
 * checks a fresh build has the same digest). Real FeltDB storage and authorization; nothing mocked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { sha256Hex } from "../shared/sha256.js";
import { configProblem, readPackageManifest } from "../shared/packages.js";

const MANIFEST = readFileSync(new URL("./fixtures/checklist-1.0.0.manifest.json", import.meta.url), "utf8");
const DIGEST = createHash("sha256").update(MANIFEST).digest("hex");
type T = Awaited<ReturnType<typeof createTestApp>>;

async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string; details: any }> {
  try {
    await p;
  } catch (e: any) {
    return { code: e.code, message: e.message, details: e.details };
  }
  throw new Error("expected the call to be refused");
}

async function setup(t: T) {
  const ada = t.as("ada");
  const ws = await ada.mutation(api.workspaces.create, { name: "Composition" });
  const canvas = (await ada.query(api.canvases.list, { ref: ws.rid })).items[0]!;
  return { ws, canvas, ada };
}

test("sha256Hex equals node:crypto (empty, ASCII, multi-byte, block boundaries, the fixture)", () => {
  for (const text of ["", "abc", "é漢字🙂", "a".repeat(55), "a".repeat(56), "a".repeat(64), "b".repeat(1000), MANIFEST]) {
    assert.equal(sha256Hex(text), createHash("sha256").update(text).digest("hex"));
  }
});

test("the manifest reader takes identity, version, digest, capabilities, owned state and the configuration contract from the artifact", () => {
  const read = readPackageManifest(MANIFEST);
  assert.ok(!("problem" in read), JSON.stringify(read));
  const p = read.package;
  assert.deepEqual([p.format, p.id, p.version, p.artifactSha256], ["appboundry.app/1", "checklist", "1.0.0", DIGEST]);
  assert.deepEqual(p.owns.sort(), ["checklists", "items"]);
  assert.ok(p.capabilities.includes("checklist.instance.create@1") && p.capabilities.includes("checklist.item.add@1"));
  assert.deepEqual(p.permissions, { network: "none", filesystem: "none", services: [] });
  assert.equal(p.instanceCapability, "checklist.instance.create");
  assert.deepEqual(read.config.required, ["title"]);
  assert.equal(configProblem(read.config, { title: "Launch" }), null);
  assert.equal(configProblem(read.config, { title: "Launch", maxItems: 10 }), null);
  assert.match(configProblem(read.config, {})!, /title is required/);
  assert.match(configProblem(read.config, { title: "x", maxItems: 0 })!, /at least 1/);
  assert.match(configProblem(read.config, { title: "x", owner: "lin" })!, /not a configuration field/);
  assert.match(configProblem(read.config, { title: 3 })!, /text/);
  // Anything else is refused by name: not a parallel format, not a guess.
  assert.match((readPackageManifest("{}") as any).problem, /expected appboundry\.app\/1/);
  assert.match((readPackageManifest("not json") as any).problem, /not JSON/);
  const m = JSON.parse(MANIFEST);
  assert.match((readPackageManifest(JSON.stringify({ ...m, application: { ...m.application, version: "latest" } })) as any).problem, /explicit version/);
  // A different byte sequence is a different artifact, even when it parses the same.
  assert.notEqual((readPackageManifest(JSON.stringify(m)) as any).package.artifactSha256, DIGEST);
});

test("introduced through the canvas: the workspace holds a reference and a configuration; the canvas object holds only the instance id", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas, ada } = await setup(t);
    const pi = await ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "Launch checks", maxItems: 5 }, canvas: canvas.rid, x: 40, y: 60 });
    assert.match(pi.rid, /^pi_/);
    assert.equal(pi.id, `urn:collab-space:instance:${pi.rid}`);
    assert.deepEqual([pi.package.id, pi.package.version, pi.package.artifactSha256], ["checklist", "1.0.0", DIGEST]);
    assert.deepEqual(pi.config, { title: "Launch checks", maxItems: 5 });
    assert.equal(pi.title, "Launch checks");
    assert.equal(pi.binding, null);
    assert.equal(pi.shownOn.length, 1);
    assert.ok(pi.notHeld.some((x) => /state/.test(x)));
    // Three identities: the package (checklist@1.0.0, digest), the instance (pi_), the workspace (ws_). The canvas
    // object is a fourth thing that only shows the instance.
    const obj = await ada.query(api.objects.get, { rid: pi.shownOn[0]!.object });
    assert.equal(obj.type, "app");
    assert.deepEqual(obj.content, { instance: pi.rid });
    assert.notEqual(obj.rid, pi.rid);
    assert.ok(![obj.rid, pi.rid, ws.rid].includes(pi.package.id));
    // The workspace record holds no package code or state: nothing of the manifest beyond the reference.
    const raw = JSON.stringify(await ada.query(api.packages.get, { ref: ws.rid, rid: pi.rid }));
    assert.ok(!raw.includes("module.wasm") && !raw.includes('"collections"') && !raw.includes("appport/1"));
    // History records who introduced which exact artifact.
    const hist = await ada.query(api.workspaces.history, { ref: ws.rid });
    const intro = hist.items.find((h: any) => h.op === "package.introduced");
    assert.equal(intro.after.artifactSha256, DIGEST);
    assert.equal(intro.actor.id, "ada");
  } finally {
    await t.close();
  }
});

test("configuration is checked against the package's contract; a stale revision is refused; binding records the package host's instance", async () => {
  const t = await createTestApp();
  try {
    const { ws, ada } = await setup(t);
    assert.match((await refusal(ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: {} }))).message, /title is required/);
    assert.match((await refusal(ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: "{}" }))).message, /appboundry\.app\/1/);
    const pi = await ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "Checks" } });
    const c2 = await ada.mutation(api.packages.configure, { ref: ws.rid, rid: pi.rid, revision: 1, config: { title: "Checks", maxItems: 3 } });
    assert.equal(c2.revision, 2);
    const stale = await refusal(ada.mutation(api.packages.configure, { ref: ws.rid, rid: pi.rid, revision: 1, config: { title: "Other" } }));
    assert.deepEqual([stale.code, stale.details.reason], ["CONFLICT", "stale_revision"]);
    assert.match((await refusal(ada.mutation(api.packages.configure, { ref: ws.rid, rid: pi.rid, revision: 2, config: { title: "x", maxItems: 9999 } }))).message, /at most 500/);
    assert.match((await refusal(ada.mutation(api.packages.bind, { ref: ws.rid, rid: pi.rid, revision: 2, endpoint: "ftp://x", instanceRef: "a" }))).message, /http\(s\) URL/);
    assert.match((await refusal(ada.mutation(api.packages.bind, { ref: ws.rid, rid: pi.rid, revision: 2, endpoint: "https://u:p@host/appport", instanceRef: "a" }))).message, /without credentials/);
    const bound = await ada.mutation(api.packages.bind, { ref: ws.rid, rid: pi.rid, revision: 2, endpoint: "http://127.0.0.1:3100/appport", instanceRef: "mxgyt8hl6104bfb8abb8" });
    assert.deepEqual([bound.binding?.endpoint, bound.binding?.instanceRef, bound.revision], ["http://127.0.0.1:3100/appport", "mxgyt8hl6104bfb8abb8", 3]);
  } finally {
    await t.close();
  }
});

test("the canvas object is a projection: removing it leaves the instance; the instance is removed only when nothing shows it, and only from this workspace", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas, ada } = await setup(t);
    const pi = await ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "Checks" }, canvas: canvas.rid });
    const objectRid = pi.shownOn[0]!.object;
    // A second canvas object may show the same instance; an object cannot show another workspace's instance.
    const second = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "app", x: 500, y: 0, content: { instance: pi.rid } });
    const other = await ada.mutation(api.workspaces.create, { name: "Other" });
    const otherCanvas = (await ada.query(api.canvases.list, { ref: other.rid })).items[0]!;
    assert.match((await refusal(ada.mutation(api.objects.create, { ref: other.rid, canvas: otherCanvas.rid, type: "app", x: 0, y: 0, content: { instance: pi.rid } }))).message, /No package instance/);
    assert.match((await refusal(ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "app", x: 0, y: 0, content: { instance: pi.rid, config: {} } }))).message, /belong to the instance/);
    const refused = await refusal(ada.mutation(api.packages.remove, { ref: ws.rid, rid: pi.rid }));
    assert.deepEqual([refused.code, refused.details.reason, refused.details.objects.length], ["FAILED_PRECONDITION", "instance_shown", 2]);
    await ada.mutation(api.objects.remove, { rid: objectRid, baseRevision: 1 });
    await ada.mutation(api.objects.remove, { rid: second.rid, baseRevision: second.revision });
    const still = await ada.query(api.packages.get, { ref: ws.rid, rid: pi.rid });
    assert.deepEqual([still.shownOn, still.config], [[], { title: "Checks" }]);
    assert.deepEqual(await ada.mutation(api.packages.remove, { ref: ws.rid, rid: pi.rid }), { removed: pi.rid });
    assert.equal((await ada.query(api.packages.list, { ref: ws.rid })).items.length, 0);
  } finally {
    await t.close();
  }
});

test("authorization: readers see instances, only writers introduce, configure or remove; strangers are refused and learn nothing", async () => {
  const t = await createTestApp();
  try {
    const { ws, ada } = await setup(t);
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "viewer" });
    const pi = await ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "Checks" } });
    const lin = t.as("lin");
    assert.equal((await lin.query(api.packages.list, { ref: ws.rid })).items.length, 1);
    assert.equal((await refusal(lin.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "x" } }))).code, "FORBIDDEN");
    assert.equal((await refusal(lin.mutation(api.packages.configure, { ref: ws.rid, rid: pi.rid, revision: 1, config: { title: "x" } }))).code, "FORBIDDEN");
    assert.equal((await refusal(lin.mutation(api.packages.remove, { ref: ws.rid, rid: pi.rid }))).code, "FORBIDDEN");
    const stranger = t.as({ id: "agent:stranger", type: "agent", roles: ["agent"] } as any);
    for (const p of [stranger.query(api.packages.list, { ref: ws.rid }), stranger.query(api.packages.get, { ref: ws.rid, rid: pi.rid })]) {
      const r = await refusal(p);
      assert.equal(r.code, "FORBIDDEN");
      assert.ok(!JSON.stringify(r).includes("Checks") && !JSON.stringify(r).includes("checklist"), "leaks nothing about the instance");
    }
  } finally {
    await t.close();
  }
});

test("export carries the reference and configuration, never the package; import elsewhere keeps the instance's identity", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas, ada } = await setup(t);
    const pi = await ada.mutation(api.packages.introduce, { ref: ws.rid, manifest: MANIFEST, config: { title: "Checks", maxItems: 4 }, canvas: canvas.rid });
    const doc: any = await ada.query(api.workspaces.exportWorkspace, { ref: ws.rid });
    assert.equal(doc.format, "collab-space.workspace/3");
    assert.equal(doc.packageInstances.length, 1);
    assert.deepEqual([doc.packageInstances[0].rid, doc.packageInstances[0].package.artifactSha256, doc.packageInstances[0].config], [pi.rid, DIGEST, { title: "Checks", maxItems: 4 }]);
    assert.ok(doc.notIncluded.some((x: string) => /package artifacts and package state/.test(x)));
    assert.ok(!JSON.stringify(doc).includes("appboundry.program"), "no module in the export");
    const t2 = await createTestApp();
    try {
      await t2.as("lin").mutation(api.workspaces.importWorkspace, { document: doc });
      const back = await t2.as("lin").query(api.packages.get, { ref: ws.rid, rid: pi.rid });
      assert.deepEqual([back.package.artifactSha256, back.config, back.shownOn.length], [DIGEST, { title: "Checks", maxItems: 4 }, 1]);
    } finally {
      await t2.close();
    }
  } finally {
    await t.close();
  }
});
