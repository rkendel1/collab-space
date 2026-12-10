/**
 * Slice 6, Part 5: the same Collab Space package reaches real Meetings through one invocation contract
 * (capabilities@1) on both runtimes, and every outcome is distinguishable and attributable.
 *
 *   A  Collab Space on FeltKit's runtime (`feltkit start`, production): FELTKIT_CAPABILITY_BINDINGS
 *   B  the same tree built as an AppBoundry artifact (`appboundry run --capabilities`, production, operator sessions)
 *
 * Both get the same bindings document (only the credential differs: each installation is its own principal session in
 * Meetings), the same Meetings, and the same scenario: a positive promotion with the provider's receipt; the
 * invariants (a proposal, a person accepts, Meetings unchanged, no access from a binding, revocation at the next
 * call); and the negatives (no binding, wrong binding, a version Meetings does not publish, provider unavailable,
 * provider rejects the principal, principal revoked, resource inaccessible, malformed response, unsupported protocol
 * version). The two runtimes' results are compared field by field.
 *
 * Nothing between Collab Space and Meetings is mocked. Both runtimes run production, so every provider is bound over
 * HTTPS (Slice 7): Meetings and the broken providers sit behind a TLS front (_tls.mjs), as a deployment's terminator.
 * Two broken providers (a non-AppPort answer, a foreign protocol version) serve Meetings' own manifest: they stand for
 * a provider, not for either host.
 *
 * ENVIRONMENT-DEPENDENT (skipped, never passed, without them):
 *   MEETINGS_DIR          a Meetings checkout with node_modules (default ../rkendel1/meetings)
 *   APPBOUNDRY_BIN        an AppBoundry CLI with provider verification and receipts (the Slice 6 branch)
 *   FELTKIT_TARBALLS      `npm pack` of FeltKit (SDK and create-feltkit) with ctx.capabilities on its own runtime
 *   APPPORT_TARBALLS      optional: unpublished AppPort packs (a client that reads receipts). The AppBoundry CLI must
 *                         use the same AppPort, or the two runtimes differ (receipt read on one only; an older
 *                         transport calls a non-AppPort answer INVALID_PROTOCOL): the comparison reports that
 * Evidence: docs/evidence/interop/journal.json.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:net";
import { APPPORT_TARBALLS, FELTKIT_TARBALLS, cleanEnv, feltkitUnderTest, prepare, run } from "./_feltkit-under-test.mjs";
import { evidenceJson } from "./_evidence.mjs";
import { testCa } from "./_tls.mjs";

const ROOT = new URL("../..", import.meta.url).pathname;
const EVIDENCE = process.env.E2E_EVIDENCE_INTEROP ?? join(ROOT, "docs/evidence/interop");
const MEETINGS_DIR = [process.env.MEETINGS_DIR, join(ROOT, "../rkendel1/meetings"), "/home/user/rkendel1/meetings"].filter(Boolean).find((d, i) => (i === 0 || !process.env.MEETINGS_DIR) && existsSync(join(d, "node_modules/.bin/feltkit")));
const APPBOUNDRY = process.env.APPBOUNDRY_BIN && existsSync(process.env.APPBOUNDRY_BIN) ? process.env.APPBOUNDRY_BIN : null;
const missing = [!MEETINGS_DIR && "a Meetings checkout (MEETINGS_DIR)", !APPBOUNDRY && "APPBOUNDRY_BIN", feltkitUnderTest].filter(Boolean);
const MEETINGS_CAPS = ["appport.manifest", "decisions.list", "meetings.context"];

const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const children = new Set();
after(async () => { for (const c of children) if (c.exitCode === null) { c.kill("SIGTERM"); await new Promise((r) => c.once("exit", r)); } });
function start(cmd, args, opts) {
  const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  children.add(child);
  return { child, log: () => log, stop: async () => { if (child.exitCode === null) { child.kill("SIGTERM"); await new Promise((r) => child.once("exit", r)); } } };
}
async function waitFor(url, proc, ms = 90_000) {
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

/** A provider that is not AppPort-correct: it serves Meetings' real manifest, then a non-AppPort answer (or, at /v9, a foreign protocol version). */
async function brokenProvider(manifest) {
  const server = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const request = JSON.parse(body || "{}");
      if (req.url === "/v9") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ protocol: "appport/9", type: "response", requestId: request.requestId, ok: true, output: manifest }));
      if (request.capability?.name === "appport.manifest") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ protocol: "appport/1", type: "response", requestId: request.requestId, ok: true, output: manifest }));
      res.writeHead(200, { "content-type": "text/html" }).end("<html>gateway</html>");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { url: `${base}/appport`, v9: `${base}/v9`, close: () => new Promise((r) => server.close(r)) };
}

