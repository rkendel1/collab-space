# Evidence (Slice 9: credential audience and endpoint authorization)

Recorded on 2026-12-10, Node 26.15.0. Branches `claude/slice-9-credential-audience`: FeltKit `2246f58`, packed as
0.6.3; AppBoundry `8817d41`, CLI 1.16.0; Collab Space. AuthBoundry `c009db7`. Full results, with their
classifications, are in SLICE-9-CREDENTIAL-AUDIENCE.md §3.

## 1. Commands

```
# FeltKit (packages/sdk), FELTDB_* unset
node --import tsx --import ./test/isolate-env.ts --test --test-concurrency=1 test/*.test.ts  # 1196/1199; 1 fail = external provider 402 (baseline)
npx vitest run                                                                               # 75/75
npm run typecheck && npm run build -w @feltdb/feltkit                                         # exit 0
APPBOUNDRY_SOURCE_BIN=<appboundry>/packages/appboundry/dist/bin.js node --test tests/e2e/capabilities-parity.test.mjs   # 4/4
# AppBoundry, with AUTHBOUNDRY_DIR / AUTHBOUNDRY_NODE_MODULES for the real AuthBoundry
npx vitest run       # 10 failed files of 255 = the Slice 8 baseline set; 1992 tests pass
# Collab Space
MEETINGS_DIR=… APPBOUNDRY_BIN=<Slice 9 AppBoundry pack> FELTKIT_TARBALLS=<Slice 9 FeltKit packs> APPPORT_TARBALLS=… npm run test:e2e   # 23/23, run twice
```

## 2. Reproductions on the Slice 8 code

FeltKit `credential-audience.test.ts`: 6 of the first 8 cases fail. AppBoundry sign-out: 1 of 2 fails. Cloud-portal
purpose: 3 of 4 fail. Sessions contract: fails. Each passes on the Slice 9 code.

## 3. Clean clone

| Check | Result |
|---|---|
| Collab Space `fd8b241`: `npm ci`, `tsc --noEmit`, `npm test`, `npm run build`, `npm run build:artifact` | all exit 0; 52/52 |
| FeltKit `2246f58`: `npm ci`, build, `npm run typecheck`, the Slice 9 tests and the four files they changed | all exit 0; 53/53 |
| AppBoundry `8817d41`: `pnpm install --frozen-lockfile`, package build, `@feltdb/appport` build, cloud-portal build, the Slice 9 tests and the portal suites | all exit 0; 29/29. The first portal build exited 1 because the script had not built its workspace dependency `@feltdb/appport` (`integrations/feltdb`); after that was built, exit 0 |

## 4. Credential scan

Token-shaped patterns (`fks_`, `fkb_`, `fka_`, `abs_`, `abb_`, `abo_`, `abc_`, `aga_`, `apt_` followed by 20 or more
characters, `Bearer …`, private keys) were searched for in the Slice 9 logs, in `docs/evidence`, and in every file
changed since Slice 8 in the three repositories. Results:

- 0 in the logs and the evidence.
- 0 in the FeltKit and Collab Space changes.
- In AppBoundry, only the made-up fixture strings in `authority-transport.test.ts` that Slice 8 already recorded.

The new tests build their tokens at runtime and assert that refusal evidence never contains them.

# Evidence (Slice 8: the credential boundary)

Recorded on 2026-12-10, Node 26.15.0. Branches `claude/slice-8-credential-boundary`:

- FeltKit `c6d8a31`, packed as `@feltdb/feltkit` / `create-feltkit` 0.6.3;
- AppBoundry `524b77d`, CLI 1.16.0;
- Collab Space.

AuthBoundry is `c009db7`, the real binary. AppPort is as published: client 1.3.0, transport-http 1.2.0, protocol
1.9.0. Nothing was deployed, published or merged.

## 1. The defects, reproduced on the Slice 7 code (`SLICE-8-INSPECTION.md`)

- **A1.** FeltKit's AuthBoundry client, against an authority that answers 307 to a recorder on another origin. The
  recorder received the check credential and the agent credential (`check=PRESENT agent=PRESENT`, a 110-byte body;
  dummy values).
- **B1.** The FeltKit production Studio cookie value used as `Authorization: Bearer`: 200 on `/api/session` (as the
  operator), on `/mcp` and on Studio.

On the Slice 8 code, the first case is refused `REDIRECT_REFUSED` and the target receives 0 bytes. The second gets
401 on all of them.

## 2. New tests (each run on the new code and on the old)

| Suite | New code | Old code |
|---|---|---|
| AppBoundry `appboundry-host/test/authority-transport.test.ts` | 10/10 | 10 tests in the two files fail; the 6 that pass are HTTPS success, certificate mismatch, timeout and unreachable, which already failed closed |
| AppBoundry `cli/test/authority-transport.test.ts` (double, and the real AuthBoundry behind a TLS front) | 6/6 | (counted in the row above) |
| FeltKit `platform-authboundry.test.ts` (4 transport tests) | 9/9 with `executor-proof` | 3 fail (production http, development rule, redirect); mismatch/timeout passes on both |
| FeltKit `production-online-admin.test.ts` | 7/7 | 6 fail (4 from the bearer-request contract, 2 browser-session tests); CSRF/isolation passes on both |
| FeltKit `console.test.ts` | 11/11 | the new services-console test fails |

## 3. Runtime parity (FeltKit `tests/e2e/capabilities-parity.test.mjs`)

```bash
APPBOUNDRY_SOURCE_BIN=<appboundry>/packages/appboundry/dist/bin.js node --test tests/e2e/capabilities-parity.test.mjs
```

The result is 3/3, exit 0:

- capabilities@1 and web@1 are identical, as in Slice 7;
- the new authority-transport case is identical in both runtimes in every case: HTTPS allowed, plain http in
  production refused, the development opt-in rules, 301–308, a wrong-name certificate and an unreachable authority;
- 0 bytes reach any refused or redirect destination.

Log: FeltKit `docs/evidence/capabilities-parity-slice8/run-locked-appport.log`.

## 4. Full suites, classified against the baseline

| Suite | Result | Classification |
|---|---|---|
| FeltKit `packages/sdk` node suite | 1179 pass, 1 skipped, 1 fail of 1182 (Slice 7: 1174 tests, 1 fail) | the failure is `generation.test.ts` "real provider", an external AI gateway answering 402, the same as on the Slice 7 baseline. G-18 passes, signing in to Studio through the operator cookie in Chromium |
| FeltKit conformance (vitest) | 75/75 | — |
| FeltKit `npm run typecheck` (sdk, dashboard, composition) and build | exit 0 | — |
| AppBoundry full vitest (with the real AuthBoundry) | 10 failed files of 252 (Slice 7 run: 9 of 250) | the 8 files that fail on the Slice 7 baseline. The other 2 are `authority-agent-hardening` 1b and `authority-runtime-conformance` "keeps the policy across a restart", tests that the Slice 7 run skipped because it had no real AuthBoundry. Both fail identically on baseline `897d638` with the Slice 8 changes stashed (2 failed, 50 passed): AuthBoundry does not keep the grant across a restart. Not caused by Slice 8. `agents-restart` passes. 1 vitest worker RPC timeout, with the FeltKit suite running at the same time; no test failed from it |
| AppBoundry build (`pnpm -r --filter "./packages/*" build`), `tsc --noEmit` for host and cli | exit 0 | — |

## 5. Collab Space, full regression twice

```bash
MEETINGS_DIR=… APPPORT_TARBALLS=<client-1.3.0>,<transport-http-1.2.0>,<protocol-1.9.0> \
  APPBOUNDRY_BIN=<Slice 7 AppBoundry, packed> FELTKIT_TARBALLS=<Slice 7 FeltKit 0.6.3> npm run test:e2e   # run 1
… APPBOUNDRY_BIN=<Slice 8 AppBoundry, packed> FELTKIT_TARBALLS=<Slice 8 FeltKit 0.6.3> npm run test:e2e   # run 2
```

The two runs differ only in the runtime builds. Only the Slice 8 AppBoundry pack contains the authority redirect
refusal.

