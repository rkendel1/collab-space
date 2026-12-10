/**
 * Multiplayer browser tests (Slice 2) against a running server (E2E_BASE_URL, default http://localhost:3000),
 * started by scripts/e2e.mjs. Two browser contexts are two independently signed-in sessions (own cookie jars):
 * Ada and Lin. Nothing is mocked: presence, cursors, conflicts and invitations go through the real server.
 *
 *   node --test tests/e2e/collab.e2e.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.E2E_SCREENSHOTS ?? "docs/evidence/screenshots";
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
  await page.getByLabel("Signed in as").selectOption(user);
  await page.getByRole("heading", { name: "Workspaces" }).waitFor();
  return { ctx, page, errors };
}

async function newWorkspace(page, name) {
  await page.getByPlaceholder("Q1 launch").fill(name);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/w\//);
  await page.locator('[data-testid="canvas"]').waitFor();
  return page.url();
}

async function addNote(page, text) {
  await page.getByRole("toolbar").getByRole("button", { name: "Note" }).click();
  await page.getByLabel("Note text").fill(text);
  await blank(page);
  await obj(page, text.split("\n")[0]).waitFor();
}

/** Ada creates a workspace and invites Lin by link; Lin accepts. Returns both pages on the workspace. */
async function pair(name) {
  const ada = await session("ada");
  const lin = await session("lin");
  const url = await newWorkspace(ada.page, name);
  await ada.page.getByRole("button", { name: "Share / invite" }).click();
  await ada.page.getByLabel("Invitation role").selectOption("editor");
  await ada.page.getByRole("button", { name: "Create invite link" }).click();
  const link = await ada.page.getByLabel("Invite link").inputValue();
  await ada.page.getByRole("button", { name: "Close" }).click();
  await lin.page.goto(link);
  await lin.page.getByRole("button", { name: "Accept invitation" }).click();
  await lin.page.waitForURL(/\/w\//);
  await lin.page.locator('[data-testid="canvas"]').waitFor();
  return { ada, lin, url, link };
}

const avatars = (page) => page.getByTestId("participants").getByTestId("avatar");

test("invitation link: Lin accepts once; presence shows both people; the link cannot be reused or used after revocation", async () => {
  const { ada, lin, url, link } = await pair(`Invite ${Date.now()}`);
  try {
    await lin.page.getByTestId("access-level").getByText("Can edit").waitFor();
    assert.equal(new URL(lin.page.url()).pathname, new URL(url).pathname);
    assert.equal(new URL(lin.page.url()).hash, "", "the spent token is not left in the address bar");

    // Both appear to each other: one avatar per person, from independently authenticated sessions.
    for (const p of [ada.page, lin.page]) {
      await p.locator('[data-testid="avatar"][data-principal="lin"]').waitFor({ timeout: 15_000 });
      await p.locator('[data-testid="avatar"][data-principal="ada"]').waitFor({ timeout: 15_000 });
      await p.getByTestId("participant-count").getByText("2 here").waitFor();
      await p.getByTestId("presence-status").getByText("Connected").waitFor();
    }
    // A second tab of Lin's counts once.
    const lin2 = await lin.ctx.newPage();
    await lin2.goto(url);
    await lin2.locator('[data-testid="canvas"]').waitFor();
    await ada.page.waitForFunction(() => document.querySelector('[data-testid="avatar"][data-principal="lin"]')?.getAttribute("title")?.includes("2 tabs"), null, { timeout: 15_000 });
    assert.equal(await avatars(ada.page).count(), 2);
    await lin2.close();
    await ada.page.waitForFunction(() => !document.querySelector('[data-testid="avatar"][data-principal="lin"]')?.getAttribute("title")?.includes("2 tabs"), null, { timeout: 40_000 });

    // The owner sees how Lin got access, and the invitation as used.
    await ada.page.getByRole("button", { name: "Share / invite" }).click();
    await ada.page.getByTestId("grants").locator('li[data-principal="lin"]').getByText("by invitation").waitFor();
    await ada.page.getByTestId("invitations-done").getByText(/accepted by/).waitFor();
    await ada.page.screenshot({ path: `${SHOTS}/10-participants-and-invitations.png` });

    // The same link again: already used (Lin can still open the workspace: the grant, not the link, is what gives access).
    await lin.page.goto(link);
    await lin.page.getByTestId("invitation-state").getByText("This invitation was already used.").waitFor();
    await lin.page.getByRole("button", { name: "Open the workspace" }).waitFor();

    // A revoked invitation does not work.
    await ada.page.getByRole("button", { name: "Create invite link" }).click();
    const second = await ada.page.getByLabel("Invite link").inputValue();
    assert.notEqual(second, link);
    await ada.page.getByTestId("invitations").getByRole("button", { name: "Revoke" }).click();
    await ada.page.getByTestId("invitations").locator("li").waitFor({ state: "detached" });
    await lin.page.goto(second);
    await lin.page.getByTestId("invitation-state").getByText("The owner revoked this invitation.").waitFor();
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});

test("live cursors follow each viewer's own zoom and pan; selection and editing show who is doing what", async () => {
  const { ada, lin } = await pair(`Cursors ${Date.now()}`);
  try {
    await addNote(ada.page, "Target");
    await obj(lin.page, "Target").waitFor();
    // Different viewports: Ada zooms in and pans; Lin stays at 100%.
    await ada.page.getByRole("button", { name: "Zoom in" }).click();
    await ada.page.getByRole("button", { name: "Zoom in" }).click();
    await ada.page.mouse.move(1100, 650);
    await ada.page.mouse.down();
    await ada.page.mouse.move(1000, 560, { steps: 4 });
    await ada.page.mouse.up();

    // Lin points at the note's top-left corner; Ada sees Lin's cursor at that corner on Ada's own screen.
    const lb = await obj(lin.page, "Target").boundingBox();
    await lin.page.mouse.move(lb.x + 2, lb.y + 2);
    await lin.page.mouse.move(lb.x + 1, lb.y + 1);
    const cursor = ada.page.locator('[data-testid="remote-cursor"][data-principal="lin"]');
    await cursor.waitFor({ timeout: 15_000 });
    await ada.page.waitForTimeout(400); // the transition settles
    const ab = await obj(ada.page, "Target").boundingBox();
    const cb = await cursor.boundingBox();
    const zoom = 1.44;
    assert.ok(Math.abs(cb.x - (ab.x + 1 * zoom)) <= 4 && Math.abs(cb.y - (ab.y + 1 * zoom)) <= 4, `cursor at ${cb.x},${cb.y}; note corner at ${ab.x},${ab.y}`);
    await cursor.getByText("Lin").waitFor();
    // A tab never draws its own cursor back.
    assert.equal(await lin.page.locator('[data-testid="remote-cursor"][data-principal="lin"]').count(), 0);

    // Lin selects, then edits: Ada sees it on the note, in Lin's colour.
    await obj(lin.page, "Target").click({ position: { x: 10, y: 10 } });
    await obj(ada.page, "Target").getByTestId("remote-indicator").getByText(/Lin.* selected/).waitFor({ timeout: 15_000 });
    await obj(lin.page, "Target").dblclick({ position: { x: 10, y: 10 } });
    await obj(ada.page, "Target").getByTestId("remote-indicator").getByText(/Lin.* is editing/).waitFor({ timeout: 15_000 });
    await ada.page.screenshot({ path: `${SHOTS}/11-cursor-and-editing-indicator.png` });
    await lin.page.keyboard.press("Escape");
    await blank(lin.page);
    await obj(ada.page, "Target").getByTestId("remote-indicator").waitFor({ state: "detached", timeout: 15_000 });
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});

test("simultaneous text edits: the second save is refused, the draft is kept, and the user merges or keeps their version", async () => {
  const { ada, lin } = await pair(`Conflict ${Date.now()}`);
  try {
    await addNote(ada.page, "Line one\nLine two\nLine three");
    await obj(lin.page, "Line one").waitFor();

    // Both open the editor on the same revision.
    await obj(ada.page, "Line one").dblclick({ position: { x: 10, y: 10 } });
    await obj(lin.page, "Line one").dblclick({ position: { x: 10, y: 10 } });
    await ada.page.getByLabel("Note text").fill("Line one\nLine two\nLine three, said Ada");
    await lin.page.getByLabel("Note text").fill("Line one, said Lin\nLine two\nLine three");
    // Lin saves first.
    await blank(lin.page);
    await obj(lin.page, "Line one, said Lin").waitFor();
    // Ada is told while still editing, and nothing Ada typed is lost.
    await ada.page.getByTestId("edit-warning").waitFor({ timeout: 15_000 });
    assert.equal(await ada.page.getByLabel("Note text").inputValue(), "Line one\nLine two\nLine three, said Ada");
    await blank(ada.page);
    const dialog = ada.page.getByTestId("conflict-dialog");
    await dialog.waitFor();
    await dialog.getByTestId("conflict-mine").getByText("said Ada").waitFor();
    await dialog.getByTestId("conflict-theirs").getByText("said Lin").waitFor();
    await dialog.getByTestId("conflict-merged").waitFor();
    await ada.page.screenshot({ path: `${SHOTS}/12-conflict-dialog-mergeable.png` });
    await dialog.getByRole("button", { name: "Use both combined" }).click();
    await dialog.waitFor({ state: "detached" });
    // Both see the combined text.
    for (const p of [ada.page, lin.page]) await obj(p, "Line one, said Lin").getByText(/Line three, said Ada/).waitFor({ timeout: 15_000 });

    // Now both change the same line: no automatic combination; Lin keeps Lin's own version.
    await obj(ada.page, "said Lin").dblclick({ position: { x: 10, y: 10 } });
    await obj(lin.page, "said Lin").dblclick({ position: { x: 10, y: 10 } });
    await ada.page.getByLabel("Note text").fill("Ada rewrote everything");
    await lin.page.getByLabel("Note text").fill("Lin rewrote everything");
    await blank(ada.page);
    await obj(ada.page, "Ada rewrote everything").waitFor();
    await blank(lin.page);
    const d2 = lin.page.getByTestId("conflict-dialog");
    await d2.waitFor();
    assert.equal(await d2.getByTestId("conflict-merged").count(), 0, "overlapping edits are not merged");
    await d2.getByText("cannot be combined automatically").waitFor();
    await lin.page.screenshot({ path: `${SHOTS}/13-conflict-dialog-overlap.png` });
    // Manual reconcile, prefilled with Lin's own text.
    await d2.getByRole("button", { name: "Reconcile manually" }).click();
    const box = lin.page.getByLabel("Reconciled text");
    assert.equal(await box.inputValue(), "Lin rewrote everything");
    await box.fill("Ada and Lin agreed on this");
    await d2.getByRole("button", { name: "Save reconciled version" }).click();
    await d2.waitFor({ state: "detached" });
    for (const p of [ada.page, lin.page]) await obj(p, "Ada and Lin agreed on this").waitFor({ timeout: 15_000 });
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});

test("simultaneous moves: a stale move is held, not lost; unrelated fields (move vs. text) do not conflict", async () => {
  const { ada, lin } = await pair(`Moves ${Date.now()}`);
  try {
    await addNote(ada.page, "Mover");
    await obj(lin.page, "Mover").waitFor();
    const startLeft = await obj(ada.page, "Mover").evaluate((el) => parseFloat(el.style.left));

    // Ada starts dragging (the gesture is based on the current revision)…
    const ab = await obj(ada.page, "Mover").boundingBox();
    await ada.page.mouse.move(ab.x + 10, ab.y + 10);
    await ada.page.mouse.down();
    await ada.page.mouse.move(ab.x + 10 + 200, ab.y + 10, { steps: 5 });
    // …while Lin moves it elsewhere and commits first.
    const lb = await obj(lin.page, "Mover").boundingBox();
    await lin.page.mouse.move(lb.x + 10, lb.y + 10);
    await lin.page.mouse.down();
    await lin.page.mouse.move(lb.x + 10, lb.y + 10 + 150, { steps: 5 });
    await lin.page.mouse.up();
    await lin.page.waitForFunction((l) => [...document.querySelectorAll('[data-testid="object"]')].some((e) => e.textContent.includes("Mover") && e.dataset.revision === "2"), startLeft);
    await ada.page.mouse.up();
    const notice = ada.page.getByTestId("conflict-notice");
    await notice.getByText(/Lin.*changed this note \(geometry\)/).waitFor({ timeout: 15_000 });
    // Ada's draft stays on screen until Ada decides.
    assert.equal(await obj(ada.page, "Mover").evaluate((el) => parseFloat(el.style.left)), startLeft + 200);
    await ada.page.screenshot({ path: `${SHOTS}/14-move-conflict.png` });
    await notice.getByRole("button", { name: "Apply my change" }).click();
    await notice.waitFor({ state: "detached" });
    await lin.page.waitForFunction((x) => [...document.querySelectorAll('[data-testid="object"]')].some((e) => e.textContent.includes("Mover") && parseFloat(e.style.left) === x), startLeft + 200, { timeout: 15_000 });

    // Field independence: Lin edits the text while Ada moves it; both changes land, no dialog, no notice.
    await obj(lin.page, "Mover").dblclick({ position: { x: 10, y: 10 } });
    await lin.page.getByLabel("Note text").fill("Mover, renamed by Lin");
    const b2 = await obj(ada.page, "Mover").boundingBox();
    await ada.page.mouse.move(b2.x + 10, b2.y + 10);
    await ada.page.mouse.down();
    await ada.page.mouse.move(b2.x + 10 + 40, b2.y + 10 + 40, { steps: 4 });
    await ada.page.mouse.up();
    await blank(lin.page);
    for (const p of [ada.page, lin.page]) await obj(p, "Mover, renamed by Lin").waitFor({ timeout: 15_000 });
    await ada.page.waitForTimeout(500);
    assert.equal(await ada.page.getByTestId("conflict-notice").count(), 0);
    assert.equal(await lin.page.getByTestId("conflict-dialog").count(), 0);
    const left = await obj(lin.page, "Mover, renamed by Lin").evaluate((el) => parseFloat(el.style.left));
    assert.equal(left, startLeft + 240, "Ada's move and Lin's text both landed");
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});

test("deleted while editing: the text is kept and can be put back; revoking Lin ends Lin's access and presence", async () => {
  const { ada, lin } = await pair(`Revoke ${Date.now()}`);
  try {
    await addNote(ada.page, "Soon gone");
    await obj(lin.page, "Soon gone").dblclick({ position: { x: 10, y: 10 } });
    await lin.page.getByLabel("Note text").fill("Lin's unsaved words");
    await obj(ada.page, "Soon gone").click({ position: { x: 10, y: 10 } });
    await ada.page.keyboard.press("Delete");
    const dialog = lin.page.getByTestId("conflict-dialog");
    await dialog.waitFor({ timeout: 15_000 });
    assert.equal(await dialog.getAttribute("data-kind"), "deleted");
    await dialog.getByText("Lin's unsaved words").waitFor();
    await dialog.getByRole("button", { name: "Put it back as a new note" }).click();
    for (const p of [ada.page, lin.page]) await obj(p, "Lin's unsaved words").waitFor({ timeout: 15_000 });

    // Revoke: Lin's workspace closes, Lin's presence ends at once (not after the lease would expire).
    await ada.page.locator('[data-testid="avatar"][data-principal="lin"]').waitFor({ timeout: 15_000 });
    await ada.page.getByRole("button", { name: "Share / invite" }).click();
    await ada.page.getByTestId("grants").locator('li[data-principal="lin"]').getByRole("button", { name: "Revoke" }).click();
    await lin.page.getByTestId("access-screen").waitFor({ timeout: 15_000 });
    await ada.page.locator('[data-testid="avatar"][data-principal="lin"]').waitFor({ state: "detached", timeout: 15_000 });
    assert.equal(await lin.page.locator('[data-testid="object"]').count(), 0);
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});

test("a dropped connection: the tab shows it is reconnecting, rejoins on its own, and keeps an unsaved edit", async () => {
  const { ada, lin } = await pair(`Reconnect ${Date.now()}`);
  try {
    await addNote(ada.page, "Offline edit");
    await obj(lin.page, "Offline edit").dblclick({ position: { x: 10, y: 10 } });
    await lin.page.getByLabel("Note text").fill("Typed while the network was down");
    await lin.ctx.setOffline(true);
    await lin.page.getByTestId("presence-status").getByText("Reconnecting…").waitFor({ timeout: 20_000 });
    await lin.ctx.setOffline(false);
    await lin.page.getByTestId("presence-status").getByText("Connected").waitFor({ timeout: 30_000 });
    // Still present to Ada (rejoined, or the lease never lapsed), and the editor still holds the text.
    await ada.page.locator('[data-testid="avatar"][data-principal="lin"]').waitFor({ timeout: 15_000 });
    assert.equal(await lin.page.getByLabel("Note text").inputValue(), "Typed while the network was down");
    await blank(lin.page);
    for (const p of [ada.page, lin.page]) await obj(p, "Typed while the network was down").waitFor({ timeout: 15_000 });
    assert.deepEqual([...ada.errors, ...lin.errors], []);
  } finally {
    await ada.ctx.close();
    await lin.ctx.close();
  }
});
