// The package on its own: its built artifact (appboundry.app/1) runs in FeltKit's artifact reference host,
// with no Collab Space anywhere. Build first: npm run build:artifact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createArtifactTestApp } from "@feltdb/feltkit/testing";

/** Functions by their name in the manifest (module app.ts). */
const fn = (name) => ({ name: `app:${name}` });
const ARTIFACT = new URL("../checklist.app", import.meta.url).pathname;

test("the artifact declares its identity, version, capabilities, permissions and the state it owns", () => {
  const text = readFileSync(`${ARTIFACT}/manifest.json`, "utf8");
  const m = JSON.parse(text);
  assert.equal(m.format, "appboundry.app/1");
  assert.deepEqual([m.application.id, m.application.version], ["checklist", "1.0.0"]);
  assert.deepEqual(m.collections.map((c) => c.name).sort(), ["checklists", "items"]);
  assert.deepEqual(m.permissions.network, "none");
  const create = m.functions.find((f) => f.capability?.name === "checklist.instance.create");
  assert.deepEqual(Object.keys(create.args.properties).sort(), ["maxItems", "title"]);
  assert.deepEqual(create.args.required, ["title"]);
  // The module the manifest names is the module in the artifact.
  assert.equal(createHash("sha256").update(readFileSync(`${ARTIFACT}/module.wasm`)).digest("hex"), m.module.sha256);
  assert.ok(!text.includes("collab-space") && !text.includes("workspace"), "the package knows nothing of Collab Space");
});

test("an instance is created, used and owned by the package's own host", async () => {
  const t = await createArtifactTestApp(ARTIFACT);
  try {
    const ada = t.as("ada");
    const { instance } = await ada.mutation(fn("createInstance"), { title: "Launch checks", maxItems: 2 });
    await ada.mutation(fn("addItem"), { instance, text: "Pricing page" });
    const after = await ada.mutation(fn("addItem"), { instance, text: "Status page" });
    assert.deepEqual(after.items.map((i) => i.text), ["Pricing page", "Status page"]);
    await assert.rejects(ada.mutation(fn("addItem"), { instance, text: "Third" }), /at most 2 items/);
    const done = await t.as("lin").mutation(fn("setDone"), { instance, item: after.items[0].id, done: true });
    assert.equal(done.items[0].done, true);
    await assert.rejects(ada.mutation(fn("createInstance"), {}), /title/);
  } finally {
    await t.close?.();
  }
});
