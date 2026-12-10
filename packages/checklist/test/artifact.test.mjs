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
  assert.deepEqual([m.application.id, m.application.version], ["checklist", "1.1.0"]);
  // It needs two capabilities by AppPort name and version, never a provider, an endpoint or a credential.
  assert.deepEqual(m.requires.map((r) => `${r.name}@${r.versions}`), ["decision.get@1", "decision.consumer.record@1"]);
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

/** A stand-in for the operator's provider of decision.get@1 and decision.consumer.record@1 (no network). */
function provider(decisions) {
  const recorded = [];
  return {
    recorded,
    capabilities: {
      list: () => ["decision.get", "decision.consumer.record"].map((name) => ({ name, versions: "1", optional: false, status: "granted", provider: { applicationId: "decisions-provider", reachable: true } })),
      invoke: ({ name, input }) => {
        const d = decisions.get(input.rid);
        if (d === "down") return { outcome: "unknown", reason: "no answer", outboundId: "o", attempt: 1 };
        if (!d) return { outcome: "failed", error: { code: "FORBIDDEN", message: "no access" }, outboundId: "o", attempt: 1 };
        if (name === "decision.consumer.record") { recorded.push(input); return { outcome: "succeeded", value: { ok: true }, outboundId: "o", attempt: 1 }; }
        return { outcome: "succeeded", value: d, outboundId: "o", attempt: 1 };
      },
    },
  };
}

test("an item rests on a decision only while it is accepted, and a cached reading is never taken as current", async () => {
  const decisions = new Map([["dc_1", { rid: "dc_1", workspaceRid: "ws_1", title: "Ship on Friday", status: "accepted", revision: 2 }], ["dc_2", { rid: "dc_2", workspaceRid: "ws_1", title: "Maybe", status: "proposed", revision: 1 }]]);
  const p = provider(decisions);
  const t = await createArtifactTestApp(ARTIFACT, { capabilities: p.capabilities });
  try {
    const ada = t.as("ada");
    const { instance } = await ada.mutation(fn("createInstance"), { title: "Launch" });
    await assert.rejects(ada.mutation(fn("addItem"), { instance, text: "Too early", basis: { decision: "dc_2" } }), /proposed, not accepted/);
    await assert.rejects(ada.mutation(fn("addItem"), { instance, text: "Hidden", basis: { decision: "dc_9" } }), /FORBIDDEN/);
    const out = await ada.mutation(fn("addItem"), { instance, text: "Email design partners", basis: { decision: "dc_1" } });
    const item = out.items[0];
    assert.deepEqual([item.basis.provider, item.basis.decision, item.basis.revision, item.basis.standing, item.basis.reported, item.createdBy], ["decisions-provider", "dc_1", 2, "current", true, "ada"]);
    assert.deepEqual(p.recorded[0], { rid: "dc_1", application: { id: "checklist", version: "1.1.0" }, resource: { type: "checklist.item", id: item.id, label: "Email design partners" }, observedRevision: 2, processing: "open" });
    // The provider supersedes it: the package learns only by reading again, and never changes the decision.
    decisions.set("dc_1", { ...decisions.get("dc_1"), status: "superseded", revision: 3 });
    const checked = await ada.mutation(fn("checkBasis"), { instance, item: item.id });
    assert.deepEqual([checked.basis.standing, checked.basis.revision, checked.text, checked.done], ["historical", 3, "Email design partners", false]);
    // Unreachable: recorded as unavailable, keeping the last reading's revision.
    decisions.set("dc_1", "down");
    const down = await ada.mutation(fn("checkBasis"), { instance, item: item.id });
    assert.deepEqual([down.basis.standing, down.basis.revision, down.basis.error.code], ["unavailable", 3, "OUTCOME_UNKNOWN"]);
    // Every read and report went through the host's capability calls; none were made for other names.
    assert.ok(t.host.capabilityCalls.every((c) => ["decision.get", "decision.consumer.record"].includes(c.name)));
  } finally {
    await t.close?.();
  }
});
