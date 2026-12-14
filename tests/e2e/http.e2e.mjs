/**
 * HTTP end-to-end tests against the *production* build (`feltkit start`), each server on its own local
 * FeltDB state directory. No mocks, no in-process shortcuts: every request goes over HTTP like an agent's.
 *
 * Needs `feltkit build` first (scripts/e2e.mjs does it). Run: node --test tests/e2e/http.e2e.mjs
 *
 * Every server runs with the FELTDB_* variables removed, so a remote FeltDB configured in the shell is
 * never touched: these deployments depend on nothing but this repository and a directory.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { request as httpRequest } from "node:http";
import { evidenceJson } from "./_evidence.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const FELTKIT = join(ROOT, "node_modules/.bin/feltkit");
const EVIDENCE = process.env.E2E_EVIDENCE ?? join(ROOT, "docs/evidence/http");
mkdirSync(EVIDENCE, { recursive: true });

function cleanEnv(extra) {
  const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith("FELTDB_") || k.startsWith("VITE_FELTDB_") || k.startsWith("COLLAB_")) delete env[k];
  return { ...env, ...extra };
}

async function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const running = new Set();
after(async () => {
  for (const s of running) await s.stop();
});

async function startServer({ state, port, origin, aliases }) {
  const env = cleanEnv({ FELTKIT_STATE_DIR: state, PORT: String(port), ...(origin ? { COLLAB_PUBLIC_ORIGIN: origin } : {}), ...(aliases ? { COLLAB_ORIGIN_ALIASES: aliases } : {}) });
  const child = spawn(FELTKIT, ["start"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`server exited:\n${log}`);
    try {
      if ((await fetch(`${base}/_feltkit/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const server = {
    base,
    log: () => log,
    stop: async () => {
      running.delete(server);
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    },
  };
  running.add(server);
  return server;
}

/** An agent session, issued by the operator with the CLI (production: only while the server is stopped). */
function issueAgentSession(state, id) {
  const out = execFileSync(FELTKIT, ["session", "create", "--env", "production", "--type", "agent", "--id", id, "--role", "agent", "--ttl", "2"], { cwd: ROOT, env: cleanEnv({ FELTKIT_STATE_DIR: state }), encoding: "utf8" });
  const token = /fks_[A-Za-z0-9_-]+/.exec(out)?.[0];
  if (!token) throw new Error(`no token in:\n${out}`);
  return token;
}

