/**
 * Concurrency and conflict safety (Slice 2, ADR 008), against real FeltDB transactions: nothing mocked.
 *
 * The contract: every object has a revision; an update or delete names the revision it was based on; a change
 * to a field group that someone else changed after that revision is refused (CONFLICT, reason
 * "stale_revision", with the current object) and writes nothing. Changes to other field groups, and to other
 * objects, do not conflict.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { mergeContent } from "../shared/merge.js";

const scout = { id: "agent:scout", type: "agent" as const, roles: ["agent"] };
type T = Awaited<ReturnType<typeof createTestApp>>;

async function setup(t: T) {
  const ws = await t.as("ada").mutation(api.workspaces.create, { name: "Concurrency" });
  const canvas = (await t.as("ada").query(api.canvases.list, { ref: ws.rid })).items[0]!;
  await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "editor" });
  const note = await t.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "line one\nline two\nline three", color: "yellow" } });
  return { ws, canvas, note };
}

/** The rejection a call produced (FeltKit's structured error), for assertions. */
async function refusal(p: Promise<unknown>): Promise<{ code: string; message: string; details: any }> {
  try {
    await p;
  } catch (e: any) {
    return { code: e.code, message: e.message, details: e.details };
  }
  throw new Error("expected the call to be refused");
}

test("two clients read the same revision: the first update commits, the second is refused with the current object, nothing is lost", async () => {
  const t = await createTestApp();
  try {
    const { note } = await setup(t);
    const ada = t.as("ada");
    const lin = t.as("lin");
    // Both read revision 1.
    const seenByAda = await ada.query(api.objects.get, { rid: note.rid });
    const seenByLin = await lin.query(api.objects.get, { rid: note.rid });
    assert.equal(seenByAda.revision, 1);
    assert.equal(seenByLin.revision, 1);

    const adaWrote = await ada.mutation(api.objects.update, { rid: note.rid, content: { text: "Ada's text", color: "yellow" }, baseRevision: 1 });
    assert.equal(adaWrote.revision, 2);
    assert.equal(adaWrote.revisions.content, 2);

    const r = await refusal(lin.mutation(api.objects.update, { rid: note.rid, content: { text: "Lin's text", color: "yellow" }, baseRevision: 1 }));
    assert.equal(r.code, "CONFLICT");
    assert.equal(r.details.reason, "stale_revision");
    assert.equal(r.details.baseRevision, 1);
    assert.equal(r.details.revision, 2);
    assert.deepEqual(r.details.conflictingFields, ["content"]);
    assert.equal(r.details.current.content.text, "Ada's text", "the refusal carries the current object");
    assert.equal(r.details.lastChangedBy.id, "ada");

    // Nothing was written by the refused call: Ada's text stands, at revision 2, and history has one update.
    const now = await ada.query(api.objects.get, { rid: note.rid });
    assert.deepEqual([now.content.text, now.revision], ["Ada's text", 2]);
    const h = await ada.query(api.objects.history, { rid: note.rid });
    assert.deepEqual(h.items.map((c) => c.op), ["object.created", "object.updated"], "a refused update is not in history");

    // Lin resolves explicitly ("keep mine") by re-basing on the revision she has now seen.
    const kept = await lin.mutation(api.objects.update, { rid: note.rid, content: { text: "Lin's text", color: "yellow" }, baseRevision: r.details.revision });
    assert.deepEqual([kept.content.text, kept.revision], ["Lin's text", 3]);
  } finally {
    await t.close();
  }
});

test("a draft based on an old revision is merged three ways when the edits do not overlap, and refused again if it is stale", async () => {
  const t = await createTestApp();
  try {
    const { note } = await setup(t);
    const base = note.content as { text: string; color: string };
    // Ada changes line one; Lin, from the same base, changes line three.
    const ada = await t.as("ada").mutation(api.objects.update, { rid: note.rid, content: { ...base, text: "LINE ONE\nline two\nline three" }, baseRevision: 1 });
    const linDraft = { ...base, text: "line one\nline two\nLINE THREE" };
    const r = await refusal(t.as("lin").mutation(api.objects.update, { rid: note.rid, content: linDraft, baseRevision: 1 }));
    assert.equal(r.details.reason, "stale_revision");
    const merged = mergeContent("note", base, linDraft, r.details.current.content);
    assert.equal(merged.clean, true);
    assert.equal((merged as any).content.text, "LINE ONE\nline two\nLINE THREE");
    const out = await t.as("lin").mutation(api.objects.update, { rid: note.rid, content: (merged as any).content, baseRevision: r.details.revision });
    assert.equal(out.content.text, "LINE ONE\nline two\nLINE THREE");
    assert.equal(out.revision, ada.revision + 1);
    // Overlapping edits do not merge automatically.
    assert.equal(mergeContent("note", { text: "a" }, { text: "b" }, { text: "c" }).clean, false);
  } finally {
    await t.close();
  }
});

