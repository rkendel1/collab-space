/**
 * Browser tests against a running server (E2E_BASE_URL, default http://localhost:3000), started by
 * scripts/e2e.mjs. Real browser, real server, real FeltDB. Each browser context is a separate session
 * (its own cookie jar), standing in for a different person on a different machine.
 *
 *   node --test tests/e2e/browser.e2e.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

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
const boxOf = async (locator) => {
  const style = await locator.evaluate((el) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) }));
  return style;
};
/** Waits until the server's record (not a local draft) has the expected geometry: reload and read. */
async function reloadAndBox(page, text) {
  await page.reload();
  await obj(page, text).waitFor();
  return boxOf(obj(page, text));
}

async function newWorkspace(page, name) {
  await page.goto(`${BASE}/`);
  await page.getByRole("heading", { name: "Workspaces" }).waitFor();
  await page.getByPlaceholder("Q1 launch").fill(name);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/w\//);
  await page.locator('[data-testid="canvas"]').waitFor();
  return new URL(page.url()).pathname;
}

async function addNote(page, text) {
  await page.getByRole("toolbar").getByRole("button", { name: "Note" }).click();
  const editor = page.getByLabel("Note text");
  await editor.waitFor();
  await editor.fill(text);
  await blankAt(page); // background: blur → save
  await obj(page, text).waitFor();
}

