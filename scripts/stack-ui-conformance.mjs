#!/usr/bin/env node
// The stack-ui foundation-use gate for Collab Space (stack-ui contract §10.1).
//
// 1. Renders the app's main screens in a real browser against a running server and saves each
//    rendered document (a client-rendered app is checked from snapshots of its markup).
// 2. Runs stack-ui's conformance tool in app mode over those snapshots, this product's own
//    stylesheet and its own source, with the exception register stack-exceptions.json.
//
//   node scripts/stack-ui-conformance.mjs                  (server at E2E_BASE_URL, default :3000)
//   STACK_UI_CONFORMANCE=<path to conformance.mjs> node scripts/stack-ui-conformance.mjs
//
// Collab Space is not a Boundry portfolio product. stack-ui 0.11.0's tool accepts only portfolio
// ids, so it cannot check this app at all; the tool's --independent mode (proposed to stack-ui,
// docs/STACK-UI.md) checks an app outside the portfolio under its own id. Until a released
// @stack-ui/core has it, point STACK_UI_CONFORMANCE at a stack-ui checkout that does; without it
// this script says so and exits 2 (blocked), never 0.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
// Snapshots go outside the dev server's watch: a file written inside the project reloads the page mid-run.
const OUT = resolve(process.env.STACK_UI_SNAPSHOTS ?? join(root, "node_modules/.cache/stack-ui-snapshots"));
const tool = process.env.STACK_UI_CONFORMANCE ? resolve(process.env.STACK_UI_CONFORMANCE) : join(root, "node_modules/@stack-ui/core/bin/conformance.mjs");

if (!existsSync(tool)) {
  console.error(`stack-ui conformance: no tool at ${tool}`);
  process.exit(2);
}
if (!readFileSync(tool, "utf8").includes("--independent")) {
  const version = JSON.parse(readFileSync(join(root, "node_modules/@stack-ui/core/package.json"), "utf8")).version;
  console.error(
    `stack-ui conformance: BLOCKED. The tool at ${tool} (@stack-ui/core ${version}) accepts only Boundry portfolio ids, and ` +
      "Collab Space is not one. It needs the --independent mode proposed to stack-ui (docs/STACK-UI.md). " +
      "Set STACK_UI_CONFORMANCE to a conformance.mjs that has it.",
  );
  process.exit(2);
}

// ---- 1. Rendered snapshots of each screen ------------------------------------------------------
const { chromium } = require("playwright");
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const shots = [];
const snap = async (page, name) => {
  const file = join(OUT, `${name}.html`);
  writeFileSync(file, `<!doctype html>\n${await page.evaluate(() => document.documentElement.outerHTML)}`);
  shots.push(file);
};
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (process.env.DEBUG_SNAPSHOTS) page.on("console", (m) => console.error("console", m.type(), m.text().slice(0, 300)));
  await page.goto(`${BASE}/`);
  await page.getByRole("heading", { name: "Workspaces" }).waitFor();
  await snap(page, "home");
  await page.getByPlaceholder("Q1 launch").fill(`Conformance ${Date.now()}`);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/w\//, { waitUntil: "commit" }).catch(async (error) => {
    console.error(`snapshot: no workspace page after create; at ${page.url()}:\n${(await page.locator("main").innerText()).slice(0, 600)}`);
    throw error;
  });
  await page.locator('[data-testid="canvas"]').waitFor();
  await page.getByRole("toolbar").getByRole("button", { name: "Note" }).click();
  await page.getByLabel("Note text").fill("A note for the snapshot");
  const canvas = page.locator('[data-testid="canvas"]');
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: Math.round(box.width - 30), y: 30 } });
  await page.locator('[data-testid="object"]').first().waitFor();
  await snap(page, "canvas");
  await page.getByRole("button", { name: "Share / invite" }).click();
  await page.getByLabel("Principal id").waitFor();
  await snap(page, "share");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByTestId("work-toggle").click();
  await page.getByTestId("continuity-overview").waitFor();
  await snap(page, "work-overview");
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByTestId("session-form").getByLabel("Session title").fill("Snapshot session");
  await page.getByTestId("session-form").getByRole("button", { name: "Create session" }).click();
  await page.getByTestId("session-detail").waitFor();
  await snap(page, "work-session");
  await page.getByRole("button", { name: "New canvas" }).click();
  await page.getByRole("dialog", { name: "New canvas" }).waitFor();
  await snap(page, "dialog");
  await ctx.close();
} finally {
  await browser.close();
}

// ---- 2. The foundation-use check -----------------------------------------------------------------
const args = [tool, "--independent", "collab-space", "--app", "--html", ...shots, "--css", "src/styles.css", "--source", "src", "--exceptions", "stack-exceptions.json"];
console.log(`$ node ${args.map((a) => (a.startsWith(root) ? a.slice(root.length + 1) : a)).join(" ")}`);
const run = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
process.exit(run.status ?? 1);
