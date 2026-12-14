/**
 * Uploads, mentions and notifications, the timer, voting, a video call, and (with stand-ins) AI, Slack and Jira,
 * with two signed-in people against a running development server (E2E_BASE_URL).
 *
 *   node --test tests/e2e/features.e2e.mjs
 *
 * AI, Slack and Jira need a server configured to talk to the stand-ins this file serves on 127.0.0.1:3122
 * (COLLAB_E2E_STUBS=1; docs/FEATURES.md says how). Without it those tests are reported as skipped. No test ever
 * reaches a real Slack, Jira or model provider.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.E2E_SCREENSHOTS ?? "docs/evidence/screenshots";
const STUBS = process.env.COLLAB_E2E_STUBS === "1";
mkdirSync(SHOTS, { recursive: true });

// A 2×2 red PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxAADjAwMABUgAQPk0Ic8AAAAAElFTkSuQmCC", "base64");

/** What the server sent to Slack, Jira and the model. */
const received = [];
function stubs() {
  return createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const json = body ? JSON.parse(body) : null;
    const send = (v, code = 200) => (res.writeHead(code, { "content-type": "application/json" }), res.end(JSON.stringify(v)));
    received.push({ url: req.url, authorization: req.headers.authorization ?? "", body: json });
    if (req.url === "/chat.postMessage") return send({ ok: true });
    if (req.url === "/rest/api/3/issue" && req.method === "POST") return send({ id: "1", key: "ABC-7" }, 201);
    const issue = req.url.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)/);
    if (issue) return send({ key: issue[1], fields: { summary: "Fix the login page", status: { name: "In Progress" }, assignee: { displayName: "Sam Rivera" } } });
    if (req.url === "/chat/completions") {
      const tool = json.tools[0].function?.name ?? json.tools[0].name;
      const count = (JSON.stringify(json.messages).match(/\\"n\\":/g) ?? []).length;
      const input =
        tool === "notes" ? { notes: ["Ship a beta", "Interview five users"] }
        : tool === "summary" ? { summary: "The team plans a beta and user interviews." }
        : { groups: [{ title: "Launch", items: [0] }, { title: "Research", items: Array.from({ length: count - 1 }, (_, i) => i + 1) }] };
      res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (v) => res.write(`data: ${JSON.stringify(v)}\n\n`);
      event({ id: "c1", model: json.model, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "tu_1", type: "function", function: { name: tool, arguments: JSON.stringify(input) } }] } }] });
      event({ id: "c1", model: json.model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      res.end("data: [DONE]\n\n");
      return;
    }
    send({ error: "not found" }, 404);
  });
}

let browser, ada, lin, server;
const errors = [];

async function person(user) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["camera", "microphone"] });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e) => errors.push(`${user}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource|stroke-width/i.test(m.text()) && errors.push(`${user}: ${m.text()}`));
  await page.goto(`${BASE}/`);
  await page.getByLabel("Signed in as").selectOption(user);
  return page;
}

before(async () => {
  if (STUBS) await new Promise((done) => (server = stubs()).listen(3122, "127.0.0.1", done));
  browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  ada = await person("ada");
  lin = await person("lin");
  // Ada's workspace, with Lin invited as an editor.
  await ada.getByPlaceholder("Q1 launch").fill(`Features ${Date.now()}`);
  await ada.getByRole("button", { name: "Create workspace" }).click();
  await ada.waitForURL(/\/w\//);
  await ada.getByTestId("canvas").waitFor();
  await ada.getByRole("button", { name: "Share / invite" }).click();
  await ada.getByLabel("Invitation role").selectOption("editor");
  await ada.getByRole("button", { name: "Create invite link" }).click();
  const link = await ada.getByLabel("Invite link").inputValue();
  await lin.goto(link);
  await lin.getByRole("button", { name: "Accept invitation" }).click();
  await lin.waitForURL(/\/w\//);
  await lin.getByTestId("canvas").waitFor();
  await ada.getByRole("button", { name: "Share / invite" }).click(); // closes the panel
  // The two dev users keep their inbox between runs: start from a read one.
  for (const page of [ada, lin]) await readAll(page);
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function readAll(page) {
  await page.getByTestId("notifications").click();
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  const all = dialog.getByRole("button", { name: "Mark all read" });
  if (await all.waitFor({ timeout: 2000 }).then(() => true, () => false)) await all.click();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await eventually(async () => (await page.getByTestId("notifications").getAttribute("data-unread")) === "0", "inbox read");
}
const items = (page, type) => page.locator(`[data-testid="object"][data-type="${type}"]`);
const tool = async (page, name) => {
  const toolbar = page.getByRole("toolbar");
  if (["Upload", "AI", "Integrations", "Timer", "Voting"].includes(name)) {
    await toolbar.getByRole("button", { name: "More", exact: true }).click();
    return page.getByRole("group", { name: "More tools" }).getByRole("button", { name, exact: true }).click();
  }
  return toolbar.getByRole("button", { name, exact: true }).click();
};
async function eventually(check, what, ms = 15_000) {
  const until = Date.now() + ms;
  let last;
  for (;;) {
    try {
      if (await check()) return;
    } catch (e) {
      last = e;
    }
    if (Date.now() > until) assert.fail(`timed out: ${what}${last ? ` (${last.message})` : ""}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}
