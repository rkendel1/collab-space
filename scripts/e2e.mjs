#!/usr/bin/env node
/**
 * End-to-end acceptance, in one command (npm run test:e2e):
 *   1. feltkit build                  — the production bundle the deployment tests run
 *   2. tests/e2e/http.e2e.mjs         — production servers on throwaway state: agent discovery,
 *                                       restart persistence, domain change, second deployment
 *   3. tests/e2e/browser.e2e.mjs      — a real browser against the development server
 *   4. tests/e2e/collab.e2e.mjs       — two independently signed-in browser sessions: invitations,
 *                                       presence, live cursors, simultaneous edits and conflict resolution
 *   5. tests/e2e/continuity.e2e.mjs   — sessions, decisions with evidence, commitments, My work, and an
 *                                       agent's contribution seen by people (Slice 3)
 *   +  tests/e2e/package.e2e.mjs      — a package built in isolation (npm ci from the registry), run on its own
 *                                       host, introduced into and removed from a workspace (ADR 016); runs
 *                                       right after the HTTP e2e. APPBOUNDRY_BIN=<appboundry CLI> uses the
 *                                       real AppBoundry runtime as the package's host
 *   +  tests/e2e/crossproduct.e2e.mjs — Slice 4: a real Meetings, a production Collab Space and the checklist on
 *                                       the real AppBoundry runtime (A → Collab Space → B), plus the promotion UI.
 *                                       ENVIRONMENT-DEPENDENT: needs a Meetings checkout (MEETINGS_DIR) and
 *                                       APPBOUNDRY_BIN; without them it is reported as skipped, never as passed
 *   +  tests/e2e/artifact.e2e.mjs     — Slice 5: the built AppBoundry artifact (scripts/build-artifact.mjs) on the
 *                                       real AppBoundry runtime: installation A bound to a real Meetings,
 *                                       standalone B, restart, export/restore, upgrade/incompatible/rollback,
 *                                       the same UI in a browser, browser cookie sessions (Slice 6).
 *                                       ENVIRONMENT-DEPENDENT like the cross-product e2e
 *   +  tests/e2e/interop.e2e.mjs      — Slice 6: the same tree on FeltKit's runtime and as an AppBoundry artifact,
 *                                       against a real Meetings through capabilities@1: provenance, invariants and
 *                                       nine distinguishable failures, compared field by field. ENVIRONMENT-
 *                                       DEPENDENT: also needs FELTKIT_TARBALLS (the cross-product e2e does too)
 *
 * Every child runs without FELTDB_* variables, so a FeltDB connection configured in the shell for some
 * other application is never followed. FeltKit allows one development server per project: if one is
 * already serving E2E_BASE_URL it is used as is, otherwise one is started and stopped afterwards.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FELTKIT = join(ROOT, "node_modules", ".bin", "feltkit");
const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("FELTDB_") && !k.startsWith("VITE_FELTDB_")));

if (Number(process.versions.node.split(".")[0]) < 26) console.warn(`warn: Node ${process.versions.node}; FeltKit 0.6 needs Node 26+.`);

function step(title, cmd, args, extra = {}) {
  console.log(`\n▶ ${title}\n  ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, env: { ...env, ...extra }, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`✗ ${title} failed (exit ${r.status ?? r.signal})`);
    process.exit(r.status || 1);
  }
}

async function up(url) {
  try {
    return (await fetch(`${url}/.well-known/collab-space`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}

step("build", FELTKIT, ["build"]);
step("HTTP / deployment e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/http.e2e.mjs"]);
step("package composition e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/package.e2e.mjs"]);
step("cross-product e2e (environment-dependent)", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/crossproduct.e2e.mjs"]);
step("AppBoundry artifact build", process.execPath, ["scripts/build-artifact.mjs"]);
step("AppBoundry artifact e2e (environment-dependent)", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/artifact.e2e.mjs"]);
step("cross-runtime interop e2e (environment-dependent)", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/interop.e2e.mjs"]);

let dev;
if (await up(BASE)) {
  console.log(`\n• using the development server already at ${BASE}`);
} else {
  const port = new URL(BASE).port || "3000";
  console.log(`\n• starting a development server on port ${port}`);
  // Output goes to a file, not a pipe: the browser step below blocks this process, and a full pipe would stall the server.
  const logPath = join(mkdtempSync(join(tmpdir(), "collab-e2e-")), "dev.log");
  const logFd = openSync(logPath, "a");
  dev = spawn(FELTKIT, ["dev", "--port", port], { cwd: ROOT, env, stdio: ["ignore", logFd, logFd], detached: true });
  closeSync(logFd);
  console.log(`  log: ${logPath}`);
  const deadline = Date.now() + 120_000;
  while (!(await up(BASE))) {
    if (dev.exitCode !== null || Date.now() > deadline) {
      console.error(`✗ development server did not come up:\n${readFileSync(logPath, "utf8")}`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

const stopDev = () => {
  if (dev && dev.exitCode === null) process.kill(-dev.pid, "SIGTERM");
};
process.on("exit", stopDev);
process.on("SIGINT", () => process.exit(130));

step("browser e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/browser.e2e.mjs"], { E2E_BASE_URL: BASE });
step("multiplayer browser e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/collab.e2e.mjs"], { E2E_BASE_URL: BASE });
step("continuity browser e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/continuity.e2e.mjs"], { E2E_BASE_URL: BASE });
step("canvas browser e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/canvas.e2e.mjs"], { E2E_BASE_URL: BASE });
step("features browser e2e", process.execPath, ["--test", "--test-concurrency=1", "tests/e2e/features.e2e.mjs"], { E2E_BASE_URL: BASE });
console.log("\n✓ end-to-end acceptance passed");
process.exit(0); // the development server child would otherwise keep this process alive; exit stops it