async function call(base, method, path, { token, body, accept = "application/json", headers: extra = {} } = {}) {
  const headers = { accept, ...extra };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const fn = (base, kind, name, args, token) => call(base, "POST", `/api/${kind}/${name}`, { token, body: { args } });

async function signUp(base, email, name) {
  const r = await call(base, "POST", "/api/auth/signup", { body: { email, password: "correct horse battery staple", name } });
  assert.equal(r.status, 201, r.text);
  return { token: r.json.token, id: r.json.principal.id };
}

/** A GET with an explicit Host header (fetch does not let a caller set Host). */
function getWithHost(base, path, host) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: u.hostname, port: u.port, path, method: "GET", headers: { host, accept: "application/json" } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(text), headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Writes a request/response pair as documentation evidence. */
function evidence(name, entries) {
  writeFileSync(join(EVIDENCE, `${name}.json`), evidenceJson(entries));
}

test("an independent agent discovers, requests access to, reads and writes a workspace from its URL alone", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-a-"));
  const agent = issueAgentSession(state, "agent:scout");
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const srv = await startServer({ state, port, origin });
  const log = [];
  const rec = (label, req, res) => log.push({ label, request: req, status: res.status, response: res.json ?? res.text.slice(0, 400) });

  const owner = await signUp(srv.base, "owner@example.org", "Owner");
  const created = await fn(srv.base, "mutation", "workspaces:create", { name: "Launch Plan", description: "Q1 launch" }, owner.token);
  assert.equal(created.status, 200, created.text);
  const ws = created.json.value;
  const note = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: owner.token, body: { canvas: ws.config.defaultCanvas, type: "note", x: 0, y: 0, content: { text: "Pick a launch date" } } });
  assert.equal(note.status, 201, note.text);
  const url = `${origin}${ws.paths.canonical}`;

  // 1. Service discovery, no credentials.
  const wk = await call(srv.base, "GET", "/.well-known/collab-space");
  rec("GET /.well-known/collab-space", {}, wk);
  assert.equal(wk.status, 200);
  assert.equal(wk.json.protocol, "collab-space.discovery/1");
  assert.equal(wk.json.resolve.workspaceUrl, `${origin}/w/{ref}`);
  // The advertised REST index is reachable and lists the routes.
  const index = await call(srv.base, "GET", new URL(wk.json.interfaces.rest.docs).pathname);
  assert.equal(index.status, 200, index.text.slice(0, 200));
  assert.ok(index.json.routes.some((r) => r.path === "/v1/workspaces/{ref}/objects" && r.method === "POST"));

  // 2. The URL alone: identity and how to get access, nothing else.
  let d = await call(srv.base, "GET", ws.paths.canonical);
  rec(`GET ${ws.paths.canonical} (no token)`, { accept: "application/json" }, d);
  assert.equal(d.status, 401);
  assert.equal(d.json.status, "access_required");
  assert.equal(d.json.identity.id, ws.id);
  // An outsider is given the permalink, never the slug (which carries the name).
  assert.equal(d.json.identity.canonicalUrl, `${origin}/w/${ws.rid}`);
  assert.equal(d.text.includes("Pick a launch date") || d.text.includes("Launch Plan"), false, "no content leaks");
  assert.match(d.headers.get("www-authenticate") ?? "", /Bearer/);

  // 3. Its own credential is not a grant.
  d = await call(srv.base, "GET", ws.paths.canonical, { token: agent });
  assert.equal(d.status, 403);
  const denied = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/objects`, { token: agent });
  rec("GET objects (agent, no grant)", {}, denied);
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error.details.requestAccess.rest, `POST /v1/workspaces/${ws.rid}/access-requests`);
  const forged = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}`, { token: "fks_forged" });
  assert.equal(forged.status, 401, "a forged token is refused, never treated as anonymous");

  // 4. It asks; the owner approves.
  const asked = await call(srv.base, "POST", d.json.access.request.path, { token: agent, body: { role: "editor", message: "I keep boards summarized." } });
  rec("POST access-requests", { role: "editor", message: "I keep boards summarized." }, asked);
  assert.equal(asked.status, 201);
  assert.equal(asked.json.value.status, "pending");
  const decided = await fn(srv.base, "mutation", "sharing:decide", { ref: ws.rid, requestId: asked.json.value.requestId, approve: true }, owner.token);
  assert.equal(decided.json.value.status, "approved");

  // 5. Now it can understand the workspace through the documented interface.
  d = await call(srv.base, "GET", `${ws.paths.canonical}.json`, { token: agent });
  rec(`GET ${ws.paths.canonical}.json (granted)`, {}, d);
  assert.equal(d.status, 200);
  assert.equal(d.json.access.level, "write");
  assert.equal(d.json.resource.name, "Launch Plan");
  assert.deepEqual(d.json.resource.counts, { canvases: 1, objects: 1 });
  const ops = Object.fromEntries(d.json.operations.map((o) => [o.name, o]));
  assert.equal(ops["objects.create"].allowed, true);
  assert.equal(ops["export"].allowed, false);
  const canvases = await call(srv.base, "GET", ops["canvases.list"].path, { token: agent });
  rec("GET canvases", {}, canvases);
  const canvasRid = canvases.json.value.items[0].rid;
  const objects = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/objects?canvas=${canvasRid}&limit=50`, { token: agent });
  rec("GET objects", {}, objects);
  assert.equal(objects.json.value.items[0].summary, "Pick a launch date");
  const one = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/objects/${objects.json.value.items[0].rid}`, { token: agent });
  assert.equal(one.json.value.content.text, "Pick a launch date");
  const rels = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/relationships`, { token: agent });
  assert.equal(rels.json.value.containment.length, 2);
  // Connectors over REST: an agent relates two objects, restyles the line and removes it.
  const extra = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: agent, body: { canvas: canvasRid, type: "shape", x: 600, y: 0, content: { shape: "diamond" } } });
  const made = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/relationships`, { token: agent, body: { from: objects.json.value.items[0].rid, to: extra.json.value.rid, kind: "depends-on", style: { line: "elbow" } } });
  assert.equal(made.status, 201, made.text);
  const restyled = await call(srv.base, "PATCH", `/v1/workspaces/${ws.rid}/relationships/${made.json.value.rid}`, { token: agent, body: { label: "needs" } });
  assert.equal(restyled.json.value.label, "needs", restyled.text);
  assert.equal((await call(srv.base, "DELETE", `/v1/workspaces/${ws.rid}/relationships/${made.json.value.rid}`, { token: agent })).status, 200);
  await call(srv.base, "DELETE", `/v1/workspaces/${ws.rid}/objects/${extra.json.value.rid}?baseRevision=1`, { token: agent });
  const apps = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/applications`, { token: agent });
  assert.deepEqual(apps.json.value.items, []);

  // 6. Its change is an ordinary, attributed workspace change.
  const wrote = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: agent, body: { canvas: canvasRid, type: "card", x: 300, y: 0, content: { title: "Summary", body: "One open decision." } } });
  rec("POST objects (agent)", { canvas: canvasRid, type: "card" }, wrote);
  assert.equal(wrote.status, 201);
  assert.deepEqual(wrote.json.value.createdBy, { id: "agent:scout", type: "agent" });
  const hist = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/history?after=0`, { token: owner.token });
  assert.deepEqual(hist.json.value.items.at(-1).actor, { id: "agent:scout", type: "agent" });

  // 7. The same capability over MCP, the same authority.
  const mcp = await fetch(`${srv.base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${agent}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "object_list", arguments: { ref: ws.rid } } }) });
  const mcpBody = await mcp.text();
  assert.equal(mcp.status, 200);
  assert.match(mcpBody, /One open decision/);

  // 8. Revocation stops it on the next call.
  const grants = await fn(srv.base, "query", "sharing:list", { ref: ws.rid }, owner.token);
  const g = grants.json.value.grants.find((x) => x.principalId === "agent:scout" && !x.revokedAt);
  await fn(srv.base, "mutation", "sharing:revoke", { ref: ws.rid, grantId: g.grantId }, owner.token);
  const afterRevoke = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/objects`, { token: agent });
  assert.equal(afterRevoke.status, 403);
  const writeAfter = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: agent, body: { canvas: canvasRid, type: "note", x: 0, y: 0 } });
  assert.equal(writeAfter.status, 403, "unauthorized writes fail server-side");

  // 9. Public read-only: no token needed, still no writes.
  await fn(srv.base, "mutation", "workspaces:update", { ref: ws.rid, visibility: "public" }, owner.token);
  const pub = await call(srv.base, "GET", `/v1/workspaces/${ws.slug}/objects`);
  rec("GET objects (anonymous, public workspace)", {}, pub);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.value.items.length, 2);
  const anonWrite = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { body: { canvas: canvasRid, type: "note", x: 0, y: 0 } });
  assert.equal(anonWrite.status, 401);

  // 10. Browsers get the application at the same URL, with machine-readable links.
  const html = await call(srv.base, "GET", ws.paths.canonical, { accept: "text/html" });
  assert.equal(html.status, 200);
  assert.match(html.text, /<div id="root">/);
  assert.match(html.headers.get("link") ?? "", /rel="alternate"; type="application\/json"/);
  evidence("agent-discovery", log);
});