const loaded = (img) => img.evaluate((el) => el.complete && el.naturalWidth > 0);
async function note(page, text) {
  const before = await items(page, "note").count();
  await tool(page, "Note");
  await page.getByRole("textbox", { name: "Note text" }).fill(text);
  await page.getByTestId("canvas").click({ position: { x: 220, y: 520 } });
  await eventually(async () => (await items(page, "note").count()) === before + 1, "note added");
}

test("an uploaded picture and file appear for both people and download", async () => {
  await ada.getByTestId("file-picker").setInputFiles([
    { name: "red.png", mimeType: "image/png", buffer: PNG },
    { name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("the plan") },
  ]);
  for (const page of [ada, lin]) {
    await eventually(async () => loaded(items(page, "image").locator("img")), "picture shown");
    await items(page, "file").getByText("plan.txt").waitFor();
  }
  const href = await items(lin, "file").getByRole("link", { name: "Download" }).getAttribute("href");
  const got = await lin.request.get(new URL(href, BASE).href);
  assert.equal(await got.text(), "the plan");
  assert.match(got.headers()["content-disposition"] ?? "", /attachment/);
  // Without its link the file is not there for anyone.
  assert.equal((await lin.request.get(`${BASE}/api/files/not-a-token`)).status() >= 400, true);
});

test("@mentioning someone in a comment notifies them, and a reply notifies the author", async () => {
  await tool(ada, "Comment");
  const thread = ada.getByTestId("comment-thread");
  await thread.getByRole("textbox", { name: "Comment" }).fill("Please look @Li");
  await thread.getByRole("button", { name: "@Lin Chen" }).click();
  await thread.getByRole("button", { name: "Post comment" }).click();
  await eventually(async () => (await lin.getByTestId("notifications").getAttribute("data-unread")) === "1", "Lin is told");
  await lin.getByTestId("notifications").click();
  await lin.getByTestId("notification").filter({ hasText: "Ada Lovelace mentioned you" }).first().click();
  await lin.waitForURL(/\/o\/ob_/);
  const reply = lin.getByTestId("comment-thread");
  await reply.getByRole("textbox", { name: "Reply" }).fill("Looks good");
  await reply.getByRole("button", { name: "Post reply" }).click();
  await eventually(async () => (await ada.getByTestId("notifications").getAttribute("data-unread")) === "1", "Ada is told of the reply");
  await reply.getByRole("button", { name: "Close comment" }).click();
  await ada.getByTestId("comment-thread").getByRole("button", { name: "Close comment" }).click();
});

test("the timer is shared, and can be paused and stopped", async () => {
  await tool(ada, "Timer");
  await ada.getByRole("group", { name: "Start a timer" }).getByRole("button", { name: "3 min" }).click();
  await eventually(async () => /^[23]:\d\d$/.test(await lin.getByTestId("timer-remaining").innerText()), "Lin sees the countdown");
  await lin.getByTestId("timer").getByRole("button", { name: "Pause" }).click();
  await ada.getByTestId("timer").getByRole("button", { name: "Resume" }).waitFor();
  await ada.getByTestId("timer").getByRole("button", { name: "Stop" }).click();
  await lin.getByTestId("timer").waitFor({ state: "detached" });
});

test("voting: each person has their votes, others' stay hidden until the vote ends", async () => {
  await note(ada, "Option A");
  await note(ada, "Option B");
  await tool(ada, "Voting");
  await ada.getByRole("group", { name: "Start a vote" }).getByRole("button", { name: "3" }).click();
  const a = (page) => items(page, "note").filter({ hasText: "Option A" });
  const vote = (page) => a(page).getByRole("button", { name: "Vote for this" });
  for (let i = 0; i < 3; i++) {
    await vote(ada).click();
    await eventually(async () => (await vote(ada).getAttribute("data-mine")) === String(i + 1), "vote counted");
  }
  assert.equal(await vote(ada).isDisabled(), true, "no votes left");
  await eventually(async () => (await lin.getByTestId("vote").innerText()).includes("1 voted"), "Lin sees that someone voted");
  assert.equal(await vote(lin).getAttribute("data-mine"), "0", "not whose");
  await vote(lin).click();
  await eventually(async () => (await ada.getByTestId("vote").innerText()).includes("2 voted"), "both voted");
  await ada.getByTestId("vote").getByRole("button", { name: "End vote" }).click();
  await a(lin).getByTestId("vote-total").filter({ hasText: "4 votes" }).waitFor();
  await ada.screenshot({ path: `${SHOTS}/features-vote.png` });
  await ada.getByTestId("vote").getByRole("button", { name: "Clear vote" }).click();
  await lin.getByTestId("vote").waitFor({ state: "detached" });
});

