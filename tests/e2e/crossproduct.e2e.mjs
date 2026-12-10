/**
 * Slice 4 acceptance: Application A → Collab Space → Application B, with real implementations only.
 *
 *   A  Meetings (rkendel1/meetings), its own `feltkit dev` process and state. Unchanged: it is read through its own
 *      published AppPort capabilities (decisions.list@1, meetings.context@1) as the principal "collab-space", which a
 *      Meetings administrator registered and the meeting's host invited.
 *   CS Collab Space, production server (`feltkit start`) on throwaway state. Since Slice 6 it reads Meetings through
 *      capabilities@1 on FeltKit's own runtime: an operator bindings document (FELTKIT_CAPABILITY_BINDINGS) names
 *      Meetings' AppPort endpoint and the credential (by environment variable). That needs the FeltKit under test
 *      (FELTKIT_TARBALLS; see _feltkit-under-test.mjs). The test still fronts Meetings with TLS on this machine's
 *      non-loopback IPv4, using a certificate authority made for this run and trusted by the Collab Space process
 *      only (NODE_EXTRA_CA_CERTS), so the read crosses HTTPS as in a deployment. The front is transport only: it
 *      forwards bytes unchanged, and it drops the connection when Meetings is down.
 *   B  The checklist package 1.1.0 as an appboundry.app/1 artifact on the real AppBoundry runtime. It reaches
 *      Collab Space only through capabilities@1: the operator binds decision.get@1 and decision.consumer.record@1 to
 *      Collab Space's /appport with a Collab Space agent session for "app:checklist" and a grant id.
 *
 * Nothing is mocked: no AppPort stand-in, no test adapter, no shared database or shared types between the three.
 *
 * ENVIRONMENT-DEPENDENT. Needs a Meetings checkout with its dependencies installed (MEETINGS_DIR, default
 * ../rkendel1/meetings next to this repository, or /home/user/rkendel1/meetings) and the AppBoundry CLI
 * (APPBOUNDRY_BIN), and the FeltKit under test (FELTKIT_TARBALLS). Without any of them, the test is skipped and says
 * which is missing. The journal is written to
 * docs/evidence/crossproduct/journal.json.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, networkInterfaces } from "node:os";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { testCa } from "./_tls.mjs";
import { APPPORT_TARBALLS, cleanEnv, feltkitUnderTest, prepare } from "./_feltkit-under-test.mjs";
import { evidenceJson } from "./_evidence.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const EVIDENCE = process.env.E2E_EVIDENCE_CROSSPRODUCT ?? join(ROOT, "docs/evidence/crossproduct");
const MEETINGS_DIR = [process.env.MEETINGS_DIR, join(ROOT, "../rkendel1/meetings"), "/home/user/rkendel1/meetings"].filter(Boolean).find((d, i) => (i === 0 || !process.env.MEETINGS_DIR) && existsSync(join(d, "node_modules/.bin/feltkit")));
const APPBOUNDRY = process.env.APPBOUNDRY_BIN && existsSync(process.env.APPBOUNDRY_BIN) ? process.env.APPBOUNDRY_BIN : null;
const ARTIFACT = join(ROOT, "packages/checklist/checklist.app");
const missing = [!MEETINGS_DIR && "a Meetings checkout with node_modules (MEETINGS_DIR)", !APPBOUNDRY && "the AppBoundry CLI (APPBOUNDRY_BIN)", !existsSync(join(ARTIFACT, "manifest.json")) && "the checklist artifact (cd packages/checklist && npm ci && npm run build:artifact)", feltkitUnderTest].filter(Boolean);

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const children = new Set();
const closers = [];
after(async () => {
  for (const c of closers) await c();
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
async function waitFor(url, proc) {
  for (let i = 0; i < 240; i++) {
    if (proc.child.exitCode !== null) throw new Error(`exited:\n${proc.log()}`);
    try { if ((await fetch(url)).status < 500) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no answer from ${url}:\n${proc.log()}`);
}
async function post(base, path, body, token) {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
/** A function call; resolves to the value, or to { error } with the AppPort/FeltKit error (never throws for a refusal). */
async function fn(base, kind, name, args, token) {
  const r = await post(base, `/api/${kind}/${name}`, { args }, token);
  return r.json?.ok ? r.json.value : { error: r.json?.error ?? { code: `HTTP_${r.status}`, message: r.text.slice(0, 300) }, status: r.status };
}
/** An AppPort invocation, exactly as another application sends it. */
async function appport(base, capability, input, token) {
  const r = await post(base, "/appport", { protocol: "appport/1", type: "request", requestId: `e2e-${Math.random().toString(36).slice(2)}`, capability: { name: capability, version: 1 }, input }, token);
  return r.json;
}
/** A TLS front for a local HTTP service, as a production deployment would put a terminator in front of Meetings. */
function tlsFront(upstreamPort) {
  const dir = mkdtempSync(join(tmpdir(), "crossproduct-tls-"));
  const ip = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  if (!ip) throw new Error("no non-loopback IPv4 address for the TLS front");
  const ssl = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-days", "1", "-subj", "/CN=crossproduct e2e CA");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "front.key", "-out", "front.csr", "-subj", `/CN=${ip}`);
  writeFileSync(join(dir, "san.ext"), `subjectAltName=IP:${ip}\n`);
  ssl("x509", "-req", "-in", "front.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "front.crt", "-days", "1", "-extfile", "san.ext");
  const extra = process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS) ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, "utf8") : "";
  writeFileSync(join(dir, "trust.pem"), extra + "\n" + readFileSync(join(dir, "ca.crt"), "utf8"));
  const server = createHttpsServer({ key: readFileSync(join(dir, "front.key")), cert: readFileSync(join(dir, "front.crt")) }, (req, res) => {
    const up = httpRequest({ host: "127.0.0.1", port: upstreamPort, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${upstreamPort}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => res.socket?.destroy()); // Meetings down: the caller sees a dropped connection, not an answer
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(0, ip, () => resolve({ url: `https://${ip}:${server.address().port}`, trust: join(dir, "trust.pem"), close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) })));
}
const timed = async (f) => { const t0 = performance.now(); const v = await f(); return [v, Math.round(performance.now() - t0)]; };
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