test("create a workspace, add/edit/move/resize/delete objects, and restore exactly after refresh", async () => {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    const name = `E2E Board ${Date.now()}`;
    const path = await newWorkspace(page, name);
    assert.match(path, /^\/w\/e2e-board-\d+$/);
    await page.getByTestId("workspace-name").getByText(name).waitFor();

    await addNote(page, "First note");

    // A card with a title and body.
    await page.getByRole("toolbar").getByRole("button", { name: "Card" }).click();
    await page.getByLabel("Card title").fill("Card A");
    await page.getByLabel("Card body").fill("Details of A");
    await blankAt(page);
    await obj(page, "Card A").waitFor();

    // A link, through the dialog.
    await page.getByRole("toolbar").getByRole("button", { name: "Link" }).click();
    await page.getByLabel("URL (https://…)").fill("https://example.com/spec");
    await page.getByLabel("Title (optional)").fill("The spec");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await obj(page, "The spec").waitFor();

    // Move the note by dragging it.
    const before = await boxOf(obj(page, "First note"));
    const b = await obj(page, "First note").boundingBox();
    // Grab it by its top-left corner: newer objects overlap its centre.
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 10 + 120, b.y + 10 + 80, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    let after = await reloadAndBox(page, "First note");
    assert.deepEqual([after.left, after.top], [before.left + 120, before.top + 80], "moved position persisted");

    // Resize it with the handle.
    await obj(page, "First note").click({ position: { x: 10, y: 10 } });
    const h = await page.getByTestId("resize").boundingBox();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 60, h.y + h.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    after = await reloadAndBox(page, "First note");
    assert.deepEqual([after.width, after.height], [before.width + 60, before.height + 40], "resized size persisted");

    // Edit the note's text in place.
    await obj(page, "First note").dblclick({ position: { x: 10, y: 10 } });
    await page.getByLabel("Note text").fill("First note, edited");
    await blankAt(page);
    await obj(page, "First note, edited").waitFor();

    // Delete the card with the keyboard. (Clear the selection first: a selected object is drawn on top, and the
    // edited note, moved and enlarged above, now overlaps the card.)
    await blankAt(page);
    await obj(page, "Card A").click();
    await page.keyboard.press("Delete");
    await obj(page, "Card A").waitFor({ state: "detached" });

    // Refresh: the exact workspace comes back from the server.
    const final = await reloadAndBox(page, "First note, edited");
    assert.deepEqual(final, { left: before.left + 120, top: before.top + 80, width: before.width + 60, height: before.height + 40 });
    assert.equal(await page.locator('[data-testid="object"]').count(), 2);
    assert.equal(await obj(page, "Card A").count(), 0);
    await page.screenshot({ path: `${SHOTS}/01-canvas-after-refresh.png` });

    // A second canvas, and switching between them.
    // A stack-ui Dialog asks for the name (no browser prompt).
    await page.getByRole("button", { name: "New canvas" }).click();
    const named = page.getByRole("dialog", { name: "New canvas" });
    await named.getByLabel("Canvas name").fill("Research");
    await named.getByRole("button", { name: "Create canvas" }).click();
    await page.getByRole("tab", { name: "Research", selected: true }).waitFor();
    await addNote(page, "On the research canvas");
    await page.getByRole("tab", { name: "Main", exact: true }).click();
    await obj(page, "First note, edited").waitFor();
    assert.equal(await obj(page, "On the research canvas").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test("share the URL: a second browser session requests access, is approved, collaborates live, and is revoked", async () => {
  const owner = await browser.newContext({ viewport });
  const other = await browser.newContext({ viewport });
  const anon = await browser.newContext({ viewport });
  try {
    const a = await owner.newPage();
    const path = await newWorkspace(a, `Shared ${Date.now()}`);
    await addNote(a, "Owner's note");
    await a.getByRole("button", { name: "Share" }).click();
    const url = await a.getByLabel("Workspace URL").inputValue();
    assert.equal(new URL(url).pathname, path);
    assert.match(await a.getByLabel("Identity (independent of any host)").inputValue(), /^urn:collab-space:workspace:ws_/);
    await a.screenshot({ path: `${SHOTS}/02-share-panel.png` });

    // Another session opens the URL: private, nothing shown.
    const b = await other.newPage();
    await b.goto(url);
    await b.getByTestId("access-screen").getByText("This workspace is private").waitFor();
    assert.equal(await b.locator('[data-testid="object"]').count(), 0);
    // Signs in as Lin: still no access; a URL grants nothing.
    await b.getByLabel("Signed in as").selectOption("lin");
    await b.getByText("You don’t have access yet").waitFor();
    await b.getByPlaceholder("A note for the owner (optional)").fill("Can I help?");
    await b.getByRole("button", { name: "Request access" }).click();
    await b.getByTestId("request-status").waitFor();
    await b.screenshot({ path: `${SHOTS}/03-access-requested.png` });

    // The owner sees the request (live) and approves it.
    const requests = a.getByTestId("requests");
    await requests.getByText("lin").waitFor();
    await requests.getByRole("button", { name: "Approve" }).click();
    await a.getByTestId("grants").getByText("lin", { exact: true }).waitFor();

    // Lin's view opens without a reload, and they can edit.
    await obj(b, "Owner's note").waitFor({ timeout: 15_000 });
    await b.getByTestId("access-level").getByText("Can edit").waitFor();
    await addNote(b, "Lin's note");
    // The owner sees Lin's note arrive live.
    await obj(a, "Lin's note").waitFor({ timeout: 15_000 });
    await a.screenshot({ path: `${SHOTS}/04-live-collaboration.png` });

    // Public read-only: an anonymous session can read but has no editing tools.
    await a.getByLabel("Anyone with the address can read (public, read-only)").click(); // server-controlled: wait for the server's answer, not the checkbox
    await a.locator('[data-testid="visibility"][data-visibility="public"]').waitFor();
    const c = await anon.newPage();
    await c.goto(url);
    await obj(c, "Lin's note").waitFor();
    await c.getByTestId("access-level").getByText("Read only").waitFor();
    assert.equal(await c.getByRole("toolbar").count(), 0);
    await a.getByLabel("Anyone with the address can read (public, read-only)").click();
    await a.locator('[data-testid="visibility"][data-visibility="private"]').waitFor();
    await c.reload();
    await c.getByTestId("access-screen").waitFor();

    // Revoke Lin: their session loses access on its next read (live).
    await a.getByTestId("grants").locator('li[data-principal="lin"]').getByRole("button", { name: "Revoke" }).click();
    await b.getByTestId("access-screen").waitFor({ timeout: 15_000 });
    assert.equal(await b.locator('[data-testid="object"]').count(), 0);
  } finally {
    await owner.close();
    await other.close();
    await anon.close();
  }
});

test("an object address opens the workspace focused on that object", async () => {
  const ctx = await browser.newContext({ viewport });
  try {
    const page = await ctx.newPage();
    const path = await newWorkspace(page, `Addressed ${Date.now()}`);
    await addNote(page, "Find me");
    const rid = await obj(page, "Find me").getAttribute("data-rid");
    await page.goto(`${BASE}${path}/o/${rid}`);
    await obj(page, "Find me").waitFor();
    assert.match((await obj(page, "Find me").getAttribute("class")) ?? "", /selected/);
  } finally {
    await ctx.close();
  }
});

test("zoom and pan change only the view; signing out and back in restores the same workspace", async () => {
  const ctx = await browser.newContext({ viewport });
  try {
    const page = await ctx.newPage();
    const path = await newWorkspace(page, `View ${Date.now()}`);
    await addNote(page, "Stays put");
    const before = await boxOf(obj(page, "Stays put"));
    const layer = page.locator('[data-testid="canvas"] .collab-space-layer');
    const transform = () => layer.evaluate((el) => el.style.transform);

    // Zoom in twice and out once: 100% → 120% → 144% → 120%.
    const level = page.getByTestId("zoom-level");
    const start = await level.textContent();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom out" }).click();
    const zoomed = await level.textContent();
    assert.notEqual(zoomed, start);
    assert.match(await transform(), /scale\(1\.2\)/);

    // Pan: drag the empty background.
    const t0 = await transform();
    await page.mouse.move(1100, 650);
    await page.mouse.down();
    await page.mouse.move(1000, 600, { steps: 5 });
    await page.mouse.up();
    assert.notEqual(await transform(), t0, "dragging the background pans the view");

    // The object's stored geometry did not change: view state is not workspace state.
    assert.deepEqual(await reloadAndBox(page, "Stays put"), before);

    // Sign out: the private workspace is closed to this browser.
    await page.getByLabel("Signed in as").selectOption("");
    await page.getByRole("button", { name: "Request access" }).or(page.getByText(/sign in/i).first()).first().waitFor();
    assert.equal(await obj(page, "Stays put").count(), 0);

    // Sign back in as the owner: everything is there.
    await page.getByLabel("Signed in as").selectOption("ada");
    await page.goto(`${BASE}${path}`);
    await obj(page, "Stays put").waitFor();
    assert.deepEqual(await boxOf(obj(page, "Stays put")), before);
  } finally {
    await ctx.close();
  }
});

test("a package is introduced through the canvas from its artifact's manifest; the object shows the workspace's instance, not the package", async () => {
  const manifest = readFileSync(new URL("../fixtures/checklist-1.0.0.manifest.json", import.meta.url), "utf8");
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  try {
    await newWorkspace(page, `Packages ${Date.now()}`);
    await page.getByRole("toolbar").getByRole("button", { name: "App" }).click();
    await page.getByRole("tab", { name: "Package manifest" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a package" });
    await dialog.waitFor();
    // Not an artifact: refused by name, nothing is added.
    await dialog.getByLabel("Package manifest (manifest.json)").fill('{"format":"something/1"}');
    await dialog.getByText(/expected appboundry\.app\/1/).waitFor();
    // The real artifact's manifest: identity and declarations are read from it; the configuration contract becomes fields.
    await dialog.getByLabel("Package manifest (manifest.json)").fill(manifest);
    const identity = dialog.getByTestId("package-identity");
    await identity.getByText("checklist@1.0.0").waitFor();
    await identity.getByText(/checklists, items/).waitFor();
    // The contract requires a title: the field is required, so submitting without one sends nothing.
    await dialog.getByRole("button", { name: "Add to canvas" }).click();
    assert.equal(await dialog.getByLabel("title").evaluate((el) => el.validity.valueMissing), true);
    assert.equal(await page.getByTestId("package-instance").count(), 0);
    await dialog.getByLabel("title").fill("Launch checks");
    await dialog.getByLabel("maxItems").fill("5");
    await page.screenshot({ path: `${SHOTS}/19-package-introduce.png` });
    await dialog.getByRole("button", { name: "Add to canvas" }).click();
    await dialog.waitFor({ state: "detached" });
    const shown = page.getByTestId("package-instance");
    await shown.waitFor();
    assert.match(await shown.getAttribute("data-instance"), /^pi_/);
    assert.match(await shown.getByTestId("package-ref").textContent(), /checklist@1\.0\.0 sha256 [0-9a-f]{12}…/);
    await shown.getByText("Launch checks").first().waitFor();
    await shown.getByText("Not bound to a host").waitFor();
    // The canvas object's own content is only the instance id: the workspace's instance holds the rest.
    const rid = await page.locator('[data-testid="object"][data-type="app"]').getAttribute("data-rid");
    assert.notEqual(rid, await shown.getAttribute("data-instance"));
    await blankAt(page);
    await page.screenshot({ path: `${SHOTS}/20-package-instance-on-canvas.png` });
    // It survives a reload: it is stored, not drawn.
    await page.reload();
    await page.getByTestId("package-instance").getByText("Launch checks").first().waitFor();
  } finally {
    await ctx.close();
  }
});