| Step | Run 1 (Slice 7 runtimes) | Run 2 (Slice 8 runtimes) |
|---|---|---|
| HTTP | 7/7 | 7/7 |
| package, cross-product, artifact, interop | 1/1 each | 1/1 each |
| browser | 5/5 | 5/5 |
| multiplayer | 6/6 | 6/6 |
| continuity | 1/1 | 1/1 |
| total | 23 pass, 0 skipped, exit 0 | 23 pass, 0 skipped, exit 0 |

Logs: `docs/evidence/slice8/`.

## 6. Clean clone and credential scan

| Check | Result |
|---|---|
| Clean clone of Collab Space `33ca799`: `npm ci`, `tsc --noEmit`, `npm test`, `npm run build`, `npm run build:artifact` | all exit 0; 52/52; the `.app` was built |
| FeltKit and AppBoundry working trees at the tested commits | clean: every test ran on committed code |
| Token-pattern scan of the e2e logs, the parity log, `docs/evidence` and every file changed in the three repositories since Slice 7. Patterns: `fks_`, `fkb_`, `fka_`, `abs_`, `abb_`, `abc_`, `aga_`, `apt_`, `app_live_`, `Bearer …`, private keys | 0 in logs and evidence. The only evidence match is the CSS class `abs__tab--selected`. Source matches are made-up fixture strings in tests (e.g. `abc_…secret`, `abs_operator-token-secretvalue`), used against local test servers |

# Evidence (Slice 7: capability transport and browser session trust)

Recorded on 2026-12-10, Node 26.15.0. Branches `claude/slice-7-transport-session-trust` of FeltKit (`b4d9d7d`, packed
as `@feltdb/feltkit` / `create-feltkit` 0.6.3), AppBoundry (`862d958` for the e2e runs, `897d638` with a test fix; CLI 1.16.0) and Collab Space. AppPort as
published (below). Meetings `meetings@0.1.0` (FeltKit 0.5.3, `feltkit dev`, own state) behind a TLS front. Nothing
was deployed, published or merged.

## 1. The defect, reproduced on the Slice 6 code

A FeltKit (Slice 6) runtime in production with a binding to `http://127.0.0.1:<port>` and a dummy credential: the
recorder received 1 connection carrying `Authorization: Bearer fks_REPRO…`, and the outcome was `failed UNAVAILABLE`.
On the Slice 7 code the same binding is `refused INSECURE_TRANSPORT` and the recorder receives 0 bytes.

## 2. Unit tests in the runtimes (each fails on the old code and passes on the new)

| Suite | Result |
|---|---|
| FeltKit `test/capabilities-transport.test.ts` | 7/7 (HTTPS succeeds, mismatch over HTTPS, plain refused with 0 bytes, the development opt-in, parse narrowness, redirects to plain / other host with 0 bytes at the destination, split redirect is unknown, unreachable and timeout) |
| AppBoundry `test/capabilities-transport.test.ts` | 7/7; 5 failed on `2727c9d` |
| FeltKit `test/session-cookies.test.ts` | 12/12; the exchange, separation, sign-out/revocation and cookie-clearing assertions fail on the Slice 6 code |
| AppBoundry `test/browser-sessions.test.ts` | 13/13; 6 failed on the old code |

## 3. Runtime parity (FeltKit `tests/e2e/capabilities-parity.test.mjs`)

```bash
APPBOUNDRY_SOURCE_BIN=<appboundry>/packages/appboundry/dist/bin.js node --test tests/e2e/capabilities-parity.test.mjs
APPPORT_TARBALLS=<client-1.3.0>,<transport-http-1.2.0>,<protocol-1.9.0> APPBOUNDRY_SOURCE_BIN=… node --test …   # mixed
```

| Run | Result |
|---|---|
| Both runtimes on the AppPort their lockfiles pin (client 1.2.0, transport-http 1.1.11) | 2/2: 16 capabilities cases plus replay, key reuse, undeclared, query refusal, and every web@1 step identical; 0 bytes at the plain endpoint and both redirect destinations; exit 0 |
| Mixed: FeltKit's runtime on client 1.3.0 / transport-http 1.2.0, AppBoundry on 1.2.0 / 1.1.11 | web@1 identical. Capabilities: every refusal, the identity check, the four transport cases and the listing identical; differences only in `receipt` / `provider` (read by 1.3 only) and the revoked-credential code (`UNAUTHORIZED` vs `UNAVAILABLE`), classified *Unsupported in the older client* |

The first browser-session run failed and found a FeltKit defect (cookie not cleared on an ended session's 401;
no `expiresAt` from the exchange), fixed in `06392cb`. Logs: FeltKit `docs/evidence/capabilities-parity-slice7/`.

## 4. Collab Space, full regression twice

```bash
MEETINGS_DIR=… FELTKIT_TARBALLS=<feltdb-feltkit-0.6.3.tgz>,<create-feltkit-0.6.3.tgz> APPBOUNDRY_BIN=<Slice 7 AppBoundry CLI> \
  npm run test:e2e                                   # run 1: AppPort as pinned (client 1.2.0)
… APPBOUNDRY_BIN=<Slice 7 AppBoundry packed, installed with AppPort 1.3.0 overrides> \
  APPPORT_TARBALLS=<client-1.3.0>,<transport-http-1.2.0>,<protocol-1.9.0> npm run test:e2e   # run 2
```

| Step | Run 1 | Run 2 |
|---|---|---|
| HTTP / deployment | 7/7 | 7/7 |
| Package composition | 1/1 | 1/1 |
| Cross-product (Meetings → Collab Space → checklist on AppBoundry, every hop over HTTPS) | 1/1 | 1/1 |
| AppBoundry artifact (A with Meetings over HTTPS, B standalone, lifecycle, browser sessions) | 1/1 | 1/1 |
| Cross-runtime interop (both runtimes, production, Meetings over HTTPS, field by field) | 1/1, provenance `receipt-unreadable` on both | 1/1, provenance `provider-reported` on both |
| Browser / multiplayer / continuity | 5/5, 6/6, 1/1 | 5/5, 6/6, 1/1 |
| Skipped | 0 | 0 |

Logs: `docs/evidence/slice7/e2e-run1-locked-appport.log`, `e2e-run2-newer-appport.log`. The committed journals are
run 2's. Browser sessions (artifact journal): `carriesThePastedSession: false`, kind `abb_`, `cookieAsBearer:
UNAUTHORIZED`, CSRF 200/403/403, `/appport` and `/mcp` by cookie `UNAUTHORIZED`, sign-out clears the cookie and leaves
the pasted operator session valid, revocation ends the cookie at the next request.

What changed in the e2e and why: every provider binding moved behind a TLS front (`tests/e2e/_tls.mjs`), because both
runtimes now refuse plain HTTP in production. The first run failed exactly there: the cross-product checklist's
binding to Collab Space over `http://localhost` was `INSECURE_TRANSPORT`. The outage steps now close the front with
Meetings: with the front left up, the outage read as `CONNECTION_LOST` (unknown), since the front accepted the
connection and then dropped it.

## 5. Unit, typecheck, clean clone, credential scan