test("field groups: a move and a text edit from the same base both commit; two moves conflict", async () => {
  const t = await createTestApp();
  try {
    const { note } = await setup(t);
    const moved = await t.as("ada").mutation(api.objects.update, { rid: note.rid, x: 100, y: 100, baseRevision: 1 });
    const edited = await t.as("lin").mutation(api.objects.update, { rid: note.rid, content: { text: "edited", color: "yellow" }, baseRevision: 1 });
    assert.deepEqual([edited.x, edited.y, edited.content.text, edited.revision], [100, 100, "edited", 3], "both changes are kept");
    assert.deepEqual(edited.revisions, { geometry: 2, layer: 1, canvas: 1, content: 3 });

    // Lin drags from revision 1 too, after Ada's move: refused, Ada's position stands.
    const r = await refusal(t.as("lin").mutation(api.objects.update, { rid: note.rid, x: 999, y: 999, baseRevision: 1 }));
    assert.deepEqual([r.details.reason, r.details.conflictingFields], ["stale_revision", ["geometry"]]);
    assert.deepEqual([r.details.current.x, r.details.current.y], [moved.x, moved.y]);
    // Sending a value equal to the stored one is no change, so it cannot conflict (a full-object PATCH).
    const same = await t.as("lin").mutation(api.objects.update, { rid: note.rid, x: 100, y: 100, content: { text: "edited", color: "yellow" }, baseRevision: 1 });
    assert.equal(same.revision, 3, "no change, no new revision");
  } finally {
    await t.close();
  }
});

test("truly simultaneous updates to one object: exactly one commits, every other is refused, the result is the winner's", async () => {
  const t = await createTestApp();
  try {
    const { note } = await setup(t);
    const writers = ["ada", "lin", "ada", "lin", "ada", "lin"].map((who, i) => ({ who, text: `writer ${i}` }));
    const results = await Promise.allSettled(writers.map((w) => t.as(w.who).mutation(api.objects.update, { rid: note.rid, content: { text: w.text, color: "yellow" }, baseRevision: 1 })));
    const ok = results.flatMap((r, i) => (r.status === "fulfilled" ? [writers[i]!.text] : []));
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.equal(ok.length, 1, `exactly one commits (got ${ok.length})`);
    assert.equal(refused.length, writers.length - 1);
    for (const r of refused) assert.equal(r.reason.code, "CONFLICT", "a loser is refused, never silently applied");
    const final = await t.as("ada").query(api.objects.get, { rid: note.rid });
    assert.deepEqual([final.content.text, final.revision], [ok[0], 2]);
    const h = await t.as("ada").query(api.objects.history, { rid: note.rid });
    assert.equal(h.items.filter((c) => c.op === "object.updated").length, 1, "one committed change, one history record");
  } finally {
    await t.close();
  }
});

test("concurrent updates to different objects do not conflict (the shared history sequence is retried, not refused)", async () => {
  const t = await createTestApp();
  try {
    const { ws, canvas } = await setup(t);
    const notes = await Promise.all(Array.from({ length: 8 }, (_, i) => t.as("ada").mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: i * 10, y: 0, content: { text: `n${i}` } })));
    const results = await Promise.allSettled(notes.map((n, i) => t.as(i % 2 ? "lin" : "ada").mutation(api.objects.update, { rid: n.rid, x: 1000 + i, baseRevision: n.revision })));
    const failed = results.filter((r) => r.status === "rejected").map((r: any) => r.reason.code);
    assert.deepEqual(failed, [], "every update to a distinct object commits");
    const seqs = (await t.as("ada").query(api.workspaces.history, { ref: ws.rid, limit: 500 })).items.map((c) => c.seq);
    assert.deepEqual(seqs, seqs.map((_, i) => i + 1), "history stays gap-free and ordered under contention");
  } finally {
    await t.close();
  }
});