test("a video call connects two browsers", async () => {
  await ada.getByTestId("call-join").click();
  await ada.getByTestId("call-state").waitFor();
  await eventually(async () => (await lin.getByTestId("call-join").innerText()).includes("(1)"), "Lin sees the call");
  await lin.getByTestId("call-join").click();
  for (const page of [ada, lin]) {
    const other = page.locator('[data-testid="call-tile"][data-own="false"] video');
    await eventually(async () => other.evaluate((v) => v.videoWidth > 0 && v.currentTime > 0), "the other person's picture plays", 30_000);
  }
  await ada.screenshot({ path: `${SHOTS}/features-call.png` });
  await lin.getByRole("button", { name: "Leave call" }).click();
  await eventually(async () => (await ada.locator('[data-testid="call-tile"]').count()) === 1, "Lin's tile goes");
  await ada.getByRole("button", { name: "Leave call" }).click();
});

test("AI suggests, summarizes and groups notes", { skip: !STUBS }, async () => {
  const before = await items(ada, "note").count();
  await ada.keyboard.press("Escape");
  await tool(ada, "AI");
  const dialog = ada.getByRole("dialog", { name: "AI" });
  await dialog.getByRole("textbox").fill("next steps");
  await dialog.getByRole("button", { name: "Suggest notes" }).click();
  await eventually(async () => (await items(ada, "note").count()) === before + 2, "suggested notes placed");
  await ada.keyboard.press("Escape");
  await tool(ada, "AI");
  await dialog.getByRole("button", { name: "Summarize" }).click();
  await dialog.getByTestId("assist-summary").getByText("plans a beta").waitFor();
  await dialog.getByRole("button", { name: "Add summary to canvas" }).click();
  await items(lin, "text").filter({ hasText: "plans a beta" }).waitFor();
  await ada.keyboard.press("Escape");
  await tool(ada, "AI");
  await dialog.getByRole("button", { name: "Group by theme" }).click();
  await items(lin, "frame").filter({ hasText: "Research" }).waitFor();
  await items(lin, "frame").filter({ hasText: "Launch" }).waitFor();
  assert.ok(received.some((r) => r.url === "/chat/completions"));
});

test("Slack and Jira: send items, create and import issues", { skip: !STUBS }, async () => {
  await ada.keyboard.press("Escape");
  await ada.getByRole("button", { name: "Fit" }).click();
  await items(ada, "note").filter({ hasText: "Option B" }).click();
  await tool(ada, "Integrations");
  const dialog = ada.getByRole("dialog", { name: "Slack and Jira" });
  await dialog.getByRole("button", { name: "Send 1 item to Slack" }).click();
  await dialog.getByTestId("connect-done").getByText("Sent 1 to general.").waitFor();
  const posted = received.find((r) => r.url === "/chat.postMessage");
  assert.equal(posted.body.channel, "general");
  assert.match(posted.body.text, /Option B/);
  assert.match(posted.authorization, /^Bearer /);
  await dialog.getByRole("button", { name: "Create issue from the selected item" }).click();
  await dialog.getByTestId("connect-done").getByText("Created ABC-7.").waitFor();
  assert.equal(received.find((r) => r.url === "/rest/api/3/issue").body.fields.project.key, "ABC");
  await dialog.getByRole("textbox", { name: "Issue to import (for example ABC-123)" }).fill("abc-12");
  await dialog.getByRole("button", { name: "Import issue" }).click();
  await dialog.getByTestId("connect-done").getByText("Imported ABC-12.").waitFor();
  await items(lin, "card").filter({ hasText: "ABC-12 Fix the login page" }).waitFor();
  // A project the operator did not allow is refused.
  await dialog.getByRole("textbox", { name: "Issue to import (for example ABC-123)" }).fill("XYZ-1");
  await dialog.getByRole("button", { name: "Import issue" }).click();
  await ada.getByTestId("notice").getByText("not allowed").waitFor();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
});

test("no errors in either browser", () => {
  assert.deepEqual(errors.filter((e) => !/not allowed on this installation/.test(e)), []);
});
