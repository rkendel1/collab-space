/**
 * A working copy of this tree that installs the FeltKit (and optionally AppPort) under test from packed tarballs,
 * built for FeltKit's runtime and as an AppBoundry artifact. Shared by the e2e tests that need FeltKit's own runtime
 * to offer `ctx.capabilities` (unreleased after 0.6.3). Nothing here stands in for a host: it only installs one.
 *
 *   FELTKIT_TARBALLS   `npm pack` of @feltdb/feltkit and create-feltkit, comma-separated
 *   APPPORT_TARBALLS   optional `npm pack` of @appport/* packages, comma-separated
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const ROOT = new URL("../..", import.meta.url).pathname;
export const FELTKIT_TARBALLS = (process.env.FELTKIT_TARBALLS ?? "").split(",").filter(Boolean);
export const APPPORT_TARBALLS = (process.env.APPPORT_TARBALLS ?? "").split(",").filter(Boolean);
export const feltkitUnderTest = FELTKIT_TARBALLS.length >= 2 ? null : "FELTKIT_TARBALLS (packs of @feltdb/feltkit and create-feltkit with ctx.capabilities on FeltKit's runtime)";

/** process.env without anything that would point a test at another FeltKit state, integration or binding. */
export function cleanEnv(extra = {}) {
  const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith("FELTDB_") || k.startsWith("VITE_FELTDB_") || k.startsWith("FELTKIT_CREDENTIAL_") || k === "MEETINGS_URL" || k === "COLLAB_SPACE_HOST" || k === "FELTKIT_CAPABILITY_BINDINGS") delete env[k];
  return { ...env, ...extra };
}

export const run = (cmd, args, cwd, env) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 600_000 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} (${r.status}):\n${r.stdout?.slice(-2000)}\n${r.stderr?.slice(-2000)}`);
  return `${r.stdout}\n${r.stderr}`;
};

export function prepare(work, { artifact = true } = {}) {
  const dir = join(work, "cs");
  cpSync(ROOT, dir, { recursive: true, verbatimSymlinks: true, filter: (src) => !/\/(node_modules|\.git|dist|dist-app|\.feltkit|docs)(\/|$)/.test(src.slice(ROOT.length - 1)) });
  mkdirSync(join(dir, "vendor"));
  const vendored = (tgz) => { cpSync(tgz, join(dir, "vendor", basename(tgz))); return `file:vendor/${basename(tgz)}`; };
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  pkg.dependencies["@feltdb/feltkit"] = vendored(FELTKIT_TARBALLS.find((t) => basename(t).startsWith("feltdb-feltkit-")));
  pkg.overrides = { "create-feltkit": vendored(FELTKIT_TARBALLS.find((t) => basename(t).startsWith("create-feltkit-"))) };
  for (const tgz of APPPORT_TARBALLS) pkg.overrides[`@appport/${/^appport-(.+)-\d+\.\d+\.\d+.*\.tgz$/.exec(basename(tgz))[1]}`] = vendored(tgz);
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  const env = cleanEnv({ npm_config_audit: "false", npm_config_fund: "false" });
  run("npm", ["install", "--no-package-lock"], dir, env);
  run(join(dir, "node_modules/.bin/feltkit"), ["build"], dir, env);
  if (artifact) run(process.execPath, [join(dir, "scripts/build-artifact.mjs"), "--out", join(work, "out")], dir, env);
  return { dir, artifact: artifact ? join(work, "out", "collab-space.app") : null, feltkit: join(dir, "node_modules/.bin/feltkit") };
}