test("state survives a server restart; a former slug redirects to the canonical address", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-r-"));
  const port = await freePort();
  let srv = await startServer({ state, port, origin: `http://localhost:${port}` });
  const owner = await signUp(srv.base, "o@example.org", "O");
  const ws = (await fn(srv.base, "mutation", "workspaces:create", { name: "Durable" }, owner.token)).json.value;
  const created = await call(srv.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: owner.token, body: { canvas: ws.config.defaultCanvas, type: "note", x: 11, y: 22, content: { text: "survives" } } });
  const rid = created.json.value.rid;
  const patched = await call(srv.base, "PATCH", `/v1/workspaces/${ws.rid}/objects/${rid}`, { token: owner.token, body: { x: 111, w: 333, baseRevision: 1 } });
  assert.equal(patched.status, 200, patched.text);
  await fn(srv.base, "mutation", "workspaces:update", { ref: ws.rid, slug: "renamed" }, owner.token);
  await srv.stop();

  srv = await startServer({ state, port, origin: `http://localhost:${port}` });
  const again = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/objects/${rid}`, { token: owner.token });
  assert.equal(again.status, 200, "the session survived the restart too");
  assert.deepEqual([again.json.value.x, again.json.value.y, again.json.value.w, again.json.value.content.text], [111, 22, 333, "survives"]);
  const old = await call(srv.base, "GET", `/w/${ws.slug}`, { token: owner.token });
  assert.equal(old.status, 308);
  assert.equal(old.headers.get("location"), `http://localhost:${port}/w/renamed`);
  const hist = await call(srv.base, "GET", `/v1/workspaces/${ws.rid}/history`, { token: owner.token });
  assert.deepEqual(hist.json.value.items.map((h) => h.op), ["workspace.created", "canvas.created", "object.created", "object.updated", "workspace.updated"]);
  await srv.stop();
});

test("a domain change keeps every identity; the former origin redirects to the new one", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-d-"));
  const port = await freePort();
  let srv = await startServer({ state, port, origin: `http://localhost:${port}` });
  const owner = await signUp(srv.base, "d@example.org", "D");
  const ws = (await fn(srv.base, "mutation", "workspaces:create", { name: "Moving", visibility: "public" }, owner.token)).json.value;
  const before = (await call(srv.base, "GET", ws.paths.canonical)).json;
  await srv.stop();

  // Same data, new public origin; the old one listed as an alias.
  srv = await startServer({ state, port, origin: "https://canvas.example.com", aliases: `localhost:${port}` });
  const redirect = await call(srv.base, "GET", ws.paths.canonical);
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), `https://canvas.example.com${ws.paths.canonical}`);
  // Asked on the new host name (as a proxy for the new domain would), the description names the new origin.
  const after = (await getWithHost(srv.base, ws.paths.canonical, "canvas.example.com")).json;
  assert.equal(after.identity.id, before.identity.id);
  assert.equal(after.identity.rid, before.identity.rid);
  assert.equal(after.identity.canonicalUrl, `https://canvas.example.com${ws.paths.canonical}`);
  assert.notEqual(after.identity.canonicalUrl, before.identity.canonicalUrl);
  evidence("domain-change", { before: before.identity, after: after.identity, redirect: { status: redirect.status, location: redirect.headers.get("location") } });
  await srv.stop();
});

