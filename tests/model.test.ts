/** Pure domain rules (shared/model.ts): the same code the server enforces with and the UI hints with. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PARTICIPANT_COLORS, colorFor, commitmentTransition, decisionTransition, dueDateProblem, effectiveLevel, normalizeContent, parseWorkspacePath, participantPaint, revisionProblem, sessionTransition, slugify, slugProblem } from "../shared/model.js";

test("effective level: owner, grants (active, expired, revoked), public visibility, anonymous", () => {
  const priv = { ownerId: "ada", visibility: "private" as const };
  const pub = { ownerId: "ada", visibility: "public" as const };
  const now = 1_000_000;
  assert.equal(effectiveLevel(priv, [], "ada", now), "admin");
  assert.equal(effectiveLevel(priv, [], null, now), "none");
  assert.equal(effectiveLevel(pub, [], null, now), "read");
  assert.equal(effectiveLevel(priv, [{ principalId: "bob", role: "editor" }], "bob", now), "write");
  assert.equal(effectiveLevel(priv, [{ principalId: "bob", role: "editor", expiresAt: now + 1 }], "bob", now), "write");
  assert.equal(effectiveLevel(priv, [{ principalId: "bob", role: "editor", expiresAt: now }], "bob", now), "none", "expired at its expiry instant");
  assert.equal(effectiveLevel(priv, [{ principalId: "bob", role: "owner", revokedAt: now - 5 }], "bob", now), "none");
  assert.equal(effectiveLevel(pub, [{ principalId: "bob", role: "editor", revokedAt: 1 }], "bob", now), "read", "revoked falls back to public read");
  assert.equal(effectiveLevel(priv, [{ principalId: "eve", role: "owner" }], "bob", now), "none", "someone else's grant");
});

test("workspace paths parse into ref, canvas, object and JSON suffix", () => {
  assert.deepEqual(parseWorkspacePath("/w/launch"), { ref: "launch", json: false });
  assert.deepEqual(parseWorkspacePath("/w/launch.json"), { ref: "launch", json: true });
  assert.deepEqual(parseWorkspacePath("/w/ws_abc/c/cv_1"), { ref: "ws_abc", canvas: "cv_1", json: false });
  assert.deepEqual(parseWorkspacePath("/w/ws_abc/o/ob_9.json"), { ref: "ws_abc", object: "ob_9", json: true });
  assert.deepEqual(parseWorkspacePath("/w/ws_abc/d/dc_1"), { ref: "ws_abc", decision: "dc_1", json: false });
  assert.deepEqual(parseWorkspacePath("/w/ws_abc/m/cm_1"), { ref: "ws_abc", commitment: "cm_1", json: false });
  assert.deepEqual(parseWorkspacePath("/w/ws_abc/s/se_1.json"), { ref: "ws_abc", session: "se_1", json: true });
  assert.equal(parseWorkspacePath("/w/"), null);
  assert.equal(parseWorkspacePath("/w/a/x/b"), null);
});

test("content is validated and normalized per type; unknown keys are dropped", () => {
  assert.deepEqual(normalizeContent("note", { text: "hi", color: "blue", evil: 1 }), { content: { text: "hi", color: "blue" } });
  assert.ok("problem" in normalizeContent("note", { color: "chartreuse" }));
  assert.ok("problem" in normalizeContent("link", { url: "javascript:alert(1)" }));
  assert.ok("problem" in normalizeContent("image", { src: "data:image/png;base64,AAAA" }));
  assert.ok("problem" in normalizeContent("app", {}));
  assert.ok("problem" in normalizeContent("app", { appId: "x", capabilities: ["NOT A CAP"] }));
});

test("slugs", () => {
  assert.equal(slugify("Q1 Launch — Café Plan!"), "q1-launch-cafe-plan");
  assert.equal(slugify("ab"), "");
  assert.equal(slugProblem("ws_abc"), "A slug is 3–48 lowercase letters, digits and hyphens, starting and ending with a letter or digit.");
  assert.equal(slugProblem("good-slug"), null);
});

test("update decisions: changed fields, field groups, stale groups, no-ops, invalid bases", async () => {
  const { decideUpdate, initialRevisions } = await import("../shared/model.js");
  const o = { x: 0, y: 0, w: 10, h: 10, z: 1, canvasRid: "cv_a", content: { text: "a" }, revision: 3, revs: { ...initialRevisions(1), geometry: 3 } };
  assert.deepEqual(decideUpdate(o, { content: { text: "b" } }, 2), { kind: "apply", fields: ["content"], groups: ["content"], revision: 4, revs: { geometry: 3, layer: 1, canvas: 1, content: 4 } });
  assert.deepEqual(decideUpdate(o, { x: 5 }, 2), { kind: "stale", groups: ["geometry"] });
  assert.deepEqual(decideUpdate(o, { x: 0, content: { text: "a" } }, 1), { kind: "noop" }, "equal values are not changes");
  assert.equal(decideUpdate(o, { x: 5 }, 4).kind, "invalid");
  assert.equal(decideUpdate(o, { x: 5 }, 0).kind, "invalid");
  assert.equal(decideUpdate(o, { x: 5 }, 3).kind, "apply");
});

test("three-way text merge: one-sided and disjoint edits merge; overlapping edits never do", async () => {
  const { merge3, mergeContent } = await import("../shared/merge.js");
  const base = "a\nb\nc\nd";
  assert.deepEqual(merge3(base, "A\nb\nc\nd", "a\nb\nc\nD"), { clean: true, text: "A\nb\nc\nD" });
  assert.deepEqual(merge3(base, base, "a\nX\nc\nd"), { clean: true, text: "a\nX\nc\nd" });
  assert.deepEqual(merge3(base, "a\nb\nNEW\nc\nd", "a\nb\nc\nd\ne"), { clean: true, text: "a\nb\nNEW\nc\nd\ne" });
  assert.deepEqual(merge3(base, "a\nX\nc\nd", "a\nX\nc\nd"), { clean: true, text: "a\nX\nc\nd" }, "the same edit on both sides");
  assert.equal(merge3(base, "a\nX\nc\nd", "a\nY\nc\nd").clean, false);
  assert.equal(merge3("one line", "one line!", "One line").clean, false, "same line changed on both sides");
  // Content: per field; only note/card text fields are merged; other structured content is not.
  assert.deepEqual(mergeContent("note", { text: "t", color: "yellow" }, { text: "t", color: "blue" }, { text: "T", color: "yellow" }), { clean: true, content: { text: "T", color: "blue" } });
  assert.deepEqual(mergeContent("note", { text: "t", color: "yellow" }, { text: "t", color: "blue" }, { text: "t", color: "pink" }), { clean: false, fields: ["color"] });
  assert.deepEqual(mergeContent("link", { url: "https://a" }, { url: "https://b" }, { url: "https://a", title: "x" }), { clean: false, fields: ["content"] });
});

test("continuity lifecycles: sessions, decisions and commitments move only along their allowed transitions", () => {
  assert.equal(sessionTransition("planned", "active"), null);
  assert.equal(sessionTransition("active", "completed"), null);
  for (const [a, b] of [["planned", "completed"], ["completed", "active"], ["active", "planned"], ["completed", "planned"]] as const) assert.ok(sessionTransition(a, b), `${a} → ${b}`);
  assert.equal(decisionTransition("proposed", "accepted"), null);
  assert.equal(decisionTransition("proposed", "rejected"), null);
  assert.equal(decisionTransition("accepted", "superseded"), null);
  for (const [a, b] of [["proposed", "superseded"], ["rejected", "accepted"], ["superseded", "accepted"], ["accepted", "rejected"]] as const) assert.ok(decisionTransition(a, b), `${a} → ${b}`);
  assert.equal(commitmentTransition("open", "blocked"), null);
  assert.equal(commitmentTransition("blocked", "completed"), null);
  assert.equal(commitmentTransition("completed", "open"), null);
  assert.ok(commitmentTransition("completed", "in_progress"));
  assert.ok(commitmentTransition("cancelled", "completed"));
  assert.ok(commitmentTransition("open", "open"));
  assert.equal(dueDateProblem("2027-02-28"), null);
  assert.ok(dueDateProblem("2027-02-29"));
  assert.ok(dueDateProblem("next friday"));
  assert.equal(revisionProblem(3, 3), null);
  assert.deepEqual(revisionProblem(3, 2), { kind: "stale" });
  assert.equal(revisionProblem(3, 4)!.kind, "invalid");
  assert.equal(revisionProblem(3, 0)!.kind, "invalid");
});

test("participant colours: the browser paints them through product tokens of the same values", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  PARTICIPANT_COLORS.forEach((c, i) => {
    assert.match(css, new RegExp(`--collab-space-participant-${i}:\\s*${c};`));
    assert.equal(participantPaint(c), `var(--collab-space-participant-${i})`);
  });
  assert.equal(participantPaint(colorFor("ada")), `var(--collab-space-participant-${PARTICIPANT_COLORS.indexOf(colorFor("ada") as never)})`);
  assert.equal(participantPaint("#000000"), "var(--stack-color-text-muted)");
  assert.equal(participantPaint(undefined), "var(--stack-color-text-muted)");
});
