/**
 * The canvas toolset in a real browser against a running server (E2E_BASE_URL): shapes, connectors, links,
 * multi-select, undo/redo, drawing, frames, templates, comments, apps by address, export and presentation.
 *
 *   node --test tests/e2e/canvas.e2e.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.E2E_SCREENSHOTS ?? "docs/evidence/screenshots";
mkdirSync(SHOTS, { recursive: true });

let browser, ctx, page;
const errors = [];
before(async () => {
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true });
  page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource|frame|X-Frame|stroke-width/i.test(m.text()) && errors.push(m.text()));
});
after(async () => {
  await browser?.close();
});

const items = (type) => page.locator(type ? `[data-testid="object"][data-type="${type}"]` : '[data-testid="object"]');
const connectors = () => page.getByTestId("connector");
const toolbar = () => page.getByRole("toolbar");
const tool = (name) => toolbar().getByRole("button", { name, exact: true }).click();
const bar = () => page.getByRole("group", { name: "Selected object" });
const box = async (locator) => await locator.boundingBox();
const centre = (b) => [b.x + b.width / 2, b.y + b.height / 2];
async function eventually(check, what) {
  const until = Date.now() + 8000;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      /* try again */
    }
    if (Date.now() > until) assert.fail(`timed out: ${what}`);
    await page.waitForTimeout(100);
  }
}
async function count(locator, n, what) {
  let seen;
  await eventually(async () => (seen = await locator.count()) === n, `${what}: ${n}`).catch(() => assert.fail(`${what}: expected ${n}, saw ${seen}`));
}
async function drag(from, to, { shift = false } = {}) {
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
  if (shift) await page.keyboard.up("Shift");
}
async function workspace(name) {
  await page.goto(`${BASE}/`);
  await page.getByPlaceholder("Q1 launch").fill(`${name} ${Date.now()}`);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/w\//);
  await page.getByTestId("canvas").waitFor();
}
const escape = () => page.keyboard.press("Escape");
async function shape(name, dx, dy) {
  await tool("Shapes");
  await page.getByRole("group", { name: "Shapes" }).getByRole("button", { name, exact: true }).click();
  await eventually(async () => (await page.locator('[data-testid="object"].selected').count()) === 1, "new shape selected");
  const added = page.locator('[data-testid="object"].selected');
  const rid = await added.getAttribute("data-rid");
  const it = page.locator(`[data-rid="${rid}"]`);
  const [x, y] = centre(await box(it));
  await drag([x, y], [x + dx, y + dy]);
  await eventually(async () => Math.abs(centre(await box(it))[0] - x - dx) < 3, "shape moved");
  await escape();
  return it;
}

test("shapes and connectors: draw them, style them, keep them across reload, delete and undo", async () => {
  await workspace("Shapes");
  const a = await shape("Rectangle", -300, -100);
  const b = await shape("Diamond", 150, -100);
  const c = await shape("Ellipse", -100, 180);

  await tool("Connect");
  await page.mouse.click(...centre(await box(a)));
  await page.mouse.click(...centre(await box(b)));
  await count(connectors(), 1, "connected with the connector tool");
  await tool("Select");
  await escape();

  // From a connection point of the selected shape.
  await page.mouse.click(...centre(await box(b)));
  await drag(centre(await box(page.getByTestId("anchor-bottom"))), centre(await box(c)));
  await count(connectors(), 2, "connected by dragging from a connection point");

  // Label and line type.
  await escape();
  await connectors().first().locator(".collab-space-hit").click({ force: true, position: undefined });
  const panel = page.getByRole("group", { name: "Selected connector" });
  await panel.waitFor();
  await panel.getByLabel("Label").fill("depends on");
  await panel.getByLabel("Label").press("Enter");
  await eventually(async () => (await connectors().first().textContent()).includes("depends on"), "label drawn");
  await panel.getByLabel("Line").selectOption("elbow");
  // An elbow is drawn with straight segments only.
  await eventually(async () => !(await connectors().first().locator(".collab-space-hit").getAttribute("d")).includes("C"), "line type changed");
  await page.screenshot({ path: `${SHOTS}/canvas-connectors.png` });

  await page.reload();
  await count(connectors(), 2, "connectors persisted");
  await eventually(async () => (await connectors().allTextContents()).join().includes("depends on"), "label persisted");

  // Deleting an end removes its connectors; undo brings the item and both lines back.
  await page.mouse.click(...centre(await box(items("shape").filter({ has: page.locator("path") }).nth(1))));
  await page.keyboard.press("Delete");
  await count(items("shape"), 2, "shape deleted");
  await count(connectors(), 0, "its connectors went with it");
  await page.keyboard.press("ControlOrMeta+z");
  await count(items("shape"), 3, "undo restored the shape");
  await count(connectors(), 2, "undo restored its connectors");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await count(items("shape"), 2, "redo deleted again");
  await page.keyboard.press("ControlOrMeta+z");
  await count(connectors(), 2, "undo once more");
});

