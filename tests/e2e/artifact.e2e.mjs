/**
 * Slice 5 (ADR 019): Collab Space as an independently deployable AppBoundry application, on the real runtime.
 *
 * Everything here is real: the artifact built by scripts/build-artifact.mjs (appboundry.app/1, module.wasm), the
 * installed AppBoundry CLI (`appboundry run`, `admin`), a real Meetings (`feltkit dev`, its own state), real operator
 * bindings (capabilities@1, the credential held by the host), operator-issued principals typed by the operator.
 * Nothing is mocked: there is no stand-in capability host and no stand-in source.
 *
 *   0. The artifact:          verify; malformed bindings and missing operator sessions refused by the host
 *   A. Installation A:        with Meetings bound and granted: domain, revisions, roles, human-only decisions,
 *                             promotion, source change / revocation / unavailability / recovery, consumers,
 *                             Collab Space revocation, operator disable, repeated runs (timed)
 *   R. Durability:            restart (same state); replacement (admin export → restore into an empty state, new
 *                             process, new port)
 *   B. Installation B:        standalone, no Meetings: native work; promotion "not configured"; isolation from A;
 *                             A's workspace imported (same identities); then bound but not granted
 *   L. Lifecycle:             upgrade (0.1.1, same contract), incompatible artifact refused (data untouched), rollback
 *                             (the previous artifact on the upgraded state), removal (Meetings' records untouched)
 *   UI (when Playwright is available): the same UI served by the AppBoundry host, signed in with an operator
 *                             session: promote, accept, origin, presence "not available", B "not configured"
 *
 * ENVIRONMENT-DEPENDENT: needs APPBOUNDRY_BIN (the AppBoundry CLI), a Meetings checkout with node_modules
 * (MEETINGS_DIR, default ../rkendel1/meetings) and a built artifact (node scripts/build-artifact.mjs). Without them
 * the test is reported as skipped, never as passed. Evidence: docs/evidence/artifact/journal.json (+ screens/).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { evidenceJson } from "./_evidence.mjs";
import { testCa } from "./_tls.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const EVIDENCE = process.env.E2E_EVIDENCE_ARTIFACT ?? join(ROOT, "docs/evidence/artifact");
const ARTIFACT = process.env.COLLAB_SPACE_ARTIFACT ?? join(ROOT, "artifact/dist-app/collab-space.app");
const MEETINGS_DIR = [process.env.MEETINGS_DIR, join(ROOT, "../rkendel1/meetings"), "/home/user/rkendel1/meetings"].filter(Boolean).find((d, i) => (i === 0 || !process.env.MEETINGS_DIR) && existsSync(join(d, "node_modules/.bin/feltkit")));
const APPBOUNDRY = process.env.APPBOUNDRY_BIN && existsSync(process.env.APPBOUNDRY_BIN) ? process.env.APPBOUNDRY_BIN : null;
const missing = [!MEETINGS_DIR && "a Meetings checkout with node_modules (MEETINGS_DIR)", !APPBOUNDRY && "the AppBoundry CLI (APPBOUNDRY_BIN)", !existsSync(join(ARTIFACT, "manifest.json")) && "the artifact (node scripts/build-artifact.mjs)"].filter(Boolean);

function cleanEnv(extra = {}) {
  const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  for (const k of Object.keys(env)) if (k.startsWith("FELTDB_") || k.startsWith("VITE_FELTDB_") || k.startsWith("FELTKIT_CREDENTIAL_") || k === "MEETINGS_URL" || k === "COLLAB_SPACE_HOST") delete env[k];
  return { ...env, ...extra };
}
const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const children = new Set();
after(async () => {
  for (const c of children) if (c.exitCode === null) { c.kill("SIGTERM"); await new Promise((r) => c.once("exit", r)); }
});
function start(cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  children.add(child);
  return { child, log: () => log, stop: async () => { if (child.exitCode === null) { child.kill("SIGTERM"); await new Promise((r) => child.once("exit", r)); } } };
}
async function waitFor(url, proc, ms = 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (proc.child.exitCode !== null) throw new Error(`exited (${proc.child.exitCode}) before ${url} answered:\n${proc.log().slice(-3000)}`);
    try { const r = await fetch(url); if (r.status < 500) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout waiting for ${url}:\n${proc.log().slice(-3000)}`);
}
async function post(base, path, body, token) {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}
async function fn(base, kind, name, args, token) {
  const r = await post(base, `/api/${kind}/${name}`, { args }, token);
  return r.json?.ok ? r.json.value : { error: r.json?.error ?? { code: `HTTP_${r.status}`, message: r.text.slice(0, 300) }, status: r.status };
}
const timed = async (f) => { const t0 = performance.now(); const v = await f(); return [v, Math.round(performance.now() - t0)]; };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** An AppBoundry backup (admin export): one {c: collection, r: record} per line. */
const ledger = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** Build a variant of the artifact from a copy of this working tree (the real build script; nothing is hand-edited in the output). */
function buildVariant(label, version, patch) {
  const dir = mkdtempSync(join(tmpdir(), `cs-variant-${label}-`));
  cpSync(ROOT, dir, { recursive: true, verbatimSymlinks: true, filter: (src) => !/\/(node_modules|\.git|dist|dist-app|\.feltkit|docs)(\/|$)/.test(src.slice(ROOT.length - 1)) });
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  for (const p of ["package.json", "artifact/package.json"]) {
    const j = JSON.parse(readFileSync(join(dir, p), "utf8"));
    writeFileSync(join(dir, p), JSON.stringify({ ...j, version }, null, 2));
  }
  patch?.(dir);
  const out = join(dir, "out");
  const r = spawnSync(process.execPath, [join(dir, "scripts/build-artifact.mjs"), "--out", out], { cwd: dir, env: cleanEnv(), encoding: "utf8" });
  assert.equal(r.status, 0, `variant ${label} build:\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
  return join(out, "collab-space.app");
}

test("Collab Space as an AppBoundry artifact: two installations, real Meetings, real bindings, durable state, lifecycle", { skip: missing.length ? `environment-dependent; missing: ${missing.join("; ")}` : false, timeout: 900_000 }, async () => {
  const journal = [];
  const note = (step, detail = {}) => journal.push({ step, ...detail });
  const perf = {};
  const manifest = JSON.parse(readFileSync(join(ARTIFACT, "manifest.json"), "utf8"));
  const abVersion = JSON.parse(execFileSync(APPBOUNDRY, ["--version", "--json"], { env: cleanEnv(), encoding: "utf8" })).version;

  /* ---------------------------------------------------------------- 0. the artifact itself */
  const verify = spawnSync(APPBOUNDRY, ["artifact", "verify", ARTIFACT], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(verify.status, 0, verify.stderr);
  assert.match(verify.stdout, /functions match the manifest/);
  assert.equal(manifest.format, "appboundry.app/1");
  assert.deepEqual([manifest.application.id, manifest.permissions.network, manifest.permissions.filesystem, manifest.components ?? null], ["collab-space", "none", "none", null]);
  assert.deepEqual(manifest.requires.map((r) => [r.name, r.versions, r.optional]), [["appport.manifest", "1", true], ["decisions.list", "1", true], ["meetings.context", "1", true]]);
  const fnNames = manifest.functions.map((f) => f.name);
  assert.ok(!fnNames.some((n) => n.startsWith("presence:")), "no presence functions in the artifact");
  assert.ok(!fnNames.includes("promotions:write") && !fnNames.includes("promotions:checked"), "no FeltKit-internal promotion functions in the artifact");
  note("0. artifact", {
    package: { id: manifest.application.id, version: manifest.application.version, moduleSha256: manifest.module.sha256, moduleBytes: manifest.module.size, programBytes: manifest.module.program.size, producer: `${manifest.producer.name}/${manifest.producer.version}` },
    runtime: `AppBoundry ${abVersion}`, interfaces: manifest.runtime.interfaces, functions: manifest.functions.length, collections: manifest.collections.length, frontendFiles: manifest.frontend.files.length,
    requires: manifest.requires, permissions: manifest.permissions, verify: verify.stdout.trim().split("\n"),
  });

  // The host refuses what it cannot run as declared: malformed bindings, and built-in accounts without operator sessions.
  const scratch = mkdtempSync(join(tmpdir(), "cs-artifact-"));
  const badBindings = join(scratch, "bad-bindings.json");
  writeFileSync(badBindings, JSON.stringify({ bindings: [{ capability: "decisions.list", version: 1, provider: { applicationId: "meetings", url: "not a url" }, credential: "x" }] }));
  const refusedState = mkdtempSync(join(tmpdir(), "cs-refused-"));
  const badRun = spawnSync(APPBOUNDRY, ["run", ARTIFACT, "--state", refusedState, "--port", String(await freePort()), "--accounts", "operator-sessions", "--capabilities", badBindings], { env: cleanEnv(), encoding: "utf8", timeout: 60_000 });
  assert.notEqual(badRun.status, 0);
  assert.match(badRun.stderr + badRun.stdout, /Capability bindings: bindings\[0\]\.provider needs applicationId and an http\(s\) url/);
  const noAccounts = spawnSync(APPBOUNDRY, ["run", ARTIFACT, "--state", refusedState, "--port", String(await freePort())], { env: cleanEnv(), encoding: "utf8", timeout: 60_000 });
  assert.notEqual(noAccounts.status, 0);
  assert.match(noAccounts.stderr + noAccounts.stdout, /accounts/i);
  note("0. the host refuses an invalid binding and undeclared operator sessions", { invalidBinding: (badRun.stderr + badRun.stdout).trim().split("\n").find((l) => /bindings/.test(l)), withoutOperatorSessions: (noAccounts.stderr + noAccounts.stdout).trim().split("\n").find((l) => /accounts/i.test(l)) });

  /* ---------------------------------------------------------------- Meetings: its own process, state and authority */
  const mState = mkdtempSync(join(tmpdir(), "meetings-state-"));
  const mPort = await freePort();
  const mBase = `http://127.0.0.1:${mPort}`;
  const mEnv = cleanEnv({ FELTKIT_STATE_DIR: mState });
  const startMeetings = async () => { const p = start(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), ["dev", "--port", String(mPort)], { cwd: MEETINGS_DIR, env: mEnv }); await waitFor(`${mBase}/appport/manifest`, p); return p; };
  let meetings = await startMeetings();
  const mSession = (id, type, roles, name) => /fks_[A-Za-z0-9_-]+/.exec(execFileSync(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), ["session", "create", "--type", type, "--id", id, ...roles.flatMap((r) => ["--role", r]), "--name", name], { cwd: MEETINGS_DIR, env: mEnv, encoding: "utf8" }))[0];
  const mAda = mSession("ada", "user", ["member", "admin"], "Ada Lovelace");
  const mNotetaker = mSession("notetaker", "agent", ["agent"], "Notetaker");
  const csInMeetings = mSession("collab-space", "agent", ["agent"], "Collab Space");
  for (const [principalId, name] of [["collab-space", "Collab Space"], ["notetaker", "Notetaker"]]) {
    const reg = await fn(mBase, "mutation", "orgagents:register", { principalId, name, purpose: "Slice 5 artifact e2e" }, mAda);
    assert.equal(reg.status, "active");
  }
  const meeting = await fn(mBase, "mutation", "meetings:create", { title: "Beta launch review", access: "invited", invited: ["collab-space", "notetaker"] }, mAda);
  const other = await fn(mBase, "mutation", "meetings:create", { title: "Unrelated board meeting", access: "invited", invited: [] }, mAda);
  const proposedInM = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Ship the beta to design partners on Friday" }, mNotetaker);
  const decidedInM = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Freeze the public API on Thursday" }, mAda);
  const hiddenInM = await fn(mBase, "mutation", "decisions:add", { code: other.code, text: "Board-only decision" }, mAda);
  const mManifest = (await post(mBase, "/appport", { protocol: "appport/1", type: "request", requestId: "e2e-manifest", capability: { name: "appport.manifest", version: 1 }, input: {} })).json.output;
  // Production binds providers over HTTPS only (Slice 7): Meetings behind a TLS front, as a deployment's terminator.
  const tls = testCa();
  let mFront = await tls.front(mBase);
  after(async () => { await mFront.close(); tls.remove(); });
  note("Meetings running on its own state; Collab Space registered as an agent there by a Meetings administrator", { application: mManifest.application, meeting: meeting.code, decisions: [proposedInM.id, decidedInM.id], unrelatedMeeting: other.code });

  /* ---------------------------------------------------------------- A: an installation with Meetings bound and granted */
  const bindings = join(scratch, "bindings-a.json");
  writeFileSync(bindings, JSON.stringify({ bindings: ["appport.manifest", "decisions.list", "meetings.context"].map((capability) => ({ capability, version: 1, provider: { applicationId: "meetings", url: `${mFront.base}/appport` }, credentialEnv: "CS_MEETINGS_CREDENTIAL", grant: { id: "grant:collab-space→meetings:decisions" } })) }, null, 2));
  const install = async (label, { state = mkdtempSync(join(tmpdir(), `cs-${label}-`)), withBindings = null, env = {} } = {}) => {
    const abEnv = cleanEnv({ NODE_EXTRA_CA_CERTS: tls.trust, ...env });
    const ab = (args) => { const r = spawnSync(APPBOUNDRY, [...args, "--state", state], { env: abEnv, encoding: "utf8" }); if (r.status !== 0) throw new Error(`appboundry ${args.join(" ")}: ${r.stderr}${r.stdout}`); return `${r.stdout}\n${r.stderr}`; };
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const run = async (artifact = ARTIFACT, extra = []) => {
      const p = start(APPBOUNDRY, ["run", artifact, "--state", state, "--port", String(port), "--environment", "production", "--accounts", "operator-sessions", ...(withBindings ? ["--capabilities", withBindings] : []), ...extra], { env: abEnv });
      await waitFor(`${base}/_appboundry/health`, p);
      return p;
    };
    const issue = (id) => ab(["admin", "sessions", "issue", "--user", id]).split("\n").map((l) => l.trim()).find((l) => /^abs_[A-Za-z0-9_-]+$/.test(l));
    const user = (id, role, name, type = "user") => { ab(["admin", "users", "add", id, "--role", role, "--name", name, "--type", type]); return issue(id); };
    return { label, state, base, ab, run, user, issue };
  };
  const A = await install("A", { withBindings: bindings, env: { CS_MEETINGS_CREDENTIAL: csInMeetings } });
  A.ab(["admin", "bootstrap", "--operator", "op", "--artifact", ARTIFACT]);
  const ada = A.user("ada", "member", "Ada Lovelace");
  const lin = A.user("lin", "member", "Lin Chen");
  const scout = A.user("scout", "agent", "Scout", "agent");
  let a = await A.run();
  const call = (kind, name, args, token) => fn(A.base, kind, name, args, token);

  const featuresA = await call("query", "host:features", {}, ada);
  assert.deepEqual([featuresA.host, featuresA.presence, featuresA.edge, featuresA.sources[0].status, featuresA.sources[0].via], ["appboundry", false, false, "available", "capability"]);
  const whoScout = await call("query", "workspaces:mine", {}, scout);
  assert.ok(!whoScout.error, JSON.stringify(whoScout));
  // Identity is the operator's: an agent principal cannot create a workspace (role table), and no caller string changes that.
  const agentCreate = await call("mutation", "workspaces:create", { name: "Agent space" }, scout);
  assert.equal(agentCreate.error.code, "FORBIDDEN");
  const anon = await call("mutation", "workspaces:create", { name: "Anonymous" });
  assert.equal(anon.error.code, "UNAUTHORIZED");
  note("A: installation with Meetings bound and granted (operator bindings; the credential is held by the host)", { features: featuresA, principals: { ada: "user/member", lin: "user/member", scout: "agent/agent (--type agent)" }, agentCreatesWorkspace: agentCreate.error, anonymousCreate: anon.error });

  // Native domain: workspace, canvas, object, revision conflict, attributed history.
  const W = await call("mutation", "workspaces:create", { name: "Beta launch" }, ada);
  const canvas = (await call("query", "canvases:list", { ref: W.rid }, ada)).items[0];
  const obj = await call("mutation", "objects:create", { ref: W.rid, canvas: canvas.rid, type: "note", x: 10, y: 20, content: { text: "Launch checklist" } }, ada);
  const upd = await call("mutation", "objects:update", { rid: obj.rid, content: { text: "Launch checklist v2" }, baseRevision: 1 }, ada);
  assert.equal(upd.revision, 2);
  const stale = await call("mutation", "objects:update", { rid: obj.rid, content: { text: "stale write" }, baseRevision: 1 }, ada);
  assert.deepEqual([stale.error.code, stale.error.details.reason], ["CONFLICT", "stale_revision"]);
  for (const [principalId, role] of [["lin", "viewer"], ["scout", "editor"]]) assert.ok((await call("mutation", "sharing:grant", { ref: W.rid, principalId, role }, ada)).grantId);
  const viewerWrite = await call("mutation", "objects:create", { ref: W.rid, canvas: canvas.rid, type: "note", x: 0, y: 0 }, lin);
  assert.equal(viewerWrite.error.code, "FORBIDDEN");
  const capsLin = await call("query", "workspaces:capabilities", { ref: W.rid }, lin);
  assert.equal(capsLin.level, "read");
  assert.ok(!capsLin.operations.some((o) => o.function.startsWith("presence:")) && capsLin.operations.every((o) => o.path === undefined), "no presence operations or REST paths advertised where this host has neither");
  note("A: native domain on the artifact", { workspace: W.rid, object: { rid: obj.rid, revision: upd.revision }, staleWrite: stale.error.details, viewerWrite: viewerWrite.error, viewerCapabilities: { level: capsLin.level, operations: capsLin.operations.length } });

  // Promotion through the operator-bound capability. An agent may promote (a proposal); only a person decides.
  const [preview, previewMs] = await timed(() => call("action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: meeting.code }, ada));
  assert.ok(Array.isArray(preview?.decisions), "preview: " + JSON.stringify(preview));
  assert.deepEqual(preview.decisions.map((d) => d.id).sort(), [proposedInM.id, decidedInM.id].sort());
  const notMine = await call("action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: other.code }, ada);
  assert.equal(notMine.error.code, "FAILED_PRECONDITION");
  assert.deepEqual([notMine.error.details.reason, notMine.error.details.code], ["source_refused", "NOT_FOUND"]);
  const [p1, promoteMs] = await timed(() => call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: proposedInM.id }, scout));
  assert.equal(p1.created, true, JSON.stringify(p1));
  const D1 = p1.decision;
  assert.deepEqual([D1.status, D1.standing, D1.createdBy.id, D1.createdBy.type, D1.origin.promotedBy.type], ["proposed", "proposed", "scout", "agent", "agent"]);
  assert.deepEqual([D1.origin.reference.application.id, D1.origin.reference.application.version, D1.origin.reference.resource.id, D1.origin.readAs.via], ["meetings", mManifest.application.version, proposedInM.id, "capability"]);
  // Slice 6: who Meetings authorized is recorded only as Meetings reported it. An AppBoundry whose AppPort client reads
  // receipts gives Collab Space's own principal there; an older one cannot read them, and that is recorded as such.
  if (D1.origin.readAs.provenance === "provider-reported") assert.deepEqual([D1.origin.readAs.principalId, typeof D1.origin.readAs.decisionId], ["collab-space", "string"]);
  else assert.deepEqual([D1.origin.readAs.provenance, D1.origin.readAs.principalId], ["receipt-unreadable", undefined]);
  assert.match(D1.origin.readAs.outboundId, /^out\.[0-9a-f]{64}$/);
  const again = await call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: proposedInM.id }, ada);
  assert.deepEqual([again.created, again.decision.rid], [false, D1.rid]);
  const hidden = await call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: other.code, decision: hiddenInM.id }, ada);
  assert.deepEqual([hidden.error.details.reason, hidden.error.details.standing, hidden.error.details.code], ["source_refused", "inaccessible", "NOT_FOUND"], "Collab Space gains nothing in Meetings beyond what Meetings grants its principal (Meetings does not disclose the meeting)");
  const viewerPromote = await call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: decidedInM.id }, lin);
  assert.equal(viewerPromote.error.code, "FORBIDDEN");
  const agentAccept = await call("mutation", "decisions:accept", { rid: D1.rid, baseRevision: 1 }, scout);
  assert.deepEqual([agentAccept.error.code, agentAccept.error.details.reason], ["FORBIDDEN", "person_required"]);
  const viewerAccept = await call("mutation", "decisions:accept", { rid: D1.rid, baseRevision: 1 }, lin);
  assert.equal(viewerAccept.error.code, "FORBIDDEN");
  const accepted = await call("mutation", "decisions:accept", { rid: D1.rid, baseRevision: 1, note: "Agreed in the launch review" }, ada);
  assert.deepEqual([accepted.status, accepted.standing, accepted.revision, accepted.decidedBy.id, accepted.decidedBy.type], ["accepted", "current", 2, "ada", "user"]);
  const lateAccept = await call("mutation", "decisions:accept", { rid: D1.rid, baseRevision: 1 }, ada);
  assert.equal(lateAccept.error.code, "CONFLICT");
  const p2 = await call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: decidedInM.id }, ada);
  const rejected = await call("mutation", "decisions:reject", { rid: p2.decision.rid, baseRevision: 1, note: "Not ours to freeze" }, ada);
  assert.deepEqual([rejected.status, rejected.standing, p2.decision.origin.sourceStatus], ["rejected", "rejected", "decided"]);
  note("A: promotion through the operator-bound capability; a person decides", {
    previewMs, promoteMs,
    promoted: { rid: D1.rid, by: D1.createdBy, reference: D1.origin.reference, readAs: D1.origin.readAs, sourceStatus: D1.origin.sourceStatus },
    samePromotionAgain: { created: again.created }, outsideGrantInMeetings: hidden.error.details, unrelatedMeetingPreview: notMine.error.details,
    refusals: { viewerPromote: viewerPromote.error, agentAccept: agentAccept.error.details, viewerAccept: viewerAccept.error.code, staleAccept: lateAccept.error.details },
    accepted: { status: accepted.status, revision: accepted.revision, decidedBy: accepted.decidedBy }, rejected: { rid: p2.decision.rid, status: rejected.status },
  });

  // A consumer depends on it; then it is superseded by a person: the consumer's reading is stale.
  const consumed = await call("mutation", "promotions:recordConsumer", { rid: D1.rid, application: { id: "checklist", version: "1.1.0" }, resource: { type: "checklist.item", id: "item-1", label: "Notify design partners" }, observedRevision: 2 }, scout);
  assert.equal(consumed.consumer.stale, false);
  const N = await call("mutation", "decisions:propose", { ref: W.rid, title: "Ship the beta on Monday instead", statement: "Partners asked for the weekend." }, ada);
  await call("mutation", "decisions:accept", { rid: N.rid, baseRevision: 1 }, ada);
  const agentSupersede = await call("mutation", "decisions:supersede", { rid: D1.rid, baseRevision: 2, by: N.rid }, scout);
  assert.equal(agentSupersede.error.details.reason, "person_required");
  const supersedeOut = await call("mutation", "decisions:supersede", { rid: D1.rid, baseRevision: 2, by: N.rid }, ada);
  const superseded = supersedeOut.superseded;
  assert.deepEqual([superseded.status, superseded.standing, superseded.revision], ["superseded", "historical", 3]);
  const consumersNow = await call("query", "promotions:consumers", { rid: D1.rid }, ada);
  assert.deepEqual(consumersNow.map((c) => [c.principal.id, c.stale]), [["scout", true]]);
  note("A: consumer recorded, decision superseded by a person, consumer stale", { consumer: consumersNow[0], superseded: { status: superseded.status, revision: superseded.revision, supersededBy: superseded.supersededBy }, agentSupersede: agentSupersede.error.details });

  // The source changes, revokes Collab Space, disappears and returns: each is a distinct standing; the decision never moves.
  const check = async (label) => { const [d, ms] = await timed(() => call("action", "promotions:checkSource", { rid: D1.rid }, ada)); assert.ok(!d.error, `${label}: ${JSON.stringify(d.error)}`); return [d, ms]; };
  const [current] = await check("current");
  assert.equal(current.origin.lastCheck.standing, "current");
  assert.ok((await fn(mBase, "mutation", "decisions:confirm", { id: proposedInM.id }, mAda)).status === "decided");
  const [changed] = await check("changed");
  assert.deepEqual([changed.origin.lastCheck.standing, changed.origin.lastCheck.sourceStatus], ["changed", "decided"]);
  await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "disabled" }, mAda);
  const [revokedByM] = await check("revoked");
  assert.deepEqual([revokedByM.origin.lastCheck.standing, revokedByM.origin.lastCheck.error.code], ["inaccessible", "FORBIDDEN"]);
  await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "active" }, mAda);
  // Meetings' endpoint goes away entirely (its TLS front with it: a front left up drops the connection instead).
  await meetings.stop();
  await mFront.close();
  const [down] = await check("unavailable");
  assert.deepEqual([down.origin.lastCheck.standing, down.origin.lastCheck.error.code], ["unavailable", "UNAVAILABLE"]);
  meetings = await startMeetings();
  mFront = await tls.front(mBase, { port: mFront.port });
  const [recovered] = await check("recovered");
  assert.equal(recovered.origin.lastCheck.standing, "changed");
  assert.deepEqual([recovered.status, recovered.revision], [superseded.status, superseded.revision], "a source check never changes the decision");
  note("A: source changed, revoked by Meetings, unavailable, recovered: distinct standings; the decision never moved", { changed: changed.origin.lastCheck, revokedByMeetings: revokedByM.origin.lastCheck, unavailable: down.origin.lastCheck, recovered: recovered.origin.lastCheck.standing, decision: { status: recovered.status, revision: recovered.revision } });

  // Repeated cross-product runs: read Meetings again N times through the binding (timed).
  const runs = [];
  for (let i = 0; i < 8; i++) runs.push((await check(`run ${i}`))[1]);
  perf.checkSourceMs = { runs, median: median(runs) };
  perf.previewMs = previewMs;
  perf.promoteMs = promoteMs;

  // Authority in Collab Space: revocation on the next call; the operator disables a principal.
  const grants = await call("query", "sharing:list", { ref: W.rid }, ada);
  const linGrant = grants.grants.find((g) => g.principalId === "lin" && !g.revokedAt);
  await call("mutation", "sharing:revoke", { ref: W.rid, grantId: linGrant.grantId }, ada);
  const linAfter = await call("query", "decisions:get", { rid: D1.rid }, lin);
  assert.ok(["FORBIDDEN", "NOT_FOUND"].includes(linAfter.error?.code), JSON.stringify(linAfter));
  const scoutDisabled = A.ab(["admin", "users", "disable", "scout"]);
  const scoutAfter = await call("query", "workspaces:mine", {}, scout);
  assert.equal(scoutAfter.error.code, "UNAUTHORIZED");
  note("A: revocation applies to the next call; the operator disables an agent", { viewerAfterRevoke: linAfter.error, operator: scoutDisabled.trim(), agentAfterDisable: scoutAfter.error });

  const snapshot = async (base, token) => {
    const d = await fn(base, "query", "decisions:get", { rid: D1.rid }, token);
    const h = await fn(base, "query", "workspaces:history", { ref: W.rid, limit: 500 }, token);
    const o = await fn(base, "query", "objects:get", { rid: obj.rid }, token);
    return { decision: { rid: d.rid, status: d.status, revision: d.revision, origin: d.origin?.reference.resource.id, lastCheck: d.origin?.lastCheck?.standing }, object: { rid: o.rid, revision: o.revision, text: o.content?.text }, history: h.items?.length, lastSeq: h.items?.at(-1)?.seq, actors: [...new Set((h.items ?? []).map((c) => `${c.actor.id}/${c.actor.type}`))].sort() };
  };
  const beforeRestart = await snapshot(A.base, ada);

  /* ---------------------------------------------------------------- UI: the same UI, served by the AppBoundry host */
  let ui = { ran: false, reason: "playwright not available" };
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch {}
  const screens = join(EVIDENCE, "screens");
  // Each screen: a screenshot for people, and its rendered markup for the stack-ui conformance tool
  // (scripts/stack-ui-conformance.mjs checks FeltKit-host screens; these are the AppBoundry-host ones).
  const shot = async (page, name) => {
    await page.screenshot({ path: join(screens, `${name}.png`), fullPage: true });
    mkdirSync(join(EVIDENCE, "html"), { recursive: true });
    writeFileSync(join(EVIDENCE, "html", `${name}.html`), `<!doctype html>\n${await page.evaluate(() => document.documentElement.outerHTML)}`);
  };
  if (chromium) {
    mkdirSync(screens, { recursive: true });
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })).newPage();
      const why = async (e) => { throw new Error(`${e.message}\nat ${page.url()}:\n${(await page.locator("body").innerText().catch(() => "")).slice(0, 1500)}`); };
      await page.goto(`${A.base}/`);
      await page.locator("#auth-session").fill(ada).catch(why);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("heading", { name: "Workspaces" }).waitFor().catch(why);
      await shot(page, "a-workspaces");
      await page.goto(`${A.base}/w/${W.rid}/d/${D1.rid}`);
      await page.getByTestId("decision-origin").waitFor().catch(why);
      assert.equal(await page.getByTestId("decision-detail").getAttribute("data-status"), "superseded");
      await page.locator('[data-testid="presence-status"][data-available="false"]').waitFor().catch(why);
      await shot(page, "a-promoted-decision-origin");
      // Promote and accept through the UI: the dialog reads Meetings through the operator's binding.
      const third = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Publish the beta pricing page" }, mNotetaker);
      await page.getByRole("tab", { name: "Decisions" }).click().catch(why);
      await page.getByTestId("promote-open").click({ timeout: 15_000 }).catch(why);
      const dialog = page.getByRole("dialog", { name: "Promote a decision from Meetings" });
      await dialog.getByLabel("Meeting code").fill(meeting.code);
      await dialog.getByRole("button", { name: "Read meeting" }).click();
      await dialog.getByLabel("Decision").waitFor().catch(why);
      await dialog.getByLabel("Decision").selectOption(third.id);
      await shot(page, "a-promote-dialog");
      await dialog.getByRole("button", { name: "Promote as proposal" }).click();
      const detail = page.getByTestId("decision-detail");
      await detail.and(page.locator('[data-status="proposed"]')).waitFor().catch(why);
      await page.getByRole("button", { name: "Accept decision", exact: true }).click().catch(why);
      await detail.and(page.locator('[data-status="accepted"]')).waitFor().catch(why);
      await page.getByRole("button", { name: "Read Meetings again" }).click();
      await page.locator('[data-testid="source-check"][data-standing="current"]').waitFor().catch(why);
      await shot(page, "a-promoted-and-accepted-via-ui");
      const viaUi = await call("query", "decisions:get", { rid: await detail.getAttribute("data-rid") }, ada);
      assert.deepEqual([viaUi.status, viaUi.decidedBy.id, viaUi.origin.reference.resource.id, viaUi.origin.readAs.via], ["accepted", "ada", third.id, "capability"]);
      ui = { ran: true, installationA: { promotedAndAcceptedViaUi: { rid: viaUi.rid, status: viaUi.status, decidedBy: viaUi.decidedBy, source: third.id }, presence: "not available (indicator)", screenshots: ["a-workspaces.png", "a-promoted-decision-origin.png", "a-promote-dialog.png", "a-promoted-and-accepted-via-ui.png"] } };
    } finally {
      await browser.close();
    }
  }

  /* ---------------------------------------------------------------- R. durability: restart, then replacement from a backup */
  const atStop = await snapshot(A.base, ada);
  await a.stop();
  a = await A.run();
  const afterRestart = await snapshot(A.base, ada);
  assert.deepEqual(afterRestart, atStop, "restart: every record, revision, history entry and actor as it was when the process stopped");
  const [postRestartCheck] = await check("after restart");
  assert.equal(postRestartCheck.origin.lastCheck.standing, "changed");
  note("R: restart (same state, new process): nothing lost; the binding works again", { atStop, afterRestart });

  const beforeBackup = await snapshot(A.base, ada);
  await a.stop();
  const backup = join(scratch, "a-backup.ndjson");
  A.ab(["admin", "export", "--out", backup]);
  const lines = ledger(backup);
  const outbound = lines.filter((l) => l.c === "_appboundry_outbound").map((l) => l.r);
  assert.ok(outbound.length > 10 && outbound.every((r) => r.grantId === "grant:collab-space→meetings:decisions" && r.provider.applicationId === "meetings"));
  assert.ok(outbound.some((r) => r.id === D1.origin.readAs.outboundId), "the proposal's outboundId names the host's record of the read");
  const replacement = mkdtempSync(join(tmpdir(), "cs-A-replacement-"));
  rmSync(replacement, { recursive: true });
  const restore = spawnSync(APPBOUNDRY, ["admin", "restore", "--from", backup, "--state", replacement, "--artifact", ARTIFACT], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(restore.status, 0, restore.stderr + restore.stdout);
  const A2 = await install("A-replacement", { state: replacement, withBindings: bindings, env: { CS_MEETINGS_CREDENTIAL: csInMeetings } });
  // A backup never carries sessions (credentials): the users are restored, their sessions are not. The operator
  // issues new ones on the replacement; the old token is refused there.
  const ada2 = A2.issue("ada");
  let a2 = await A2.run();
  const oldSessionOnReplacement = await fn(A2.base, "query", "decisions:get", { rid: D1.rid }, ada);
  assert.equal(oldSessionOnReplacement.status, 401, "sessions are not in a backup");
  const sessionA2 = await (await fetch(`${A2.base}/api/session`, { headers: { authorization: `Bearer ${ada2}` } })).json();
  assert.deepEqual([sessionA2.principal?.id, sessionA2.principal?.type], ["ada", "user"], "the user record (and its operator-set type) is restored");
  const onReplacement = await snapshot(A2.base, ada2);
  assert.deepEqual(onReplacement, beforeBackup, "the replacement holds exactly what the backup was taken from: records, revisions, history, actors");
  note("R: replacement: admin export, restore into an empty state directory, run on a new process and port", { backupLines: lines.length, collections: [...new Set(lines.map((l) => l.c))].sort(), outboundCalls: outbound.length, outboundSample: { id: outbound[0].id, capability: outbound[0].capability, grantId: outbound[0].grantId, initiator: outbound[0].initiator, state: outbound[0].state }, restore: restore.stdout.trim().split("\n").slice(-2), onReplacement, sessions: { inBackup: false, oldTokenOnReplacement: oldSessionOnReplacement.status, reissuedPrincipal: sessionA2.principal } });
  await a2.stop();

  /* ---------------------------------------------------------------- B. a standalone installation: no Meetings */
  const B = await install("B");
  B.ab(["admin", "bootstrap", "--operator", "op", "--artifact", ARTIFACT]);
  const bAda = B.user("ada", "member", "Ada (installation B)");
  let b = await B.run();
  const bCall = (kind, name, args, token = bAda) => fn(B.base, kind, name, args, token);
  const featuresB = await bCall("query", "host:features", {});
  assert.equal(featuresB.sources[0].status, "not_configured");
  const WB = await bCall("mutation", "workspaces:create", { name: "Standalone planning" });
  const nb = await bCall("mutation", "decisions:propose", { ref: WB.rid, title: "Use the standalone board", statement: "No Meetings here." });
  const nbAccepted = await bCall("mutation", "decisions:accept", { rid: nb.rid, baseRevision: 1 });
  assert.equal(nbAccepted.status, "accepted");
  const bPromote = await bCall("action", "promotions:preview", { ref: WB.rid, source: "meetings", meeting: meeting.code });
  assert.deepEqual([bPromote.error.code, bPromote.error.details.reason, bPromote.error.details.code], ["FAILED_PRECONDITION", "source_not_configured", "NOT_CONFIGURED"]);
  // Isolation: A's principals, sessions and resources do not exist in B.
  assert.equal((await bCall("query", "workspaces:mine", {}, ada)).error.code, "UNAUTHORIZED");
  assert.equal((await bCall("query", "workspaces:get", { ref: W.rid })).error.code, "NOT_FOUND");
  assert.equal((await bCall("query", "decisions:get", { rid: D1.rid })).error.code, "NOT_FOUND");
  note("B: standalone installation: native work; promotion reported as not configured; nothing of A is visible", { features: featuresB, workspace: WB.rid, decision: { rid: nb.rid, status: nbAccepted.status }, promotion: bPromote.error, aSessionAtB: "UNAUTHORIZED", aWorkspaceAtB: "NOT_FOUND" });

  // Portability between installations: A's workspace export (the product's own format) imported into B.
  a = await A.run();
  const exported = await call("query", "workspaces:exportWorkspace", { ref: W.rid }, ada);
  const imported = await bCall("mutation", "workspaces:importWorkspace", { document: exported });
  const inB = await bCall("query", "decisions:get", { rid: D1.rid });
  assert.deepEqual([inB.rid, inB.status, inB.revision, inB.origin.reference.resource.id, inB.origin.readAs.via], [D1.rid, superseded.status, superseded.revision, proposedInM.id, "capability"]);
  const checkInB = await bCall("action", "promotions:checkSource", { rid: D1.rid });
  assert.deepEqual([checkInB.origin.lastCheck.standing, checkInB.origin.lastCheck.error.code], ["unavailable", "NOT_CONFIGURED"]);
  const aStill = await snapshot(A.base, ada);
  assert.deepEqual(aStill.decision, { ...beforeRestart.decision, lastCheck: "changed" });
  note("B: A's workspace imported: same identities and provenance; its source is not configured here; A unaffected", { format: exported.format, imported: { rid: imported.rid ?? imported.workspace?.rid }, decisionInB: { rid: inB.rid, status: inB.status, revision: inB.revision, origin: inB.origin.reference.resource }, checkInB: checkInB.origin.lastCheck });

  // B bound but not granted: offered, never invoked.
  await b.stop();
  const offeredOnly = join(scratch, "bindings-b-offered.json");
  writeFileSync(offeredOnly, JSON.stringify({ bindings: JSON.parse(readFileSync(bindings, "utf8")).bindings.map(({ grant: _g, ...rest }) => rest) }));
  const B2b = await install("B", { state: B.state, withBindings: offeredOnly, env: { CS_MEETINGS_CREDENTIAL: "never-sent" } });
  b = await B2b.run();
  const featuresB2 = await fn(B2b.base, "query", "host:features", {}, bAda);
  assert.equal(featuresB2.sources[0].status, "not_granted");
  const bUngranted = await fn(B2b.base, "action", "promotions:preview", { ref: WB.rid, source: "meetings", meeting: meeting.code }, bAda);
  assert.equal(bUngranted.error.details.reason, "source_not_configured");
  assert.match(bUngranted.error.message, /NOT_GRANTED/);
  note("B: a binding without a grant: offered, never invoked", { features: featuresB2.sources[0], promotion: bUngranted.error.message });

  // Isolation summary: separate state directories, separate identity stores, same package.
  await b.stop();
  const bBackup = join(scratch, "b-backup.ndjson");
  B.ab(["admin", "export", "--out", bBackup]);
  const aUsers = lines.filter((l) => l.c === "_appboundry_users").map((l) => `${l.r.id}/${l.r.type}`).sort();
  const bLines = ledger(bBackup);
  const bUsers = bLines.filter((l) => l.c === "_appboundry_users").map((l) => `${l.r.id}/${l.r.type}`).sort();
  const aArtifact = lines.find((l) => l.c === "_appboundry_state" || l.r?.id === "artifact")?.r;
  const bArtifact = bLines.find((l) => l.c === "_appboundry_state" || l.r?.id === "artifact")?.r;
  assert.ok(!bLines.some((l) => l.c === "_appboundry_outbound" && l.r.state === "succeeded"), "B never reached Meetings");
  note("Isolation: two installations of one package", { package: { id: manifest.application.id, version: manifest.application.version, moduleSha256: manifest.module.sha256 }, A: { state: "own directory", users: aUsers, outboundCalls: outbound.length, record: aArtifact && { applicationId: aArtifact.applicationId, incarnation: aArtifact.incarnation, environment: aArtifact.environment, createdAt: aArtifact.createdAt } }, B: { state: "own directory", users: bUsers, outboundSucceeded: 0, record: bArtifact && { applicationId: bArtifact.applicationId, incarnation: bArtifact.incarnation, environment: bArtifact.environment, createdAt: bArtifact.createdAt } }, sharedFiles: "none: each --state is its own FeltDB directory" });

  /* ---------------------------------------------------------------- L. lifecycle on A's state: upgrade, incompatible, rollback */
  await a.stop();
  const v011 = buildVariant("upgrade", "0.1.1");
  const incompatible = buildVariant("incompatible", "0.2.0", (dir) => {
    const p = join(dir, "feltkit/app.ts");
    writeFileSync(p, readFileSync(p, "utf8").replace("    ownerId: s.string(),\n", "    ownerId: s.string(),\n    region: s.string({ minLength: 2 }),\n"));
  });
  a = await A.run(v011);
  const upgraded = await snapshot(A.base, ada);
  assert.deepEqual(upgraded.decision, aStill.decision);
  const statusUp = A.ab(["admin", "status"]);
  await a.stop();
  const bad = start(APPBOUNDRY, ["run", incompatible, "--state", A.state, "--port", String(await freePort()), "--environment", "production", "--accounts", "operator-sessions", "--capabilities", bindings], { env: cleanEnv({ CS_MEETINGS_CREDENTIAL: csInMeetings, NODE_EXTRA_CA_CERTS: tls.trust }) });
  await new Promise((r) => bad.child.once("exit", r));
  assert.notEqual(bad.child.exitCode, 0);
  assert.match(bad.log(), /SCHEMA_INCOMPATIBLE|incompatible/i);
  a = await A.run(ARTIFACT);
  const rolledBack = await snapshot(A.base, ada);
  assert.deepEqual(rolledBack.decision, aStill.decision);
  const statusBack = A.ab(["admin", "status"]);
  await a.stop();
  note("L: upgrade (0.1.1, same contract), incompatible artifact refused before serving, rollback to 0.1.0 on the same state", {
    upgrade: { version: "0.1.1", data: upgraded.decision, status: statusUp.trim().split("\n").slice(0, 6) },
    incompatible: { version: "0.2.0", change: "workspaces.region: required string", refusal: bad.log().trim().split("\n").filter((l) => /incompatible|SCHEMA/i.test(l)).slice(0, 3) },
    rollback: { version: manifest.application.version, data: rolledBack.decision, status: statusBack.trim().split("\n").slice(0, 6) },
  });

  // Removal: an installation is its state directory (and its process). Removing A's touches nothing Meetings owns.
  const mBefore = (await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda)).map((d) => `${d.id}:${d.status}`).sort();
  rmSync(A.state, { recursive: true, force: true });
  rmSync(replacement, { recursive: true, force: true });
  const mAfter = (await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda)).map((d) => `${d.id}:${d.status}`).sort();
  assert.deepEqual(mAfter, mBefore);
  note("L: removal of installation A (its state directory): Meetings' records are untouched", { meetingsDecisions: mAfter });

  // B's UI: "not configured", presence "not available".
  if (chromium) {
    b = await B.run();
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })).newPage();
      await page.goto(`${B.base}/`);
      await page.locator("#auth-session").fill(bAda);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByRole("heading", { name: "Workspaces" }).waitFor();
      await page.goto(`${B.base}/w/${WB.rid}`);
      await page.getByTestId("work-toggle").click();
      await page.getByRole("tab", { name: "Decisions" }).click();
      await page.locator('[data-testid="promote-unconfigured"][data-status="not_configured"]').waitFor();
      assert.equal(await page.getByTestId("promote-open").count(), 0);
      await page.locator('[data-testid="presence-status"][data-available="false"]').waitFor();
      await shot(page, "b-standalone-not-configured");
      ui.installationB = { promotion: "not configured (indicator; no promote button)", presence: "not available (indicator)", screenshots: ["b-standalone-not-configured.png"] };
    } finally {
      await browser.close();
      await b.stop();
    }
  }
  // Slice 6, P9: browser sessions are the host's HttpOnly cookie, never a token the page holds. Installation B and a
  // fresh installation C run side by side on one host name (browsers do not separate cookies by port).
  let sessions = { ran: false, reason: "playwright not available" };
  if (chromium) {
    b = await B.run();
    const C = await install("C");
    C.ab(["admin", "bootstrap", "--operator", "op", "--artifact", ARTIFACT]);
    C.user("ada", "member", "Ada (installation C)");
    const c = await C.run();
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      const why = async (e) => { throw new Error(`${e.message}\nat ${page.url()}:\n${(await page.locator("body").innerText().catch(() => "")).slice(0, 1500)}`); };
      const signIn = async (base, token) => {
        await page.goto(`${base}/`);
        await page.locator("#auth-session").fill(token).catch(why);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("heading", { name: "Workspaces", exact: true }).waitFor().catch(why);
      };
      const adaB = B.issue("ada");
      await signIn(B.base, adaB);
      // Nothing script-readable holds the session.
      const visible = await page.evaluate(() => ({ cookie: document.cookie, local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }), html: document.documentElement.outerHTML }));
      for (const [where, text] of Object.entries(visible)) assert.ok(!text.includes(adaB) && !/ab[sb]_[A-Za-z0-9_-]{8}/.test(text), `no session token in ${where}`);
      // The whole jar: a Secure cookie is not listed for an http:// URL, even though Chromium keeps and sends it on
      // 127.0.0.1 (a potentially trustworthy origin).
      const all = await context.cookies();
      const [cookie, ...others] = all.filter((k) => /^(__Host-)?ab_/.test(k.name));
      assert.ok(cookie && !others.length, `one host session cookie: ${JSON.stringify(all.map(({ value: _v, ...k }) => k))}`);
      assert.deepEqual([cookie.httpOnly, cookie.sameSite, cookie.path], [true, "Lax", "/"]);
      // Slice 7: the cookie is a browser session of its own (abb_), exchanged from the pasted one, never the pasted
      // operator-issued session itself; that one is not a cookie, and the cookie is not a bearer credential.
      const cookieIsPastedSession = cookie.value === adaB || cookie.value.includes(adaB);
      assert.equal(cookieIsPastedSession, false, "the cookie is not the pasted session");
      assert.match(cookie.value, /^abb_[A-Za-z0-9_-]{43}$/);
      const cookieAsBearer = await fn(B.base, "query", "workspaces:mine", {}, cookie.value);
      assert.equal(cookieAsBearer.error?.code, "UNAUTHORIZED", "the browser session is not a bearer credential");
      if (cookie.name.startsWith("__Host-")) assert.equal(cookie.secure, true);
      const jar = `${cookie.name}=${cookie.value}`;
      // A mutation from the page carries the CSRF value (the FeltKit client); without it, or from another origin, refused.
      const viaPage = await page.evaluate(async () => {
        const s = await (await fetch("/api/session", { credentials: "same-origin" })).json();
        const send = (headers) => fetch("/api/mutation/workspaces:create", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ args: { name: "From the page" } }) }).then((r) => r.status);
        return { transport: s.transport, withCsrf: await send({ "x-feltkit-csrf": s.csrf }), withoutCsrf: await send({}), csrf: s.csrf };
      });
      assert.deepEqual([viaPage.transport, viaPage.withCsrf, viaPage.withoutCsrf], ["cookie", 200, 403]);
      const crossOrigin = await fetch(`${B.base}/api/mutation/workspaces:create`, { method: "POST", headers: { cookie: jar, origin: "http://attacker.example", "x-feltkit-csrf": viaPage.csrf, "content-type": "application/json" }, body: JSON.stringify({ args: { name: "Forged" } }) });
      assert.equal(crossOrigin.status, 403, "another origin is refused even with the CSRF value");
      // Machine paths never accept the browser's cookie.
      const appportByCookie = await fetch(`${B.base}/appport`, { method: "POST", headers: { cookie: jar, "content-type": "application/json" }, body: JSON.stringify({ protocol: "appport/1", type: "request", requestId: "cookie-probe", capability: { name: "decision.get", version: 1 }, input: { rid: nb.rid } }) });
      const appportBody = await appportByCookie.json().catch(() => null);
      assert.notEqual(appportBody?.ok, true, "the cookie is not an AppPort credential");
      assert.equal(appportBody?.error?.code, "UNAUTHORIZED", JSON.stringify(appportBody));
      // /mcp reads only the Authorization header: with a cookie alone the caller is anonymous. Discovery may answer;
      // a call to a capability that needs a principal must not return this user's data.
      const mcp = (body) => fetch(`${B.base}/mcp`, { method: "POST", headers: { cookie: jar, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }) }).then(async (r) => ({ status: r.status, text: await r.text() }));
      const tools = await mcp({ method: "tools/list" });
      const getTool = JSON.parse(tools.text).result?.tools?.map((t) => t.name).find((n) => /decision/.test(n) && /get/.test(n));
      assert.ok(getTool, `an MCP tool for decision.get: ${tools.text.slice(0, 300)}`);
      const mcpByCookie = await mcp({ method: "tools/call", params: { name: getTool, arguments: { rid: nb.rid } } });
      assert.ok(!mcpByCookie.text.includes("Use the standalone board"), `MCP does not act as the cookie's user: ${mcpByCookie.text.slice(0, 300)}`);
      assert.match(mcpByCookie.text, /UNAUTHORIZED|isError|"error"/, mcpByCookie.text.slice(0, 300));
      // Isolation: the same browser on installation C (same host, other port) is not signed in.
      await page.goto(`${C.base}/`);
      await page.locator("#auth-session").waitFor().catch(why);
      const atC = await page.evaluate(async () => (await fetch("/api/session", { credentials: "same-origin" })).json());
      assert.equal(atC.principal ?? null, null, "installation C does not accept B's cookie");
      // Sign-out ends the session in the host: the cookie is cleared, and replaying its value is refused.
      await page.goto(`${B.base}/`);
      await page.getByRole("heading", { name: "Workspaces" }).waitFor().catch(why);
      await page.getByRole("button", { name: "Sign out" }).click();
      await page.locator("#auth-session").waitFor().catch(why);
      assert.equal((await context.cookies()).filter((k) => k.name === cookie.name).length, 0, "cookie cleared");
      // Replayed on a safe request (no CSRF value needed), so only the session's own state decides.
      const replay = await fetch(`${B.base}/api/session`, { headers: { cookie: jar } });
      const replayed = await replay.json().catch(() => ({}));
      assert.ok(replay.status === 401 || !replayed.principal, `a signed-out session is refused when replayed (${replay.status})`);
      // Signing out ends the browser session only. The pasted session is the operator's credential: it is revoked by
      // the operator (below, and in the revocation step), not by a browser sign-out (Slice 7, ADR 021).
      const pastedAfterSignOut = await fn(B.base, "query", "workspaces:mine", {}, adaB);
      assert.ok(!pastedAfterSignOut?.error, `the pasted session is unchanged by the browser's sign-out: ${JSON.stringify(pastedAfterSignOut)}`);
      // Revocation at the next request: the operator disables the user while the page is open.
      B.user("kim", "member", "Kim (revoked)");
      await signIn(B.base, B.issue("kim"));
      B.ab(["admin", "users", "disable", "kim"]);
      const afterRevoke = await page.evaluate(async () => { const r = await fetch("/api/session", { credentials: "same-origin" }); return { status: r.status, body: await r.json().catch(() => null) }; });
      assert.ok(afterRevoke.status === 401 || !afterRevoke.body?.principal, `revoked at the next request (${afterRevoke.status})`);
      assert.equal((await context.cookies()).filter((k) => k.name === cookie.name).length, 0, "the host cleared the ended session's cookie");
      // A pasted token that is not a session is refused without being kept anywhere.
      await page.goto(`${B.base}/`);
      await page.locator("#auth-session").fill("abs_not_a_session");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByText(/isn.t valid/).first().waitFor().catch(why);
      assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).includes("abs_"));
      sessions = { ran: true, cookie: { name: cookie.name.replace(/_[0-9a-f]+$/, "_<h>"), httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, secure: cookie.secure, path: cookie.path, carriesThePastedSession: cookieIsPastedSession, kind: "browser session (abb_)" }, cookieAsBearer: cookieAsBearer.error?.code, tokenInScriptReadableState: false, mutation: { withCsrf: viaPage.withCsrf, withoutCsrf: viaPage.withoutCsrf, otherOrigin: crossOrigin.status }, machinePathsByCookie: { appport: appportBody?.error?.code, mcp: /UNAUTHORIZED/.test(mcpByCookie.text) ? "UNAUTHORIZED" : "refused" }, otherInstallation: "not signed in", signOut: { cookieCleared: true, replay: { status: replay.status, principal: replayed.principal ?? null }, pastedSessionAfter: !pastedAfterSignOut?.error ? "still valid (the operator's credential; revoked by the operator)" : pastedAfterSignOut.error?.code }, revocation: { nextRequest: afterRevoke.status, principal: afterRevoke.body?.principal ?? null, hint: afterRevoke.body?.error?.details?.hint ?? afterRevoke.body?.error?.code ?? null }, renewal: "none: the cookie's Max-Age is the session's remaining lifetime (AppBoundry web@1)" };
    } finally {
      await browser.close();
      await c.stop();
      await b.stop();
    }
  }
  note("Browser sessions on the AppBoundry host (Slice 6 P9; distinct browser session, Slice 7)", sessions);
  note("UI on the AppBoundry host", ui);

  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, "journal.json"), evidenceJson({ recordedAt: new Date().toISOString(), node: process.versions.node, runtime: `AppBoundry ${abVersion}`, meetings: { id: mManifest.application.id, version: mManifest.application.version, runtime: "FeltKit (feltkit dev)" }, performance: perf, journal }));
});