test("a second, independent deployment restores the workspace with the same identity (no shared services)", async () => {
  const [stateA, stateB] = [mkdtempSync(join(tmpdir(), "collab-x-")), mkdtempSync(join(tmpdir(), "collab-y-"))];
  const [portA, portB] = [await freePort(), await freePort()];
  const A = await startServer({ state: stateA, port: portA, origin: `http://localhost:${portA}` });
  const B = await startServer({ state: stateB, port: portB, origin: `http://localhost:${portB}` });
  const alice = await signUp(A.base, "alice@a.example", "Alice");
  const ws = (await fn(A.base, "mutation", "workspaces:create", { name: "Portable", visibility: "public" }, alice.token)).json.value;
  const n = await call(A.base, "POST", `/v1/workspaces/${ws.rid}/objects`, { token: alice.token, body: { canvas: ws.config.defaultCanvas, type: "note", x: 5, y: 5, content: { text: "moves with me" } } });
  const exported = await call(A.base, "GET", `/v1/workspaces/${ws.rid}/export`, { token: alice.token });
  assert.equal(exported.status, 200);
  writeFileSync(join(EVIDENCE, "export-sample.json"), evidenceJson(exported.json.value));

  // Deployment B knows nothing of A: different state, accounts, origin. Alice has a new account there.
  const alice2 = await signUp(B.base, "alice@b.example", "Alice");
  assert.notEqual(alice2.id, alice.id);
  const imported = await fn(B.base, "mutation", "workspaces:importWorkspace", { document: exported.json.value }, alice2.token);
  assert.equal(imported.status, 200, imported.text);
  assert.equal(imported.json.value.id, ws.id);
  const onB = await call(B.base, "GET", `/w/${ws.rid}.json`);
  assert.equal(onB.json.identity.id, ws.id);
  assert.equal(onB.json.identity.canonicalUrl, `http://localhost:${portB}${ws.paths.canonical}`);
  const obj = await call(B.base, "GET", `/v1/workspaces/${ws.rid}/objects/${n.json.value.rid}`);
  assert.equal(obj.json.value.content.text, "moves with me");
  assert.equal(obj.json.value.id, n.json.value.id, "object identity is preserved too");
  // A keeps working independently: two deployments, one logical workspace identity.
  assert.equal((await call(A.base, "GET", `/w/${ws.rid}.json`)).json.identity.id, ws.id);
  await A.stop();
  await B.stop();
});

/* ------------------------------------------------------------------ Slice 2: multiplayer over HTTP */

/**
 * FeltDB's journal files under a deployment's state directory, by name → size. What a run of calls wrote is
 * the bytes appended to them; each journal entry names the records it put.
 */
function journals(dir) {
  const out = {};
  for (const f of readdirSync(dir, { recursive: true })) if (String(f).endsWith(".journal")) out[f] = statSync(join(dir, f)).size;
  return out;
}
/** The collections written since `before` (a journals() snapshot): collection → number of records put. */
function writtenSince(dir, before) {
  const counts = {};
  for (const [f, size] of Object.entries(journals(dir))) {
    const added = readFileSync(join(dir, f)).subarray(before[f] ?? 0, size).toString("utf8");
    for (const m of added.matchAll(/"collection":"([^"]+)"/g)) counts[m[1]] = (counts[m[1]] ?? 0) + 1;
  }
  return counts;
}