| Check | Result |
|---|---|
| Collab Space `npm test`, `tsc --noEmit` | 52/52; clean |
| Clean clone of `29d478f`: `npm ci`, `tsc`, `npm test`, `npm run build`, `npm run build:artifact` | all exit 0; 52/52; `artifact/dist-app/collab-space.app` built |
| FeltKit full unit suite (`packages/sdk`, final branch) | 1171 of 1174 pass; the one failure is `generation.test.ts` "real provider", an external AI gateway answering HTTP 402 (the same failure on the Slice 6 baseline) |
| AppBoundry full vitest (final branch) | 8 failed files out of 250, exactly the 8 that failed in the Slice 6 run (all also failing on the base commit): cloud-portal invocation-ledger and platform-origin, agent security and shared-installer, runtime pr86/pr87/pr88, cli external-owned-fastapi. A ninth, `agents-restart.test.ts`, was caused by this slice (its out-of-process host's loopback binding lacked the development opt-in) and is fixed in `897d638`: 3/3 |
| Token-pattern scan (`fks_`, `fkb_`, `abs_`, `abb_`, `fka_`, `Bearer …`) of `docs/evidence`, both e2e logs, both parity logs | 0 matches |

# Evidence (Slice 6: unified application interoperability and trust)

Recorded on 2026-12-10, Node 26.15.0, on these branches:
- Collab Space: `claude/slice-6-interop-trust`.
- AppPort `claude/slice-6-receipt` (`90bc22f`), packed as `@appport/{client 1.2.0, core 1.14.0, protocol 1.8.0,
  transport-http 1.1.11}` with no version bump.
- AppBoundry `claude/slice-6-interop-trust` (`2727c9d`). Its CLI ran from the checkout; the cross-runtime run used
  AppPort linked from the AppPort branch.
- FeltKit `claude/slice-6-interop-trust` (`8a261ce`), packed as `@feltdb/feltkit` / `create-feltkit` 0.6.3.

Meetings ran from its own checkout (`meetings@0.1.0` on FeltKit 0.5.3, `feltkit dev`), on its own state.
Nothing was deployed, published or merged.

## 1. Cross-runtime proof with real Meetings (`tests/e2e/interop.e2e.mjs`, Part 5)

```bash
MEETINGS_DIR=../rkendel1/meetings APPBOUNDRY_BIN=<appboundry CLI> \
FELTKIT_TARBALLS=<feltdb-feltkit-0.6.3.tgz>,<create-feltkit-0.6.3.tgz> APPPORT_TARBALLS=<appport-*.tgz, comma-separated> \
node --test tests/e2e/interop.e2e.mjs
```

Result: `✔ … (39737 ms)`, pass 1, fail 0, with AppBoundry linked to the same Slice 6 AppPort the FeltKit side installed. The run log is `docs/evidence/interop/run.log` and the journal is
`docs/evidence/interop/journal.json`. One tree is installed with the FeltKit and AppPort under test, then run in two
ways: with `feltkit start` (production, `FELTKIT_CAPABILITY_BINDINGS`), and as the built artifact with
`appboundry run --capabilities` (production, operator sessions). Each installation has its own Meetings session
(`collab-space`). The scenario then runs on each, and the test requires `results.appboundry` to deep-equal
`results.feltkit`. Negatives are driven by restarting with other bindings documents, by stopping Meetings, by
disabling the agent in Meetings, and by revoking the installation's session there. Two broken providers (a
non-AppPort answer, `appport/9`) are plain HTTP servers that serve Meetings' own manifest.

| Part | Result (identical on both runtimes) |
|---|---|
| A/B promotion by an agent (editor) | `proposed`; `readAs`: `provenance: provider-reported`, `principalId: collab-space`, `decisionId` present, `provider.applicationId: meetings`, `outboundId: out.<sha256>`; `reference.access.readAs: collab-space` |
| D agent accepts | `FORBIDDEN` `person_required` |
| D viewer promotes | `FORBIDDEN` |
| D a person accepts | `accepted` by the person; Meetings' decisions unchanged |
| D meeting Collab Space is not invited to | `source_refused` / `NOT_FOUND`, standing `inaccessible` |
| D revocation in Meetings | the read before succeeds; the next read is `source_refused` / `UNAUTHORIZED` |
| C no binding | `source_not_configured` / `NOT_CONFIGURED`; `host:features` → `not_configured` |
| C binding to another application | `source_refused` / `PROVIDER_MISMATCH` |
| C a version Meetings does not publish | `source_not_configured` / `NOT_CONFIGURED`; features → `not_granted` |
| C non-AppPort answer | `source_refused` / `MALFORMED_RESPONSE` |
| C foreign protocol version | `source_refused` / `UNSUPPORTED_VERSION` |
| C Meetings down | `source_refused` / `UNAVAILABLE`; check → `unavailable` |
| C Meetings disabled the agent | `source_refused` / `FORBIDDEN`, standing `inaccessible` |
| Part 6 ledger (`_feltkit_outbound` from a FeltKit backup; `_appboundry_outbound` from `admin export`) | consumer `collab-space`, initiator `scout`, provider `meetings`, capability `decisions.list`, grant `grant:collab-space→meetings:decisions`, state `succeeded`, receipt principal `collab-space`, decision id present, `providerRequestId` = `readAs.provider.requestId`, start and end times; neither the credential nor `sessionId` appears |

**Receipt example** as recorded (FeltKit runtime). Meetings reported no `principalType`, `grantRef` or `decidedAt`,
so none is recorded:

```json
{ "provenance": "provider-reported", "decisionId": "dec_trace_01M9G4H74TRQ4V7NYHXXTR4JAM",
  "authorizer": "combined(feltkit-policy+observe,agent-changed,delegated-authority)", "principalId": "collab-space",
  "via": "capability", "provider": { "applicationId": "meetings", "requestId": "req_01M9G4H74QKGPGMN67QDEER419" },
  "outboundId": "out.af588ae82811a54f88e95f3041cecf1ac805153462f1fd5dfb2db438dbc202ca" }
```

**The same test with the published AppPort on both runtimes** (no `APPPORT_TARBALLS`, AppBoundry on
`@appport/client` 1.2.0) also passes: `docs/evidence/interop/run-published-appport.log`. The two runtimes are still
identical. Promotions record `receipt-unreadable`, with no principal, no provider request id and no receipt in the
ledger. Revocation in Meetings appears as `INVALID_PROTOCOL`, the published transport's misreading of FeltKit's JSON 401
(fixed on the AppPort branch, `2fcfb64`); it is still refused, and still distinguishable. A run with *different*
AppPort generations on the two runtimes fails the comparison, as it should: a receipt is read on one runtime only.

## 2. Browser sessions on the AppBoundry host (`tests/e2e/artifact.e2e.mjs`, Part 3)

Chromium against the real host (production mode, `http://127.0.0.1`), with installation B and a fresh installation C
side by side:

