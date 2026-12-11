/**
 * Continuity in the browser (Slice 3) against a running development server (E2E_BASE_URL, default
 * http://localhost:3000), started by scripts/e2e.mjs. Two browser contexts are Ada and Lin, independently
 * signed in; an agent works over HTTP with a session token issued by the operator CLI. Nothing is mocked.
 *
 *   node --test tests/e2e/continuity.e2e.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.E2E_SCREENSHOTS ?? "docs/evidence/screenshots";
const ROOT = new URL("../..", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

const viewport = { width: 1440, height: 900 };
/** A point on the canvas background whatever the layout: the top-right corner, clear of the toolbars and of new objects. */
async function blankAt(page) {
  const canvas = page.locator('[data-testid="canvas"]');
  const b = await canvas.boundingBox();
  await canvas.click({ position: { x: Math.round(b.width - 30), y: 30 } });
}
const obj = (page, text) => page.locator('[data-testid="object"]', { hasText: text });
const blank = (page) => blankAt(page);

async function session(user) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/`);
  await page.getByLabel("Signed in as").waitFor();
  if (user) {
    await page.getByLabel("Signed in as").selectOption(user);
    await page.getByRole("heading", { name: "Workspaces" }).waitFor();
  } else {
    // The home screen signs in as the first dev user on first load (src/App.tsx). Sign out only once that sign-in
    // has finished, or its answer can land after the sign-out and leave this context signed in.
    await page.getByRole("heading", { name: "Workspaces", exact: true }).waitFor();
    await page.getByLabel("Signed in as").selectOption("");
    await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
  }
  return { ctx, page, errors };
}

/** An agent session on the running development server, issued by the operator CLI (as an operator would). */
function agentToken(id) {
  const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith("FELTDB_")) delete env[k];
  const out = execFileSync(join(ROOT, "node_modules/.bin/feltkit"), ["session", "create", "--type", "agent", "--id", id, "--role", "agent", "--ttl", "1"], { cwd: ROOT, env, encoding: "utf8" });
  return /fks_[A-Za-z0-9_-]+/.exec(out)[0];
}
async function rest(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

test("a workshop is recorded as a session with a decision (and its evidence) and a commitment; people and an agent pick it up later; nothing leaks", async () => {
  const ada = await session("ada");
  const lin = await session("lin");
  const agentId = `agent:archivist-${Date.now()}`;
  const token = agentToken(agentId);
  try {
    // Ada's workspace, with Lin and the agent as editors, and a note that will become evidence.
    const page = ada.page;
    await page.getByPlaceholder("Q1 launch").fill(`Export workshop ${Date.now()}`);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.waitForURL(/\/w\//);
    await page.locator('[data-testid="canvas"]').waitFor();
    const wsPath = new URL(page.url()).pathname;
    await page.getByRole("toolbar").getByRole("button", { name: "Note" }).click();
    await page.getByLabel("Note text").fill("Customers asked for CSV twice");
    await blank(page);
    await obj(page, "Customers asked for CSV twice").waitFor();
    await page.getByRole("button", { name: "Share / invite" }).click();
    for (const who of ["lin", agentId]) {
      await page.getByLabel("Principal id").fill(who);
      await page.getByLabel("Role", { exact: true }).selectOption("editor");
      await page.getByRole("button", { name: "Grant" }).click();
      await page.locator(`[data-testid="grants"] li[data-principal="${who}"]`).waitFor();
    }
    await page.getByRole("button", { name: "Close", exact: true }).click();

    // 1. Plan and start a session on this canvas, with Lin.
    await page.getByTestId("work-toggle").click();
    await page.getByRole("tab", { name: "Sessions" }).click();
    const form = page.getByTestId("session-form");
    await form.getByLabel("Session title").fill("CSV export workshop");
    await form.getByLabel("Main").check();
    await form.getByLabel("lin", { exact: true }).check();
    await form.getByRole("button", { name: "Create session" }).click();
    const sessionDetail = page.getByTestId("session-detail");
    await sessionDetail.waitFor();
    assert.match(new URL(page.url()).pathname, /\/s\/se_/);
    await page.locator('[data-testid="canvas"]').waitFor(); // the canvas stays on screen
    await sessionDetail.getByRole("button", { name: "Start session" }).click();
    await page.locator('[data-testid="session-detail"][data-status="active"]').waitFor();

    // 2. Record a decision in the session, citing the note as evidence; accept it explicitly.
    await sessionDetail.getByRole("button", { name: "Record decision" }).click();
    const df = sessionDetail.getByTestId("decision-form");
    await df.getByLabel("Decision title").fill("Ship CSV export first");
    await df.getByLabel("Decision statement").fill("CSV in January; XLSX later.");
    await df.getByLabel("Evidence to add").selectOption({ label: "note: Customers asked for CSV twice" });
    await df.getByRole("button", { name: "Add" }).click();
    await df.getByRole("button", { name: "Propose" }).click();
    const sd = sessionDetail.getByTestId("session-decisions");
    await sd.locator('li[data-status="proposed"]', { hasText: "Ship CSV export first" }).click();
    const decision = page.getByTestId("decision-detail");
    await decision.waitFor();
    await decision.getByTestId("detail-status").getByText("proposed").waitFor();
    const decisionPath = new URL(page.url()).pathname;
    await decision.getByLabel("Decision note").fill("Agreed by the room");
    await decision.getByRole("button", { name: "Accept decision" }).click();
    await page.locator('[data-testid="decision-detail"][data-status="accepted"]').waitFor();
    await decision.getByText("Agreed by the room").waitFor();
    const evidence = decision.getByTestId("refs").locator('li[data-kind="object"]');
    assert.equal(await evidence.getAttribute("data-state"), "current");

    // 3. A commitment that follows from the decision, assigned to Lin, with a due date.
    await decision.getByRole("button", { name: "Add commitment" }).click();
    const cf = decision.getByTestId("commitment-form");
    await cf.getByLabel("Commitment title").fill("Write the CSV spec");
    await cf.getByLabel("Assignee").selectOption("lin");
    await cf.getByLabel("Due date").fill("2027-01-15");
    await cf.getByRole("button", { name: "Add commitment" }).click();
    await page.screenshot({ path: `${SHOTS}/16-decision-accepted-with-evidence.png` });

    // 4. Evidence links back to the canvas: the object is selected, the panel and the decision stay open.
    await evidence.getByRole("link").click();
    await page.locator('[data-testid="object"].selected', { hasText: "Customers asked for CSV twice" }).waitFor();
    assert.equal(await page.getByTestId("work-panel").isVisible(), true, "the Work panel keeps its place");
    await page.goBack();
    await page.getByTestId("decision-detail").waitFor();

    // 5. Complete the session from its page; its decision and commitment are listed with it.
    await decision.getByRole("link", { name: "open session" }).click();
    await page.locator('[data-testid="session-detail"][data-status="active"]').waitFor();
    await sessionDetail.getByTestId("session-commitments").getByText("Write the CSV spec").waitFor();
    await sessionDetail.getByRole("button", { name: "Complete session" }).click();
    await page.locator('[data-testid="session-detail"][data-status="completed"]').waitFor();
    await page.screenshot({ path: `${SHOTS}/15-session-completed.png` });

    // 6. Lin, returning later: My work shows the commitment, the session attended and what changed.
    await lin.page.goto(`${BASE}${wsPath}`);
    await lin.page.locator('[data-testid="canvas"]').waitFor();
    await lin.page.getByTestId("work-toggle").click();
    await lin.page.getByRole("tab", { name: "My work" }).click();
    const mine = lin.page.getByTestId("my-work");
    await mine.getByTestId("mine-assigned").getByText("Write the CSV spec").waitFor();
    await mine.getByTestId("mine-sessions").getByText("CSV export workshop").waitFor();
    await mine.getByTestId("mine-changes").locator('li[data-op="decision.accepted"]').waitFor();
    await lin.page.screenshot({ path: `${SHOTS}/17-my-work.png` });
    await mine.getByTestId("mark-seen").click();
    await mine.getByTestId("mine-changes").getByText("Nothing new.").waitFor();
    // Lin starts the work.
    await mine.getByTestId("mine-assigned").getByText("Write the CSV spec").click();
    await lin.page.getByTestId("commitment-detail").getByLabel("Move to status").selectOption("in_progress");
    await lin.page.locator('[data-testid="commitment-detail"][data-status="in_progress"]').waitFor();

    // 7. An agent arrives over HTTP, reads where things stand, and proposes a follow-up under its own name.
    const wsRid = (await rest("GET", `/v1/workspaces/${wsPath.split("/")[2]}`, token)).json.value.rid;
    const view = await rest("GET", `/v1/workspaces/${wsRid}/continuity`, token);
    assert.equal(view.status, 200, JSON.stringify(view.json));
    assert.deepEqual(view.json.value.decisions.accepted.items.map((d) => d.title), ["Ship CSV export first"]);
    assert.deepEqual(view.json.value.commitments.outstanding.items.map((c) => [c.title, c.status, c.assignee.id]), [["Write the CSV spec", "in_progress", "lin"]]);
    const proposal = await rest("POST", `/v1/workspaces/${wsRid}/decisions`, token, { title: "Offer JSON export next", refs: [{ kind: "decision", rid: decisionPath.split("/").pop(), relation: "related" }] });
    assert.equal(proposal.status, 201, JSON.stringify(proposal.json));

    // People see it at once, attributed to the agent, and still only proposed.
    await page.getByRole("tab", { name: "Overview" }).click();
    const proposed = page.getByTestId("ov-proposed");
    await proposed.getByText("Offer JSON export next").waitFor();
    await proposed.getByText(`proposed by ${agentId} (agent)`).waitFor();
    await page.getByTestId("ov-commitments").locator('li[data-status="in_progress"]', { hasText: "lin · due 2027-01-15" }).waitFor();
    await page.screenshot({ path: `${SHOTS}/18-continuity-overview.png` });

    // 8. Return later: a fresh page at the decision's address shows the same state.
    await page.goto(`${BASE}${decisionPath}`);
    await page.locator('[data-testid="decision-detail"][data-status="accepted"]').waitFor();
    await page.getByTestId("decision-detail").getByText("Agreed by the room").waitFor();
    await page.getByTestId("record-history").locator("summary").click();
    await page.getByTestId("record-history").getByText("accepted by Ada Lovelace").waitFor();

    // 9. Signed out, the same address shows nothing of the decision.
    const anon = await session(null);
    await anon.page.goto(`${BASE}${decisionPath}`);
    await anon.page.getByText(/not public|sign in/i).first().waitFor();
    assert.equal((await anon.page.content()).includes("Ship CSV export first"), false);
    await anon.ctx.close();

    for (const s of [ada, lin]) assert.deepEqual(s.errors, []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});