test("agents follow the same revision rules over REST (If-Match/ETag, stale CONFLICT with the current object), appear in presence, and are stopped by revocation; history and revisions survive a restart", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-m-"));
  const agent = issueAgentSession(state, "agent:scout");
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  let srv = await startServer({ state, port, origin });
  const log = [];
  const rec = (label, req, res) => log.push({ label, request: req, status: res.status, response: res.json ?? res.text.slice(0, 400) });

  const owner = await signUp(srv.base, "owner@example.org", "Owner");
  const ws = (await fn(srv.base, "mutation", "workspaces:create", { name: "Shared board" }, owner.token)).json.value;
  const g = await fn(srv.base, "mutation", "sharing:grant", { ref: ws.rid, principalId: "agent:scout", role: "editor" }, owner.token);
  assert.equal(g.status, 200, g.text);
  const base = `/v1/workspaces/${ws.rid}`;

  // The agent creates a note: revision 1, ETag "1".
  let r = await call(srv.base, "POST", `${base}/objects`, { token: agent, body: { canvas: ws.config.defaultCanvas, type: "note", x: 0, y: 0, content: { text: "draft" } } });
  rec("agent creates a note", { method: "POST", path: `${base}/objects` }, r);
  assert.equal(r.status, 201, r.text);
  const rid = r.json.value.rid;
  assert.equal(r.json.value.revision, 1);
  r = await call(srv.base, "GET", `${base}/objects/${rid}`, { token: agent });
  assert.equal(r.headers.get("etag"), '"1"');

  // The owner changes the text (revision 2).
  r = await fn(srv.base, "mutation", "objects:update", { rid, content: { text: "owner's text" }, baseRevision: 1 }, owner.token);
  assert.equal(r.json.value.revision, 2);

  // The agent, still at revision 1, changes the text: refused, nothing written, the current object returned.
  const stale = await call(srv.base, "PATCH", `${base}/objects/${rid}`, { token: agent, body: { content: { text: "agent's text" } }, headers: { "if-match": '"1"' } });
  rec("agent's stale text change (If-Match: \"1\")", { method: "PATCH", path: `${base}/objects/${rid}`, headers: { "if-match": '"1"' }, body: { content: { text: "agent's text" } } }, stale);
  assert.equal(stale.status, 409, stale.text);
  assert.equal(stale.json.error.code, "CONFLICT");
  assert.equal(stale.json.error.details.reason, "stale_revision");
  assert.deepEqual(stale.json.error.details.conflictingFields, ["content"]);
  assert.equal(stale.json.error.details.current.revision, 2);
  assert.equal(stale.json.error.details.current.content.text, "owner's text");
  assert.equal(stale.json.error.details.lastChangedBy.id, owner.id);

  // A change to other fields based on the same revision is not a conflict: geometry was not touched since 1.
  r = await call(srv.base, "PATCH", `${base}/objects/${rid}`, { token: agent, body: { x: 40, baseRevision: 1 } });
  rec("agent moves it, based on revision 1 (no conflict: geometry unchanged since)", { method: "PATCH", path: `${base}/objects/${rid}`, body: { x: 40, baseRevision: 1 } }, r);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.value.revision, r.json.value.x, r.json.value.content.text], [3, 40, "owner's text"]);
  assert.equal(r.headers.get("etag"), '"3"');

  // Without a base revision: refused as invalid. Last-save-wins is not available, to anyone.
  r = await call(srv.base, "PATCH", `${base}/objects/${rid}`, { token: agent, body: { x: 41 } });
  assert.equal(r.status, 400, r.text);

  // The agent appears in presence as an agent, beside the owner.
  r = await call(srv.base, "POST", `${base}/presence`, { token: agent, body: { connection: "agent-scout-1", activity: "editing", object: rid } });
  rec("agent joins presence", { method: "POST", path: `${base}/presence` }, r);
  assert.equal(r.status, 201, r.text);
  const lease = r.json.value.lease;
  await fn(srv.base, "mutation", "presence:join", { ref: ws.rid, connection: "owner-tab-1" }, owner.token);
  r = await call(srv.base, "GET", `${base}/presence`, { token: owner.token });
  rec("who is here", { method: "GET", path: `${base}/presence` }, r);
  const people = r.json.value.participants;
  assert.deepEqual(people.map((p) => [p.principalId, p.type, p.client]).sort(), [["agent:scout", "agent", "agent"], [owner.id, "user", "browser"]].sort());
  assert.ok(people.every((p) => !("session" in p) && !("token" in p)), "no session reference or credential in presence");
  r = await call(srv.base, "PUT", `${base}/presence/${lease}`, { token: agent, body: { activity: "viewing" } });
  assert.equal(r.status, 200, r.text);

  // History: who changed what, from which revision to which, human or agent.
  r = await call(srv.base, "GET", `${base}/objects/${rid}/history`, { token: owner.token });
  rec("object history", { method: "GET", path: `${base}/objects/${rid}/history` }, r);
  assert.deepEqual(r.json.value.items.map((h) => [h.op, h.actor.type, h.fromRevision ?? null, h.toRevision ?? null]), [["object.created", "agent", null, 1], ["object.updated", "user", 1, 2], ["object.updated", "agent", 2, 3]]);
  assert.deepEqual(r.json.value.items[2].fields, ["x"]);

  // Revocation: the agent's presence ends at once, and its next write is refused.
  const grants = (await fn(srv.base, "query", "sharing:list", { ref: ws.rid }, owner.token)).json.value.grants;
  const grantId = grants.find((x) => x.principalId === "agent:scout" && x.revokedAt === undefined).grantId;
  await fn(srv.base, "mutation", "sharing:revoke", { ref: ws.rid, grantId }, owner.token);
  r = await call(srv.base, "GET", `${base}/presence`, { token: owner.token });
  assert.deepEqual(r.json.value.participants.map((p) => p.principalId), [owner.id]);
  r = await call(srv.base, "PUT", `${base}/presence/${lease}`, { token: agent, body: {} });
  assert.equal(r.status, 404, r.text);
  r = await call(srv.base, "PATCH", `${base}/objects/${rid}`, { token: agent, body: { x: 50, baseRevision: 3 } });
  rec("revoked agent writes", { method: "PATCH", path: `${base}/objects/${rid}` }, r);
  assert.equal(r.status, 403, r.text);

  // Restart: revisions and history are durable; a stale write is still refused after it.
  await srv.stop();
  srv = await startServer({ state, port, origin });
  r = await call(srv.base, "GET", `${base}/objects/${rid}`, { token: owner.token });
  assert.equal(r.json.value.revision, 3);
  r = await call(srv.base, "PATCH", `${base}/objects/${rid}`, { token: owner.token, body: { content: { text: "late" }, baseRevision: 1 } });
  assert.equal(r.status, 409);
  r = await call(srv.base, "GET", `${base}/objects/${rid}/history`, { token: owner.token });
  assert.equal(r.json.value.items.length, 3);
  evidence("multiplayer-agent-revisions", log);
  await srv.stop();
});

