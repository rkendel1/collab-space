#!/usr/bin/env node
/**
 * Build Collab Space as an AppBoundry artifact (appboundry.app/1), ADR 019.
 *
 *   node scripts/build-artifact.mjs [--out <dir>]      default out: artifact/dist-app → artifact/dist-app/collab-space.app
 *
 * It is FeltKit's own build (`feltkit build --target appboundry`) of the artifact/ project, whose backend modules are
 * this repository's feltkit/ modules (symlinks) plus one host adapter. Two things are set here, and nowhere else:
 *   COLLAB_SPACE_HOST=appboundry  while FeltKit loads the definition in Node to write the manifest, feltkit/app.ts
 *                                 declares no discovery/REST component (AppBoundry runs none; see app.ts EDGE).
 *   --cwd artifact                the artifact project (its feltkit/ modules, its frontend: the same src/).
 * Then it checks what was built, so that a wrong artifact is refused here, not discovered at run time:
 *   - the domain functions are exactly the FeltKit build's, minus presence and the FeltKit adapter's internal
 *     functions, plus the artifact adapter's (a function appearing or disappearing elsewhere fails the build);
 *   - no components, no network, no filesystem; requires = Meetings' three capabilities, all optional;
 *   - the artifact's version is the repository's.
 * Network: none (FeltKit's build and Vite only). It does not publish or deploy anything.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT = join(ROOT, "artifact");
const outArg = process.argv.indexOf("--out");
const OUT = resolve(outArg > 0 ? process.argv[outArg + 1] : join(PROJECT, "dist-app"));

/** The artifact's backend: every module is a symlink to the FeltKit project's, except the host adapter and host module. */
export const ARTIFACT_OWN = ["host.ts"];
/** FeltKit-only modules: not in the artifact (no host interface for presence, channels, files or the inbox). host.ts is each project's own host module. */
export const FELTKIT_ONLY = ["presence.ts", "media.ts", "mentions.ts", "facilitation.ts", "calls.ts", "integrations.ts", "ai.ts"];

function fail(message) {
  console.error(`build-artifact: ${message}`);
  process.exit(1);
}

// 1. The artifact project shares the domain: each backend file is the FeltKit project's, or one of the two host files.
const backend = readdirSync(join(PROJECT, "feltkit")).filter((f) => /\.ts$/.test(f));
for (const f of backend) {
  const path = join(PROJECT, "feltkit", f);
  if (ARTIFACT_OWN.includes(f)) {
    if (lstatSync(path).isSymbolicLink()) fail(`artifact/feltkit/${f} must be the artifact's own host file.`);
    continue;
  }
  if (!lstatSync(path).isSymbolicLink() || realpathSync(path) !== join(ROOT, "feltkit", f)) fail(`artifact/feltkit/${f} must be a symlink to feltkit/${f}: the artifact never holds its own copy of domain code.`);
}
const domain = readdirSync(join(ROOT, "feltkit")).filter((f) => /\.ts$/.test(f) && !FELTKIT_ONLY.includes(f) && !ARTIFACT_OWN.includes(f));
const missing = domain.filter((f) => !backend.includes(f));
if (missing.length) fail(`the artifact lacks domain module(s) ${missing.join(", ")}: link them (ln -s ../../feltkit/<f> artifact/feltkit/<f>) or list them as FeltKit-only with a reason.`);

// 2. FeltKit's build, for the artifact project. Its frontend is the repository's: src/ and public/ are symlinks, and the
//    HTML shell is copied here at build time (Vite refuses an entry that resolves outside its root; artifact/index.html
//    is generated, gitignored, and never edited).
copyFileSync(join(ROOT, "index.html"), join(PROJECT, "index.html"));
const feltkit = join(ROOT, "node_modules/.bin/feltkit");
if (!existsSync(feltkit)) fail("node_modules/.bin/feltkit is missing: run npm ci first.");
const env = { ...process.env, COLLAB_SPACE_HOST: "appboundry" };
for (const k of Object.keys(env)) if (k.startsWith("FELTDB_") || k.startsWith("VITE_FELTDB_")) delete env[k];
const built = spawnSync(feltkit, ["build", "--target", "appboundry", "--cwd", PROJECT, "--out", OUT], { env, stdio: "inherit" });
if (built.status !== 0) fail(`feltkit build --target appboundry exited with ${built.status}.`);

// 3. What was built.
const app = join(OUT, "collab-space.app");
const manifest = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8"));
const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
if (manifest.application.version !== version) fail(`artifact version ${manifest.application.version} is not the repository's ${version} (artifact/package.json "version").`);
if (manifest.components?.length) fail("the artifact declares components; AppBoundry 1.16 runs none (ADR 019).");
if (manifest.permissions.network !== "none" || manifest.permissions.filesystem !== "none") fail("the artifact asks for network or filesystem access.");
const req = (manifest.requires ?? []).map((r) => `${r.name}@${r.versions}${r.optional ? "?" : ""}`).sort().join(",");
if (req !== "appport.manifest@1?,decisions.list@1?,meetings.context@1?") fail(`unexpected requires: ${req}`);
console.log(`\nbuild-artifact: ${app}\n  ${manifest.functions.length} functions, ${manifest.collections.length} collections, module.wasm ${(manifest.module.size / 1024 / 1024).toFixed(2)} MB, requires ${req}`);