test("several items: area select, move, group, duplicate, copy and paste, lock, undo", async () => {
  await workspace("Many");
  const a = await shape("Rectangle", -250, 0);
  const b = await shape("Hexagon", 100, 0);
  const area = await box(page.getByTestId("canvas"));
  await drag([area.x + 200, area.y + 100], [area.x + area.width - 200, area.y + area.height - 100], { shift: true });
  await count(page.locator('[data-testid="object"].selected'), 2, "area selection");
  const [ax, ay] = centre(await box(a));
  const [bx] = centre(await box(b));
  await drag([ax, ay], [ax + 40, ay + 120]);
  await eventually(async () => Math.abs(centre(await box(b))[0] - bx - 40) < 3, "the whole selection moved");
  await page.keyboard.press("ControlOrMeta+z");
  await eventually(async () => Math.abs(centre(await box(b))[0] - bx) < 3, "undo moved both back");

  await bar().getByRole("button", { name: "Group", exact: true }).click();
  await bar().getByRole("button", { name: "Ungroup" }).waitFor();
  await escape();
  await page.mouse.click(...centre(await box(a)));
  await count(page.locator('[data-testid="object"].selected'), 2, "a group is selected together");

  await page.keyboard.press("ControlOrMeta+d");
  await count(items("shape"), 4, "duplicated");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await count(items("shape"), 6, "pasted");
  await page.keyboard.press("ControlOrMeta+a");
  await count(page.locator('[data-testid="object"].selected'), 6, "select all");
  await bar().getByRole("button", { name: "Lock", exact: true }).click();
  await count(page.locator('[data-testid="object"].locked'), 6, "locked");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(400);
  assert.equal(await items("shape").count(), 6, "locked items are not deleted");
  await bar().getByRole("button", { name: "Unlock" }).click();
  await count(page.locator('[data-testid="object"].locked'), 0, "unlocked");
  await page.keyboard.press("Delete");
  await count(items(), 0, "deleted");
});

