/**
 * Continuity (Slice 3): sessions, decisions, commitments, evidence, and the views built from them, against
 * real FeltDB storage and real authorization. Nothing mocked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";

const scout = { id: "agent:scout", type: "agent" as const, roles: ["agent"] };
const stranger = { id: "agent:stranger", type: "agent" as const, roles: ["agent"] };
type T = Awaited<ReturnType<typeof createTestApp>>;

async function setup(t: T) {
  const ada = t.as("ada");
  const ws = await ada.mutation(api.workspaces.create, { name: "Continuity" });
  const canvas = (await ada.query(api.canvases.list, { ref: ws.rid })).items[0]!;
  await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "editor" });
  const note = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "Customers asked for exports twice." } });
  return { ws, canvas, note };
}

async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string; details: any }> {
  try {
    await p;
  } catch (e: any) {
    return { code: e.code, message: e.message, details: e.details };
  }
  throw new Error("expected the call to be refused");
}

test("sessions: planned → active → completed, with canvases, participants who hold access, and attributed history", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await setup(t);
    const ada = t.as("ada");
    const s1 = await ada.mutation(api.sessions.create, { ref: ws.rid, title: "Q1 planning", description: "Scope the launch", scheduledStart: 1_000, scheduledEnd: 2_000, canvases: [canvas.rid], participants: ["lin"] });
    assert.match(s1.rid, /^se_[A-Za-z0-9_-]{22}$/);
    assert.equal(s1.id, `urn:collab-space:session:${s1.rid}`);
    assert.equal(s1.status, "planned");
    assert.deepEqual(s1.participants.map((p) => p.id), ["ada", "lin"], "the creator is a participant");
    assert.deepEqual(s1.canvasRids, [canvas.rid]);

    const nobody = await refusal(ada.mutation(api.sessions.create, { ref: ws.rid, title: "x", participants: ["mallory"] }));
    assert.equal(nobody.code, "INVALID_ARGUMENT");
    assert.equal(nobody.details.reason, "not_a_participant", "people who do not hold access are never named");
    assert.equal((await refusal(ada.mutation(api.sessions.create, { ref: ws.rid, title: "x", scheduledStart: 5, scheduledEnd: 1 }))).code, "INVALID_ARGUMENT");

    assert.equal((await refusal(ada.mutation(api.sessions.complete, { rid: s1.rid, baseRevision: 1 }))).code, "FAILED_PRECONDITION", "planned cannot jump to completed");
    const started = await t.as("lin").mutation(api.sessions.start, { rid: s1.rid, baseRevision: 1 });
    assert.equal(started.status, "active");
    assert.equal(started.startedBy!.id, "lin");
    const done = await ada.mutation(api.sessions.complete, { rid: s1.rid, baseRevision: 2 });
    assert.equal(done.status, "completed");
    assert.equal(done.endedBy!.id, "ada");
    assert.equal((await refusal(ada.mutation(api.sessions.start, { rid: s1.rid, baseRevision: 3 }))).code, "FAILED_PRECONDITION");

    const h = await ada.query(api.sessions.history, { rid: s1.rid });
    assert.deepEqual(h.items.map((c) => [c.op, c.actor.id, c.fromRevision ?? null, c.toRevision ?? null]), [["session.created", "ada", null, 1], ["session.started", "lin", 1, 2], ["session.completed", "ada", 2, 3]]);
    const listed = await ada.query(api.sessions.list, { ref: ws.rid, status: "completed" });
    assert.deepEqual(listed.items.map((x) => x.rid), [s1.rid]);
    // A workspace works without sessions: nothing else requires one.
    const free = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Work outside any session" });
    assert.equal(free.sessionRid, undefined);
  } finally {
    await t.close();
  }
});

test("decisions: proposed by anyone with write access, accepted only by an explicit call; reject; supersede keeps the old one readable", async () => {
  const t = await createTestApp();
  try {
    const { ws, note } = await setup(t);
    const ada = t.as("ada");
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: scout.id, role: "editor" });
    const session = await ada.mutation(api.sessions.create, { ref: ws.rid, title: "Review" });
    const d1 = await t.as(scout).mutation(api.decisions.propose, { ref: ws.rid, title: "Ship CSV export first", statement: "CSV before XLSX.", session: session.rid, owner: "lin", refs: [{ kind: "object", rid: note.rid, relation: "supports", note: "the customer ask" }] });
    assert.equal(d1.status, "proposed", "an agent's proposal is a proposal: never accepted by creation");
    assert.equal(d1.createdBy.id, scout.id);
    assert.equal(d1.createdBy.type, "agent");
    assert.equal(d1.owner!.id, "lin");
    assert.equal(d1.refs[0]!.revision, 1, "the evidence is pinned to the revision that was seen");
    assert.equal(d1.refs[0]!.addedBy.id, scout.id);

    const accepted = await ada.mutation(api.decisions.accept, { rid: d1.rid, baseRevision: 1, note: "Agreed in review" });
    assert.equal(accepted.status, "accepted");
    assert.equal(accepted.decidedBy!.id, "ada");
    assert.equal(accepted.decisionNote, "Agreed in review");
    const closed = await refusal(ada.mutation(api.decisions.update, { rid: d1.rid, baseRevision: 2, statement: "quietly changed" }));
    assert.equal(closed.code, "FAILED_PRECONDITION");
    assert.equal(closed.details.reason, "decision_closed", "an accepted statement is never edited in place");
    // Evidence can still be added to an accepted decision (attributed to whoever adds it).
    const more = await t.as("lin").mutation(api.decisions.update, { rid: d1.rid, baseRevision: 2, refs: [{ kind: "object", rid: note.rid, relation: "supports", note: "the customer ask" }, { kind: "session", rid: session.rid, relation: "source" }] });
    assert.equal(more.refs.length, 2);
    assert.equal(more.refs[0]!.addedBy.id, scout.id, "kept references keep their original attribution");
    assert.equal(more.refs[1]!.addedBy.id, "lin");

    const d2 = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Ship XLSX too" });
    const rejected = await t.as("lin").mutation(api.decisions.reject, { rid: d2.rid, baseRevision: 1, note: "Not this quarter" });
    assert.equal(rejected.status, "rejected");
    assert.equal((await refusal(ada.mutation(api.decisions.accept, { rid: d2.rid, baseRevision: 2 }))).code, "FAILED_PRECONDITION");

    const d3 = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Ship CSV and JSON export" });
    const notYet = await refusal(ada.mutation(api.decisions.supersede, { rid: d1.rid, baseRevision: 3, by: d3.rid }));
    assert.equal(notYet.details.reason, "superseding_not_accepted");
    await ada.mutation(api.decisions.accept, { rid: d3.rid, baseRevision: 1 });
    const sup = await ada.mutation(api.decisions.supersede, { rid: d1.rid, baseRevision: 3, by: d3.rid });
    assert.equal(sup.superseded.status, "superseded");
    assert.equal(sup.superseded.supersededBy, d3.rid);
    assert.equal(sup.by.supersedes, d1.rid);
    const old = await t.as("lin").query(api.decisions.get, { rid: d1.rid });
    assert.equal(old.statement, "CSV before XLSX.", "a superseded decision stays inspectable");
    assert.equal(old.refs[0]!.state, "current");
    const h = await ada.query(api.sessions.history, { rid: d1.rid });
    assert.deepEqual(h.items.map((c) => [c.op, c.actor.id]), [["decision.proposed", scout.id], ["decision.accepted", "ada"], ["decision.updated", "lin"], ["decision.superseded", "ada"]]);
    const s = await ada.query(api.sessions.get, { rid: session.rid });
    assert.deepEqual(s.decisions.map((d) => d.rid), [d1.rid]);
  } finally {
    await t.close();
  }
});

test("commitments: assignees must hold access; explicit reassignment and status changes, attributed, history kept; due dates validated", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await setup(t);
    const ada = t.as("ada");
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: scout.id, role: "editor" });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Ship CSV export" });
    const c = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Build CSV export", assignee: "lin", dueDate: "2027-01-15", refs: [{ kind: "decision", rid: d.rid, relation: "source" }] });
    assert.match(c.rid, /^cm_/);
    assert.deepEqual([c.status, c.assignee!.id, c.dueDate, c.refs[0]!.kind], ["open", "lin", "2027-01-15", "decision"]);
    assert.equal((c as any).assigneeId, undefined, "the index field is not published");

    assert.equal((await refusal(ada.mutation(api.commitments.create, { ref: ws.rid, title: "x", assignee: "someone in the meeting" }))).details.reason, "not_a_participant");
    assert.equal((await refusal(ada.mutation(api.commitments.create, { ref: ws.rid, title: "x", dueDate: "2027-02-30" }))).code, "INVALID_ARGUMENT");
    assert.equal((await refusal(ada.mutation(api.commitments.create, { ref: ws.rid, title: "x", refs: [{ kind: "object", rid: "ob_AAAAAAAAAAAAAAAAAAAAAA" }] }))).details.reason, "reference_not_found");

    const moved = await t.as("lin").mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 1, status: "in_progress" });
    assert.equal(moved.statusChangedBy.id, "lin");
    const blocked = await t.as("lin").mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 2, status: "blocked", note: "Waiting on API" });
    assert.equal(blocked.statusNote, "Waiting on API");
    const reassigned = await ada.mutation(api.commitments.assign, { rid: c.rid, baseRevision: 3, assignee: scout.id });
    assert.deepEqual(reassigned.assignee, { id: scout.id, type: "agent" });
    const doneByAgent = await t.as(scout).mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 4, status: "completed" });
    assert.equal(doneByAgent.statusChangedBy.type, "agent");
    assert.equal((await refusal(ada.mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 5, status: "blocked" }))).code, "FAILED_PRECONDITION", "a completed commitment only reopens");
    const reopened = await ada.mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 5, status: "open" });
    assert.equal(reopened.statusNote, undefined, "the previous note does not carry over");
    const unassigned = await ada.mutation(api.commitments.assign, { rid: c.rid, baseRevision: 6, assignee: null });
    assert.equal(unassigned.assignee, undefined);

    const h = await ada.query(api.sessions.history, { rid: c.rid });
    assert.deepEqual(h.items.map((x) => [x.op, x.actor.id]), [
      ["commitment.created", "ada"],
      ["commitment.status_changed", "lin"],
      ["commitment.status_changed", "lin"],
      ["commitment.assigned", "ada"],
      ["commitment.status_changed", scout.id],
      ["commitment.status_changed", "ada"],
      ["commitment.assigned", "ada"],
    ]);
    const assign = h.items[3]!;
    assert.deepEqual([(assign.before as any).assignee.id, (assign.after as any).assignee.id], ["lin", scout.id], "the previous assignee is kept in the history");
    const lister = await ada.query(api.commitments.list, { ref: ws.rid, outstanding: true });
    assert.deepEqual(lister.items.map((x) => x.rid), [c.rid]);
  } finally {
    await t.close();
  }
});

test("evidence: a deleted or changed source does not erase provenance; references are pointers, not copies", async () => {
  const t = await createTestApp();
  try {
    const { ws, note, canvas } = await setup(t);
    const ada = t.as("ada");
    const other = await ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "card", x: 5, y: 5, content: { title: "Draft spec" } });
    const hist = await ada.query(api.workspaces.history, { ref: ws.rid });
    const createdNote = hist.items.find((c) => c.op === "object.created" && c.resource.rid === note.rid)!;
    const d = await ada.mutation(api.decisions.propose, {
      ref: ws.rid,
      title: "Export is the priority",
      refs: [
        { kind: "object", rid: note.rid },
        { kind: "object", rid: other.rid, relation: "related" },
        { kind: "change", rid: note.rid, seq: createdNote.seq, relation: "source" },
      ],
    });
    assert.equal(JSON.stringify(d.refs).includes("Customers asked"), false, "no copy of the content");
    await ada.mutation(api.objects.update, { rid: other.rid, content: { title: "Spec v2" }, baseRevision: 1 });
    await ada.mutation(api.objects.remove, { rid: note.rid, baseRevision: 1 });
    const read = await ada.query(api.decisions.get, { rid: d.rid });
    assert.deepEqual(read.refs.map((r) => [r.kind, r.state]), [["object", "deleted"], ["object", "changed"], ["change", "current"]]);
    assert.equal(read.refs[0]!.deletedBy!.id, "ada");
    assert.equal(read.refs[1]!.currentRevision, 2);
    // The deleted object's history is still readable, at the revision the decision cited.
    const oh = await ada.query(api.objects.history, { rid: note.rid });
    assert.equal((oh.items[0]!.after as any).content.text, "Customers asked for exports twice.");
    // A reference to something already gone cannot be added, but an existing one is kept on update.
    assert.equal((await refusal(ada.mutation(api.commitments.create, { ref: ws.rid, title: "x", refs: [{ kind: "object", rid: note.rid }] }))).details.reason, "reference_not_found");
    const kept = await ada.mutation(api.decisions.update, { rid: d.rid, baseRevision: 1, refs: read.refs.map((r) => ({ kind: r.kind, rid: r.rid, seq: r.seq, relation: r.relation })) });
    assert.equal(kept.refs.length, 3);
    // References to another workspace's records are refused.
    const ws2 = await ada.mutation(api.workspaces.create, { name: "Other" });
    const foreign = await ada.mutation(api.decisions.propose, { ref: ws2.rid, title: "Elsewhere" });
    assert.equal((await refusal(ada.mutation(api.decisions.propose, { ref: ws.rid, title: "x", refs: [{ kind: "decision", rid: foreign.rid }] }))).details.reason, "reference_not_found");
  } finally {
    await t.close();
  }
});

test("authorization: no grant, no sessions, decisions or commitments; a URL confers nothing; viewers read but cannot write; revocation applies at once", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await setup(t);
    const ada = t.as("ada");
    const s1 = await ada.mutation(api.sessions.create, { ref: ws.rid, title: "Private planning" });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Secret" });
    const c = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Hidden", assignee: "lin" });
    const out = t.as(stranger);
    for (const [name, p] of [
      ["sessions.list", out.query(api.sessions.list, { ref: ws.rid })],
      ["sessions.get", out.query(api.sessions.get, { rid: s1.rid })],
      ["decisions.list", out.query(api.decisions.list, { ref: ws.rid })],
      ["decisions.get", out.query(api.decisions.get, { rid: d.rid })],
      ["commitments.get", out.query(api.commitments.get, { rid: c.rid })],
      ["continuity.view", out.query(api.continuity.view, { ref: ws.rid })],
      ["continuity.mine", out.query(api.continuity.mine, { ref: ws.rid })],
      ["history", out.query(api.sessions.history, { rid: d.rid })],
      ["propose", out.mutation(api.decisions.propose, { ref: ws.rid, title: "x" })],
      ["accept", out.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 })],
      ["status", out.mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 1, status: "completed" })],
    ] as const) {
      const r = await refusal(p as Promise<unknown>);
      assert.equal(r.code, "FORBIDDEN", name);
      assert.equal(JSON.stringify(r).includes("Secret"), false, `${name} leaks nothing`);
    }
    assert.equal((await refusal(t.query(api.continuity.view, { ref: ws.rid }))).code, "UNAUTHORIZED", "anonymous");
    assert.deepEqual((await t.as(stranger).query(api.continuity.assignedToMe, {})).items, []);

    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: stranger.id, role: "viewer" });
    const seen = await out.query(api.continuity.view, { ref: ws.rid });
    assert.equal(seen.decisions.proposed.items[0]!.title, "Secret");
    assert.equal((await refusal(out.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 }))).code, "FORBIDDEN", "a viewer cannot decide");
    assert.equal((await refusal(out.query(api.continuity.assignees, { ref: ws.rid }))).code, "FORBIDDEN");

    const grants = await ada.query(api.sharing.list, { ref: ws.rid });
    const g = grants.grants.find((x: any) => x.principalId === stranger.id)!;
    await ada.mutation(api.sharing.revoke, { ref: ws.rid, grantId: g.grantId });
    assert.equal((await refusal(out.query(api.continuity.view, { ref: ws.rid }))).code, "FORBIDDEN", "revocation applies to the next call");

    // Lin's assigned commitment shows across workspaces until Lin's access ends.
    assert.deepEqual((await t.as("lin").query(api.continuity.assignedToMe, {})).items.map((x) => x.commitment.rid), [c.rid]);
    const lin = grants.grants.find((x: any) => x.principalId === "lin")!;
    await ada.mutation(api.sharing.revoke, { ref: ws.rid, grantId: lin.grantId });
    assert.deepEqual((await t.as("lin").query(api.continuity.assignedToMe, {})).items, [], "nothing from a workspace you can no longer read");
  } finally {
    await t.close();
  }
});

test("concurrency: stale decision and commitment updates are refused with the current record; simultaneous changes never overwrite", async () => {
  const t = await createTestApp();
  try {
    const { ws } = await setup(t);
    const ada = t.as("ada");
    const lin = t.as("lin");
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Draft" });
    await ada.mutation(api.decisions.update, { rid: d.rid, baseRevision: 1, statement: "Ada's wording" });
    const stale = await refusal(lin.mutation(api.decisions.update, { rid: d.rid, baseRevision: 1, statement: "Lin's wording" }));
    assert.equal(stale.code, "CONFLICT");
    assert.equal(stale.details.reason, "stale_revision");
    assert.equal(stale.details.current.statement, "Ada's wording");
    assert.equal(stale.details.lastChangedBy.id, "ada");
    assert.equal((await refusal(lin.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 }))).details.reason, "stale_revision", "accepting what you have not seen is refused");

    const c = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Race", assignee: "ada" });
    // Two people act on revision 1 at the same moment: one commits, the other is refused; nothing is overwritten.
    const results = await Promise.allSettled([ada.mutation(api.commitments.setStatus, { rid: c.rid, baseRevision: 1, status: "completed" }), lin.mutation(api.commitments.assign, { rid: c.rid, baseRevision: 1, assignee: "lin" })]);
    const ok = results.filter((r) => r.status === "fulfilled");
    assert.equal(ok.length, 1, JSON.stringify(results.map((r) => r.status)));
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.equal(failed.reason.code, "CONFLICT");
    const final = await ada.query(api.commitments.get, { rid: c.rid });
    assert.equal(final.revision, 2);
    const h = await ada.query(api.sessions.history, { rid: c.rid });
    assert.equal(h.items.length, 2, "history has exactly the committed change");
    assert.equal(h.items[1]!.toRevision, 2);
  } finally {
    await t.close();
  }
});

test("continuity: a new agent discovers, requests access, is granted, reads where things stand, catches up from a checkpoint, contributes; people see it", async () => {
  const t = await createTestApp();
  try {
    const { ws, note } = await setup(t);
    const ada = t.as("ada");
    const session = await ada.mutation(api.sessions.create, { ref: ws.rid, title: "Workshop" });
    await ada.mutation(api.sessions.start, { rid: session.rid, baseRevision: 1 });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "CSV first", session: session.rid, refs: [{ kind: "object", rid: note.rid }] });
    await ada.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 });
    const open = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Write the CSV spec", assignee: "lin", session: session.rid, dueDate: "2020-01-01" });
    await ada.mutation(api.sessions.complete, { rid: session.rid, baseRevision: 2 });

    // Days later, an agent that has never seen the workspace.
    const agent = t.as(scout);
    const described = await agent.query(api.workspaces.describe, { ref: ws.rid });
    assert.equal(described.status, "access_required");
    assert.equal((await refusal(agent.query(api.continuity.view, { ref: ws.rid }))).code, "FORBIDDEN");
    const caps = await agent.query(api.workspaces.capabilities, { ref: ws.rid });
    assert.equal(caps.operations.find((o) => o.name === "continuity.get")!.allowed, false);
    await agent.mutation(api.sharing.requestAccess, { ref: ws.rid, role: "editor", message: "I can help with the export work." });
    const req = (await ada.query(api.sharing.list, { ref: ws.rid })).requests[0]!;
    await ada.mutation(api.sharing.decide, { ref: ws.rid, requestId: req.requestId, approve: true });

    const v = await agent.query(api.continuity.view, { ref: ws.rid });
    assert.equal(v.workspace.level, "write");
    assert.deepEqual(v.sessions.completed.items.map((x) => x.rid), [session.rid]);
    assert.deepEqual(v.decisions.accepted.items.map((x) => [x.rid, x.status, x.decidedBy!.id]), [[d.rid, "accepted", "ada"]]);
    assert.deepEqual(v.commitments.outstanding.items.map((x) => [x.rid, x.assignee!.id, x.dueDate]), [[open.rid, "lin", "2020-01-01"]]);
    assert.equal(v.decisions.accepted.items[0]!.refs[0]!.rid, note.rid, "the evidence is reachable from the view");
    assert.equal(v.changes, null);
    const checkpoint = v.checkpoint.seq;
    assert.ok(checkpoint > 0);
    await agent.mutation(api.continuity.checkpoint, { ref: ws.rid });

    // Meanwhile, people keep working.
    await t.as("lin").mutation(api.commitments.setStatus, { rid: open.rid, baseRevision: 1, status: "in_progress" });
    const later = await agent.query(api.continuity.view, { ref: ws.rid, since: checkpoint });
    assert.deepEqual(later.changes!.items.map((c) => [c.op, c.actor.id]), [["commitment.status_changed", "lin"]]);
    const mine = await agent.query(api.continuity.mine, { ref: ws.rid });
    assert.equal(mine.checkpoint!.seq, checkpoint);
    assert.deepEqual(mine.changesSince.items.map((c) => c.op), ["commitment.status_changed"]);

    // The agent contributes under its own identity and the same rules.
    const proposal = await agent.mutation(api.decisions.propose, { ref: ws.rid, title: "Add JSON export later", refs: [{ kind: "decision", rid: d.rid, relation: "related" }] });
    const task = await agent.mutation(api.commitments.create, { ref: ws.rid, title: "Draft JSON schema", assignee: scout.id, refs: [{ kind: "decision", rid: proposal.rid, relation: "source" }] });
    assert.equal((await refusal(agent.mutation(api.commitments.setStatus, { rid: open.rid, baseRevision: 1, status: "completed" }))).details.reason, "stale_revision", "no bypass of the revision rule");

    // People see the contribution, attributed and still only proposed.
    const forAda = await ada.query(api.continuity.view, { ref: ws.rid });
    assert.deepEqual(forAda.decisions.proposed.items.map((x) => [x.rid, x.createdBy.id, x.createdBy.type]), [[proposal.rid, scout.id, "agent"]]);
    assert.ok(forAda.commitments.outstanding.items.some((x) => x.rid === task.rid && x.assignee!.type === "agent"));

    // Lin's own view: the commitment assigned (and overdue), the session attended? (Lin was not a participant.)
    const linView = await t.as("lin").query(api.continuity.mine, { ref: ws.rid });
    assert.deepEqual(linView.assignedToMe.map((x) => x.rid), [open.rid]);
    assert.deepEqual(linView.overdue, [open.rid]);
    assert.equal(linView.checkpoint, null);
    const adaView = await ada.query(api.continuity.mine, { ref: ws.rid });
    assert.deepEqual(adaView.sessions.map((x) => x.rid), [session.rid]);
    assert.ok(adaView.decisions.some((x) => x.rid === d.rid));
    assert.deepEqual(adaView.createdByMe.map((x) => x.rid), [open.rid]);
  } finally {
    await t.close();
  }
});

test("persistence: continuity records survive a restart; export (format 3) and import keep ids, statuses, revisions, references and history; format 1 still imports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "collab-continuity-"));
  const storage = { kind: "local", path: join(dir, "state") } as any;
  let doc: any;
  let ids: { ws: string; s: string; d: string; c: string; note: string };
  const first = await createTestApp({ storage });
  try {
    const { ws, note } = await setup(first);
    const ada = first.as("ada");
    const s1 = await ada.mutation(api.sessions.create, { ref: ws.rid, title: "Kickoff", participants: ["lin"] });
    const d = await ada.mutation(api.decisions.propose, { ref: ws.rid, title: "Go", session: s1.rid, refs: [{ kind: "object", rid: note.rid }] });
    await ada.mutation(api.decisions.accept, { rid: d.rid, baseRevision: 1 });
    const c = await ada.mutation(api.commitments.create, { ref: ws.rid, title: "Prepare", assignee: "lin", refs: [{ kind: "decision", rid: d.rid }] });
    ids = { ws: ws.rid, s: s1.rid, d: d.rid, c: c.rid, note: note.rid };
  } finally {
    await first.close();
  }
  const second = await createTestApp({ storage });
  try {
    const ada = second.as("ada");
    const d = await ada.query(api.decisions.get, { rid: ids.d });
    assert.deepEqual([d.status, d.revision, d.sessionRid, d.refs[0]!.rid], ["accepted", 2, ids.s, ids.note]);
    await assert.rejects(ada.mutation(api.commitments.setStatus, { rid: ids.c, baseRevision: 2, status: "completed" }), { code: "INVALID_ARGUMENT" }, "revision rules survive the restart: revision 2 does not exist yet");
    doc = await ada.query(api.workspaces.exportWorkspace, { ref: ids.ws });
    assert.equal(doc.format, "collab-space.workspace/3");
    assert.deepEqual([doc.sessions.length, doc.decisions.length, doc.commitments.length], [1, 1, 1]);
  } finally {
    await second.close();
  }
  const elsewhere = await createTestApp();
  try {
    const lin = elsewhere.as("lin");
    await lin.mutation(api.workspaces.importWorkspace, { document: JSON.parse(JSON.stringify(doc)) });
    const v = await lin.query(api.continuity.view, { ref: ids.ws });
    assert.deepEqual(v.decisions.accepted.items.map((x) => [x.rid, x.decidedBy!.id, x.revision]), [[ids.d, "ada", 2]]);
    assert.deepEqual(v.commitments.outstanding.items.map((x) => [x.rid, x.assignee!.id, x.refs[0]!.rid]), [[ids.c, "lin", ids.d]]);
    const s = await lin.query(api.sessions.get, { rid: ids.s });
    assert.deepEqual(s.decisions.map((x) => x.rid), [ids.d], "relationships between records survive");
    const h = await lin.query(api.sessions.history, { rid: ids.d });
    assert.deepEqual(h.items.map((x) => [x.op, x.actor.id]), [["decision.proposed", "ada"], ["decision.accepted", "ada"]]);
    // Revision rules continue from the imported revision.
    assert.equal((await refusal(lin.mutation(api.commitments.setStatus, { rid: ids.c, baseRevision: 2, status: "completed" }))).code, "INVALID_ARGUMENT");
    const done = await lin.mutation(api.commitments.setStatus, { rid: ids.c, baseRevision: 1, status: "completed" });
    assert.equal(done.revision, 2);

    // A Slice 1/2 export (format 1, no continuity arrays) still imports, with empty continuity.
    const legacy = { ...JSON.parse(JSON.stringify(doc)), format: "collab-space.workspace/1" };
    delete legacy.sessions;
    delete legacy.decisions;
    delete legacy.commitments;
    legacy.workspace.rid = legacy.identity.rid = "ws_LegacyLegacyLegacyLeg1";
    for (const k of ["canvases", "objects", "relationships"]) for (const x of legacy[k]) x.workspaceRid = legacy.workspace.rid;
    for (const x of legacy.canvases) x.rid = x.rid.slice(0, -1) + "Z";
    for (const x of legacy.objects) {
      x.rid = x.rid.slice(0, -1) + "Z";
      x.canvasRid = x.canvasRid.slice(0, -1) + "Z";
    }
    legacy.history = [];
    legacy.identity.aliases = [];
    legacy.workspace.slug = undefined;
    await elsewhere.as("ada").mutation(api.workspaces.importWorkspace, { document: legacy, keepSlug: false });
    const lv = await elsewhere.as("ada").query(api.continuity.view, { ref: legacy.workspace.rid });
    assert.deepEqual([lv.sessions.completed.items.length, lv.decisions.counts.accepted, lv.commitments.outstanding.items.length], [0, 0, 0]);
  } finally {
    await elsewhere.close();
  }
});