test("invitations over HTTP: the token is shown once, accepted once, never listed; cursor sends store no workspace or presence data (measured on the journal); heartbeats renew a lease record", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-i-"));
  const port = await freePort();
  const srv = await startServer({ state, port, origin: `http://localhost:${port}` });
  const log = [];
  const rec = (label, req, res) => log.push({ label, request: req, status: res.status, response: res.json ?? res.text.slice(0, 400) });
  const owner = await signUp(srv.base, "owner@example.org", "Owner");
  const guest = await signUp(srv.base, "guest@example.org", "Guest");
  const ws = (await fn(srv.base, "mutation", "workspaces:create", { name: "Invited" }, owner.token)).json.value;
  const base = `/v1/workspaces/${ws.rid}`;

  let r = await call(srv.base, "POST", `${base}/invitations`, { token: owner.token, body: { role: "editor", ttlMs: 3_600_000 } });
  rec("owner creates an invitation", { method: "POST", path: `${base}/invitations`, body: { role: "editor", ttlMs: 3600000 } }, r);
  assert.equal(r.status, 201, r.text);
  const token = r.json.value.token;
  assert.match(r.json.value.path, /^\/invite#/);
  r = await call(srv.base, "GET", `${base}/invitations`, { token: owner.token });
  assert.ok(!JSON.stringify(r.json).includes(token), "the token is never listed");
  assert.ok(!JSON.stringify(r.json).includes("tokenHash"));

  r = await call(srv.base, "POST", "/v1/invitations/accept", { token: guest.token, body: { token } });
  rec("guest accepts", { method: "POST", path: "/v1/invitations/accept", body: { token: "…" } }, r);
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.value.status, "accepted");
  r = await call(srv.base, "POST", "/v1/invitations/accept", { token: owner.token, body: { token } });
  rec("the same link again", { method: "POST", path: "/v1/invitations/accept", body: { token: "…" } }, r);
  assert.equal(r.json.error.details.reason, "already_used");
  r = await call(srv.base, "GET", `${base}/participants`, { token: owner.token });
  assert.deepEqual(r.json.value.participants.map((p) => [p.principalId, p.role, p.via]), [[owner.id, "owner", null], [guest.id, "editor", "invitation"]]);
  const hist = (await call(srv.base, "GET", `${base}/history`, { token: owner.token })).json.value.items;
  assert.ok(!JSON.stringify(hist).includes(token), "the token is not in the history");

  // What a cursor send costs in FeltDB, measured on the journal: no workspace data, no presence record, no
  // audit record. FeltKit 0.6.3 still writes one activity-log entry (call metadata, never the coordinates)
  // per successful mutation, whatever the app declares (ADR 010): that is the remaining cost, asserted here so
  // a change in it is noticed.
  const settle = () => new Promise((res) => setTimeout(res, 1500));
  await settle();
  let mark = journals(state);
  for (let i = 0; i < 200; i++) {
    const c = await call(srv.base, "POST", `${base}/cursor`, { token: guest.token, body: { connection: "guest-tab-1", canvas: ws.config.defaultCanvas, x: i, y: i } });
    assert.equal(c.status, 201, c.text);
  }
  await settle();
  const cursorWrites = writtenSince(state, mark);
  // Heartbeats renew a lease, which is a FeltDB record: they are real writes (one per tab every ttl/3).
  const lease = (await call(srv.base, "POST", `${base}/presence`, { token: guest.token, body: { connection: "guest-tab-1" } })).json.value.lease;
  await settle();
  mark = journals(state);
  for (let i = 0; i < 10; i++) await call(srv.base, "PUT", `${base}/presence/${lease}`, { token: guest.token, body: { activity: i % 2 ? "viewing" : "selecting" } });
  await settle();
  const heartbeatWrites = writtenSince(state, mark);
  log.push({ label: "FeltDB records written (from the journal)", cursorSends: 200, cursorWrites, heartbeats: 10, heartbeatWrites });
  evidence("multiplayer-invitations-and-write-cost", log);
  const appCollections = ["workspaces", "canvases", "objects", "changes", "grants", "invitations", "presence"];
  assert.deepEqual(Object.keys(cursorWrites).filter((c) => appCollections.includes(c) || c.includes("audit") || c.includes("outbox")), [], "cursor sends store no workspace data, presence, audit or outbox record");
  assert.ok((cursorWrites._feltkit_activity ?? 0) <= 200 * 2, "at most the activity-log metadata per send");
  assert.ok((heartbeatWrites.presence ?? 0) >= 10, "each heartbeat renews the lease record");
  await srv.stop();
});

/* ------------------------------------------------------------------ Slice 3: continuity over HTTP */

const appport = (base, token, name, input) =>
  call(base, "POST", "/appport", { token, body: { protocol: "appport/1", type: "request", requestId: `req_${Math.random().toString(36).slice(2)}`, capability: { name, version: 1 }, input } });
const mcpCall = async (base, token, name, args) => {
  const r = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return { status: r.status, text: await r.text() };
};