test("deletes: a stale delete is refused; editing a deleted object says it was deleted, by whom; bad revisions are invalid", async () => {
  const t = await createTestApp();
  try {
    const { note } = await setup(t);
    const moved = await t.as("lin").mutation(api.objects.update, { rid: note.rid, x: 50, baseRevision: 1 });
    const stale = await refusal(t.as("ada").mutation(api.objects.remove, { rid: note.rid, baseRevision: 1 }));
    assert.deepEqual([stale.code, stale.details.reason], ["CONFLICT", "stale_revision"], "a delete never discards a change its caller has not seen");
    assert.ok(await t.as("ada").query(api.objects.get, { rid: note.rid }));

    await t.as("ada").mutation(api.objects.remove, { rid: note.rid, baseRevision: moved.revision });
    const gone = await refusal(t.as("lin").mutation(api.objects.update, { rid: note.rid, content: { text: "too late" }, baseRevision: moved.revision }));
    assert.equal(gone.code, "NOT_FOUND");
    assert.equal(gone.details.reason, "deleted");
    assert.equal(gone.details.deletedBy.id, "ada");
    assert.equal(gone.details.lastRevision, moved.revision);
    // Someone without access learns nothing beyond "not found".
    const outsider = await refusal(t.as({ id: "eve", type: "user", roles: ["member"] }).query(api.objects.get, { rid: note.rid }));
    assert.deepEqual([outsider.code, outsider.details.reason], ["NOT_FOUND", "not_found"]);

    const other = await t.as("ada").mutation(api.objects.create, { ref: (await t.as("ada").query(api.workspaces.mine))[0]!.rid, canvas: note.canvasRid, type: "note", x: 0, y: 0 });
    assert.equal((await refusal(t.as("ada").mutation(api.objects.update, { rid: other.rid, x: 1, baseRevision: 7 }))).code, "INVALID_ARGUMENT", "a revision from the future");
    assert.equal((await refusal(t.as("ada").mutation(api.objects.update, { rid: other.rid, x: 1, baseRevision: 0 }))).code, "INVALID_ARGUMENT");
  } finally {
    await t.close();
  }
});

test("agents: same revision rules, attributed history, scoped by grants, stopped by revocation", async () => {
  const t = await createTestApp();
  try {
    const { ws, note } = await setup(t);
    const g = await t.as("ada").mutation(api.sharing.grant, { ref: ws.rid, principalId: scout.id, role: "editor" });
    // A human's change is visible to the agent through the same API.
    const human = await t.as("lin").mutation(api.objects.update, { rid: note.rid, content: { text: "human", color: "yellow" }, baseRevision: 1 });
    const seen = await t.as(scout).query(api.objects.get, { rid: note.rid });
    assert.equal(seen.content.text, "human");
    // The agent is held to revisions like anyone.
    const r = await refusal(t.as(scout).mutation(api.objects.update, { rid: note.rid, content: { text: "agent (stale)" }, baseRevision: 1 }));
    assert.equal(r.details.reason, "stale_revision");
    const wrote = await t.as(scout).mutation(api.objects.update, { rid: note.rid, content: { text: "agent", color: "yellow" }, baseRevision: human.revision });
    assert.deepEqual([wrote.updatedBy.id, wrote.updatedBy.type], [scout.id, "agent"]);
    const h = await t.as("ada").query(api.objects.history, { rid: note.rid });
    const last = h.items.at(-1)!;
    assert.deepEqual([last.actor.id, last.actor.type, last.fromRevision, last.toRevision, last.fields], [scout.id, "agent", human.revision, wrote.revision, ["content"]]);
    assert.match(last.requestId ?? "", /\S/, "the change names the request that made it");
    assert.deepEqual(Object.keys(last.after as object), ["content"], "history keeps the changed fields, not the whole record");

    await t.as("ada").mutation(api.sharing.revoke, { ref: ws.rid, grantId: g.grantId });
    assert.equal((await refusal(t.as(scout).mutation(api.objects.update, { rid: note.rid, x: 1, baseRevision: wrote.revision }))).code, "FORBIDDEN", "revocation stops the next call");
  } finally {
    await t.close();
  }
});
