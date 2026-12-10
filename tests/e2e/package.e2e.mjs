/**
 * Package composition, end to end (ADR 016, docs/PACKAGES.md):
 *
 *   1. The package (packages/checklist) is copied to an empty directory with none of Collab Space's sources, and
 *      built there into an independent artifact (appboundry.app/1). The build is reproducible: its manifest is
 *      byte-identical to the fixture the unit tests use.
 *   2. The artifact runs on its own host and creates an instance from a configuration. By default the host is
 *      FeltKit's artifact reference host; with APPBOUNDRY_BIN=<path to the appboundry CLI> it is the real AppBoundry
 *      runtime over HTTP, and the instance is reached through its AppPort endpoint.
 *   3. A production Collab Space server introduces the package into a workspace from the artifact's manifest,
 *      shows it on a canvas, and binds the instance to the one the package host created. The workspace holds the
 *      reference and the configuration; the package's state stays in the package host, and survives the
 *      workspace removing its instance.
 *
 * Evidence: docs/evidence/packages/composition.json.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { evidenceJson } from "./_evidence.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const FELTKIT = join(ROOT, "node_modules/.bin/feltkit");
const EVIDENCE = process.env.E2E_EVIDENCE_PACKAGES ?? join(ROOT, "docs/evidence/packages");
const FIXTURE = readFileSync(join(ROOT, "tests/fixtures/checklist-1.1.0.manifest.json"), "utf8");
const APPBOUNDRY = process.env.APPBOUNDRY_BIN || null;
mkdirSync(EVIDENCE, { recursive: true });

const sha = (b) => createHash("sha256").update(b).digest("hex");
function cleanEnv(extra = {}) {
  const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith("FELTDB_") || k.startsWith("VITE_FELTDB_") || k.startsWith("COLLAB_")) delete env[k];
  return { ...env, ...extra };
}
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const children = new Set();
after(async () => {
  for (const c of children) if (c.exitCode === null) { c.kill("SIGTERM"); await new Promise((r) => c.once("exit", r)); }
});
async function waitFor(url, child, log) {
  for (let i = 0; i < 160; i++) {
    if (child.exitCode !== null) throw new Error(`exited:\n${log()}`);
    try { if ((await fetch(url)).status < 500) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no answer from ${url}:\n${log()}`);
}
function start(cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  children.add(child);
  return { child, log: () => log };
}
async function post(base, path, body, token) {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

/** The package's host: the real AppBoundry runtime when APPBOUNDRY_BIN is given, else FeltKit's reference host. */
async function packageHost(artifact, packageDir) {
  if (!APPBOUNDRY) {
    const { createArtifactTestApp } = await import(join(packageDir, "node_modules/@feltdb/feltkit/dist/testing/index.js"));
    const t = await createArtifactTestApp(artifact);
    const ada = t.as("ada");
    return {
      kind: "FeltKit artifact reference host (in memory, no HTTP: binding not exercised)",
      endpoint: null,
      call: (name, args) => ada.mutation({ name: `app:${name}` }, args),
      query: (name, args) => ada.query({ name: `app:${name}` }, args),
      close: () => t.close?.(),
    };
  }
  const state = mkdtempSync(join(tmpdir(), "appboundry-state-"));
  const env = cleanEnv();
  const run = (args) => {
    const r = spawnSync(APPBOUNDRY, [...args, "--state", state], { env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`appboundry ${args.join(" ")}: ${r.stderr}`);
    return `${r.stdout}\n${r.stderr}`; // the runtime writes the one-time token to the terminal, on either stream
  };
  run(["admin", "bootstrap", "--operator", "op", "--artifact", artifact]);
  run(["admin", "users", "add", "ada", "--role", "member", "--name", "Ada Lovelace"]);
  const issued = run(["admin", "sessions", "issue", "--user", "ada"]);
  const token = issued.split("\n").map((l) => l.trim()).find((l) => /^abs_[A-Za-z0-9_-]+$/.test(l)); // a user session (abo_ is an operator token)
  assert.ok(token, "the runtime issued a session");
  const port = await freePort();
  const srv = start(APPBOUNDRY, ["run", artifact, "--state", state, "--port", String(port)], { env });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/`, srv.child, srv.log);
  const version = JSON.parse(execFileSync(APPBOUNDRY, ["--version", "--json"], { env, encoding: "utf8" })).version;
  const unwrap = (r) => { if (!r.json?.ok) throw Object.assign(new Error(r.json?.error?.message ?? r.text), { code: r.json?.error?.code }); return r.json.value; };
  return {
    kind: `AppBoundry ${version} (real runtime, production environment, HTTP)`,
    endpoint: `${base}/appport`,
    call: async (name, args) => unwrap(await post(base, `/api/mutation/app:${name}`, { args }, token)),
    query: async (name, args) => unwrap(await post(base, `/api/query/app:${name}`, { args }, token)),
    close: async () => { srv.child.kill("SIGTERM"); await new Promise((r) => srv.child.once("exit", r)); },
  };
}

test("a package is built as an independent artifact, runs on its own host, and is referenced by a workspace instance without the workspace owning it", async () => {
  const journal = [];
  const note = (step, detail) => journal.push({ step, ...detail });

  // 1. Build the package where Collab Space's sources are not.
  const dir = mkdtempSync(join(tmpdir(), "checklist-package-"));
  for (const part of ["package.json", "package-lock.json", "feltkit", "test"]) cpSync(join(ROOT, "packages/checklist", part), join(dir, part), { recursive: true });
  // Installed on its own, from the registry, exactly as its lockfile says: nothing is borrowed from Collab Space.
  // (The artifact digest depends on the dependency layout, so the canonical build is the package's own install.)
  execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: dir, env: cleanEnv(), stdio: "pipe" });
  const sources = readdirSync(join(dir, "feltkit")).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(dir, "feltkit", f), "utf8")).join("\n");
  assert.ok(!/from\s+["']\.\.\/\.\./.test(sources) && !/collab-space/i.test(sources.replace(/Collab Space docs\/PACKAGES\.md/g, "")), "the package imports nothing of Collab Space");
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.dependencies), ["@feltdb/feltkit"]);
  execFileSync(join(dir, "node_modules/.bin/feltkit"), ["build", "--target", "appboundry"], { cwd: dir, env: cleanEnv(), stdio: "pipe" });
  const artifact = join(dir, "checklist.app");
  const manifest = readFileSync(join(artifact, "manifest.json"), "utf8");
  assert.equal(sha(manifest), sha(FIXTURE), "reproducible: the fresh build's manifest is the fixture");
  const m = JSON.parse(manifest);
  note("package built in isolation", { directory: "(temporary, no Collab Space sources)", format: m.format, id: m.application.id, version: m.application.version, artifactSha256: sha(manifest), moduleSha256: m.module.sha256, owns: m.collections.map((c) => c.name), permissions: m.permissions });
  // The package's own tests run against its artifact, on their own.
  execFileSync(process.execPath, ["--test", "test/"], { cwd: dir, env: cleanEnv(), stdio: "pipe" });
  note("package's own tests pass against its artifact", {});

  // 2. The package's host creates an instance.
  const host = await packageHost(artifact, dir);
  try {
    // 3. Collab Space, production server, throwaway state.
    const state = mkdtempSync(join(tmpdir(), "collab-pkg-"));
    const port = await freePort();
    const cs = start(FELTKIT, ["start"], { cwd: ROOT, env: cleanEnv({ FELTKIT_STATE_DIR: state, PORT: String(port) }) });
    const base = `http://localhost:${port}`;
    await waitFor(`${base}/_feltkit/health`, cs.child, cs.log);
    const signup = await post(base, "/api/auth/signup", { email: "owner@example.org", password: "correct horse battery staple", name: "Owner" });
    assert.equal(signup.status, 201, signup.text);
    const token = signup.json.token;
    const ws = (await post(base, "/api/mutation/workspaces:create", { args: { name: "Launch" } }, token)).json.value;

    const config = { title: "Launch checks", maxItems: 5 };
    const intro = await post(base, "/api/mutation/packages:introduce", { args: { ref: ws.rid, manifest, config, canvas: ws.config.defaultCanvas, x: 40, y: 40 } }, token);
    assert.equal(intro.status, 200, intro.text);
    const pi = intro.json.value;
    assert.deepEqual([pi.package.id, pi.package.version, pi.package.artifactSha256], ["checklist", "1.1.0", sha(manifest)]);
    note("introduced into a workspace and shown on its canvas", { request: "POST /api/mutation/packages:introduce { ref, manifest: <manifest.json text>, config, canvas, x, y }", instance: pi.rid, package: pi.package, config: pi.config, shownOn: pi.shownOn, notHeld: pi.notHeld });

    // The same records over the versioned REST adapter (what an agent without a FeltKit client uses).
    const rest = await fetch(`${base}/v1/workspaces/${ws.rid}/packages/${pi.rid}`, { headers: { accept: "application/json", authorization: `Bearer ${token}` } });
    assert.equal(rest.status, 200);
    const restBody = await rest.json();
    assert.equal((restBody.value ?? restBody).package.artifactSha256, sha(manifest));
    const listed = await (await fetch(`${base}/v1/workspaces/${ws.rid}/packages`, { headers: { accept: "application/json", authorization: `Bearer ${token}` } })).json();
    assert.equal((listed.value ?? listed).items.length, 1);

    // The package host creates its instance from the configuration the workspace recorded (the contract both sides read).
    const created = await host.call("createInstance", pi.config);
    await host.call("addItem", { instance: created.instance, text: "Pricing page" });
    const withItem = await host.call("addItem", { instance: created.instance, text: "Status page" });
    note("the package host created and used the instance", { host: host.kind, instanceRef: created.instance, items: withItem.items.map((i) => i.text) });

    let current = pi;
    if (host.endpoint) {
      const bound = await post(base, "/api/mutation/packages:bind", { args: { ref: ws.rid, rid: pi.rid, revision: pi.revision, endpoint: host.endpoint, instanceRef: created.instance } }, token);
      assert.equal(bound.status, 200, bound.text);
      current = bound.json.value;
      note("bound: the workspace records where the package host runs the instance", { binding: current.binding });
    }

    // The workspace holds the reference and the configuration; never the package's state.
    const exported = (await post(base, "/api/query/workspaces:exportWorkspace", { args: { ref: ws.rid } }, token)).json.value;
    const text = JSON.stringify(exported);
    assert.ok(!text.includes("Pricing page") && !text.includes("Status page"), "package state is not in the workspace");
    assert.ok(!text.includes("appboundry.program"), "no package code in the workspace");
    note("workspace export", { format: exported.format, packageInstances: exported.packageInstances.map((x) => ({ rid: x.rid, package: `${x.package.id}@${x.package.version}`, artifactSha256: x.package.artifactSha256, config: x.config, binding: x.binding })), notIncluded: exported.notIncluded, containsPackageState: false });

    // Removing the canvas object leaves the instance; removing the instance leaves the package and its state.
    const object = current.shownOn[0].object;
    const removedObject = await post(base, "/api/mutation/objects:remove", { args: { rid: object, baseRevision: 1 } }, token);
    assert.equal(removedObject.status, 200, removedObject.text);
    const still = (await post(base, "/api/query/packages:get", { args: { ref: ws.rid, rid: pi.rid } }, token)).json.value;
    assert.deepEqual(still.shownOn, []);
    const removed = await post(base, "/api/mutation/packages:remove", { args: { ref: ws.rid, rid: pi.rid } }, token);
    assert.equal(removed.status, 200, removed.text);
    const survives = await host.query("get", { instance: created.instance });
    assert.deepEqual(survives.items.map((i) => i.text), ["Pricing page", "Status page"]);
    note("removed from the workspace; the package host's instance and state are untouched", { canvasObjectRemoved: object, instanceRemoved: pi.rid, packageHostStillHas: survives.items.map((i) => i.text) });
  } finally {
    await host.close?.();
  }
  writeFileSync(join(EVIDENCE, APPBOUNDRY ? "composition-appboundry.json" : "composition.json"), evidenceJson(journal));
});