test("continuity over HTTP: days after a workshop (and a restart), a new agent discovers, is granted, reads where things stand, catches up from a checkpoint and contributes under the same rules (REST, function API, AppPort, MCP)", async () => {
  const state = mkdtempSync(join(tmpdir(), "collab-c-"));
  const agent = issueAgentSession(state, "agent:archivist");
  const outsider = issueAgentSession(state, "agent:outsider");
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  let srv = await startServer({ state, port, origin });
  const log = [];
  const rec = (label, req, res) => log.push({ label, request: req, status: res.status, response: res.json ?? res.text.slice(0, 600) });

  // The workshop: a session, an accepted decision with evidence, a commitment.
  const owner = await signUp(srv.base, "owner@example.org", "Owner");
  const ws = (await fn(srv.base, "mutation", "workspaces:create", { name: "Export Workshop" }, owner.token)).json.value;
  const api = `/v1/workspaces/${ws.rid}`;
  const note = (await call(srv.base, "POST", `${api}/objects`, { token: owner.token, body: { canvas: ws.config.defaultCanvas, type: "note", x: 0, y: 0, content: { text: "Customers asked for CSV twice" } } })).json.value;
  const session = await call(srv.base, "POST", `${api}/sessions`, { token: owner.token, body: { title: "Export workshop", canvases: [ws.config.defaultCanvas] } });
  assert.equal(session.status, 201, session.text);
  assert.equal(session.headers.get("etag"), '"1"');
  const started = await call(srv.base, "POST", `${api}/sessions/${session.json.value.rid}/start`, { token: owner.token, headers: { "if-match": '"1"' }, body: {} });
  assert.equal(started.json.value.status, "active", started.text);
  const proposed = await call(srv.base, "POST", `${api}/decisions`, { token: owner.token, body: { title: "Ship CSV export first", statement: "CSV in January; XLSX later.", session: session.json.value.rid, refs: [{ kind: "object", rid: note.rid, relation: "supports" }] } });
  assert.equal(proposed.json.value.status, "proposed");
  const accepted = await call(srv.base, "POST", `${api}/decisions/${proposed.json.value.rid}/accept`, { token: owner.token, headers: { "if-match": '"1"' }, body: { note: "Agreed by the room" } });
  assert.equal(accepted.json.value.status, "accepted", accepted.text);
  const commitment = await call(srv.base, "POST", `${api}/commitments`, { token: owner.token, body: { title: "Write the CSV spec", assignee: owner.id, dueDate: "2027-01-15", session: session.json.value.rid, refs: [{ kind: "decision", rid: proposed.json.value.rid, relation: "source" }] } });
  assert.equal(commitment.status, 201, commitment.text);
  await call(srv.base, "POST", `${api}/sessions/${session.json.value.rid}/complete`, { token: owner.token, body: { baseRevision: 2 } });

  // Days later: the deployment has restarted.
  await srv.stop();
  srv = await startServer({ state, port, origin });

  // 1. Discovery says where continuity lives; the URL alone and the agent's credential grant nothing.
  const wk = await call(srv.base, "GET", "/.well-known/collab-space");
  assert.equal(wk.json.continuity.continuity, `${origin}/v1/workspaces/{ref}/continuity`);
  const blind = await call(srv.base, "GET", `${api}/continuity`, { token: agent });
  rec("GET continuity (agent, no grant)", {}, blind);
  assert.equal(blind.status, 403);
  assert.equal(blind.text.includes("CSV"), false, "nothing leaks before access");
  for (const path of [`${api}/sessions`, `${api}/decisions`, `${api}/commitments`, `${api}/decisions/${proposed.json.value.rid}`]) assert.equal((await call(srv.base, "GET", path, { token: agent })).status, 403, path);
  assert.equal((await call(srv.base, "GET", `${api}/continuity`)).status, 401, "anonymous");
  const caps = await call(srv.base, "GET", `${api}/capabilities`, { token: agent });
  assert.equal(caps.json.value.operations.find((o) => o.name === "continuity.get").allowed, false);

  // 2. It asks; the owner grants editor.
  const asked = await call(srv.base, "POST", `${api}/access-requests`, { token: agent, body: { role: "editor", message: "I keep export work moving." } });
  await fn(srv.base, "mutation", "sharing:decide", { ref: ws.rid, requestId: asked.json.value.requestId, approve: true }, owner.token);

  // 3. Where things stand: structured, attributed, bounded.
  const view = await call(srv.base, "GET", `${api}/continuity?limit=10`, { token: agent });
  rec("GET continuity (granted)", {}, view);
  assert.equal(view.status, 200, view.text);
  const v = view.json.value;
  assert.equal(v.workspace.level, "write");
  assert.deepEqual(v.sessions.completed.items.map((x) => [x.rid, x.status]), [[session.json.value.rid, "completed"]]);
  assert.deepEqual(v.decisions.accepted.items.map((x) => [x.title, x.decidedBy.id, x.refs[0].rid]), [["Ship CSV export first", owner.id, note.rid]]);
  assert.deepEqual(v.commitments.outstanding.items.map((x) => [x.title, x.assignee.id, x.dueDate]), [["Write the CSV spec", owner.id, "2027-01-15"]]);
  assert.equal(v.commitments.outstanding.more, false);
  const evidenceObj = await call(srv.base, "GET", `${api}/objects/${note.rid}`, { token: agent });
  assert.equal(evidenceObj.json.value.content.text, "Customers asked for CSV twice", "evidence resolves through the ordinary API");
  const cp = await call(srv.base, "PUT", `${api}/checkpoint`, { token: agent, body: {} });
  assert.equal(cp.json.value.seq, v.checkpoint.seq);

  // 4. The same view through every interface, under the same authority.
  const viaFn = await fn(srv.base, "query", "continuity:view", { ref: ws.rid }, agent);
  assert.deepEqual(viaFn.json.value.decisions.accepted.items.map((x) => x.rid), [proposed.json.value.rid]);
  const viaPort = await appport(srv.base, agent, "workspace.continuity", { ref: ws.rid });
  rec("POST /appport workspace.continuity", { capability: "workspace.continuity" }, viaPort);
  assert.equal(viaPort.status, 200, viaPort.text);
  assert.match(viaPort.text, /Ship CSV export first/);
  const viaMcp = await mcpCall(srv.base, agent, "workspace_continuity", { ref: ws.rid });
  assert.equal(viaMcp.status, 200);
  assert.match(viaMcp.text, /Write the CSV spec/);
  const outsiderPort = await appport(srv.base, outsider, "workspace.continuity", { ref: ws.rid });
  assert.doesNotMatch(outsiderPort.text, /Ship CSV/, "no grant, no data, through AppPort either");
  assert.equal(outsiderPort.json.ok, false, outsiderPort.text);
  assert.equal(outsiderPort.json.error.code, "FORBIDDEN", outsiderPort.text);
  const outsiderMcp = await mcpCall(srv.base, outsider, "workspace_continuity", { ref: ws.rid });
  assert.doesNotMatch(outsiderMcp.text, /Ship CSV/, "nor MCP");
  assert.match(outsiderMcp.text, /"isError":true/, outsiderMcp.text);
  assert.match(outsiderMcp.text, /do not have access/, outsiderMcp.text);

  // 5. People keep working; the agent catches up from its checkpoint.
  const c = commitment.json.value;
  const moved = await call(srv.base, "POST", `${api}/commitments/${c.rid}/status`, { token: owner.token, body: { status: "in_progress", baseRevision: 1 } });
  assert.equal(moved.json.value.status, "in_progress", moved.text);
  const mine = await call(srv.base, "GET", `${api}/my-work`, { token: agent });
  rec("GET my-work (agent)", {}, mine);
  assert.deepEqual(mine.json.value.changesSince.items.map((x) => [x.op, x.actor.id]), [["commitment.status_changed", owner.id]]);
  const since = await call(srv.base, "GET", `${api}/continuity?since=${v.checkpoint.seq}`, { token: agent });
  assert.deepEqual(since.json.value.changes.items.map((x) => x.op), ["commitment.status_changed"]);

  // 6. It contributes, attributed to itself, under the revision rules.
  const stale = await call(srv.base, "POST", `${api}/commitments/${c.rid}/status`, { token: agent, headers: { "if-match": '"1"' }, body: { status: "completed" } });
  rec("POST commitment status (agent, stale If-Match)", { "if-match": '"1"' }, stale);
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error.details.reason, "stale_revision");
  assert.equal(stale.json.error.details.current.status, "in_progress");
  const proposal = await call(srv.base, "POST", `${api}/decisions`, { token: agent, body: { title: "Offer JSON export next", refs: [{ kind: "decision", rid: proposed.json.value.rid, relation: "related" }] } });
  rec("POST decisions (agent proposal)", {}, proposal);
  assert.equal(proposal.status, 201);
  assert.equal(proposal.json.value.status, "proposed");
  const task = await call(srv.base, "POST", `${api}/commitments`, { token: agent, body: { title: "Draft the JSON schema", assignee: "agent:archivist", refs: [{ kind: "decision", rid: proposal.json.value.rid, relation: "source" }] } });
  assert.deepEqual(task.json.value.assignee, { id: "agent:archivist", type: "agent" });
  const invented = await call(srv.base, "POST", `${api}/commitments`, { token: agent, body: { title: "x", assignee: "the design team" } });
  assert.equal(invented.status, 400);
  assert.equal(invented.json.error.details.reason, "not_a_participant");

  // 7. People see it, attributed, and decide explicitly.
  const forOwner = await call(srv.base, "GET", `${api}/decisions?status=proposed`, { token: owner.token });
  assert.deepEqual(forOwner.json.value.items.map((x) => [x.title, x.createdBy.id, x.createdBy.type]), [["Offer JSON export next", "agent:archivist", "agent"]]);
  const hist = await call(srv.base, "GET", `${api}/decisions/${proposal.json.value.rid}/history`, { token: owner.token });
  assert.deepEqual(hist.json.value.items.map((x) => [x.op, x.actor.id]), [["decision.proposed", "agent:archivist"]]);

  // 8. Revocation applies at once, everywhere.
  const grants = await fn(srv.base, "query", "sharing:list", { ref: ws.rid }, owner.token);
  const g = grants.json.value.grants.find((x) => x.principalId === "agent:archivist" && !x.revokedAt);
  await fn(srv.base, "mutation", "sharing:revoke", { ref: ws.rid, grantId: g.grantId }, owner.token);
  assert.equal((await call(srv.base, "GET", `${api}/continuity`, { token: agent })).status, 403);
  assert.equal((await call(srv.base, "POST", `${api}/decisions/${proposal.json.value.rid}/accept`, { token: agent, body: { baseRevision: 1 } })).status, 403);
  assert.doesNotMatch((await mcpCall(srv.base, agent, "workspace_continuity", { ref: ws.rid })).text, /Ship CSV/);
  evidence("continuity-reentry", log);
  await srv.stop();
});
