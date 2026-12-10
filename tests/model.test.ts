/** Pure domain rules (shared/model.ts): the same code the server enforces with and the UI hints with. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveLevel, normalizeContent, parseWorkspacePath, slugify, slugProblem } from "../shared/model.js";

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