test("notes, text, table, frame, stamp, drawing, comment, item links, templates, presentation and export", async () => {
  await workspace("Toolset");
  const area = await box(page.getByTestId("canvas"));

  await page.mouse.dblclick(area.x + 400, area.y + 200);
  await page.getByLabel("Note text").fill("Written by double-click");
  await page.keyboard.press("Escape");
  await count(items("note"), 1, "sticky by double-click");

  await tool("Table");
  await count(items("table"), 1, "table");
  await escape();

  await tool("Draw");
  await page.getByRole("group", { name: "Drawing tools" }).getByRole("button", { name: "Pen", exact: true }).click();
  await drag([area.x + 250, area.y + 600], [area.x + 450, area.y + 650]);
  await count(items("draw"), 1, "pen stroke");
  await page.getByRole("group", { name: "Drawing tools" }).getByRole("button", { name: "Arrow", exact: true }).click();
  await drag([area.x + 500, area.y + 600], [area.x + 700, area.y + 600]);
  await count(items("draw"), 2, "arrow");
  await tool("Select");

  await tool("Stamp");
  await page.getByRole("group", { name: "Stamps" }).getByRole("button", { name: "Stamp 👍" }).click();
  await count(items("stamp"), 1, "stamp");
  await escape();

  await tool("Comment");
  const thread = page.getByTestId("comment-thread");
  await thread.getByLabel("Comment").fill("Is this right?");
  await thread.getByRole("button", { name: "Post comment" }).click();
  await thread.getByText("Is this right?").waitFor();
  await thread.getByText("Ada Lovelace").waitFor();
  await thread.getByLabel("Reply").fill("Yes");
  await thread.getByRole("button", { name: "Post reply" }).click();
  await thread.getByText("Yes", { exact: true }).waitFor();
  await thread.getByRole("button", { name: "Close comment" }).click();
  await count(items("comment"), 1, "one pin for the thread");

  // Link the note to the table, then follow the link.
  await page.mouse.click(...centre(await box(items("note"))));
  await bar().getByRole("button", { name: "Item link" }).click();
  const dialog = page.getByRole("dialog", { name: "Link this item" });
  const target = await dialog.getByLabel("In this workspace").locator("option").filter({ hasText: /^table:/ }).getAttribute("value");
  await dialog.getByLabel("In this workspace").selectOption(target);
  await dialog.getByRole("button", { name: "Save link" }).click();
  await items("note").getByRole("button", { name: "Open link" }).click();
  await page.waitForURL(/\/o\/ob_/);
  await eventually(async () => (await items("table").getAttribute("class")).includes("selected"), "the link opened its target");

  await escape();
  await tool("Templates");
  await page.getByRole("group", { name: "Templates" }).getByRole("button", { name: "Flowchart" }).click();
  await count(connectors(), 4, "template with connectors");
  await tool("Templates");
  await page.getByRole("group", { name: "Templates" }).getByRole("button", { name: "Kanban" }).click();
  await count(items("frame"), 3, "kanban frames");
  await page.getByRole("button", { name: "Fit" }).click();
  await page.getByRole("button", { name: "Map" }).click();
  await page.getByTestId("minimap").waitFor();
  await page.screenshot({ path: `${SHOTS}/canvas-toolset.png` });

  // A frame carries what is on it.
  const title = items("frame").first().locator(".collab-space-frame-title");
  const sticky = items("note").filter({ hasNotText: "Written" }).first();
  const before = await box(sticky);
  const t = await box(title);
  await drag([t.x + 20, t.y + t.height / 2], [t.x + 20, t.y + t.height / 2 - 40]);
  await eventually(async () => (await box(sticky)).y < before.y - 20, "the frame moved its sticky");

  await page.getByRole("button", { name: "Find" }).click();
  await page.getByLabel("Find on this canvas").fill("double-click");
  await page.getByRole("search").getByText("1 found").waitFor();
  await page.getByRole("button", { name: "Close search" }).click();

  await page.getByRole("button", { name: "Present" }).click();
  await page.getByText("1 / 3").waitFor();
  await page.keyboard.press("ArrowRight");
  await page.getByText("2 / 3").waitFor();
  await page.getByRole("button", { name: "Stop presenting" }).click();

  for (const kind of ["SVG", "PNG"]) {
    await page.getByRole("button", { name: "Export" }).click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: kind, exact: true }).click()]);
    const bytes = readFileSync(await file.path());
    assert.ok(bytes.length > 2000, `${kind} export has content`);
    if (kind === "SVG") assert.match(bytes.toString(), /Written by double-click/);
    await file.saveAs(`${SHOTS}/canvas-export.${kind.toLowerCase()}`);
  }

  await page.reload();
  await count(items("frame"), 3, "everything persisted");
  await count(items("draw"), 2, "drawings persisted");
});

test("an application is added by its address, without a manifest", async () => {
  await workspace("Apps");
  await tool("App");
  const dialog = page.getByRole("dialog", { name: "Add an application" });
  await dialog.getByLabel(/Application address/).fill(`${new URL(BASE).host}/favicon.png`);
  await dialog.getByLabel("Name (optional)").fill("Our app");
  await dialog.getByRole("button", { name: "Add to canvas" }).click();
  await count(items("embed"), 1, "embedded app");
  const frame = items("embed").locator("iframe");
  // Our own origin is never embedded with its origin kept: it could reach this session.
  assert.doesNotMatch(await frame.getAttribute("sandbox"), /allow-same-origin/);
});

test("no page errors", () => assert.deepEqual(errors, []));
