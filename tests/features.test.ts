/** Voting, the timer, mentions, uploaded-file references and the integration allowlist: what the server enforces. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { normalizeContent } from "../shared/model.js";
import { mentioned } from "../shared/mentions.js";

test("mentions are members' names or ids after @, longest first, never inside an address", () => {
  const members = [{ principalId: "ann", name: "Ann" }, { principalId: "am", name: "Ann Marie" }, { principalId: "lin", name: "Lin Chen" }];
  assert.deepEqual(mentioned("@ann marie and @Lin Chen", members), ["am", "lin"]);
  assert.deepEqual(mentioned("@Ann, hello @lin", members), ["ann", "lin"]);
  assert.deepEqual(mentioned("mail x@ann.example or @Annabel", members), []);
});

test("an image is an address or an uploaded file", () => {
  const upload = { file: "f1", name: "a.png", contentType: "image/png", size: 3 };
  assert.deepEqual(normalizeContent("image", { ...upload, src: "javascript:x", alt: "" }), { content: { ...upload, alt: "" } });
  assert.ok("problem" in normalizeContent("image", { src: "data:text/html,x" }));
  assert.ok("problem" in normalizeContent("file", { name: "a" }));
});

async function board() {
  const t = await createTestApp();
  const ada = t.as("ada");
  const lin = t.as("lin");
  const ws = await ada.mutation(api.workspaces.create, { name: "Board" });
  const canvas = (await ada.query(api.canvases.list, { ref: ws.rid })).items[0]!;
  const note = () => ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "note", x: 0, y: 0, content: { text: "a" } });
  return { t, ada, lin, ws, canvas, note };
}

test("voting: the allowance holds, ballots are private until the vote closes, and it needs access", async () => {
  const { t, ada, lin, ws, canvas, note } = await board();
  try {
    const [a, b] = [await note(), await note()];
    const at = { ref: ws.rid, canvas: canvas.rid };
    await ada.mutation(api.facilitation.runVote, { ...at, action: "start", votesPerPerson: 2 });
    await assert.rejects(lin.mutation(api.facilitation.vote, { ...at, object: a.rid, delta: 1 }), { code: "FORBIDDEN" });
    await ada.mutation(api.sharing.grant, { ref: ws.rid, principalId: "lin", role: "viewer" });
    // A viewer may vote, and may not run the vote.
    await lin.mutation(api.facilitation.vote, { ...at, object: a.rid, delta: 1 });
    await assert.rejects(lin.mutation(api.facilitation.runVote, { ...at, action: "close" }), { code: "FORBIDDEN" });
    const casts = await Promise.allSettled([a, b, a].map((o) => ada.mutation(api.facilitation.vote, { ...at, object: o.rid, delta: 1 })));
    // Casts that collide are refused (CONFLICT) rather than counted twice; the allowance is never exceeded.
    const counted = casts.filter((c) => c.status === "fulfilled").length;
    assert.ok(counted >= 1 && counted <= 2, `${counted} counted`);
    for (let i = counted; i < 2; i++) await ada.mutation(api.facilitation.vote, { ...at, object: b.rid, delta: 1 });
    await assert.rejects(ada.mutation(api.facilitation.vote, { ...at, object: b.rid, delta: 1 }), { code: "FAILED_PRECONDITION" });
    const open = (await lin.query(api.facilitation.votes, at)).round!;
    assert.deepEqual([open.totals, open.mine, open.voters], [null, { [a.rid]: 1 }, 2]);
    await ada.mutation(api.facilitation.runVote, { ...at, action: "close" });
    const closed = (await lin.query(api.facilitation.votes, at)).round!;
    assert.equal(Object.values(closed.totals!).reduce((x, y) => x + y, 0), 3);
    await assert.rejects(ada.mutation(api.facilitation.vote, { ...at, object: a.rid, delta: -1 }), { code: "FAILED_PRECONDITION" });
  } finally {
    await t.close();
  }
});

test("timer: start, pause keeps what is left, resume, stop", async () => {
  const { t, ada, ws, canvas } = await board();
  try {
    const at = { ref: ws.rid, canvas: canvas.rid };
    await assert.rejects(ada.mutation(api.facilitation.setTimer, { ...at, action: "start", durationMs: 5 }), { code: "INVALID_ARGUMENT" });
    await ada.mutation(api.facilitation.setTimer, { ...at, action: "start", durationMs: 60_000 });
    assert.ok((await ada.query(api.facilitation.timer, at)).timer!.endsAt! > Date.now());
    await ada.mutation(api.facilitation.setTimer, { ...at, action: "pause" });
    const paused = (await ada.query(api.facilitation.timer, at)).timer!;
    assert.equal(paused.endsAt, null);
    assert.ok(paused.remainingMs! > 0 && paused.remainingMs! <= 60_000);
    await ada.mutation(api.facilitation.setTimer, { ...at, action: "resume" });
    await ada.mutation(api.facilitation.setTimer, { ...at, action: "stop" });
    assert.equal((await ada.query(api.facilitation.timer, at)).timer, null);
  } finally {
    await t.close();
  }
});

test("an item cannot name a file that was not uploaded to its workspace", async () => {
  const { t, ada, ws, canvas } = await board();
  try {
    await assert.rejects(ada.mutation(api.objects.create, { ref: ws.rid, canvas: canvas.rid, type: "file", x: 0, y: 0, content: { file: "file_nothing", name: "x", contentType: "text/plain", size: 1 } }), { code: "INVALID_ARGUMENT" });
  } finally {
    await t.close();
  }
});

test("Slack and Jira refuse what the operator did not allow", async () => {
  const { t, ada, ws } = await board();
  try {
    delete process.env.COLLAB_SPACE_SLACK_CHANNELS;
    delete process.env.JIRA_BASE_URL;
    assert.deepEqual(await ada.query(api.integrations.status, {}), { slack: [], jira: [] });
    await assert.rejects(ada.action(api.integrations.shareToSlack, { ref: ws.rid, channel: "general", objects: [], origin: "http://x" }), { code: "FORBIDDEN" });
    await assert.rejects(ada.action(api.integrations.jiraIssue, { ref: ws.rid, key: "ABC-1" }), { code: "FORBIDDEN" });
  } finally {
    await t.close();
  }
});