test("Slice 6: Collab Space reaches real Meetings through capabilities@1 on FeltKit and on AppBoundry, with provenance and distinguishable failures", { skip: missing.length ? `environment-dependent; missing: ${missing.join("; ")}` : false, timeout: 1_800_000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), "cs-interop-"));
  const journal = [];
  const note = (step, detail = {}) => journal.push({ step, ...detail });
  const cs = prepare(work);
  const abVersion = JSON.parse(execFileSync(APPBOUNDRY, ["--version", "--json"], { env: cleanEnv(), encoding: "utf8" })).version;
  note("prepared: one tree, FeltKit and AppPort under test installed, built for FeltKit and as an artifact", { feltkit: FELTKIT_TARBALLS.map((t) => basename(t)), appport: APPPORT_TARBALLS.map((t) => basename(t)), appboundry: abVersion });

  /* ---------------------------------------------------------------- Meetings: its own process, state and authority */
  const mState = mkdtempSync(join(tmpdir(), "meetings-state-"));
  const mPort = await freePort();
  const mBase = `http://127.0.0.1:${mPort}`;
  const mEnv = cleanEnv({ FELTKIT_STATE_DIR: mState });
  const mCli = (args) => execFileSync(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), args, { cwd: MEETINGS_DIR, env: mEnv, encoding: "utf8" });
  const startMeetings = async () => { const p = start(join(MEETINGS_DIR, "node_modules/.bin/feltkit"), ["dev", "--port", String(mPort)], { cwd: MEETINGS_DIR, env: mEnv }); await waitFor(`${mBase}/appport/manifest`, p); return p; };
  let meetings = await startMeetings();
  const mSession = (id, type, roles, name) => /fks_[A-Za-z0-9_-]+/.exec(mCli(["session", "create", "--type", type, "--id", id, ...roles.flatMap((r) => ["--role", r]), "--name", name]))[0];
  const mAda = mSession("ada", "user", ["member", "admin"], "Ada Lovelace");
  const mNotetaker = mSession("notetaker", "agent", ["agent"], "Notetaker");
  mSession("collab-space", "agent", ["agent"], "Collab Space");
  for (const [principalId, name] of [["collab-space", "Collab Space"], ["notetaker", "Notetaker"]]) assert.equal((await fn(mBase, "mutation", "orgagents:register", { principalId, name, purpose: "Slice 6 interop e2e" }, mAda)).status, "active");
  const meeting = await fn(mBase, "mutation", "meetings:create", { title: "Beta launch review", access: "invited", invited: ["collab-space", "notetaker"] }, mAda);
  const other = await fn(mBase, "mutation", "meetings:create", { title: "Unrelated board meeting", access: "invited", invited: [] }, mAda);
  const mManifest = (await post(mBase, "/appport", { protocol: "appport/1", type: "request", requestId: "e2e-manifest", capability: { name: "appport.manifest", version: 1 }, input: {} })).json.output;
  const broken = await brokenProvider(mManifest);
  after(broken.close);
  // Production binds providers over HTTPS only: Meetings and the broken provider behind TLS fronts.
  const tls = testCa();
  let mFront = await tls.front(mBase);
  const brokenFront = await tls.front(broken.url.replace(/\/appport$/, ""));
  after(async () => { await mFront.close(); await brokenFront.close(); tls.remove(); });
  const providerUrl = `${mFront.base}/appport`;
  const mDecisions = async () => Object.fromEntries((await fn(mBase, "query", "decisions:list", { code: meeting.code }, mAda)).map((d) => [d.id, d.status]));
  note("Meetings running on its own state; Collab Space registered there as an agent by a Meetings administrator", { application: mManifest.application, meeting: meeting.code });

  const bindingsFile = (name, over = () => ({})) => {
    const file = join(work, `bindings-${name}.json`);
    writeFileSync(file, JSON.stringify({ bindings: MEETINGS_CAPS.map((capability) => ({ capability, version: 1, provider: { applicationId: "meetings", url: providerUrl }, credentialEnv: "CS_MEETINGS_CREDENTIAL", grant: { id: "grant:collab-space→meetings:decisions" }, ...over(capability) })) }, null, 2));
    return file;
  };
  const BINDINGS = {
    good: bindingsFile("good"),
    none: (() => { const f = join(work, "bindings-none.json"); writeFileSync(f, JSON.stringify({ bindings: [] })); return f; })(),
    wrong: bindingsFile("wrong", () => ({ provider: { applicationId: "calendar", url: providerUrl } })),
    version2: bindingsFile("version2", (c) => (c === "decisions.list" ? { version: 2 } : {})),
    malformed: bindingsFile("malformed", (c) => (c === "decisions.list" ? { provider: { applicationId: "meetings", url: `${brokenFront.base}/appport` } } : {})),
    foreign: bindingsFile("foreign", (c) => (c === "decisions.list" ? { provider: { applicationId: "meetings", url: `${brokenFront.base}/v9` } } : {})),
  };

  /* ---------------------------------------------------------------- the two runtimes, driven the same way */
  const runtimes = {
    async feltkit() {
      const state = mkdtempSync(join(tmpdir(), "cs-feltkit-"));
      const port = await freePort();
      const base = `http://127.0.0.1:${port}`;
      const credential = mSession("collab-space", "agent", ["agent"], "Collab Space (FeltKit installation)");
      const env = (bindings) => cleanEnv({ FELTKIT_STATE_DIR: state, PORT: String(port), FELTKIT_CAPABILITY_BINDINGS: bindings, CS_MEETINGS_CREDENTIAL: credential, NODE_EXTRA_CA_CERTS: tls.trust });
      // Agent sessions come from the state before the production server starts (it then answers only operators).
      const scout = /fks_[A-Za-z0-9_-]+/.exec(execFileSync(cs.feltkit, ["session", "create", "--env", "production", "--type", "agent", "--id", "scout", "--role", "agent", "--ttl", "2"], { cwd: cs.dir, env: env(BINDINGS.good), encoding: "utf8" }))[0];
      let proc = null;
      const up = async (bindings) => { await proc?.stop(); proc = start(cs.feltkit, ["start"], { cwd: cs.dir, env: env(bindings) }); await waitFor(`${base}/_feltkit/health`, proc); };
      await up(BINDINGS.good);
      const person = async (email, name) => { const r = await post(base, "/api/auth/signup", { email, password: "correct horse battery staple", name }); assert.equal(r.status, 201, r.text); return { token: r.json.token, id: r.json.principal.id }; };
      const ada = await person("ada@example.org", "Ada Lovelace");
      const lin = await person("lin@example.org", "Lin Chen");
      return {
        name: "FeltKit", credential, base, principals: { ada: ada.token, lin: lin.token, scout }, ids: { ada: ada.id, lin: lin.id, scout: "scout" },
        up, stop: () => proc?.stop(),
        /** The outbound ledger, read from the stopped runtime's own backup. */
        async ledger() {
          await proc.stop();
          const out = join(work, `feltkit-backup-${Date.now()}.ndjson`);
          run(cs.feltkit, ["backup", "create", "--env", "production", "--out", out], cs.dir, env(BINDINGS.good));
          await up(BINDINGS.good);
          return readBackup(out, "_feltkit_outbound");
        },
      };
    },
    async appboundry() {
      const state = mkdtempSync(join(tmpdir(), "cs-appboundry-"));
      const port = await freePort();
      const base = `http://127.0.0.1:${port}`;
      const credential = mSession("collab-space", "agent", ["agent"], "Collab Space (AppBoundry installation)");
      const abEnv = cleanEnv({ CS_MEETINGS_CREDENTIAL: credential, NODE_EXTRA_CA_CERTS: tls.trust });
      const ab = (args) => run(APPBOUNDRY, [...args, "--state", state], undefined, abEnv);
      ab(["admin", "bootstrap", "--operator", "op", "--artifact", cs.artifact]);
      const issue = (id) => ab(["admin", "sessions", "issue", "--user", id]).split("\n").map((l) => l.trim()).find((l) => /^abs_[A-Za-z0-9_-]+$/.test(l));
      const user = (id, role, name, type = "user") => { ab(["admin", "users", "add", id, "--role", role, "--name", name, "--type", type]); return issue(id); };
      const principals = { ada: user("ada", "member", "Ada Lovelace"), lin: user("lin", "member", "Lin Chen"), scout: user("scout", "agent", "Scout", "agent") };
      let proc = null;
      const up = async (bindings) => { await proc?.stop(); proc = start(APPBOUNDRY, ["run", cs.artifact, "--state", state, "--port", String(port), "--environment", "production", "--accounts", "operator-sessions", "--capabilities", bindings], { env: abEnv }); await waitFor(`${base}/_appboundry/health`, proc); };
      await up(BINDINGS.good);
      return {
        name: "AppBoundry", credential, base, principals, ids: { ada: "ada", lin: "lin", scout: "scout" },
        up, stop: () => proc?.stop(),
        async ledger() {
          const out = join(work, `appboundry-export-${Date.now()}.ndjson`);
          ab(["admin", "export", "--out", out]);
          return readBackup(out, "_appboundry_outbound");
        },
      };
    },
  };
  /** One collection of a FeltKit backup or an AppBoundry export: both are NDJSON, one `{c, r}` line per record. */
  function readBackup(file, collection) {
    return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.c === collection).map((l) => l.r);
  }

  /* ---------------------------------------------------------------- the scenario, once per runtime */
  async function scenario(rt) {
    const out = {};
    const call = (kind, name, args, who = "ada") => fn(rt.base, kind, name, args, rt.principals[who]);
    const refusal = (r) => (r?.error ? { code: r.error.code, reason: r.error.details?.reason ?? null, sourceCode: r.error.details?.code ?? null, standing: r.error.details?.standing ?? null } : { ok: true });
    const promote = (decision, who = "ada") => call("action", "promotions:promote", { ref: W.rid, source: "meetings", meeting: meeting.code, decision }, who);

    out.features = (await call("query", "host:features", {})).sources?.[0]?.status;
    const W = await call("mutation", "workspaces:create", { name: `Beta launch (${rt.name})` });
    for (const [who, role] of [["lin", "viewer"], ["scout", "editor"]]) assert.ok((await call("mutation", "sharing:grant", { ref: W.rid, principalId: rt.ids[who], role })).grantId, `grant ${who}`);
    const dProposed = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: `Ship the beta to design partners (${rt.name})` }, mNotetaker);
    const dSecond = await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: `Freeze the public API (${rt.name})` }, mAda);
    const before = await mDecisions();

    // A/B: the positive path, with provenance.
    const preview = await call("action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: meeting.code });
    out.preview = { application: preview.application?.id, lists: [dProposed.id, dSecond.id].every((id) => preview.decisions?.some((d) => d.id === id)) };
    const p1 = await promote(dProposed.id, "scout");
    assert.equal(p1.created, true, JSON.stringify(p1));
    const D = p1.decision;
    const readAs = D.origin.readAs;
    out.promoted = { status: D.status, sourceStatus: D.origin.sourceStatus, via: readAs.via, provenance: readAs.provenance, principalId: readAs.principalId ?? null, providerApp: readAs.provider?.applicationId ?? null, hasDecisionId: typeof readAs.decisionId === "string", hasOutbound: /^out\./.test(readAs.outboundId ?? ""), referenceReadAs: D.origin.reference.access.readAs ?? null };
    note(`${rt.name}: promoted by an agent with editor access; the receipt as Meetings reported it`, { decision: D.rid, origin: { reference: D.origin.reference, readAs } });

    // D: invariants.
    out.agentAccept = refusal(await call("mutation", "decisions:accept", { rid: D.rid, baseRevision: 1 }, "scout"));
    out.viewerPromote = refusal(await promote(dSecond.id, "lin"));
    const accepted = await call("mutation", "decisions:accept", { rid: D.rid, baseRevision: 1, note: "Agreed" });
    out.accepted = { status: accepted.status, byThePerson: (accepted.decidedBy?.id ?? accepted.decidedBy) === rt.ids.ada };
    const afterAccept = await mDecisions();
    out.meetingsUnchanged = JSON.stringify(afterAccept) === JSON.stringify(before);
    out.inaccessibleResource = refusal(await call("action", "promotions:preview", { ref: W.rid, source: "meetings", meeting: other.code }));
    out.check = (await call("action", "promotions:checkSource", { rid: D.rid }, "lin")).origin?.lastCheck?.standing;

    // Part 6: the ledger answers app, principal, provider, capability, provider principal, decision, result, time, correlation.
    const records = await rt.ledger();
    const rec = records.find((r) => r.id === readAs.outboundId || r._id === readAs.outboundId);
    assert.ok(rec, `the outbound ledger holds ${readAs.outboundId}`);
    const last = rec.attempts.at(-1);
    out.ledger = { consumer: rec.consumer.applicationId, initiator: rec.initiator, provider: rec.provider.applicationId, capability: rec.capability.name, grant: rec.grantId, state: rec.state, providerPrincipal: last.receipt?.principalId ?? null, decision: typeof last.receipt?.decisionId === "string", requestMatches: last.providerRequestId === readAs.provider?.requestId, timed: Boolean(last.startedAt && last.endedAt) };
    out.ledgerHasNoCredential = !JSON.stringify(records).includes(rt.credential) && !JSON.stringify(records).includes("sessionId");
    note(`${rt.name}: the outbound record of that read`, { record: rec });

    // C: negatives, each on the next call after the change.
    const fresh = async (label) => (await fn(mBase, "mutation", "decisions:add", { code: meeting.code, text: `${label} (${rt.name})` }, mAda)).id;
    for (const [name, file] of [["noBinding", BINDINGS.none], ["wrongBinding", BINDINGS.wrong], ["unpublishedVersion", BINDINGS.version2], ["malformed", BINDINGS.malformed], ["unsupportedProtocol", BINDINGS.foreign]]) {
      await rt.up(file);
      out[name] = { ...refusal(await promote(await fresh(name))), features: (await call("query", "host:features", {})).sources?.[0]?.status };
    }
    await rt.up(BINDINGS.good);
    // The provider's endpoint goes away entirely (its TLS front with it: a front left up drops the connection instead).
    await meetings.stop();
    await mFront.close();
    out.providerUnavailable = { ...refusal(await promote(dSecond.id)), check: (await call("action", "promotions:checkSource", { rid: D.rid })).origin?.lastCheck?.standing };
    meetings = await startMeetings();
    mFront = await tls.front(mBase, { port: mFront.port });
    await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "disabled" }, mAda);
    out.providerRejectsPrincipal = refusal(await promote(await fresh("disabled")));
    await fn(mBase, "mutation", "orgagents:setStatus", { principalId: "collab-space", status: "active" }, mAda);
    // Revocation applies on the next call: one read succeeds, the credential is revoked in Meetings, the next is refused.
    out.beforeRevocation = (await promote(await fresh("before revocation"))).created === true;
    const ref = JSON.parse(mCli(["session", "list", "--json"])).find((s) => s.principal.id === "collab-space" && s.principal.displayName?.includes(rt.name))?.ref;
    assert.ok(ref, "the installation's session in Meetings");
    mCli(["session", "revoke", ref]);
    out.principalRevoked = refusal(await promote(await fresh("after revocation")));
    await rt.stop();
    return out;
  }

  const results = {};
  for (const [name, make] of Object.entries(runtimes)) { results[name] = await scenario(await make()); console.log(`${name}:`, JSON.stringify(results[name])); }
  note("results, per runtime", results);
  await meetings.stop();
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, "journal.json"), evidenceJson({ recordedAt: new Date().toISOString(), node: process.versions.node, meetings: { ...mManifest.application, runtime: "FeltKit (feltkit dev), its own checkout" }, journal }));
  console.log(JSON.stringify(results, null, 2));

  // The same package answers the same on both runtimes.
  assert.deepEqual(results.appboundry, results.feltkit, "AppBoundry answers as FeltKit");
  const r = results.feltkit;
  assert.equal(r.features, "available");
  assert.deepEqual(r.preview, { application: "meetings", lists: true });
  assert.deepEqual([r.promoted.status, r.promoted.via, r.promoted.hasOutbound], ["proposed", "capability", true]);
  if (APPPORT_TARBALLS.length) {
    // Meetings reported who it authorized: Collab Space's own principal there, never a caller-chosen one.
    assert.deepEqual([r.promoted.provenance, r.promoted.principalId, r.promoted.hasDecisionId, r.promoted.referenceReadAs], ["provider-reported", "collab-space", true, "collab-space"]);
    assert.equal(r.ledger.providerPrincipal, "collab-space");
    assert.equal(r.promoted.providerApp, "meetings");
  } else {
    // The published client reads neither a receipt nor the provider's request id: recorded as unreadable, never guessed.
    assert.deepEqual([r.promoted.provenance, r.promoted.principalId, r.promoted.providerApp, r.ledger.providerPrincipal], ["receipt-unreadable", null, null, null]);
  }
  assert.equal(r.agentAccept.code, "FORBIDDEN");
  assert.equal(r.viewerPromote.code, "FORBIDDEN");
  assert.deepEqual(r.accepted, { status: "accepted", byThePerson: true }, "a person accepts the proposal here");
  assert.equal(r.meetingsUnchanged, true, "accepting here changes nothing in Meetings");
  assert.equal(r.inaccessibleResource.standing, "inaccessible");
  assert.equal(r.check, "current");
  assert.deepEqual([r.ledger.consumer, r.ledger.provider, r.ledger.capability, r.ledger.grant, r.ledger.state, r.ledger.timed], ["collab-space", "meetings", "decisions.list", "grant:collab-space→meetings:decisions", "succeeded", true]);
  assert.equal(r.ledgerHasNoCredential, true);
  assert.deepEqual([r.noBinding.reason, r.noBinding.sourceCode, r.noBinding.features], ["source_not_configured", "NOT_CONFIGURED", "not_configured"]);
  assert.deepEqual([r.wrongBinding.reason, r.wrongBinding.sourceCode], ["source_refused", "PROVIDER_MISMATCH"]);
  assert.deepEqual([r.unpublishedVersion.reason, r.unpublishedVersion.sourceCode], ["source_not_configured", "NOT_CONFIGURED"]);
  assert.equal(r.malformed.sourceCode, "MALFORMED_RESPONSE");
  assert.equal(r.unsupportedProtocol.sourceCode, "UNSUPPORTED_VERSION");
  assert.deepEqual([r.providerUnavailable.sourceCode, r.providerUnavailable.standing, r.providerUnavailable.check], ["UNAVAILABLE", "unavailable", "unavailable"]);
  assert.equal(r.providerRejectsPrincipal.sourceCode, "FORBIDDEN", "Meetings refuses the principal it disabled (its own policy, not the binding)");
  assert.equal(r.beforeRevocation, true);
  // The published transport misreads FeltKit's JSON 401 as INVALID_PROTOCOL (fixed on the AppPort branch, 2fcfb64):
  // still refused, but not as UNAUTHORIZED until that AppPort is released.
  assert.equal(r.principalRevoked.sourceCode, APPPORT_TARBALLS.length ? "UNAUTHORIZED" : "INVALID_PROTOCOL");
  const codes = ["noBinding", "wrongBinding", "malformed", "unsupportedProtocol", "providerUnavailable", "providerRejectsPrincipal", "principalRevoked", "inaccessibleResource"].map((k) => `${r[k].reason}/${r[k].sourceCode}`);
  console.log("negative outcomes:", codes.join(", "));
});