test("Application A (Meetings) → Collab Space → Application B (checklist on AppBoundry): three owners, three identities, one traceable outcome", { skip: missing.length ? `environment-dependent; missing: ${missing.join("; ")}` : false, timeout: 600_000 }, async () => {
  const journal = [];
  const note = (step, detail = {}) => journal.push({ step, ...detail });
  const perf = {};

  /* ---------------------------------------------------------------- A: Meetings, its own process and state */
  const mState = mkdtempSync(join(tmpdir(), "meetings-state-"));
  const mPort = await freePort();
  const mBase = `http://127.0.0.1:${mPort}`;
  const mEnv = cleanEnv({ FELTKIT_STATE_DIR: mState });
  const startMeetings = async () => { const p = start(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), ["dev", "--port", String(mPort)], { cwd: MEETINGS_DIR, env: mEnv }); await waitFor(`${mBase}/appport/manifest`, p); return p; };
  let meetings = await startMeetings();
  const mSession = (id, type, roles, name) => {
    const out = execFileSync(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), ["session", "create", "--type", type, "--id", id, ...roles.flatMap((r) => ["--role", r]), "--name", name], { cwd: MEETINGS_DIR, env: mEnv, encoding: "utf8" });
    return /fks_[A-Za-z0-9_-]+/.exec(out)[0];
  };
  const mAda = mSession("ada", "user", ["member", "admin"], "Ada Lovelace");
  const mNotetaker = mSession("notetaker", "agent", ["agent"], "Notetaker");
  const csInMeetings = mSession("collab-space", "agent", ["agent"], "Collab Space");
  const checklistInMeetings = mSession("checklist", "agent", ["agent"], "Checklist"); // never registered by Meetings
  const mManifest = (await appport(mBase, "appport.manifest", {})).output;
  note("A: Meetings running on its own state", { application: mManifest.application, capabilities: mManifest.capabilities.length, url: mBase, state: "(temporary)" });

  // Meetings' own authority: Collab Space's principal reads nothing until a Meetings administrator registers it.
  const unregistered = await appport(mBase, "decisions.list", { code: "abc-defg-hij" }, csInMeetings);
  assert.equal(unregistered.error.code, "FORBIDDEN");
  for (const [principalId, name, purpose] of [["collab-space", "Collab Space", "Promote decisions into workspaces"], ["notetaker", "Notetaker", "Keeps meeting records"]]) {
    const reg = await fn(mBase, "mutation", "orgagents:register", { principalId, name, purpose }, mAda);
    assert.equal(reg.status, "active");
  }
  const meeting = await fn(mBase, "mutation", "meetings:create", { title: "Beta launch review", access: "invited", invited: ["collab-space", "notetaker"] }, mAda);
  // 1. Application A creates an outcome and supporting evidence: an agent proposes, a person records an action with evidence.
  const proposedInA = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Ship the beta to design partners on Friday" }, mNotetaker);
  const decidedInA = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Freeze the public API on Thursday" }, mAda);
  const action = await fn(mBase, "mutation", "actions:add", { code: meeting.code, text: "Prepare the beta release notes", assignee: "ada" }, mAda);
  await fn(mBase, "mutation", "actions:addEvidence", { id: action.id, kind: "pull_request", ref: "rkendel1/beta#12", url: "https://github.com/rkendel1/beta/pull/12", note: "release notes draft" }, mAda);
  const aBefore = (await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda));
  assert.deepEqual(aBefore.map((d) => [d.id, d.status, d.source]), [[proposedInA.id, "proposed", "agent"], [decidedInA.id, "decided", "person"]]);
  note("1. A created an outcome and evidence", { meeting: meeting.code, decisions: aBefore.map((d) => ({ id: d.id, text: d.text, status: d.status, madeBy: d.madeByName, source: d.source })), evidence: { actionItem: action.id, kind: "pull_request", ref: "rkendel1/beta#12" }, unregisteredRead: unregistered.error });

  /* ---------------------------------------------------------------- CS: Collab Space, production, its own state */
  const csState = mkdtempSync(join(tmpdir(), "collab-crossproduct-"));
  const csPort = await freePort();
  const csBase = `http://localhost:${csPort}`;
  const front = await tlsFront(mPort);
  closers.push(front.close);
  const csTree = prepare(mkdtempSync(join(tmpdir(), "collab-crossproduct-tree-")), { artifact: false });
  const FELTKIT = csTree.feltkit;
  const csBindings = join(csState, "..", `${basename(csState)}-bindings.json`);
  writeFileSync(csBindings, JSON.stringify({ bindings: ["appport.manifest", "decisions.list", "meetings.context"].map((capability) => ({ capability, version: 1, provider: { applicationId: "meetings", url: `${front.url}/appport` }, credentialEnv: "CS_MEETINGS_CREDENTIAL", grant: { id: "grant:collab-space→meetings:decisions" } })) }, null, 2));
  const csEnv = cleanEnv({ FELTKIT_STATE_DIR: csState, PORT: String(csPort), FELTKIT_CAPABILITY_BINDINGS: csBindings, CS_MEETINGS_CREDENTIAL: csInMeetings, NODE_EXTRA_CA_CERTS: front.trust, NO_PROXY: `${process.env.NO_PROXY ?? ""},${new URL(front.url).hostname}`, no_proxy: `${process.env.no_proxy ?? ""},${new URL(front.url).hostname}` });
  const startCs = async () => { const p = start(FELTKIT, ["start"], { cwd: csTree.dir, env: csEnv }); await waitFor(`${csBase}/_feltkit/health`, p); return p; };
  // Agent sessions are issued from the state before the production server starts (it then answers only operators).
  const agentToken = (id) => /fks_[A-Za-z0-9_-]+/.exec(execFileSync(FELTKIT, ["session", "create", "--env", "production", "--type", "agent", "--id", id, "--role", "agent", "--ttl", "2"], { cwd: csTree.dir, env: csEnv, encoding: "utf8" }))[0];
  const scout = agentToken("agent:scout");
  const checklistInCs = agentToken("app:checklist");
  let cs = await startCs();
  const person = async (email, name) => {
    const r = await post(csBase, "/api/auth/signup", { email, password: "correct horse battery staple", name });
    assert.equal(r.status, 201, r.text);
    return { token: r.json.token, id: r.json.principal.id };
  };
  const owner = await person("owner@example.org", "Olu Owner");
  const lin = await person("lin@example.org", "Lin Viewer");
  const sam = await person("sam@example.org", "Sam Editor");
  assert.ok(owner.id && lin.id && sam.id, "principal ids");
  const W = await fn(csBase, "mutation", "workspaces:create", { name: "Beta launch" }, owner.token);
  for (const [principalId, role] of [[lin.id, "viewer"], [sam.id, "editor"], ["agent:scout", "editor"], ["app:checklist", "viewer"]]) {
    const g = await fn(csBase, "mutation", "sharing:grant", { ref: W.rid, principalId, role }, owner.token);
    assert.ok(g.grantId ?? g.id, JSON.stringify(g));
  }
  const W2 = await fn(csBase, "mutation", "workspaces:create", { name: "Partner programme" }, sam.token);
  note("CS: Collab Space running (production) on its own state", { url: csBase, workspace: W.rid, otherWorkspace: W2.rid, grants: { lin: "viewer", sam: "editor", "agent:scout": "editor (agent)", "app:checklist": "viewer (application principal of B)" } });

  // 2–3. A publishes through its capability contract; Collab Space discovers and imports. The caller names; CS reads.
  const preview = await fn(csBase, "action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: meeting.code }, owner.token);
  assert.deepEqual(preview.application, { id: "meetings", version: mManifest.application.version }, JSON.stringify(preview));
  assert.deepEqual(preview.decisions.map((d) => d.id), [proposedInA.id, decidedInA.id]);
  const evidenceId = preview.evidence.find((e) => e.kind === "meetings.pull_request").id;
  const [promoted, promoteMs] = await timed(() => fn(csBase, "action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: proposedInA.id, evidence: [evidenceId] }, owner.token));
  perf.promoteMs = promoteMs;
  assert.equal(promoted.created, true, JSON.stringify(promoted));
  const D = promoted.decision;
  assert.equal(D.status, "proposed", "a promotion is a proposal, never an accepted decision");
  assert.deepEqual([D.origin.reference.application.id, D.origin.reference.resource.type, D.origin.reference.resource.id, D.origin.reference.capability.name], ["meetings", "meetings.decision", proposedInA.id, "decisions.list"]);
  // Who Meetings authorized is recorded only as its receipt says: with an AppPort client that reads receipts,
  // Collab Space's own principal there; with the published client, recorded as unreadable, never guessed.
  if (APPPORT_TARBALLS.length) assert.deepEqual([D.origin.readAs.provenance, D.origin.readAs.principalId], ["provider-reported", "collab-space"], "read as Collab Space's own principal in Meetings, as Meetings' receipt says");
  else assert.deepEqual([D.origin.readAs.provenance, D.origin.readAs.principalId], ["receipt-unreadable", undefined]);
  assert.equal(D.origin.reference.owner.id, "notetaker");
  assert.deepEqual(D.origin.evidence.map((e) => e.kind), ["meetings.pull_request"]);
  // A source that says "decided" still enters as a proposal: Meetings' status is never Collab Space's.
  const promoted2 = await fn(csBase, "action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: decidedInA.id }, owner.token);
  assert.deepEqual([promoted2.decision.status, promoted2.decision.origin.sourceStatus], ["proposed", "decided"]);
  // The same source resource is promoted once per workspace: no second canonical identity.
  const again = await fn(csBase, "action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: proposedInA.id }, owner.token);
  assert.deepEqual([again.created, again.decision.rid], [false, D.rid]);
  // A caller cannot make Collab Space record something the source does not list.
  const forged = await fn(csBase, "action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: "mx_not_a_real_decision" }, owner.token);
  assert.equal(forged.error.code, "NOT_FOUND");
  // A viewer cannot promote; an unknown meeting is Meetings' NOT_FOUND, reported as inaccessible.
  assert.equal((await fn(csBase, "action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision: proposedInA.id }, lin.token)).error.code, "FORBIDDEN");
  const hidden = await fn(csBase, "action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: "zzz-zzzz-zzz" }, owner.token);
  assert.deepEqual([hidden.error.details.reason, hidden.error.details.standing, hidden.error.details.code], ["source_refused", "inaccessible", "NOT_FOUND"]);
  note("2–3. Collab Space read A's decision through Meetings' AppPort and recorded a proposal", { promoted: { rid: D.rid, status: D.status, origin: D.origin }, decidedInMeetingsStillProposedHere: { rid: promoted2.decision.rid, sourceStatus: promoted2.decision.origin.sourceStatus, status: promoted2.decision.status }, samePromotionTwice: { created: again.created, rid: again.decision.rid }, forgedResource: forged.error, viewerPromote: "FORBIDDEN", unknownMeeting: hidden.error.details });

  // Cross-workspace: another workspace promotes the same Meetings decision; it gets its own decision, its own authority.
  const inW2 = await fn(csBase, "action", "promotions:promote", { ref: W2.rid, source: "meetings", meeting: meeting.code, decision: proposedInA.id }, sam.token);
  assert.equal(inW2.created, true);
  assert.notEqual(inW2.decision.rid, D.rid);
  assert.deepEqual(inW2.decision.origin.reference.resource, D.origin.reference.resource, "same resource identity in both workspaces");
  assert.equal((await fn(csBase, "query", "decisions:get", { rid: inW2.decision.rid }, owner.token)).error.code, "FORBIDDEN", "W's owner cannot read W2's decision");
  assert.equal((await appport(csBase, "decision.get", { rid: inW2.decision.rid }, checklistInCs)).error.code, "FORBIDDEN", "B's principal has no grant on W2");

  // 4. A participant without acceptance authority is denied: a viewer, an agent with write, an application principal.
  const viewerAccept = await fn(csBase, "mutation", "decisions:accept", { rid: D.rid, baseRevision: 1 }, lin.token);
  assert.equal(viewerAccept.error.code, "FORBIDDEN");
  const agentAccept = await fn(csBase, "mutation", "decisions:accept", { rid: D.rid, baseRevision: 1 }, scout);
  assert.deepEqual([agentAccept.error.code, agentAccept.error.details.reason], ["FORBIDDEN", "person_required"]);
  const appAccept = await appport(csBase, "decision.accept", { rid: D.rid, baseRevision: 1 }, checklistInCs);
  assert.equal(appAccept.error.code, "FORBIDDEN");
  const unauthenticated = await fetch(`${csBase}/v1/workspaces/${W.rid}/decisions/${D.rid}`, { headers: { accept: "application/json" } });
  assert.equal(unauthenticated.status, 401);
  note("4. without acceptance authority: denied", { viewer: viewerAccept.error.code, agentWithWrite: agentAccept.error.details, applicationPrincipal: appAccept.error.code, unauthenticatedRead: unauthenticated.status });

  // 5–6. Two people accept at once on the same revision: exactly one acceptance is recorded.
  const race = await Promise.all([fn(csBase, "mutation", "decisions:accept", { rid: D.rid, baseRevision: 1, note: "Agreed in review" }, owner.token), fn(csBase, "mutation", "decisions:accept", { rid: D.rid, baseRevision: 1 }, sam.token)]);
  const won = race.filter((r) => !r.error);
  const lost = race.filter((r) => r.error);
  assert.equal(won.length, 1, JSON.stringify(race));
  assert.equal(lost[0].error.details?.reason, "stale_revision");
  const accepted = won[0];
  assert.deepEqual([accepted.status, accepted.revision, accepted.standing, accepted.decidedBy.type], ["accepted", 2, "current", "user"]);
  const stale = await fn(csBase, "mutation", "decisions:reject", { rid: D.rid, baseRevision: 1 }, owner.token);
  assert.equal(stale.error.details.reason, "stale_revision", "a stale proposal never overwrites the newer decision");
  const history = await fn(csBase, "query", "sessions:history", { rid: D.rid }, owner.token);
  note("5–6. an authorized person accepted; one of two simultaneous acceptances won", { accepted: { rid: accepted.rid, status: accepted.status, revision: accepted.revision, decidedBy: accepted.decidedBy, decidedAt: accepted.decidedAt }, loser: lost[0].error.details, staleReject: stale.error.details.reason, history: (history.items ?? history).map((h) => ({ op: h.op, actor: h.actor, toRevision: h.toRevision })) });

  /* ---------------------------------------------------------------- B: checklist on the real AppBoundry runtime */
  const abState = mkdtempSync(join(tmpdir(), "appboundry-checklist-"));
  // B's runtime refuses a plain-HTTP provider in production (Slice 7): Collab Space is reached through a TLS front too.
  const csTls = testCa();
  const csFront = await csTls.front(`http://127.0.0.1:${csPort}`);
  after(async () => { await csFront.close(); csTls.remove(); });
  const abEnv = cleanEnv({ CS_CHECKLIST_TOKEN: checklistInCs, NODE_EXTRA_CA_CERTS: csTls.trust });
  const ab = (args) => { const r = spawnSync(APPBOUNDRY, [...args, "--state", abState], { env: abEnv, encoding: "utf8" }); if (r.status !== 0) throw new Error(`appboundry ${args.join(" ")}: ${r.stderr}`); return `${r.stdout}\n${r.stderr}`; };
  ab(["admin", "bootstrap", "--operator", "op", "--artifact", ARTIFACT]);
  ab(["admin", "users", "add", "ada", "--role", "member", "--name", "Ada Lovelace"]);
  const bAda = ab(["admin", "sessions", "issue", "--user", "ada"]).split("\n").map((l) => l.trim()).find((l) => /^abs_[A-Za-z0-9_-]+$/.test(l));
  const scratch = mkdtempSync(join(tmpdir(), "crossproduct-b-"));
  const bindings = join(scratch, "bindings.json");
  writeFileSync(bindings, JSON.stringify({ bindings: ["decision.get", "decision.consumer.record"].map((capability) => ({ capability, version: 1, provider: { applicationId: "collab-space", url: `${csFront.base}/appport` }, credentialEnv: "CS_CHECKLIST_TOKEN", grant: { id: "grant:checklist→collab-space:decisions" } })) }, null, 2));
  const bPort = await freePort();
  const bBase = `http://127.0.0.1:${bPort}`;
  const startB = async () => { const p = start(APPBOUNDRY, ["run", ARTIFACT, "--state", abState, "--port", String(bPort), "--capabilities", bindings], { env: abEnv }); await waitFor(`${bBase}/_appboundry/health`, p); return p; };
  let b = await startB();
  const abVersion = JSON.parse(execFileSync(APPBOUNDRY, ["--version", "--json"], { env: abEnv, encoding: "utf8" })).version;
  const bCall = async (kind, name, args) => fn(bBase, kind, `app:${name}`, args, bAda);
  const bManifest = JSON.parse(readFileSync(join(ARTIFACT, "manifest.json"), "utf8"));
  note("B: checklist artifact on the real AppBoundry runtime", { runtime: `AppBoundry ${abVersion}`, application: bManifest.application, requires: bManifest.requires, permissions: bManifest.permissions, bindings: "decision.get@1, decision.consumer.record@1 → collab-space /appport, credential: Collab Space agent session app:checklist (held by the host, never the guest), grant id" });

  // 7–8. B discovers the accepted decision and creates its own resource referencing it.
  const list = await bCall("query", "get", { instance: "none" });
  assert.equal(list.error.code, "NOT_FOUND");
  const { instance } = await bCall("mutation", "createInstance", { title: "Beta launch checklist" });
  const tooEarly = await bCall("mutation", "addItem", { instance, text: "Freeze docs", basis: { decision: promoted2.decision.rid } });
  assert.match(tooEarly.error.message, /proposed, not accepted/, "B refuses to rest on a proposal");
  // Rejection is its own outcome, not supersession: a person rejects the other proposal; B sees "rejected" and refuses.
  const rejectedInCs = await fn(csBase, "mutation", "decisions:reject", { rid: promoted2.decision.rid, baseRevision: promoted2.decision.revision }, owner.token);
  assert.deepEqual([rejectedInCs.status, rejectedInCs.standing], ["rejected", "rejected"], JSON.stringify(rejectedInCs));
  const bReadsRejected = await appport(csBase, "decision.get", { rid: promoted2.decision.rid }, checklistInCs);
  assert.deepEqual([bReadsRejected.ok, bReadsRejected.output.status, bReadsRejected.output.standing], [true, "rejected", "rejected"]);
  const onRejected = await bCall("mutation", "addItem", { instance, text: "Freeze docs", basis: { decision: promoted2.decision.rid } });
  assert.match(onRejected.error.message, /rejected, not accepted/, "B refuses to rest on a rejected decision");
  const aStillDecided = (await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda)).find((d) => d.id === decidedInA.id);
  assert.equal(aStillDecided.status, "decided", "rejecting the proposal in Collab Space changes nothing in Meetings");
  note("7a. rejected in Collab Space: B reads it as rejected and refuses to rest on it; Meetings' own record is untouched", { rid: promoted2.decision.rid, status: rejectedInCs.status, decidedBy: rejectedInCs.decidedBy, bRefusal: onRejected.error.message, meetingsStatus: aStillDecided.status });
  const [created, addMs] = await timed(() => bCall("mutation", "addItem", { instance, text: "Email the design partners", basis: { decision: D.rid } }));
  perf.bAddItemWithBasisMs = addMs;
  const item = created.items[0];
  assert.deepEqual([item.basis.provider, item.basis.decision, item.basis.within, item.basis.revision, item.basis.status, item.basis.standing, item.basis.reported, item.createdBy], ["collab-space", D.rid, W.rid, 2, "accepted", "current", true, "ada"]);
  const consumers = await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token);
  assert.equal(consumers.length, 1);
  assert.deepEqual([consumers[0].principal.id, consumers[0].principal.type, consumers[0].application.id, consumers[0].application.version, consumers[0].resource.type, consumers[0].resource.id, consumers[0].observedRevision, consumers[0].stale], ["app:checklist", "agent", "checklist", "1.1.0", "checklist.item", item.id, 2, false]);
  note("7–8. B read the accepted decision through capabilities@1 and created its own item resting on it", { item, consumerRecordedInCollabSpace: consumers[0], refusedProposal: tooEarly.error.message });

  // 9–11. Ownership: each record stays where it was made, and no one can change another's.
  const aNow = await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda);
  assert.deepEqual(aNow.find((d) => d.id === proposedInA.id), aBefore.find((d) => d.id === proposedInA.id), "Meetings' record is unchanged by Collab Space's acceptance");
  const bTriesMeetings = await appport(mBase, "decisions.list", { code: meeting.code }, checklistInMeetings);
  assert.equal(bTriesMeetings.error.code, "FORBIDDEN", "B cannot read A's record or the evidence behind the decision");
  const bTriesConfirm = await appport(mBase, "decisions.confirm", { id: proposedInA.id }, checklistInMeetings);
  assert.equal(bTriesConfirm.error.code, "FORBIDDEN");
  const csTriesConfirm = await appport(mBase, "decisions.confirm", { id: proposedInA.id }, csInMeetings);
  assert.equal(csTriesConfirm.error.code, "FORBIDDEN", "Collab Space's principal cannot decide in Meetings either");
  const bTriesUpdate = await appport(csBase, "decision.update", { rid: D.rid, baseRevision: 2, refs: [] }, checklistInCs);
  assert.equal(bTriesUpdate.error.code, "FORBIDDEN", "B cannot change the decision");
  const bDecision = await appport(csBase, "decision.get", { rid: D.rid }, checklistInCs);
  assert.ok(bDecision.ok && bDecision.output.origin.evidence.length === 1, "B sees the evidence reference, not the evidence");
  const csDecision = await fn(csBase, "query", "decisions:get", { rid: D.rid }, owner.token);
  assert.ok(!JSON.stringify(csDecision).includes("Email the design partners") || JSON.stringify(await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token)).includes("Email the design partners"), "B's item exists in Collab Space only as the consumer record's label");
  note("9–11. ownership is unchanged", {
    A: { owner: "Meetings", record: aNow.find((d) => d.id === proposedInA.id), unchangedByAcceptance: true },
    CS: { owner: "Collab Space workspace " + W.rid, decision: { rid: csDecision.rid, status: csDecision.status, revision: csDecision.revision } },
    B: { owner: "checklist on AppBoundry", item: { id: item.id, createdBy: item.createdBy } },
    refusals: { bReadsMeetings: bTriesMeetings.error.code, bConfirmsInMeetings: bTriesConfirm.error.code, csConfirmsInMeetings: csTriesConfirm.error.message, bUpdatesDecision: bTriesUpdate.error.code },
  });

  // Source change: Meetings' own person confirms the agent's proposal there. Collab Space reports it; changes nothing.
  await fn(mBase, "mutation", "decisions:confirm", { id: proposedInA.id }, mAda);
  const changed = await fn(csBase, "action", "promotions:checkSource", { rid: D.rid }, owner.token);
  assert.deepEqual([changed.origin.lastCheck.standing, changed.origin.lastCheck.sourceStatus, changed.status, changed.revision, changed.statement], ["changed", "decided", "accepted", 2, D.statement]);
  note("source revision changed in A", { lastCheck: changed.origin.lastCheck, decisionUntouched: { status: changed.status, revision: changed.revision } });

  // Restart all three: every relationship is durable.
  await cs.stop(); await b.stop(); await meetings.stop();
  meetings = await startMeetings(); cs = await startCs(); b = await startB();
  const afterRestart = await fn(csBase, "query", "decisions:get", { rid: D.rid }, owner.token);
  assert.deepEqual([afterRestart.status, afterRestart.revision, afterRestart.origin.reference.resource.id, afterRestart.origin.lastCheck.standing], ["accepted", 2, proposedInA.id, "changed"]);
  const bAfter = await bCall("query", "get", { instance });
  assert.deepEqual([bAfter.items[0].basis.decision, bAfter.items[0].basis.revision], [D.rid, 2]);
  const [recheck, checkMs] = await timed(() => bCall("mutation", "checkBasis", { instance, item: item.id }));
  perf.bCheckBasisAfterRestartMs = checkMs;
  assert.equal(recheck.basis.standing, "current");
  assert.equal((await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token))[0].reports, 2);
  note("restart of A, Collab Space and B: references, decision, item and consumer record survive", { decision: { status: afterRestart.status, revision: afterRestart.revision, origin: afterRestart.origin.reference.resource }, bItem: bAfter.items[0].basis, recheck: recheck.basis.standing });

  // A unavailable, then recovered.
  await meetings.stop();
  const down = await fn(csBase, "action", "promotions:checkSource", { rid: D.rid }, owner.token);
  assert.equal(down.origin.lastCheck.standing, "unavailable");
  meetings = await startMeetings();
  const up = await fn(csBase, "action", "promotions:checkSource", { rid: D.rid }, owner.token);
  assert.equal(up.origin.lastCheck.standing, "changed");
  // A revokes Collab Space's access: inaccessible. Restored: readable again.
  await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "disabled" }, mAda);
  const refused = await fn(csBase, "action", "promotions:checkSource", { rid: D.rid }, owner.token);
  assert.deepEqual([refused.origin.lastCheck.standing, refused.origin.lastCheck.error.code], ["inaccessible", "FORBIDDEN"]);
  await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "active" }, mAda);
  const checks = [];
  for (let i = 0; i < 10; i++) checks.push((await timed(() => fn(csBase, "action", "promotions:checkSource", { rid: D.rid }, owner.token)))[1]);
  perf.checkSourceMs = { runs: 10, median: median(checks), max: Math.max(...checks) };
  note("A unavailable, recovered, access revoked by A, restored", { unavailable: down.origin.lastCheck, recovered: up.origin.lastCheck.standing, revokedByA: refused.origin.lastCheck, decisionNeverChanged: { status: refused.status, revision: refused.revision } });

  // 12. Supersession: a newer accepted decision supersedes it. B learns by reading; nothing is pushed.
  const D2 = await fn(csBase, "mutation", "decisions:propose", { ref: W.rid, title: "Ship the beta to design partners on Monday", statement: "Moved after the API freeze." }, owner.token);
  await fn(csBase, "mutation", "decisions:accept", { rid: D2.rid, baseRevision: 1 }, owner.token);
  const sup = await fn(csBase, "mutation", "decisions:supersede", { rid: D.rid, baseRevision: 2, by: D2.rid }, owner.token);
  assert.deepEqual([sup.superseded.status, sup.superseded.standing, sup.superseded.revision], ["superseded", "historical", 3]);
  const staleConsumer = (await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token))[0];
  assert.equal(staleConsumer.stale, true, "Collab Space shows B's reading is stale");
  const bSees = await bCall("mutation", "checkBasis", { instance, item: item.id });
  assert.deepEqual([bSees.basis.standing, bSees.basis.status, bSees.basis.revision, bSees.text, bSees.done], ["historical", "superseded", 3, "Email the design partners", false]);
  assert.equal((await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token))[0].stale, false);
  const bChecks = [];
  for (let i = 0; i < 10; i++) bChecks.push((await timed(() => bCall("mutation", "checkBasis", { instance, item: item.id })))[1]);
  perf.bCheckBasisMs = { runs: 10, median: median(bChecks), max: Math.max(...bChecks) };
  note("12a. superseded: B reads it as historical; its own item is unchanged", { superseded: { rid: sup.superseded.rid, status: sup.superseded.status, supersededBy: sup.superseded.supersededBy }, consumerWasStale: staleConsumer.stale, bItem: bSees });

  // 12b. Revocation: the owner revokes B's grant. B's next read is refused; its item keeps its last reading.
  const sharing = await fn(csBase, "query", "sharing:list", { ref: W.rid }, owner.token);
  const bGrant = sharing.grants.find((g) => g.principalId === "app:checklist");
  await fn(csBase, "mutation", "sharing:revoke", { ref: W.rid, grantId: bGrant.grantId }, owner.token);
  const revoked = await bCall("mutation", "checkBasis", { instance, item: item.id });
  assert.deepEqual([revoked.basis.standing, revoked.basis.revision, revoked.basis.error.code], ["inaccessible", 3, "FORBIDDEN"]);
  assert.match((await bCall("mutation", "addItem", { instance, text: "New work", basis: { decision: D2.rid } })).error.message, /FORBIDDEN/);
  note("12b. revoked: B's reads are refused; it keeps its last reading, marked inaccessible", { bItem: revoked.basis });

  // 13. History stays readable to those allowed: the superseded decision, its origin and its trail.
  const old = await fn(csBase, "query", "decisions:get", { rid: D.rid }, lin.token);
  assert.deepEqual([old.status, old.origin.reference.resource.id, old.supersededBy], ["superseded", proposedInA.id, D2.rid]);
  const trail = await fn(csBase, "query", "sessions:history", { rid: D.rid }, lin.token);
  const ops = (trail.items ?? trail).map((h) => `${h.op} by ${h.actor.type}:${h.actor.id}`);
  for (const op of ["decision.promoted by user:", "decision.accepted by user:", "decision.consumer.recorded by agent:app:checklist", "decision.source.checked by user:", "decision.superseded by user:"]) assert.ok(ops.some((o) => o.startsWith(op)), `${op} in ${ops.join(", ")}`);
  const exported = await fn(csBase, "query", "workspaces:exportWorkspace", { ref: W.rid }, owner.token);
  assert.equal(exported.format, "collab-space.workspace/4", JSON.stringify(exported).slice(0, 300));
  const exD = exported.decisions.find((x) => x.rid === D.rid);
  assert.equal(exD.origin.reference.resource.id, proposedInA.id);
  assert.equal(exported.decisionConsumers.length, 1);
  note("13. history is durable and readable by a viewer; export carries references, not source records", { superseded: { rid: old.rid, status: old.status, supersededBy: old.supersededBy }, trail: ops, export: { format: exported.format, decisionsWithOrigin: exported.decisions.filter((x) => x.origin).length, decisionConsumers: exported.decisionConsumers.length } });

  /* ---------------------------------------------------------------- UI: the same three running applications, in a browser */
  // The owner promotes a third Meetings decision through the Work panel, re-reads its source, and inspects the
  // superseded decision B rests on. Screenshots go to the evidence directory; rendered snapshots feed the stack-ui gate.
  const pricing = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: "Publish the beta pricing page" }, mNotetaker);
  const { chromium } = createRequire(import.meta.url)("playwright");
  const screens = join(EVIDENCE, "screens");
  mkdirSync(screens, { recursive: true });
  const snaps = mkdtempSync(join(tmpdir(), "crossproduct-snapshots-"));
  const snapshotFiles = [];
  const browser = await chromium.launch();
  let viaUi;
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })).newPage();
    const shot = async (name) => {
      await page.screenshot({ path: join(screens, `${name}.png`), fullPage: true });
      const file = join(snaps, `${name}.html`);
      writeFileSync(file, `<!doctype html>\n${await page.evaluate(() => document.documentElement.outerHTML)}`);
      snapshotFiles.push(file);
    };
    const why = async (e) => { throw new Error(`${e.message}\nat ${page.url()}:\n${(await page.locator("[data-testid=work-panel]").innerText({ timeout: 2000 }).catch(() => page.locator("body").innerText())).slice(0, 1500)}`); };
    await page.goto(`${csBase}/`);
    await page.locator("#auth-email").fill("owner@example.org").catch(why);
    await page.locator("#auth-password").fill("correct horse battery staple");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("heading", { name: "Workspaces" }).waitFor().catch(why);

    // The superseded decision B rests on: a reference, its source check, its consumer marked stale.
    await page.goto(`${csBase}/w/${W.rid}/d/${D.rid}`);
    const originPanel = page.getByTestId("decision-origin");
    await originPanel.waitFor().catch(why);
    assert.equal(await originPanel.getAttribute("data-resource"), proposedInA.id);
    assert.equal(await page.getByTestId("decision-detail").getAttribute("data-status"), "superseded");
    assert.match(await originPanel.innerText(), /Owned by\s*Meetings \(meetings@0\.1\.0\), not this workspace/i);
    // B re-read the decision after it was superseded (12a), so its record says revision 3 / superseded: not stale.
    const consumerNow = (await fn(csBase, "query", "promotions:consumers", { rid: D.rid }, owner.token))[0];
    assert.equal(await page.getByTestId("consumer").getAttribute("data-stale"), String(consumerNow.stale));
    assert.match(await page.getByTestId("decision-consumers").innerText(), new RegExp(`checklist@1\\.1\\.0[\\s\\S]*read revision ${consumerNow.observedRevision} \\(${consumerNow.observedStatus}\\)`));
    await shot("superseded-decision-with-consumer");

    // Promote through the dialog: Collab Space reads the meeting server-side; the person chooses decision and evidence.
    await page.getByRole("tab", { name: "Decisions" }).click().catch(why);
    await page.getByTestId("promote-open").click({ timeout: 10_000 }).catch(why);
    const dialog = page.getByRole("dialog", { name: "Promote a decision from Meetings" });
    await dialog.getByLabel("Meeting code").fill(meeting.code);
    await dialog.getByRole("button", { name: "Read meeting" }).click();
    await dialog.getByLabel("Decision").waitFor().catch(why);
    const offered = await dialog.getByLabel("Decision").locator("option").allInnerTexts();
    assert.equal(offered.length, 2, `already-promoted decisions are not offered again: ${offered.join(" | ")}`);
    await dialog.getByLabel("Decision").selectOption(pricing.id);
    await dialog.getByRole("checkbox").first().check();
    await shot("promote-dialog");
    await dialog.getByRole("button", { name: "Promote as proposal" }).click();
    const detail = page.getByTestId("decision-detail");
    await detail.and(page.locator('[data-status="proposed"]')).waitFor().catch(why);
    await page.getByTestId("decision-origin").and(page.locator(`[data-resource="${pricing.id}"]`)).waitFor();
    assert.equal(await page.getByTestId("source-check").getAttribute("data-standing"), "unchecked");
    await page.getByRole("button", { name: "Read Meetings again" }).click();
    await page.locator('[data-testid="source-check"][data-standing="current"]').waitFor().catch(why);
    await shot("promoted-via-ui-source-current");
    viaUi = { rid: await detail.getAttribute("data-rid"), status: await detail.getAttribute("data-status") };
  } finally {
    await browser.close();
  }
  const viaApi = await fn(csBase, "query", "decisions:get", { rid: viaUi.rid }, owner.token);
  assert.deepEqual([viaApi.status, viaApi.origin.reference.resource.id, viaApi.origin.evidence.length, viaApi.origin.lastCheck.standing], ["proposed", pricing.id, 1, "current"]);
  let gate = "not run (STACK_UI_CONFORMANCE not set)";
  if (process.env.STACK_UI_CONFORMANCE) {
    const r = spawnSync(process.execPath, [process.env.STACK_UI_CONFORMANCE, "--independent", "collab-space", "--app", "--html", ...snapshotFiles, "--css", "src/styles.css", "--source", "src", "--exceptions", "stack-exceptions.json"], { cwd: ROOT, encoding: "utf8" });
    assert.equal(r.status, 0, `stack-ui gate over the promotion screens:\n${r.stdout}\n${r.stderr}`);
    gate = `passed (${snapshotFiles.length} rendered screens)`;
  }
  note("UI: promotion, source re-read and consumers in a browser against the same running applications", { promotedViaUi: { rid: viaUi.rid, meetingsDecision: pricing.id, status: viaApi.status, evidence: viaApi.origin.evidence.map((e) => e.kind), sourceCheck: viaApi.origin.lastCheck.standing }, screenshots: ["superseded-decision-with-consumer.png", "promote-dialog.png", "promoted-via-ui-source-current.png"], stackUiGate: gate });

  // B's own ledger: every outbound call, who initiated it, under which grant (AppBoundry's record, not ours).
  await b.stop();
  const backup = join(scratch, "checklist-backup.ndjson");
  ab(["admin", "export", "--out", backup]);
  // appboundry.backup/1: a header line, then one { c: collection, r: record } per line.
  const outbound = readFileSync(backup, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.c === "_appboundry_outbound").map((l) => l.r);
  const calls = outbound.map((r) => ({ capability: `${r.capability.name}@${r.capability.version}`, provider: r.provider?.applicationId, grantId: r.grantId, initiator: r.initiator, state: r.state, attempts: r.attempts?.length }));
  assert.ok(calls.length >= 4, `outbound ledger records: ${calls.length}`);
  assert.ok(calls.every((c) => c.initiator === "ada" && c.provider === "collab-space"), JSON.stringify(calls.slice(0, 3)));
  note("B's outbound ledger (AppBoundry _appboundry_outbound, via admin export)", { records: calls.length, byState: calls.reduce((m, c) => ({ ...m, [c.state]: (m[c.state] ?? 0) + 1 }), {}), sample: calls.slice(0, 3) });

  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, "journal.json"), evidenceJson({ recordedAt: new Date().toISOString(), node: process.versions.node, applications: { A: { id: mManifest.application.id, version: mManifest.application.version, runtime: "FeltKit 0.5.3 (feltkit dev)" }, CS: { id: "collab-space", runtime: "FeltKit 0.6.3 (feltkit start, production)" }, B: { id: bManifest.application.id, version: bManifest.application.version, runtime: `AppBoundry ${abVersion}` } }, performance: perf, journal }));
  console.log(JSON.stringify(perf));
});