| Check | Recorded |
|---|---|
| Cookie | `__Host-ab_<h>`, HttpOnly, SameSite=Lax, Secure, Path=/ |
| Token in script-readable state (`localStorage`, `sessionStorage`, `document.cookie`, DOM) | none |
| Mutation from the page with the CSRF value / without / from another Origin | 200 / 403 / 403 |
| `/appport` and an `/mcp` `tools/call` with only the cookie | `UNAUTHORIZED` / `UNAUTHORIZED` |
| Same browser on installation C | not signed in |
| Sign-out | cookie cleared; replayed cookie has no principal; the exchanged bearer session is `UNAUTHORIZED` |
| `admin users disable` while the page is open | the next request has no principal; the host cleared the cookie |
| A pasted value that is not a session | "isn't valid" message; nothing stored |
| Renewal | none (`Max-Age` = the session's remaining lifetime) |
| Finding | the cookie carries the operator-issued session itself, so the pasted token remains a bearer credential until it is revoked or expires (`carriesThePastedSession: true`) |

The rest of the Slice 5 artifact scenario passed unchanged in the same run. The committed artifact journal comes from a
run with AppBoundry linked to the Slice 6 AppPort, so promotions there record `provider-reported`. With the published
client the same e2e also passes (`npm run test:e2e`, section 4) and records `receipt-unreadable`.

## 3. Runtime parity (FeltKit `tests/e2e/capabilities-parity.test.mjs`, Part 4)

| AppPort client on both runtimes | Result |
|---|---|
| Slice 6 AppPort (reads receipts) | same capabilities@1 outcomes on node and source; exit 0 |
| Published `@appport/client` 1.2.0 | same outcomes; `ok` has no `receipt` field on either runtime; exit 0 |

The classification of every difference is in FeltKit `docs/CAPABILITIES-PARITY.md`.

## 4. Regression

| Suite | Result |
|---|---|
| Collab Space unit (`npx feltkit test`) | 52/52 |
| Collab Space typecheck (`npx tsc --noEmit`) | clean |
| Collab Space `npm run test:e2e`, the published AppPort everywhere (with `MEETINGS_DIR`, `APPBOUNDRY_BIN`, `FELTKIT_TARBALLS`) | every step passes: HTTP 7/7, package 1/1, cross-product 1/1, artifact 1/1 (cookie sessions included), interop 1/1, browser 5/5, multiplayer 6/6, continuity 1/1; exit 0 |
| Cross-product, now on bindings (`tests/e2e/crossproduct.e2e.mjs`) | pass. Meetings → Collab Space on FeltKit's runtime over HTTPS → checklist on AppBoundry; `readAs.principalId: collab-space` from the receipt |
| FeltKit unit (full) | 1161 pass, 1 fail. The failure is an external model provider answering HTTP 402, also failing on the 0.6.3 baseline (1155 pass, 1 fail) |
| AppBoundry (full vitest) | 8 failed files out of 249, all among the 11 that fail on the base commit `a27e6ed`; no new failure. Capabilities and browser-session tests 20/20 with the published client and with linked AppPort |
| AppPort (full) | 143 files, 2155 pass, 1 skipped; typecheck clean |

## 5. Security issues found and fixed

| Issue | Where | Fix |
|---|---|---|
| The bearer token was echoed to callers as `authorizationDecision.sessionId`, and recorded at rest (a test-state token was in `docs/evidence/http/continuity-reentry.json`) | FeltKit, AppPort | FeltKit derives a non-reversible session id (`e696df1`); AppPort drops `sessionId` from receipts (`0b10151`); the token in this repository's evidence is redacted in a normal commit (history not rewritten; the token belonged to throwaway test state). Because the root still runs the published FeltKit 0.6.3, every e2e run re-recorded a fresh one, so every evidence writer now redacts credentials before writing (`tests/e2e/_evidence.mjs`) |
| Provider identity was not checked: a binding could send the credential to any URL | AppBoundry, FeltKit | the manifest is read with the binding first; a mismatch is `PROVIDER_MISMATCH` and nothing is sent |
| A timed-out call left its HTTP exchange open (resource leak; hung shutdown) | AppPort | the abort signal reaches the fetch (`90bc22f`) |
| A JSON 401/403 that is not an AppPort envelope was reported as `UNAVAILABLE` | AppPort | classified as `UNAUTHORIZED`/`FORBIDDEN` (`2fcfb64`) |
| An unread receipt was reported as "none reported" (`receipt: null`) | AppBoundry, FeltKit | absent when unreadable (`2727c9d`, `8a261ce`) |
| The browser session was held in `localStorage` | Collab Space, AppBoundry | the host's HttpOnly cookie with CSRF (`181445c`); the page never stores the token |

---

# Evidence (Slice 5: Collab Space as an independently deployable AppBoundry application)

Recorded 2026-12-10 on branch `claude/slice-5-appboundry`. Runtime: AppBoundry 1.16.0 (`@appport/appboundry`
from npm), FeltKit 0.6.3, FeltDB 0.26.0 (local), Node 26. The second product is a real Meetings checkout
(`meetings@0.1.0`, `b24ec4a`) on its own state. Nothing was deployed, published or merged.

## 1. The artifact

```bash
npm run build:artifact
appboundry artifact verify artifact/dist-app/collab-space.app
```

| Item | Value |
|---|---|
| Format | `appboundry.app/1`, producer `feltkit/0.6.3` |
| Package | `collab-space@0.1.0` |
| `module.wasm` | 4,380,559 bytes (4.18 MB); program section 469,017 bytes; sha256 `ce96149c0cef96cc…` |
| Contents | 76 functions (67 capabilities), 15 collections, 6 frontend files (the same `src/` UI), no components |
| Interfaces | collections, services, identity, web, migrations, transactions, crypto, capabilities, actions |
| Permissions | network `none`, filesystem `none` |
| Requires | `appport.manifest@1`, `decisions.list@1`, `meetings.context@1` (all optional, with purposes) |
| Verify | OK, "76 functions match the manifest" (warning: identity.accounts needs `--accounts operator-sessions`) |

The build script checks that every domain module under `artifact/feltkit/` is a symlink to `feltkit/`. The FeltKit
build of the same tree (`npm run build`) still has 83 functions, 16 collections and the discovery component.

## 2. Real host, real bindings, real Meetings (`tests/e2e/artifact.e2e.mjs`)

```bash
APPBOUNDRY_BIN=<appboundry CLI> node --test tests/e2e/artifact.e2e.mjs   # also step 6 of npm run test:e2e
```

Result: 1/1 passed in 49.7 s. The journal is `docs/evidence/artifact/journal.json`. Steps and what each one
asserted:

| Phase | Asserted |
|---|---|
| 0 | `artifact verify`; manifest as in §1; malformed binding → `INVALID_ARGUMENT`; `run` without operator sessions → `ARTIFACT_IDENTITY_UNSUPPORTED` |
| Meetings | Collab Space registered by a Meetings administrator as an agent; invited to one meeting and not to another |
| A | `host:features` → meetings `available` via `capability`; agent (operator type) cannot create a workspace; anonymous refused; object revision conflict; viewer read-only; preview; meeting not invited to → `NOT_FOUND` from Meetings; agent promotes a **proposal**; duplicate returns the same record; agent/viewer accept refused (`person_required`/`FORBIDDEN`); stale accept `CONFLICT`; reject; consumer recorded; supersede (agent refused) → consumer stale |
| A source | changed → revoked in Meetings (`inaccessible`, Meetings' `FORBIDDEN`) → Meetings stopped (`unavailable`, `ECONNREFUSED`) → recovered; the decision did not move; 8 timed checks |
| A revocation | revoked grant → next call `FORBIDDEN`; `admin users disable scout` → next call `UNAUTHORIZED` |
| UI | in Chromium against the AppBoundry host: operator-session sign-in, decision origin, "Presence not available here", promote dialog, promote, **Accept decision**, "Read Meetings again" → current |
| R restart | snapshot at stop == snapshot after restart (records, revisions, 32 history entries, actors) |
| R replacement | `admin export` (125 lines; 49 outbound records, all with grant `grant:collab-space→meetings:decisions`; the proposal's `outboundId` is one of them) → `admin restore` into an empty directory → new process and port: identical snapshot; old session 401 (sessions are never in a backup), re-issued session resolves to `ada`/`user` |
| B standalone | `not_configured`; native workspace and decision; preview → `source_not_configured`; A's session 401 and A's rids `NOT_FOUND` at B |
| B import | A's workspace (`collab-space.workspace/4`) imported with the same rids and provenance; its source check → `unavailable` / `NOT_CONFIGURED` |
| B ungranted | a binding without a grant → `not_granted`, never invoked |
| L | 0.1.1 on A's state serves the same data; 0.2.0 with a new required field → `SCHEMA_INCOMPATIBLE`, "nothing was changed"; 0.1.0 again serves the same data; deleting A's state leaves Meetings' decisions as they were |

Measured (A, loopback, one run): preview 336 ms, promote 144 ms, source check median 122 ms (8 runs, 112–132 ms).

Screenshots (Chromium 1440×1000 @2x), in `docs/evidence/artifact/screens/`:
- `a-workspaces.png`;
- `a-promoted-decision-origin.png`;
- `a-promote-dialog.png`;
- `a-promoted-and-accepted-via-ui.png`;
- `b-standalone-not-configured.png`.

## 3. Container replacement (`scripts/artifact-container-smoke.sh`)

```bash
docker build -f artifact/container/Dockerfile -t collab-space-appboundry .
scripts/artifact-container-smoke.sh
```

- **Image.** `node:26-slim` plus `npm install -g @appport/appboundry@1.16.0` plus the artifact.
- **Install.** bootstrap, user and session were created on a named volume.
- **Container 1.** Created a workspace, a note (revision 2) and an accepted decision (revision 2): 6 history entries.
- **Container 2.** Container 1 was removed and container 2 started on the same volume. It served the identical
  records, revisions and 6 history entries with the same session. A stale write was refused (409).
- **Evidence.** `docs/evidence/artifact-container/smoke.json`.

In this sandbox the base image was a local `node:26-slim` that only adds the proxy CA.

## 4. Regression and gates

| Command | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm test` (`feltkit test`) | 51/51 |
| `npm run test:e2e` (with `APPBOUNDRY_BIN`; Meetings at `../rkendel1/meetings`) | passed; 0 skipped: HTTP 7/7, package 1/1, cross-product 1/1, artifact 1/1, browser 5/5, multiplayer 6/6, continuity 1/1 |
| `npm run check:stack-ui` (FeltKit-host screens, `STACK_UI_CONFORMANCE` = stack-ui checkout `04311bd`) | passed |
| stack-ui conformance over the AppBoundry-host screens (`docs/evidence/artifact/html/*.html`) | passed |

The e2e run regenerated the earlier slices' evidence files under `docs/evidence/` (same scenarios, new ids and
timestamps).

## 4a. Fresh clone of the pushed branch (`ebed709`)

```bash
git clone --branch claude/slice-5-appboundry https://github.com/rkendel1/collab-space && cd collab-space
npm ci && npx tsc --noEmit && npm test                      # clean; 51/51
npm run build:artifact                                      # module.wasm sha256 ce96149c… (identical to the working checkout)
APPBOUNDRY_BIN=… MEETINGS_DIR=… npm run test:e2e            # passed
(cd packages/checklist && npm ci && npm run build:artifact)
APPBOUNDRY_BIN=… MEETINGS_DIR=… node --test tests/e2e/crossproduct.e2e.mjs   # 1/1
```

- **Symlinks.** They arrive as symlinks: git stores them as links.
- **Reproducible build.** The artifact build is reproducible: a fresh clone produced the same module hash.
- **First `npm run test:e2e` run.**
  - HTTP 7/7, package 1/1, artifact 1/1, browser 5/5, multiplayer 6/6, continuity 1/1.
  - The cross-product e2e was **skipped** (not passed): its documented prerequisite, the checklist package's
    artifact, had not been built.
  - After building it, the cross-product e2e passed 1/1 (19.7 s).

## 5. Found and fixed by running on the real host (not by compiling)

1. **`ctx.crypto.token(12)` was refused:** the host needs 16–256 bytes, which FeltKit's runtime does not enforce
   (P11). The idempotency key now uses 16 bytes.
2. **A pasted operator session never reached the host.** The browser client defaulted to cookie sessions, and
   AppBoundry has none (P9). The artifact's frontend is now built with `__COLLAB_SPACE_HOST__="appboundry"` and
   uses bearer sessions.
3. **The promote dialog failed.** FeltKit's `useAction` always requests an event stream, and the host refuses
   streamed actions (P10). `src/useCall.ts` calls actions once, on both hosts.
4. **Test expectations corrected to the real behaviour:**
   - Meetings answers `NOT_FOUND` for a meeting Collab Space is not in;
   - `decisions:supersede` returns `{superseded, …}`;
   - backups exclude sessions.

---

# Evidence (Slice 4: cross-product work promotion and application participation)

Every result below came from commands in this repository against real, separately running applications:
- Meetings (`rkendel1/meetings` at `b24ec4a`, unchanged, a read-only clone at `/home/user/rkendel1/meetings`);
- Collab Space;
- the checklist package on AppBoundry 1.16.0.

Nothing used a mocked AppPort, a test adapter or a shared database. `FELTDB_*` variables were unset throughout.

## 1. Fresh clone of the pushed branch

`claude/slice-4-cross-product` was cloned from GitHub into an empty directory at commit `e14a6dc`
(2026-12-10T04:54Z), on Node 26.15.0. The next commit changes only this file and the container evidence.

```
$ git clone --branch claude/slice-4-cross-product <github remote> clean && cd clean
$ npm ci                                 # exit 0
$ npm run typecheck                      # exit 0
$ npm test
ℹ tests 51
ℹ pass 51
ℹ fail 0
$ cd packages/checklist && npm ci && npm run build:artifact && cd ../..
$ sha256sum packages/checklist/checklist.app/manifest.json tests/fixtures/checklist-1.1.0.manifest.json
a8cb9328973f0b70101f29cbf4a7f874983852ed2361fe8a43bb4984bbdcbafd  checklist.app/manifest.json
a8cb9328973f0b70101f29cbf4a7f874983852ed2361fe8a43bb4984bbdcbafd  tests/fixtures/checklist-1.1.0.manifest.json
$ (cd packages/checklist && npm test)    # ℹ pass 3  ℹ fail 0
$ APPBOUNDRY_BIN=<appboundry 1.16.0 CLI> MEETINGS_DIR=<meetings checkout> \
  STACK_UI_CONFORMANCE=<stack-ui 04311bd>/packages/core/bin/conformance.mjs npm run test:e2e    # exit 0
▶ HTTP / deployment e2e                       ℹ tests 7  ℹ pass 7  ℹ fail 0
▶ package composition e2e                     ℹ tests 1  ℹ pass 1  ℹ fail 0
▶ cross-product e2e (environment-dependent)   ℹ tests 1  ℹ pass 1  ℹ fail 0  ℹ skipped 0
▶ browser e2e                                 ℹ tests 5  ℹ pass 5  ℹ fail 0
▶ multiplayer browser e2e                     ℹ tests 6  ℹ pass 6  ℹ fail 0
▶ continuity browser e2e                      ℹ tests 1  ℹ pass 1  ℹ fail 0
```

Without a Meetings checkout or the AppBoundry CLI, the cross-product step is reported as skipped with the
missing piece named. It is never reported as passed (checked with a wrong `MEETINGS_DIR` and a wrong
`APPBOUNDRY_BIN`).

## 2. Container, from the same clone

```
$ npx feltkit deploy --target container --yes
$ docker build --network host -t collab-space-s4 .feltkit/deploy
$ PORT=3100 IMAGE=collab-space-s4 VOLUME=collab-space-s4-smoke scripts/container-smoke.sh
ok: before restart
ok: after container restart
ok: after container replacement
== PASS (evidence: docs/evidence/container/smoke.json)
```

Each check now asserts export format `collab-space.workspace/4`. **Two transport accommodations** were needed in
this container, and neither changes the image's Dockerfile or the application:
- Docker Hub answered `429 Too Many Requests`, so `node:26-slim` came from `mirror.gcr.io/library/node:26-slim`
  (digest `sha256:d1bc497d…`).
- npm inside the build reaches the registry through this sandbox's TLS-inspecting proxy. The local base was
  therefore that image plus the sandbox CA, via `NODE_EXTRA_CA_CERTS`, tagged locally as `node:26-slim`.

The derived base, the image, the volume and the docker daemon started for this were removed afterwards.

## 3. The cross-product scenario (`tests/e2e/crossproduct.e2e.mjs`)

| Application | Runtime | Process and state |
|---|---|---|
| A: Meetings | FeltKit 0.5.3 (`feltkit dev`) | Own process, own temporary state |
| Collab Space | FeltKit 0.6.3, **production** (`feltkit start`) | Own process, own temporary state |
| B: checklist 1.1.0 | AppBoundry 1.16.0 (`appboundry run … --capabilities bindings.json`) | Own process, own state |

FeltKit production refuses a plain-HTTP or loopback integration endpoint (`… is not HTTPS`, `… is a loopback
address in production`). The test therefore puts a TLS front on the machine's non-loopback IPv4, with a CA
generated for the run and trusted only by the Collab Space process. The front forwards bytes unchanged and drops
the connection when Meetings is down.

Results of the recorded run (`evidence/crossproduct/journal.json`; walkthrough in CROSS-PRODUCT.md §6):

| Check | Result |
|---|---|
| Collab Space's principal before Meetings registers it | `FORBIDDEN` (Meetings: "not one of this organization's active agents") |
| Promotion | Proposed decision; origin `meetings@0.1.0`, `meetings.decision`, `decisions.list@1`, `readAs: collab-space` with Meetings' `dec_trace_…` id, evidence `meetings.pull_request` |
| "Decided" in Meetings | Still `proposed` in Collab Space |
| Promote again / forged id / viewer / unknown meeting | Same rid / `NOT_FOUND` / `FORBIDDEN` / `inaccessible` |
| Accept by viewer / agent with write / B over AppPort / no credentials | `FORBIDDEN` / `person_required` / `FORBIDDEN` / 401 |
| Two simultaneous accepts | One at revision 2, one `stale_revision`; a later reject at base 1 is `stale_revision` |
| Rejection | Rejected in Collab Space; B reads `rejected` and refuses; Meetings still `decided` |
| B on a proposal / on the accepted decision | Refused / item created, basis revision 2, `current`; consumer recorded as `agent:app:checklist`, `checklist@1.1.0` |
| Writes into other products | B reads Meetings: `FORBIDDEN`; B confirms in Meetings: `FORBIDDEN`; Collab Space confirms: "Only a person can confirm"; B updates the decision: `FORBIDDEN` |
| Source changed (Ada confirms in Meetings) | `changed`; Collab Space decision still accepted, revision 2 |
| Restart of all three | Decision, origin, item and consumer record kept; B re-read `current` |
| Meetings stopped / restarted | `unavailable` (`UND_ERR_SOCKET`) / `changed` |
| Collab Space disabled in Meetings / re-enabled | `inaccessible` (`FORBIDDEN`) / readable |
| Superseded | Consumer stale; B re-reads revision 3, `historical`; its item unchanged |
| B's grant revoked | B's re-read refused; last reading kept, marked `inaccessible` |
| History and export | Viewer reads trail (promoted, accepted, consumer recorded by `agent:app:checklist`, source checked, superseded); export `/4` with origin and 1 consumer |
| B's own ledger (`admin export`, `_appboundry_outbound`) | 30 calls: 28 succeeded and 2 failed (the refusals after revocation); every one with initiator `ada`, provider `collab-space`, grant `grant:checklist→collab-space:decisions` |
| Browser, same running system | Promoted a third decision through the dialog, with evidence; "Read Meetings again" gave `current`; superseded decision shows its consumer |
| stack-ui gate over those 3 screens | Passed (stack-ui `04311bd`) |

**Performance** (same run, one machine, loopback plus TLS front; indicative, not a load test):

| Operation | Time |
|---|---|
| Promote (3 reads of Meetings + write) | 70 ms |
| B adds an item with a basis (`decision.get` + insert + `decision.consumer.record`, through AppBoundry) | 60 ms |
| `promotion.checksource`, 10 runs | median 52 ms, max 67 ms |
| B `checkBasis`, 10 runs | median 43 ms, max 64 ms |
| B `checkBasis` first call after a restart of all three | 120 ms |

Screenshots (Chromium, 1440×1000 at 2×) are in `evidence/crossproduct/screens/`:
- `superseded-decision-with-consumer.png`
- `promote-dialog.png`
- `promoted-via-ui-source-current.png`

## 4. Unit level (`tests/crossproduct.test.ts`, 4 tests; no other product involved)

- **Reference contract:** identity, digest and every standing, including `retired`, which the real Meetings cannot
  produce.
- **Decisions:** only a person accepts, rejects or supersedes.
- **Consumers:** recorded per principal and resource, never beyond read access, stale after supersession.
- **Export `/4`:** round-trips an origin and a consumer. An origin that breaks the contract is refused on import.

## 5. stack-ui (branch `claude/collab-space-foundation-gaps`, `04311bd`, not released, no PR)

New: `collab.source.standing` and `collab.consumer.state` (D46).

| Check | Result |
|---|---|
| Unit | 147 tests: 145 pass, 2 skipped, 0 fail |
| Conformance | 30 pass |
| Build, boundary, types | Pass |
| `check:citations` | Not run: it needs checkouts of compute, flow_db and appport-services, which this container does not have |

## 6. Found and fixed during this slice

- **Work panel state (bug before this slice).** The panel's open state and tab were keyed by the address the
  workspace was reached by. Leaving a record opened by rid (for the slug) therefore closed the panel and lost the
  tab. Found by the cross-product browser stage. Fixed by keying the state by workspace rid and storing it
  synchronously; the existing 12 browser tests still pass.
- **Truncated refusal messages.** A refused source's message, which FeltKit truncates at 200 characters, picked up
  unrelated text. It is now cut cleanly and marked "…".

# Evidence (Slice 3: collaborative continuity, stack-ui, package composition)

Every result below came from commands in this repository. None used Boundry services, a remote FeltDB, EVE, a
model provider or a realtime service. The shell's `FELTDB_*` variables belong to an unrelated application:
every command below unset them, and `scripts/e2e.mjs` strips them itself.

## 1. Fresh clone of the pushed branch

The pushed branch was cloned from GitHub into an empty directory at commit `28e39f8`
(2026-12-10T03:13Z), on Node 26.15.0. The next commit changes only test names, comments, pronouns in prose
and this file.

```
$ git clone --branch claude/slice-3-continuity <github remote> clean && cd clean
$ npm ci
$ npm run typecheck                      # no output, exit 0
$ npm test
ℹ tests 47
ℹ pass 47
ℹ fail 0
$ npm run test:e2e                       # exit 0
▶ build
▶ HTTP / deployment e2e        ℹ tests 7  ℹ pass 7  ℹ fail 0
▶ package composition e2e      ℹ tests 1  ℹ pass 1  ℹ fail 0
▶ browser e2e                  ℹ tests 5  ℹ pass 5  ℹ fail 0
▶ multiplayer browser e2e      ℹ tests 6  ℹ pass 6  ℹ fail 0
▶ continuity browser e2e       ℹ tests 1  ℹ pass 1  ℹ fail 0
```

The package, from the same clone:

```
$ cd packages/checklist && npm ci && npm run build:artifact
$ sha256sum checklist.app/manifest.json ../../tests/fixtures/checklist-1.0.0.manifest.json
f7b001d532fcd113887296afebd59a31fbee48954f54ccbf8651d9dbbec5bc60  checklist.app/manifest.json
f7b001d532fcd113887296afebd59a31fbee48954f54ccbf8651d9dbbec5bc60  ../../tests/fixtures/checklist-1.0.0.manifest.json
$ npm test
ℹ pass 2
ℹ fail 0
```

The stack-ui gate, from the same clone, with a dev server on port 3200:

```
$ E2E_BASE_URL=http://localhost:3200 node scripts/stack-ui-conformance.mjs              # exit 2
stack-ui conformance: BLOCKED. The tool at …/node_modules/@stack-ui/core/bin/conformance.mjs (@stack-ui/core 0.11.0)
accepts only Boundry portfolio ids, and Collab Space is not one. …
$ E2E_BASE_URL=http://localhost:3200 STACK_UI_CONFORMANCE=../stack-ui/packages/core/bin/conformance.mjs \
    node scripts/stack-ui-conformance.mjs                                               # exit 0
Boundry design-foundation conformance: passed
```

That run used stack-ui at `938c3f8` on branch `claude/collab-space-foundation-gaps`, with
`stack-exceptions.json` empty.

## 2. Container, from the same clone

```
$ npx feltkit deploy --target container --yes
$ docker build --network host -t collab-space-clean .feltkit/deploy
$ PORT=3100 IMAGE=collab-space-clean VOLUME=collab-space-clean-smoke scripts/container-smoke.sh
ok: before restart
ok: after container restart
ok: after container replacement
== PASS (evidence: docs/evidence/container/smoke.json)
```

Each check reads:

- the note (revision 2);
- a stale write, which must get `409 stale_revision`;
- the continuity view: 1 accepted decision whose evidence is the note, and 1 open commitment;
- the package instance: artifact SHA-256 and configuration;
- the export format, `collab-space.workspace/3`.

## 3. Package on the real AppBoundry runtime (working checkout, not the clean clone)

`@appport/appboundry@1.16.0` was installed from npm into a scratch directory:

```
$ appboundry --version --json            # "version": "1.16.0", "artifact": { "format": "appboundry.app/1", … }
$ appboundry artifact verify packages/checklist/checklist.app
ok  …/checklist.app: manifest, module.wasm (sha256:…), program section and 0 frontend files verified
ok  program loaded in the guest: 4 functions match the manifest
$ APPBOUNDRY_BIN=<scratch>/node_modules/.bin/appboundry node --test tests/e2e/package.e2e.mjs
✔ a package is built as an independent artifact, runs on its own host, and is referenced by a workspace instance without the workspace owning it
ℹ pass 1
```

The journal is `docs/evidence/packages/composition-appboundry.json`:

- **Host:** "AppBoundry 1.16.0 (real runtime, production environment, HTTP)".
- **Binding:** the instance is bound to the runtime's `/appport` endpoint.
- **Export:** `containsPackageState: false`.
- **After removal:** the runtime still has both items once the workspace removed its instance.

Separately, an `AppPortClient` over HTTP called `checklist.instance.create` and `checklist.item.add` on the
same runtime, and both succeeded.

## 4. Measured, not assumed

- **The artifact digest depends on the dependency layout.** Built against Collab Space's `node_modules`
  through a symlink, the package's `module.wasm` was 966 bytes longer and the manifest digest differed. The
  bundle records module paths relative to the project. From its own install (`npm ci`), the build is
  byte-identical in place and in an empty directory (section 1).
- **Capabilities.** The live AppPort manifest of the dev server lists 78: 65 from Collab Space and 13
  `appport.*`.

## 5. Screenshots (Chromium 1440×900)

| File | What |
|---|---|
| [15-session-completed.png](evidence/screenshots/15-session-completed.png) | A completed session in the Work panel beside the canvas |
| [16-decision-accepted-with-evidence.png](evidence/screenshots/16-decision-accepted-with-evidence.png) | An accepted decision with its evidence reference and history |
| [17-my-work.png](evidence/screenshots/17-my-work.png) | My work: assigned commitments and changes since the checkpoint |
| [18-continuity-overview.png](evidence/screenshots/18-continuity-overview.png) | The continuity overview |
| [19-package-introduce.png](evidence/screenshots/19-package-introduce.png) | "Add a package": identity, digest, capabilities, owned state and the configuration contract read from the manifest |
| [20-package-instance-on-canvas.png](evidence/screenshots/20-package-instance-on-canvas.png) | The instance on the canvas: `checklist@1.0.0`, digest, configuration, "Not bound to a host" |

Screenshots 01–14 were regenerated with the stack-ui interface.

## 6. Test index (Slice 3)

**Unit tests** (`npm test`):

- `tests/continuity.test.ts`:
  - sessions; decisions; commitments; evidence (deleted or changed source); authorization;
  - concurrency; agent continuity; persistence and export.
- `tests/packages.test.ts`:
  - SHA-256 equals `node:crypto`; the manifest reader;
  - introduced with a canvas object; configuration, revision and binding;
  - the projection and removal; authorization; export and import.
- `tests/model.test.ts`: continuity transitions; participant colour tokens.

**HTTP and package e2e:**

- `tests/e2e/http.e2e.mjs`, "continuity over HTTP": an agent re-enters after a restart through REST, the
  function API, AppPort and MCP.
- `tests/e2e/package.e2e.mjs`: the package is built in isolation, run on its own host, then introduced,
  bound and removed. It also reads through REST.

**Browser e2e:**

- `tests/e2e/continuity.e2e.mjs`: a workshop's session, decision with evidence and commitment, picked up
  later by people and an agent.
- `tests/e2e/browser.e2e.mjs`, "a package is introduced through the canvas": the dialog refuses a
  non-artifact; a required field blocks submission; the object holds only the instance id; reload.

**stack-ui** (`rkendel1/stack-ui`, branch `claude/collab-space-foundation-gaps`). `pnpm test` there:

| Stage | Result |
|---|---|
| Build, boundary, types | pass |
| Unit | 142 pass |
| Conformance | 30 pass |
| Browser | 201 of 202 pass |

The one browser failure, "bare-element styles cannot reshape the shared header and footer", also fails on
stack-ui `main` in this container: Chromium here reports `flow-start` where the test expects `flex-start`.

# Evidence (Slice 2: multiplayer collaboration, presence and conflict safety)

Every result below came from commands in this repository, with no Boundry services, no remote FeltDB, no
EVE, no model provider and no realtime service. The `FELTDB_*` variables in the shell belong to an unrelated
application; every command unset them, and `scripts/e2e.mjs` strips them itself.

## 1. Clean-checkout reproduction

The branch was cloned fresh into an empty directory at commit `09b3748` (2026-12-10T01:11Z), on Node 26.15.0.
The next commit changes only a test's name, the container smoke script (more checks, rerun below) and this
evidence.

```
$ git clone --branch claude/slice-2-collaboration <repo> clean && cd clean
$ npm ci
added 183 packages, and audited 184 packages in 4s
$ npm run typecheck                       # ok
$ npm test
ℹ tests 30
ℹ pass 30
ℹ fail 0
$ E2E_BASE_URL=http://localhost:3300 npm run test:e2e      # exit 0
▶ build
✓ Backend   .feltkit/build/functions.mjs  (41 functions, 34 capabilities, verified by loading the bundle)
✓ Schema    10 collection(s) compile to a FeltDB state contract  (sha256:71e425cb7898…)
▶ HTTP / deployment e2e
✔ an independent agent discovers, requests access to, reads and writes a workspace from its URL alone
✔ state survives a server restart; a former slug redirects to the canonical address
✔ a domain change keeps every identity; the former origin redirects to the new one
✔ a second, independent deployment restores the workspace with the same identity (no shared services)
✔ agents follow the same revision rules over REST (If-Match/ETag, stale CONFLICT with the current object), appear in presence, and are stopped by revocation; history and revisions survive a restart
✔ invitations over HTTP: the token is shown once, accepted once, never listed; cursor sends store no workspace or presence data (measured on the journal); heartbeats renew a lease record
ℹ pass 6  ℹ fail 0
▶ browser e2e                              (Slice 1 suite, updated for the new Share panel)
ℹ pass 4  ℹ fail 0
▶ multiplayer browser e2e                  (two independently signed-in sessions: Ada and Lin)
✔ invitation link: Lin accepts once; presence shows both people; the link cannot be reused or used after revocation
✔ live cursors follow each viewer's own zoom and pan; selection and editing show who is doing what
✔ simultaneous text edits: the second save is refused, the draft is kept, and the user merges or keeps their version
✔ simultaneous moves: a stale move is held, not lost; unrelated fields (move vs. text) do not conflict
✔ deleted while editing: the text is kept and can be put back; revoking Lin ends Lin's access and presence
✔ a dropped connection: the tab shows it is reconnecting, rejoins on its own, and keeps an unsaved edit
ℹ pass 6  ℹ fail 0
✓ end-to-end acceptance passed
```
Stability: the multiplayer browser suite was run three more times against a fresh dev server and passed 6/6
each time.

## 2. Container (after the restart: revisions and the stale-write check)

```
$ npx feltkit deploy --target container --yes && docker build --network host --build-arg HTTPS_PROXY=… -t collab-space .feltkit/deploy
$ npm run test:container
ok: before restart                # the object is at revision 2, x 30; a write based on revision 1 → 409 stale_revision
ok: after container restart       # same checks
ok: after container replacement   # same checks, new container on the same volume
== PASS
```

## 3. Measured, not assumed

| Question | Result | Where |
|---|---|---|
| Does FeltDB already refuse truly concurrent writes to one record? | Yes: 6 simultaneous writers, exactly 1 commit, and the others get `CONFLICT` with nothing written | concurrency test 4 |
| What does a cursor send write to FeltDB? | 200 sends wrote 200 `_feltkit_activity` entries (metadata) and nothing else: no app collection, presence, audit or outbox record | [multiplayer-invitations-and-write-cost.json](evidence/http/multiplayer-invitations-and-write-cost.json) |
| What does a heartbeat write? | 10 heartbeats wrote 50 `presence`, 10 `_feltkit_audit`, 10 `_feltkit_collections` and 10 `_feltkit_activity` records | same file |
| Does `activity: { record: "errors" }` stop the cursor entries? | No: FeltKit 0.6.3 does not read the option (`runtime.js` fixes the mode by environment) | ADR 010 |
| Are cursors placed correctly at a different zoom and pan? | Yes, within 4 px at 144% (viewer) vs 100% (sender) | browser test "live cursors" |

## 4. Recorded HTTP exchanges (Slice 2)

| File | Shows |
|---|---|
| [http/multiplayer-agent-revisions.json](evidence/http/multiplayer-agent-revisions.json) | an agent's note (rev 1); its stale text change with `If-Match: "1"` → 409 `stale_revision` with the current object and who changed it; its move based on rev 1 → 200 (rev 3, a different field group); the agent in presence beside the owner; object history with revisions and human/agent actors; the revoked agent's write → 403 |
| [http/multiplayer-invitations-and-write-cost.json](evidence/http/multiplayer-invitations-and-write-cost.json) | an invitation created, accepted (201), refused when reused (`already_used`); the journal measurement above |

## 5. Screenshots (two browser sessions, Chromium 1280×800)

| | |
|---|---|
| [10-participants-and-invitations.png](evidence/screenshots/10-participants-and-invitations.png) | the owner's view after Lin accepted an invitation: two avatars and "2 here", Lin listed "by invitation" with a role selector and Revoke |
| [11-cursor-and-editing-indicator.png](evidence/screenshots/11-cursor-and-editing-indicator.png) | Ada at 144% zoom sees Lin's cursor on the note's corner and "Lin Chen is editing" in Lin's colour |
| [12-conflict-dialog-mergeable.png](evidence/screenshots/12-conflict-dialog-mergeable.png) | Ada's save after Lin's: Ada's version, the saved version, and both combined (the edits did not overlap) |
| [13-conflict-dialog-overlap.png](evidence/screenshots/13-conflict-dialog-overlap.png) | overlapping edits: no combination offered; use saved / keep mine / reconcile manually |
| [14-move-conflict.png](evidence/screenshots/14-move-conflict.png) | Lin moved the note while Ada was dragging it: Ada's draft is still where Ada dropped it, with "Apply my change" or "Keep theirs" |

## 6. Test index (Slice 2)

- **Concurrency** (`tests/concurrency.test.ts`):
  1. stale refused with the current object
  2. three-way merge, then stale again
  3. field groups
  4. simultaneous writers, one commit
  5. different objects do not conflict
  6. deletes and deleted details
  7. agents
- **Collaboration** (`tests/collaboration.test.ts`):
  1. presence: typed, duplicate tabs, no secrets
  2. heartbeat, expiry, rejoin (manual clock)
  3. revocation ends presence
  4. cursors change no workspace data
  5. invitation happy path
  6. expired, revoked, wrong identity, concurrent accept
  7. no downgrade, inviter lost access, people only, role change
  8. grant expiry at call time
- **Model**: 5 `decideUpdate`, 6 `merge3` / `mergeContent`.
- **HTTP**: 5 agent revisions, presence, revocation and restart; 6 invitations and write cost.
- **Browser, two sessions** (`tests/e2e/collab.e2e.mjs`):
  1. invitations and presence
  2. cursors and indicators
  3. text conflicts
  4. move conflicts and field independence
  5. deleted while editing and revocation
  6. reconnect

---

# Evidence (Slice 1, kept below Slice 2)

Everything below was produced by commands in this repository, without Boundry services, a remote FeltDB, or an
AI provider. The shell this ran in had `FELTDB_*` variables for an unrelated application. Every command unset
them, and `scripts/e2e.mjs` strips them itself.

## 1. Clean-checkout reproduction

A fresh `git clone` of the branch into an empty directory, Node 26.15.0:

```
$ git clone <repo> clean && cd clean    # commit 99fccfe, 2026-12-10T00:28:37Z
$ node --version
v26.15.0
$ npm ci
added 183 packages in 4s
$ npm run typecheck
typecheck ok
$ npm test
ℹ tests 13
ℹ pass 13
ℹ fail 0
$ E2E_BASE_URL=http://localhost:3300 npm run test:e2e
exit 0
▶ build
✓ Backend   .feltkit/build/functions.mjs  (28 functions, 23 capabilities, verified by loading the bundle)
✓ Schema    8 collection(s) compile to a FeltDB state contract  (sha256:901b7beb140c…; installed at start, or `feltkit migrate`)
✓ Frontend  dist/client  (scanned: no server-only values)
✓ Component discovery  .feltkit/build/components/discovery.mjs  (/.well-known/collab-space, /w/, /v1/; required; sha256:40fe39b03ab4…)
▶ HTTP / deployment e2e
✔ an independent agent discovers, requests access to, reads and writes a workspace from its URL alone (1360.074338ms)
✔ state survives a server restart; a former slug redirects to the canonical address (1599.691605ms)
✔ a domain change keeps every identity; the former origin redirects to the new one (1284.694279ms)
✔ a second, independent deployment restores the workspace with the same identity (no shared services) (1633.629889ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
• starting a development server on port 3300
▶ browser e2e
✔ create a workspace, add/edit/move/resize/delete objects, and restore exactly after refresh (3316.710641ms)
✔ share the URL: a second browser session requests access, is approved, collaborates live, and is revoked (1991.154231ms)
✔ an object address opens the workspace focused on that object (687.443135ms)
✔ zoom and pan change only the view; signing out and back in restores the same workspace (1358.175458ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
✓ end-to-end acceptance passed
```
"Not portable to --target appboundry (1)" is printed by the build too; see ADR 006.
`grep -i boundry` over `feltkit/ components/ shared/ src/ package.json` finds 4 lines, all comments.
`package.json` depends only on `@feltdb/feltkit`, `react` and `react-dom`.

## 2. Container deployment

```
$ npx feltkit deploy --target container --yes
✓ Built and verified: the production build booted against a temporary state directory and answered health and capability checks.
$ docker build --network host --build-arg HTTPS_PROXY=$https_proxy -t collab-space .feltkit/deploy
$ npm run test:container
== start collab-space on fresh volume collab-space-smoke
== sign up, create a workspace, place an object
ok: before restart
== docker restart
ok: after container restart
== remove the container, start a new one on the same volume
ok: after container replacement
== PASS (evidence: docs/evidence/container/smoke.json)
```
The generated Dockerfile and compose file contain no Boundry reference, and the container sees no `FELTDB_*`
variable (the smoke script checks).

## 3. Recorded HTTP exchanges

| File | Shows |
|---|---|
| [http/agent-discovery.json](evidence/http/agent-discovery.json) | an agent with only a URL: discovery document → 401 access_required → 403 without grant → access request 201 → descriptor with level write → canvases, objects → object created as `agent:scout` → anonymous read once public |
| [http/domain-change.json](evidence/http/domain-change.json) | the same urn and rid on the new origin; 308 from the former origin |
| [http/export-sample.json](evidence/http/export-sample.json) | a `collab-space.workspace/1` export, as restored by a second deployment |
| [container/smoke.json](evidence/container/smoke.json) | the object read back before restart, after restart, after replacement |
| [authorization/recent-denials.json](evidence/authorization/recent-denials.json) | refusals as FeltKit's activity log records them: principal, function, code, request id |

## 4. Screenshots (browser tests, Chromium 1280×800)

| | |
|---|---|
| [01-canvas-after-refresh.png](evidence/screenshots/01-canvas-after-refresh.png) | after a reload: the edited note and a link, at their saved positions (only part of the canvas is in view) |
| [02-share-panel.png](evidence/screenshots/02-share-panel.png) | the owner's Share panel: canonical URL, permalink, agent URL, URN, visibility, slug, grant form |
| [03-access-requested.png](evidence/screenshots/03-access-requested.png) | a second session (Lin) on the URL with no access, after requesting it |
| [04-live-collaboration.png](evidence/screenshots/04-live-collaboration.png) | the owner's session showing Lin's note, which arrived live after approval; Lin is listed as editor and can be revoked |

## 5. Test index

The numbers are the ones used in [STATUS.md](STATUS.md).

- **Domain** (`tests/domain.test.ts`, real FeltDB via `createTestApp`): 1 create, 2 objects and history,
  3 canvases, 4 private by default, 5 public read-only, 6 request → approve → write → revoke, 7 former slugs,
  8 restart, 9 export → import.
- **Model** (`tests/model.test.ts`): access levels incl. expired and revoked grants, paths, content, slugs.
- **HTTP** (`tests/e2e/http.e2e.mjs`, `feltkit start` processes): 1 agent discovery, 2 restart and slug redirect,
  3 domain change, 4 second deployment.
- **Browser** (`tests/e2e/browser.e2e.mjs`): 1 objects and refresh, 2 share, request, approve, live, revoke,
  3 object address, 4 zoom, pan, sign-out.

## 6. Environment notes

- Node 26 was installed at `/opt/node26` for this work; the base image had Node 22.
- The Docker daemon was started by hand (`dockerd`) for the container proof.
- Inside this sandbox, `docker build` needed the HTTPS proxy as a build argument. That comes from the sandbox,
  not the image.
