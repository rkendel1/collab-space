/**
 * Slice 4, unit level: the Collab Space side of cross-product promotion against real FeltDB storage and real
 * authorization. Nothing here talks to another product: Meetings and the checklist on AppBoundry are exercised only
 * by tests/e2e/crossproduct.e2e.mjs. Where a test needs a promoted decision's origin it builds one with the same
 * pure builder the promotion action uses (meetingsReference) and brings it in through workspace import; that proves
 * the stored shape and its round trip, not that Meetings was read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { consumerStanding, decisionStanding, meetingsDecisionState, meetingsReference, observedDigest, sameResource, sourceCheckOf, standingForError } from "../shared/crossproduct.js";
import { EXPORT_FORMAT } from "../shared/model.js";

const scout = { id: "agent:scout", type: "agent" as const, roles: ["agent"] };
const checklist = { id: "app:checklist", type: "agent" as const, roles: ["agent"] };
const sam = { id: "sam", type: "user" as const, roles: ["member"] };

async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string; details: any }> {
  try {
    await p;
  } catch (e: any) {
    return { code: e.code, message: e.message, details: e.details };
  }
  throw new Error("expected the call to be refused");
}

const meetingsDecision = { id: "dec_1", text: "Ship the beta on Friday", status: "proposed", source: "agent", madeById: "notetaker", madeByName: "Notetaker", createdAt: 1_000 };
const manifest = { application: { id: "meetings", version: "0.1.0" } };

test("reference contract: identity, observed revision, standings (pure)", () => {
  const ref = meetingsReference(manifest, "abc-defg-hij", meetingsDecision, "collab-space");
  assert.deepEqual([ref.application, ref.resource.type, ref.resource.id, ref.resource.within], [manifest.application, "meetings.decision", "dec_1", "abc-defg-hij"]);
  assert.equal(ref.revision.native, null, "Meetings publishes no native revision; Collab Space never invents one");
  assert.match(ref.revision.observed, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(ref.owner, { id: "notetaker", name: "Notetaker", kind: "agent" });
  assert.equal(ref.access.readAs, "collab-space");
  assert.ok(sameResource(ref, meetingsReference(manifest, "abc-defg-hij", { ...meetingsDecision, status: "decided" }, "someone-else")), "identity is application + type + id, not the reading");

  // The digest covers only what the source says about the decision, in a canonical order.
  assert.equal(observedDigest(meetingsDecisionState(meetingsDecision)), observedDigest(meetingsDecisionState({ ...meetingsDecision, unrelated: "x" })));
  assert.notEqual(observedDigest(meetingsDecisionState(meetingsDecision)), observedDigest(meetingsDecisionState({ ...meetingsDecision, status: "decided" })));

  // Every source standing, including "retired", which the real Meetings cannot produce (it never removes a decision).
  const promoted = ref.revision.observed;
  assert.deepEqual(sourceCheckOf({ failure: null, decision: meetingsDecision }, promoted).standing, "current");
  const changed = sourceCheckOf({ failure: null, decision: { ...meetingsDecision, status: "decided", decidedById: "ada" } }, promoted);
  assert.deepEqual([changed.standing, changed.sourceStatus], ["changed", "decided"]);
  assert.deepEqual(sourceCheckOf({ failure: null, decision: undefined }, promoted), { standing: "retired" });
  assert.deepEqual(sourceCheckOf({ failure: { code: "FORBIDDEN", message: "no" } }, promoted), { standing: "inaccessible", error: { code: "FORBIDDEN", message: "no" } });
  assert.equal(sourceCheckOf({ failure: { code: "UNAVAILABLE", message: "ECONNREFUSED" } }, promoted).standing, "unavailable");
  for (const code of ["NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED", "UNAUTHENTICATED"]) assert.equal(standingForError(code), "inaccessible");
  for (const code of ["UNAVAILABLE", "TIMEOUT", undefined]) assert.equal(standingForError(code), "unavailable");

  assert.deepEqual(["proposed", "accepted", "superseded", "rejected"].map(decisionStanding), ["proposed", "current", "historical", "rejected"]);
  assert.deepEqual(consumerStanding(2, { status: "superseded", revision: 3 }), { standing: "historical", revisionChanged: true });
});

test("only a person accepts, rejects or supersedes; agents and application principals propose", async () => {
  const t = await createTestApp();
  try {
    const ada = t.as("ada");
    const ws = await ada.mutation(api.workspaces.create, { name: "Promotion authority" });
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: scout.id, role: "editor" });
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "viewer" });
    const d = await t.as(scout).mutation(api.decisions.propose, { ref: ws.rid, title: "Ship the beta on Friday" });
    for (const op of [api.decisions.accept, api.decisions.reject]) {
      const r = await refusal(t.as(scout).mutation(op, { rid: d.rid, baseRevision: 1 }));
      assert.deepEqual([r.code, r.details.reason], ["FORBIDDEN", "person_required"]);
    }
    assert.equal((await refusal(t.as("lin").mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 }))).code, "FORBIDDEN", "a viewer has no acceptance authority");
    const accepted = await ada.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 });
    assert.deepEqual([accepted.status, accepted.standing, accepted.decidedBy!.id], ["accepted", "current", "ada"]);
    const d2 = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Ship the beta on Monday" });
    await ada.mutation(api.decisions.accept, { rid: d2.rid, baseRevision: 1 });
    const bySupersede = await refusal(t.as(scout).mutation(api.decisions.supersede, { rid: d.rid, baseRevision: 2, by: d2.rid }));
    assert.equal(bySupersede.details.reason, "person_required");
  } finally {
    await t.close();
  }
});

test("consumers: recorded per principal and resource, never more than read access, stale once the decision moves", async () => {
  const t = await createTestApp();
  try {
    const ada = t.as("ada");
    const ws = await ada.mutation(api.workspaces.create, { name: "Consumers" });
    const other = await t.as(sam).mutation(api.workspaces.create, { name: "Elsewhere" });
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: checklist.id, role: "viewer" });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Freeze the public API" });
    await ada.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 });
    const stated = { application: { id: "checklist", version: "1.1.0" }, resource: { type: "checklist.item", id: "it_1", label: "Email the partners" } };

    const first = await t.as(checklist).mutation(api.promotions.recordConsumer, { rid: d.rid, ...stated, observedRevision: 2 });
    assert.deepEqual([first.consumer.principal.id, first.consumer.observedRevision, first.consumer.reports, first.decision.standing], [checklist.id, 2, 1, "current"]);
    const again = await t.as(checklist).mutation(api.promotions.recordConsumer, { rid: d.rid, ...stated, observedRevision: 2, processing: "done" });
    assert.deepEqual([again.consumer.reports, again.consumer.processing], [2, "done"], "one record per principal and resource, updated in place");
    assert.equal((await refusal(t.as(checklist).mutation(api.promotions.recordConsumer, { rid: d.rid, ...stated, observedRevision: 9 }))).code, "INVALID_ARGUMENT", "cannot claim a revision that does not exist");

    // A reference is not a grant: without access to the workspace, nothing is recorded, here or elsewhere.
    const dOther = await t.as(sam).mutation(api.decisions.propose, { ref: other.rid, title: "Elsewhere" });
    assert.equal((await refusal(t.as(checklist).mutation(api.promotions.recordConsumer, { rid: dOther.rid, ...stated, observedRevision: 1 }))).code, "FORBIDDEN");
    // Recording consumption changes nothing about the decision.
    assert.equal((await ada.query(api.decisions.get, { rid: d.rid })).revision, 2);

    let listed = await ada.query(api.promotions.consumers, { rid: d.rid });
    assert.deepEqual(listed.map((c) => [c.application.id, c.resource.id, c.stale]), [["checklist", "it_1", false]]);
    const d2 = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Freeze it on Friday" });
    await ada.mutation(api.decisions.accept, { rid: d2.rid, baseRevision: 1 });
    await ada.mutation(api.decisions.supersede, { rid: d.rid, baseRevision: 2, by: d2.rid });
    listed = await ada.query(api.promotions.consumers, { rid: d.rid });
    assert.equal(listed[0]!.stale, true, "the consumer read revision 2 / accepted; the decision is now revision 3 / superseded");

    const trail = await ada.query(api.sessions.history, { rid: d.rid });
    assert.ok((trail.items ?? trail).some((h: any) => h.op === "decision.consumer.recorded" && h.actor.id === checklist.id), "the application principal is the recorded actor");
  } finally {
    await t.close();
  }
});

test(`export ${EXPORT_FORMAT} carries a promoted decision's origin and its consumers, and import keeps both`, async () => {
  const a = await createTestApp();
  const b = await createTestApp();
  try {
    const ada = a.as("ada");
    const ws = await ada.mutation(api.workspaces.create, { name: "Portable" });
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: checklist.id, role: "viewer" });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Ship the beta on Friday" });
    await ada.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 });
    await a.as(checklist).mutation(api.promotions.recordConsumer, { rid: d.rid, application: { id: "checklist", version: "1.1.0" }, resource: { type: "checklist.item", id: "it_1" }, observedRevision: 2 });
    const doc: any = await ada.query(api.workspaces.exportWorkspace, { ref: ws.rid });
    assert.equal(doc.format, EXPORT_FORMAT);
    assert.equal(doc.decisionConsumers.length, 1);

    // Give the decision an origin as promotion records it (built by the same pure function), then move the workspace.
    const reference = meetingsReference(manifest, "abc-defg-hij", meetingsDecision, "collab-space");
    const origin = { source: "meetings", reference, sourceStatus: "proposed", evidence: [], promotedBy: { id: "ada", type: "user" }, promotedAt: 2_000, readAs: { principalId: "collab-space", decisionId: "az_1" } };
    doc.decisions.find((x: any) => x.rid === d.rid).origin = origin;
    const imported = await b.as("lin").mutation(api.workspaces.importWorkspace, { document: JSON.parse(JSON.stringify(doc)) });
    assert.equal(imported.rid, ws.rid);
    const there = await b.as("lin").query(api.decisions.get, { rid: d.rid });
    assert.deepEqual([there.origin!.reference.application.id, there.origin!.reference.resource.id, there.origin!.reference.revision.observed], ["meetings", "dec_1", reference.revision.observed]);
    const consumers = await b.as("lin").query(api.promotions.consumers, { rid: d.rid });
    assert.deepEqual(consumers.map((c) => [c.principal.id, c.resource.id, c.observedRevision]), [[checklist.id, "it_1", 2]]);

    // An origin that does not match the contract is refused, not stored.
    const bad = JSON.parse(JSON.stringify(doc));
    bad.workspace.rid = bad.identity.rid = "ws_AAAAAAAAAAAAAAAAAAAAAA";
    bad.decisions[0].origin = { source: "meetings", reference: { application: "meetings" } };
    assert.ok((await refusal(b.as(sam).mutation(api.workspaces.importWorkspace, { document: bad }))).code);
  } finally {
    await a.close();
    await b.close();
  }
});
