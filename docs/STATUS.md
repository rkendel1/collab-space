# Slice 10 status: application-scoped authority, refusal evidence, installation identity

Verified on 2026-12-10, Node 26.15.0, against:
- AuthBoundry `claude/slice-10-session-tenant` (`a8cd91c`, from `c009db7`);
- AppBoundry `claude/slice-10-application-scope` (`6b27211`, from `8817d41`), CLI 1.16.0, built from source and packed;
- FeltKit `claude/slice-10-application-scope` (`b54d7d4`, from `2246f58`). Only the parity tests changed; the 0.6.3 packs
  from Slice 9 were used;
- AppPort as published: `client` 1.3.0, `transport-http` 1.2.0, `protocol` 1.9.0.

The decisions are recorded in SLICE-10-INSPECTION.md. The report, classification and risk register are in
SLICE-10-APPLICATION-SCOPE.md. Deployment order is in MIGRATION-SLICE-10.md and AppBoundry `docs/migration-slice-10.md`.

**Nothing was merged, released, published or deployed. No version was bumped, and no PR was opened.**

| Repository | Branch | Commits |
|---|---|---|
| AuthBoundry | `claude/slice-10-session-tenant` | `a8cd91c` session-proven decisions and tenant alignment, with tests and `docs/ENFORCEMENT.md` |
| AppBoundry | `claude/slice-10-application-scope` | `45515b6` single-application host refusal evidence and installation-copy tests; `b9c576d` per-application bindings and principal-session proof, tests migrated; `e760f61` + `6b27211` migration and architecture docs |
| FeltKit | `claude/slice-10-application-scope` | `b54d7d4` refusal-evidence parity test and classification (no runtime change) |
| Collab Space | `claude/slice-10-application-scope` | `40c8e9b` inspection, `940ca3a` decisions, report and migration, then evidence and this status |
| AppPort, FeltDB | none | no change |

| Item | State |
|---|---|
| S9-1: per-application trusted-network bindings, legacy variables refuse startup, scopes only narrow | implemented, verified |
| S9-2: AuthBoundry refuses a foreign-tenant session before any decision; AppBoundry requires the proof | implemented, verified (real AuthBoundry). `apt_` stays tenant-scoped, not application-bound |
| S9-3: refusal evidence in both AppBoundry hosts; `unrecorded` on persistence failure | implemented, verified; flood risk registered (R10-1) |
| S9-6: installation identity outside the copyable store | **blocked** for a raw local copy (needs an out-of-store secret); restart and backup restore verified |

## Verification

| Check | Result |
|---|---|
| AuthBoundry `cargo test --workspace` | 593 passed, 0 failed (`agent_credentials` 40/40, 7 new) |
| AppBoundry focused Slice 10 files (real AuthBoundry) | 5 files, 49/49 |
| AppBoundry full vitest (real AuthBoundry) | the Slice 9 baseline: the same 10 failed files and 17 failed tests (environment and restart tests), 2009 passed. The one new failure (PR58) was a test that still relied on the host-wide scope header. It was migrated and passes |
| AppBoundry typecheck, build, API snapshot | exit 0, exit 0, "API snapshot matches". No linter is configured in the repository |
| FeltKit parity: the new refusal-evidence test, real FeltKit server and AppBoundry host | 1/1 |
| FeltKit parity, all five tests (real FeltKit server, AppBoundry host from source) | 5/5 |
| Collab Space e2e on the Slice 10 AppBoundry pack | 23/23 on two consecutive runs. An earlier run under load (a concurrent cargo build, load average about 5 on 4 cores) failed 1: the multiplayer "simultaneous moves" timing test on the FeltKit dev server, which Slice 10 did not change. Recorded in `docs/evidence/slice-10/collab-space-e2e-results.txt` |
| Clean clones of the pushed branches | AuthBoundry `a8cd91c`: `npm ci`, `cargo test --workspace` 593/0. AppBoundry `6b27211`: install, build, typecheck, API check, 7 Slice 10 files 59/59 (real AuthBoundry). FeltKit `53e3709`: `npm ci`, build, typecheck, refusal-evidence parity 1/1 against the cloned AppBoundry. Collab Space `899b289`: `npm ci`, `tsc`, `npm test` 52/52, build, artifact build. Every step exits 0 |
| Slice 9 S9-1 reproduction on the Slice 10 code | fails at its first step: the host-wide token now refuses startup (`docs/evidence/slice-10/s9-1-reproduction.txt`) |
| Credential scan (diffs, logs, evidence) | 0 token-shaped values, 0 local paths in the committed logs |

# Slice 9 status: credential audience and endpoint authorization

Verified on 2026-12-10, Node 26.15.0, against:
- FeltKit `claude/slice-9-credential-audience` (`2246f58`), packed as `@feltdb/feltkit` / `create-feltkit` 0.6.3;
- AppBoundry `claude/slice-9-credential-audience` (`8817d41`), CLI 1.16.0, built from source and packed;
- AuthBoundry `c009db7`;
- AppPort as published: `client` 1.3.0, `transport-http` 1.2.0, `protocol` 1.9.0.

Design: ADR 023. Inspection: SLICE-9-INSPECTION.md. Matrix, results and risks: SLICE-9-CREDENTIAL-AUDIENCE.md.
Migration: MIGRATION-SLICE-9.md. Nothing was merged, released, published or deployed, no version was bumped, and no PR
was opened.

| Repository | Branch | Commits |
|---|---|---|
| FeltKit | `claude/slice-9-credential-audience` | `570222e` audience in the runtime and surfaces, `56ed65a` tests, `758e0a3` parity, `6682cc4` SECURITY.md, `ca31bde` + `0a0f83d` migration, `2246f58` parity classification |
| AppBoundry | `claude/slice-9-credential-audience` | `7fd1518` sign-out audience, `258b9bd` sessions contract, `e088dbb` portal signing keys, `8817d41` docs + migration |
| Collab Space | `claude/slice-9-credential-audience` | `3cb6880` inspection, `9d8de36` ADR 023 + matrix + migration, `b2267c9` results, `fd8b241` evidence, and this status commit |
| AppPort, AuthBoundry, FeltDB | none | no change |

## Acceptance criteria

| # | Criterion | State | Evidence |
|---|---|---|---|
| 1 | Every credential kind has an explicit audience | met | `SESSION_AUDIENCES` (FeltKit); per-surface kind allow-lists plus `APPLICATION_SESSION_KINDS` (AppBoundry); purpose keys (cloud portal). An unknown kind is refused, and FeltKit refuses to issue it |
| 2 | Every relevant endpoint has an explicit policy | met | SLICE-9-CREDENTIAL-AUDIENCE.md §2 |
| 3 | Operator bearers cannot silently become application principals | met | FeltKit `credential-audience.test.ts` (failed on the old code); parity: 401 on both runtimes on `/api`, `/appport`, `/mcp`, `/api/session` and the cookie exchange |
| 4 | Legitimate operator workflows continue through explicit authorization | met | `functions/call` and operator-issued sessions, with evidence naming the operator. Traced earlier: 236 of 236 operator and console resolutions in 42 test files were on their own surface. The full suites show no new failure |
| 5 | AppBoundry enforces its matrix | met | sign-out, purpose keys and the sessions contract fixed; the other cells were already enforced (inspection §3) and are asserted by `credential-audience.test.ts` and parity |
| 6 | Browser credentials cannot authenticate as machine or operator credentials | met | parity: as a bearer, 401; as a cookie on `/appport`/`/mcp`, the answer equals the anonymous one. An operator or console browser session is refused as the application cookie |
| 7 | Machine credentials cannot authenticate as browser sessions | met | Slice 7/8 web@1 parity (a bearer planted in the cookie gets 401), still green |
| 8 | Delegation is explicit, scoped, attributable and revocable | met (composition) | `credential-delegation.test.ts`, real local AuthBoundry. The missing contract for operator impersonation is documented (ADR 023), not built |
| 9 | Cross-tenant and cross-installation attempts fail closed | met (existing tests) | `tenancy.test.ts`, `tenancy-parity.test.ts` (both runtimes); per-installation state (Slice 5). Audience is checked before tenant membership |
| 10 | Evidence identifies kind, principal and decision without secrets | met for FeltKit; gap in AppBoundry | `credential.refused` asserted, token absent. AppBoundry records no per-refusal entry on application paths (S9-3) |
| 11 | Real-host conformance and parity pass | met | parity 4/4 against the real FeltKit server and AppBoundry host. Collab Space e2e on the Slice 9 builds: 23/23, twice |
| 12 | A clean clone installs, typechecks, tests and builds | met | fresh clones of the pushed branches (Collab Space `fd8b241`, FeltKit `2246f58`, AppBoundry `8817d41`): every install, typecheck, build and test step exits 0 (details in EVIDENCE.md, "Slice 9") |

## Implemented and tested

- **FeltKit audiences.**
  - Each kind maps to one audience; resolution takes the expected audience and the application id.
  - Refusal: 401 plus `credential.refused`.
  - Sign-out refuses another audience's live session.
  - The development admin API issues only application kinds.
- **FeltKit explicit operator paths.** `functions/call` and operator-issued sessions, with their evidence.
- **Delegation composition.** Shown end to end with the real local AuthBoundry: missing, wrong-capability,
  wrong-person and revoked delegations are refused, and an operator naming a person is refused.
- **AppBoundry.**
  - Application sign-out ends only application sessions.
  - Cloud-portal signing uses a separate key per purpose.
  - The managed sessions contract declares `parent` and `tenantId`.
- **Cross-runtime credential-audience parity.** A new test; differences are classified in FeltKit
  `docs/CAPABILITIES-PARITY.md`.

## Implemented but not fully verified

- The effect of the portal key change on live portal users (one forced sign-in) is reasoned from the code and the
  unit tests, not observed against a deployed portal.
- The FeltKit Studio dashboard UI was not driven in a browser this slice. Its API paths are covered by the unit and
  production-ops suites.

## Blocked by a missing upstream contract

- **Operator acting as a person without that person's delegation.** No AuthBoundry, FeltKit or AppPort contract
  exists (ADR 023), so it is not offered.
- **E3** (Slice 8). Unchanged.

## Remaining credential and authorization risks

Slice 8's R2–R5 and E1–E3 are **unchanged** by this slice. S9-1 to S9-6 are new and are listed with their owners in
SLICE-9-CREDENTIAL-AUDIENCE.md §5:
- the `APPPORT_MCP_TOKEN` trusted-network mode;
- global `apt_` validation;
- no AppBoundry refusal evidence;
- the impersonation contract;
- refused legacy unknown kinds;
- AppBoundry installation isolation by state database only.

An unexplained Collab Space e2e failure on the **Slice 8** builds ("simultaneous moves", a test neither build
reaches) is recorded in SLICE-9-CREDENTIAL-AUDIENCE.md §3. It does not occur on the Slice 9 builds.

The operator-bearer overreach (R1) is closed, and no endpoint in the matrix accepts a credential outside its
audience. The wider credential boundary is **still not complete**: R2–R5, E1–E3 and S9-1 stand.


# Slice 8 status: the credential boundary

Verified on 2026-12-10, Node 26.15.0, against:
- FeltKit `claude/slice-8-credential-boundary` (`c6d8a31`), packed as `@feltdb/feltkit` / `create-feltkit` 0.6.3;
- AppBoundry `claude/slice-8-credential-boundary` (`524b77d`), CLI 1.16.0, built from source and packed;
- AuthBoundry `c009db7` (the real service, for the AppBoundry CLI authority tests);
- AppPort as published: `client` 1.3.0, `transport-http` 1.2.0, `protocol` 1.9.0.

Design: ADR 022. Inspection: SLICE-8-INSPECTION.md. Inventory: SLICE-8-CREDENTIAL-BOUNDARY.md. Operators:
MIGRATION-SLICE-8.md. Commands and results: EVIDENCE.md, "Slice 8". Nothing was merged, released, published or
deployed, no version was bumped, and no PR was opened.

| Repository | Branch | Commits |
|---|---|---|
| FeltKit | `claude/slice-8-credential-boundary` | `5788182` AuthBoundry transport, `12d6c30` Studio browser session, `d91a3d4` services console browser session, `bb3731e` docs, `c6d8a31` parity |
| AppBoundry | `claude/slice-8-credential-boundary` | `acb27c9` host authority + admin channel, `0e2b2ae` CLI/MCP authority, `524b77d` docs + migration |
| Collab Space | `claude/slice-8-credential-boundary` | `0478702` inspection, `33ca799` inventory + ADR 022 + migration, and the evidence/status commit on top |
| AppPort, AuthBoundry | none | no change needed |

## Acceptance criteria

| # | Criterion | State | Evidence |
|---|---|---|---|
| 1 | No authority-check credential over production HTTP | met | FeltKit `platform-authboundry.test.ts`; AppBoundry host and CLI `authority-transport.test.ts`; parity authority case. In every case the refusal happens before a socket opens, and 0 bytes reach the recorder |
| 2 | A redirect cannot disclose authority credentials | met | 301/302/303/307/308 tested in both runtimes, the CLI (3 calls each) and the admin channel. 0 bytes reach the target. Before the fix: a recorder on another origin received the check and agent credentials (inspection A1) |
| 3 | FeltKit operator console and dashboard use distinct browser sessions | met | `production-online-admin.test.ts` (3 new tests), `console.test.ts`. G-18 signs in to Studio in Chromium |
| 4 | A browser session cannot act as a machine/operator bearer | met | the `fkb_` cookie value gets 401 as a bearer on Studio, `/api`, `/appport` and `/mcp`, and cannot be exchanged again |
| 5 | A browser session cannot outlive, or survive revocation of, its parent | met | parent sign-out and revoke-by-ref end it on the next request and clear the cookie. Its expiry equals the parent's. Account disablement is N/A for operators (grant principals); for applications it is Slice 7 `session-cookies.test.ts` |
| 6 | Sign-out does not falsely claim the parent was revoked | met | cookie sign-out answers `ended: "browser-session"` and the parent bearer still works; bearer sign-out answers `ended: "operator-session"` |
| 7 | CSRF and Origin checks remain effective | met | missing or wrong CSRF, a foreign Origin, a wrong environment and a cross-site sign-in are refused. Another installation does not recognize the cookie |
| 8 | The credential-flow inventory covers all surfaces | met, with stated scope | SLICE-8-CREDENTIAL-BOUNDARY.md: FeltKit, AppBoundry, Collab Space, and the paths examined without change |
| 9 | No credentials in evidence, logs, fixtures, artifacts | met | scan below. Fixture values are made-up test strings |
| 10 | Slice 7 transport and parity tests stay green | met | parity 3/3; Slice 7 transport and session suites inside the full unit runs |
| 11 | Real-host regression and clean clone pass | met | Collab Space e2e on the Slice 7 builds and on the Slice 8 builds: both exit 0. Clean clone: all steps exit 0 |
| 12 | Remaining exceptions documented with owner and blocking contract | met | E1–E3 and R1–R5 in SLICE-8-CREDENTIAL-BOUNDARY.md |

## Implemented and tested

- **FeltKit AuthBoundry client.**
  - Production uses `https:` only.
  - In development, `http:` is allowed only to a loopback IP literal with `insecureLoopback` or
    `FELTKIT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`.
  - Redirects are refused.
  - Tests: 4 new, which fail on the old code except mismatch/timeout, which already failed closed.
- **AppBoundry host authority, CLI/MCP authority and admin channel.** The same rule, with
  `"insecureLoopback": true` and `APPPORT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`. 16 new tests, 10 of which fail on the
  old code. They cover the real AuthBoundry over HTTPS, a certificate mismatch, a timeout and an unreachable
  authority.
- **FeltKit Studio.**
  - The cookie is an `fkb_` operator browser session; the CLI gets its bearer only when it asks for one explicitly.
  - `POST /operator/cookie` exchanges an operator bearer for a browser session.
  - Signing out through the cookie ends only the browser session.
  - Tests: 6 of 7 fail on the old code.
- **FeltKit services console.** The cookie is an `fkb_` browser session. The new test fails on the old code.
- **Runtime parity of authority transport.** Field by field; the differences are classified in FeltKit
  `docs/CAPABILITIES-PARITY.md`.

## Implemented but not fully verified

- The services console cookie has no `Secure` flag, because the console is served over plain-HTTP loopback in
  development. That is by design, and no browser test covers it.
- `POST /operator/cookie` (CLI bearer → Studio cookie) is tested over HTTP only; no UI uses it yet.

## Blocked by a missing upstream contract

- **E3.** The AppBoundry platform host's `appboundry_session` cookie is the identity provider's own credential. It
  needs a browser-bound credential from `identity.session.create@1` / `identity.session.current@1`.

## Remaining security risks (owner)

- **R1 (FeltKit).** An operator bearer is also an application principal on `/api`, `/appport` and `/mcp`. Fixing it
  needs session audiences.
- **R2 (FeltDB and the runtimes).** `FELTDB_TOKEN` is accepted over `http:` in production.
- **R3 (FeltKit).** The guest link token travels in the URL query string.
- **R4 (AppBoundry cloud portal).** Its stateless session cannot be revoked before it expires.
- **R5 (AppBoundry).** The model endpoint accepts `http:` to loopback by name.
- **E1 / E2 (FeltKit).** Development Studio `fka_` and the platform review `fks_` are kept in sessionStorage.

These are the remaining exceptions. Every browser-facing and authority-facing path the inspection found is either
fixed or listed above, but the credential boundary is **not complete** while E3 and R1–R5 stand.

# Slice 7 status: capability transport and browser session trust

Verified on 2026-12-10 against:
- FeltKit from the Slice 7 branch (packed 0.6.3 with `ctx.capabilities`, the transport policy and web@1 browser
  sessions);
- AppBoundry from the Slice 7 branch (CLI 1.16.0), built from source and, for run 2, packed and installed;
- AppPort as published: `client` 1.2.0 / `transport-http` 1.1.11 / `protocol` 1.8.0 (what both lockfiles pin) and
  `client` 1.3.0 / `transport-http` 1.2.0 / `protocol` 1.9.0 (the latest releases, which carry the Slice 6 AppPort
  work). No AppPort change was needed: `transport-http` refuses redirects in both versions;
- real Meetings (`meetings@0.1.0`, FeltKit 0.5.3, `feltkit dev`, its own state) behind a TLS front.

Design: ADR 021. Inspection: SLICE-7-INSPECTION.md. Operators: MIGRATION-SLICE-7.md. Commands and results:
EVIDENCE.md, "Slice 7". Nothing was merged, released, published or deployed. No upstream version was bumped. No PR.

| Repository | Branch | Commits |
|---|---|---|
| FeltKit | `claude/slice-7-transport-session-trust` | `21b950d` transport, `e7a3d8c` browser sessions, `06392cb` cookie cleared on refusal + `expiresAt`, `ab692e1` parity suite, `992c9df` parity doc + evidence, `b4d9d7d` docs |
| AppBoundry | `claude/slice-7-transport-session-trust` | `fb764a2` transport, `505e65b` browser sessions, `862d958` docs, `897d638` test fix |
| Collab Space | `claude/slice-7-transport-session-trust` | `cfe7750` inspection, `29d478f` e2e over HTTPS + ADR 021 + migration, and the evidence/status commit on top |
| AppPort, AuthBoundry | none | no change (AppPort already refuses redirects; receipt signing is blocked, below) |

## Implemented and tested

| Requirement | Evidence |
|---|---|
| One production transport policy in both runtimes: `https:` only; plain HTTP refused `INSECURE_TRANSPORT` before any ledger record, client or socket; listed `reachable: false` without a manifest read | FeltKit `test/capabilities-transport.test.ts` (7) and AppBoundry `test/capabilities-transport.test.ts` (7), both against a real HTTPS front and raw-socket recorders; failing on the Slice 6 code (5 of 7 on AppBoundry, the FeltKit reproduction below); FeltKit parity `plain` |
| The development exception is explicit and narrow: `http:` only to a loopback IP literal (not `localhost`) with `insecureLoopback: true` on that binding; the flag is a parse error anywhere else and has no effect in production | same unit tests ("parse narrowness", "production ignores the opt-in"); parity `loopbackflag` |
| Rejected requests transmit nothing: 0 bytes at a refused plain-HTTP endpoint, with and without the opt-in | recorders in both unit suites and in the parity suite (`received.length === 0` on both runtimes) |
| Before (reproduced): Slice 6 FeltKit sent `Authorization` in clear to a plain-HTTP provider | `SLICE-7-INSPECTION.md` §1 (dummy credential) |
| Redirects never forward credentials: HTTPS→HTTP and HTTPS→other host are `failed REDIRECT_REFUSED` on the manifest read (distinct code), `unknown MALFORMED_RESPONSE` on the call; 0 bytes at the destination | unit suites (both runtimes); parity `redirectplain`, `redirecthost` |
| Identity verification stays mandatory and in the call path: a mismatch over HTTPS is still `PROVIDER_MISMATCH`; invalid or unavailable manifest, timeout and cancel keep their codes | unit suites; parity `mismatch`, `unreachable`, `malformed`, `foreign`, `slow` |
| A distinct browser session: `/api/auth/cookie` exchanges the bearer session for a new one (`abb_` / `fkb_`) in each runtime's existing session table, bound to its parent; the cookie is `HttpOnly; Secure; SameSite=Lax`, `__Host-`; the bearer token is never returned or set | AppBoundry `test/browser-sessions.test.ts` (13; 6 failed on the old code); FeltKit `test/session-cookies.test.ts` (12); parity web@1 "exchange"; Collab Space artifact e2e (`carriesThePastedSession: false`, `abb_`) |
| Expiry at the host; cookie lifetime ≤ authorization lifetime: the browser session expires with its parent, `Max-Age` ≤ `expiresAt` | unit tests (both); parity `maxAgeWithinAuthorization` |
| A browser session is not a machine bearer: 401 on `/api`, `/appport`, `/mcp`, and not exchangeable again; a bearer planted in the cookie is not a session | unit tests (both); parity "separation"; artifact e2e `cookieAsBearer: UNAUTHORIZED`, `machinePathsByCookie` |
| Logout invalidates the browser session (only); revocation of the parent, its sign-out or a disabled account ends the browser session on its next request, 401 with the cookie cleared | unit tests (both); parity "signOut", "revoke"; artifact e2e "revocation" |
| CSRF and Origin enforcement unchanged and effective: missing or wrong CSRF, foreign Origin, `Origin: null` → 403 | unit tests (both); parity "csrf"; artifact e2e |
| Parity proves equivalent security outcomes: every capabilities case, the four transport cases and every web@1 step identical on FeltKit's runtime and AppBoundry; differences classified | FeltKit `docs/CAPABILITIES-PARITY.md`; `docs/evidence/capabilities-parity-slice7/` in FeltKit |
| Parity found and fixed a FeltKit defect: an ended cookie's 401 did not clear the cookie, and the exchange did not answer `expiresAt` | FeltKit `06392cb`, with unit assertions that fail on the old code |
| Mixed AppPort (FeltKit on client 1.3, AppBoundry on 1.2): all security outcomes identical; the only differences are the older client not reading `receipt` / `provider` and its older code for a revoked credential (classified *Unsupported in client 1.2*) | parity mixed run |
| Real Meetings interop on both runtimes, over HTTPS, field by field | Collab Space `interop.e2e.mjs`, runs 1 and 2 |
| Collab Space preserved: one invocation contract, Meetings verification, honest provenance (`receipt-unreadable` with client 1.2, `provider-reported` with 1.3, never filled in), human-only accept/reject/supersede, promotion and consumer rules, evidence redaction | full `npm run test:e2e` twice, every step passing, 0 skipped (EVIDENCE.md "Slice 7") |
| No credentials in logs, journals, fixtures or evidence | token-pattern scan of `docs/evidence`, the e2e and parity run logs: 0 matches; parity output records relations, never values |
| A clean clone installs, typechecks, tests (52/52) and builds both artifacts | EVIDENCE.md "Slice 7" |
| No unexplained new failures: FeltKit 1171/1174 (one external 402, as at baseline); AppBoundry the same 8 failing files as Slice 6 and its base; the one new failure this slice caused was fixed | EVIDENCE.md "Slice 7" §5 |

## Implemented but not fully verified

- **`Secure` cookies under real HTTPS in a browser.** Browsers were driven over `http://127.0.0.1` in production mode;
  Chromium accepts `__Host-…; Secure` on a loopback origin. Provider transport is exercised over real TLS; the page is not.
- **Expiry at the boundary in a browser.** `Max-Age` and parent expiry are unit-tested in both runtimes (AppBoundry
  with a 2 s session); no browser waited for one to lapse.
- **The FeltKit tenant switch** keeps the browser session bound to its parent (`rotateBrowser`), unit-tested only.

## Blocked by a missing upstream contract

- **Signed receipts.** Not possible with existing contracts (SLICE-7-INSPECTION.md §3, ADR 021 §3). Missing: an
  AppPort receipt-signature format (signed fields, canonical encoding, algorithm, `kid`); key discovery bound to the
  provider's application identity with rotation; a signing issuer at the provider boundary (AuthBoundry as the
  authorizer, or the provider host). AuthBoundry has only symmetric HMAC (proxy signature, approval tokens); the
  FeltKit broker keys belong to a different issuer. Provenance therefore stays explicitly unverified.

## Known remaining risks

- **The pasted operator-issued session outlives a browser sign-out.** That is the point of separation (the operator
  revokes it), but a person who pasted a token and signed out may assume it is gone. The migration guide says so.
- **AppBoundry's AuthBoundry `authority` URL accepts `http:` in production** and sends the check credential to it. It
  is not a capability provider, so it is outside this slice's policy; it should get the same rule.
- **FeltKit's operator console and dashboard cookies** still carry `fks_` sessions (not web@1). Out of scope.
- **Behind a TLS terminator, a provider outage reads as `unknown` (`CONNECTION_LOST`)**, not `UNAVAILABLE`, because
  the terminator accepts and then drops the connection. Correct for the client (the request may have been delivered),
  but operators will see unknown outcomes during an outage. The e2e models an outage by taking the endpoint away.
- **FeltKit's parent cascade scans the session table** on each session end (correct, not indexed).
- **Development bindings without the opt-in now fail** (a compatibility break, documented in MIGRATION-SLICE-7.md).
- **Nothing is released.** Collab Space's FeltKit build needs the unreleased FeltKit; published FeltKit 0.6.3 and
  AppBoundry 1.16.0 have neither the transport policy nor distinct browser sessions.

# Slice 6 status: unified application interoperability and trust

Verified on 2026-12-10 against:
- AppBoundry from the Slice 6 branch (CLI 1.16.0);
- FeltKit from the Slice 6 branch (packed 0.6.3 plus `ctx.capabilities` on its own runtime);
- AppPort from the Slice 6 branch (packed), with the published `@appport/client` 1.2.0 checked separately;
- real Meetings (`meetings@0.1.0`, FeltKit 0.5.3, `feltkit dev`, its own state).

Design: ADR 020. Inspection: SLICE-6-INSPECTION.md. Operators: MIGRATION-SLICE-6.md. Commands and results:
EVIDENCE.md, "Slice 6". Nothing was merged, published or deployed. No upstream version was bumped.

| Repository | Branch | Commits |
|---|---|---|
| AppPort | `claude/slice-6-receipt` | `0b10151`, `3843071`, `2fcfb64`, `90bc22f` |
| AppBoundry | `claude/slice-6-interop-trust` | `54e79c6`, `181445c`, `edb1a82`, `2727c9d` |
| FeltKit | `claude/slice-6-interop-trust` | `e696df1`, `8a261ce`, `060f435` |
| Collab Space | `claude/slice-6-interop-trust` | `d49bafb` (inspection) and the Slice 6 commit(s) on top (see `git log`) |
| AuthBoundry | none | no code change (gaps below) |

## Implemented and verified

| Requirement | Evidence |
|---|---|
| One invocation contract: the same `feltkit/promotions.ts` reads Meetings through `ctx.capabilities` on FeltKit's runtime and on AppBoundry, from the same bindings document | `tests/e2e/interop.e2e.mjs`: results identical field by field on both runtimes |
| The runtime verifies the provider: a binding to a URL whose manifest is another application is `PROVIDER_MISMATCH`, nothing sent | interop "wrongBinding"; FeltKit and AppBoundry unit tests; parity suite |
| The provider's receipt is recorded as reported: Meetings named `collab-space`, with its decision id and authorizer. Nothing is filled in (no `principalType` because Meetings sent none) | interop A/B; `docs/evidence/interop/journal.json` |
| Three provenance states in data and UI (known, unknown with the reason, legacy), and legacy records are never upgraded | `tests/crossproduct.test.ts` "Slice 6: readAs…"; `src/Promotion.tsx` (`data-testid="read-provenance"`); crossproduct screenshot |
| Distinguishable failures: no binding, wrong binding, unpublished version, malformed answer, foreign protocol version, provider down, provider rejects the principal, principal revoked, resource inaccessible. Each has its own `reason`/`code` | interop C (9 cases, both runtimes) |
| Invariants: a promotion is a proposal; an agent cannot accept (`person_required`); a viewer cannot promote; accepting changes nothing in Meetings; a binding grants no access to a meeting Collab Space is not invited to; revocation in Meetings applies on the next call | interop D |
| The existing ledger answers the operational questions (app, principal, provider, capability, provider principal and decision, result, time, correlation) without the credential | interop "ledger" (both runtimes); FeltKit and AppBoundry unit tests |
| Mixed versions: with the published `@appport/client` 1.2 both runtimes give identical outcomes and no `receipt` field (recorded `receipt-unreadable`) | FeltKit parity suite, published clients, exit 0 |
| Runtime parity: 12 cases plus replay, key reuse, undeclared and query refusal are identical on both runtimes, with every difference classified | FeltKit `tests/e2e/capabilities-parity.test.mjs`, `docs/CAPABILITIES-PARITY.md` |
| Browser sessions without a token in JavaScript: the pasted session is exchanged once for an HttpOnly, SameSite=Lax cookie (`__Host-`, Secure, in production). The page keeps nothing | `tests/e2e/artifact.e2e.mjs` "Browser sessions" (localStorage, sessionStorage, `document.cookie` and DOM checked) |
| CSRF: a mutation without `X-FeltKit-CSRF` is 403; another `Origin` is 403 even with the value | same |
| Sign-out ends the session in the host: the cookie is cleared; the replayed cookie is anonymous (`/api/session`: no principal) and the exchanged bearer session is `UNAUTHORIZED` | same |
| Revocation (`admin users disable`) applies at the next request: no principal, cookie cleared by the host | same |
| Isolation: a second installation on the same host name does not accept the first one's cookie | same |
| Machine paths ignore the cookie: `/appport` and an `/mcp` `tools/call` answer `UNAUTHORIZED` (MCP discovery answers anonymously) | same |
| Three cross-product applications still compose: Meetings → Collab Space (FeltKit runtime, over HTTPS) → checklist (AppBoundry) | `tests/e2e/crossproduct.e2e.mjs`, now on bindings |
| Credential leak fixed upstream: FeltKit echoed the bearer token as AppPort `sessionId`. Fixed in FeltKit (`e696df1`), and AppPort no longer returns a session id. The token found in this repository's evidence was redacted | EVIDENCE.md "Slice 6" |

## Incomplete, untested or recorded as gaps

- **(Resolved in Slice 7: the cookie is a distinct browser session.)** **The cookie carries the operator-issued session itself.** The pasted token stays a valid bearer credential
  until it is revoked or expires. An exchange that mints a cookie-only session and retires the pasted one would be
  stronger. Recorded in the e2e evidence (`carriesThePastedSession`); not changed upstream.
- **No sliding renewal.** The cookie lives as long as the session (`Max-Age`), and an expired session means a new
  sign-in. Expiry at the boundary was not exercised in a browser (unit tests in AppBoundry cover `Max-Age`).
- **`Secure` under real HTTPS** was not exercised in a browser. Production mode on `http://127.0.0.1` set the
  `__Host-…; Secure` cookie, which Chromium accepts on a loopback origin.
- **(Resolved in Slice 7: HTTPS only in production, on both runtimes.)** **Plain-HTTP provider URLs** are accepted by both runtimes in production (FeltKit's older integrations refused
  them). This belongs in both runtimes together.
- **Receipts are unsigned** (AppPort §9.2.1). Signed receipts and an application principal kind are AuthBoundry
  gaps. No AuthBoundry code was changed.
- **FeltKit's client** has no public way to announce a session changed outside a sign-in call. `src/auth.tsx` uses
  `setToken(null)` after the cookie exchange, which only notifies.
- **FeltKit's runtime** fixes `consumer.incarnation` at 1 (documented in CAPABILITIES-PARITY.md).
- **Nothing is released.** Collab Space's FeltKit build needs the unreleased FeltKit. On 0.6.3, `host:features`
  says Meetings is not configured and names the upgrade.

---

# Slice 5 status: Collab Space as an independently deployable AppBoundry application

Verified on 2026-12-10 against AppBoundry 1.16.0 (CLI), FeltKit 0.6.3, and a real Meetings (`meetings@0.1.0`,
`feltkit dev`, its own state). Design: ADR 019. Platform facts and gaps: SLICE-5-INSPECTION.md. Commands and
results: EVIDENCE.md, "Slice 5". Nothing was deployed, published or merged.

## Implemented and verified (`tests/e2e/artifact.e2e.mjs`, real host, real Meetings, real bindings)

| Requirement | Evidence |
|---|---|
| Real artifact: `appboundry.app/1`, `module.wasm` 4.18 MB, 76 functions, 15 collections, network and filesystem `none`, three **optional** requirements, no components | `npm run build:artifact`; `appboundry artifact verify` (OK, "76 functions match the manifest") |
| No second domain: every domain module in `artifact/feltkit/` is a symlink to `feltkit/`; the build refuses a copy | `scripts/build-artifact.mjs` |
| The host refuses what it cannot run: malformed binding (`INVALID_ARGUMENT`), no operator sessions (`ARTIFACT_IDENTITY_UNSUPPORTED`) | e2e phase 0 |
| Identity from the operator, not from the caller: types `user`/`agent` set by `admin users add --type`; an agent cannot create a workspace; anonymous refused | e2e A |
| Domain on the artifact: workspaces, objects with revisions (stale write → `CONFLICT`), grants, viewer read-only | e2e A |
| Integrated: promotion through operator-bound capabilities@1 creates a **proposal**; duplicate = same record; meeting Collab Space is not in → Meetings' `NOT_FOUND`; agents and viewers cannot accept; stale accept → `CONFLICT`; reject; supersede by a person only; consumer becomes stale | e2e A |
| Source changed / revoked by Meetings (`inaccessible`) / Meetings down (`unavailable`) / recovered are distinct; the decision never moves | e2e A (8 timed checks) |
| Revocation on the next call: a revoked grant → `FORBIDDEN`; `admin users disable` → `UNAUTHORIZED` | e2e A |
| Standalone (B): native work; Meetings "not configured"; a binding without a grant → "not granted", never invoked | e2e B |
| Isolation: A's session is 401 at B; A's rids are `NOT_FOUND` at B; own state directories, own users, own ledgers | e2e B, Isolation |
| Restart: state identical to the moment the process stopped | e2e R |
| Container replacement (host level): `admin export` → `admin restore` into an empty directory → a new process: identical records, revisions, history and actors; outbound ledger carried; sessions deliberately not (re-issued) | e2e R |
| Workspace portability: A's workspace imported into B with the same ids and provenance; its source there is "not configured" | e2e B |
| Upgrade 0.1.1 on the same state; incompatible 0.2.0 refused (`SCHEMA_INCOMPATIBLE`, nothing changed); rollback to 0.1.0 | e2e L |
| Removal of an installation leaves Meetings' records untouched | e2e L |
| Same UI under the AppBoundry host: operator-session sign-in, promote dialog, accept, re-read the source, origin panel; "Presence not available here"; "Meetings: not configured here" in B | e2e UI (5 screenshots) |
| FeltKit host unchanged: 51/51 unit tests; existing e2e suite | `npm test`, `npm run test:e2e` |

## Incomplete or not verified

- **Docker container replacement** of an AppBoundry instance was not run; replacement is shown at host level
  (export → restore into new state → new process), which is what a container with a volume would do.
- **Principal Meetings acted as** is not recorded on AppBoundry (`readAs.principalId: "unreported"`); the outbound
  ledger id is (P2).
- **Presence, cursors, the discovery/REST edge, account sign-up** do not exist under AppBoundry 1.16 (P3–P5).
- **Rebinding** needs a restart (P7); there is no lifecycle command (P6).
- **Managed AppBoundry** and any real deployment were not exercised.

## Upstream platform changes required (SLICE-5-INSPECTION.md P1–P11)

One cross-product call API on both runtimes (P1); provider authorization decision in capability outcomes (P2);
exact component routes and a component host (P3); presence/channels in artifacts (P4); accounts (P5); a lifecycle
manager (P6); live rebinding (P7); internal visibility (P8); HttpOnly cookie sessions in the host (P9); a
non-streaming `useAction` or streamed actions in the host (P10); FeltKit test-time parity with host rules such as
`crypto.token` bounds (P11).

---

# Slice 4 status: cross-product work promotion and application participation

Verified on 2026-12-10. Exact commands and outputs are in EVIDENCE.md, "Slice 4". The design is in ADR 018 and
CROSS-PRODUCT.md.

## Implemented and verified (with real applications)

| Requirement | Where | Verified by |
|---|---|---|
| A creates work; Collab Space reads it through A's own AppPort, as its own principal there, and records it as a **proposal** with a resource reference, evidence and provenance | `feltkit/promotions.ts`, `shared/crossproduct.ts` | cross-product e2e, steps 1–3 (real Meetings) |
| Reference ≠ copy; one promotion per workspace and source resource; forged ids and unlisted evidence refused | `promotion.promote` | e2e steps 2–3; unit "reference contract" |
| Only an authorized person accepts or rejects; stale and concurrent decisions refused; rejection distinct from supersession | `person_required`, Slice 3 lifecycle | e2e steps 4–6; unit "only a person…" |
| B (an AppBoundry artifact) discovers, reads with provenance, references, tracks revision, detects rejected and superseded, cannot change or decide | checklist 1.1.0, `decision.get`, `decision.consumer.record` | e2e steps 6–8, 12 (AppBoundry 1.16.0) |
| Ownership: A's record unchanged by acceptance; B's item stays in B; nobody writes into another product | — | e2e step 8 (four refusals) |
| Authority: discovery ≠ authorization; reference ≠ grant; evidence stays under the source's authorization; revocation; cross-workspace isolation; unauthenticated refused | grants, Meetings registration, AppBoundry bindings | e2e steps 3, 4, 8, 11, 12 |
| Change propagation: source changed, unavailable and recovered, refused and restored, superseded, revoked; each side keeps and marks its last reading | `promotion.checksource`, B's `checkBasis` | e2e steps 9–12 |
| Restart of all three; export/import `/4` with origins and consumers | `collab-space.workspace/4` | e2e steps 10, 13; unit "export /4…" |
| Audit: person, application principal, initiator, originating application, workspace, capability, resource, grant | history, consumer records, B's `_appboundry_outbound` | e2e step 13 and ledger check |
| UI: promote dialog, origin panel (a dashed reference, not an owned record), re-read the source, consumers with staleness, superseded state | `src/Promotion.tsx` | e2e browser stage (3 screenshots); stack-ui gate passes over them |

## Incomplete

- **`retired`** is implemented and unit-tested, but the real Meetings cannot remove a decision, so it is not
  shown end to end.
- **One source.** `SOURCES` holds Meetings only. Another product needs its own reader; the contract is generic.
- **Source checks are explicit.** Nothing schedules them, and each is a history entry.
- **checklist instances from Slice 3 stay 1.0.0**: there is no instance upgrade.
- **The new indicators are label-only** until stack-ui releases `collab.source.standing` and
  `collab.consumer.state` (D46, on the stack-ui branch).
- **"Inspect the original"** is a server-side re-read shown in Collab Space, not a link into Meetings. The
  browser holds no Meetings session, and a link would authorize nothing.

## Blocked (platform, not built around)

- **Delegated application access across deployments:** hosted AuthBoundry refuses on-behalf-of.
- **Push notification of changes:** AppPort events are at-most-once; AppBoundry does not deliver webhooks.
- **An application principal type:** AuthBoundry has human, agent and service only. Applications are agent
  principals.
- **Meetings and Collab Space as AppBoundry artifacts:** refused by the build (integrations, agents, presence,
  channels).

# Slice 3 status: collaborative continuity, stack-ui adoption, package composition

Verified on 2026-12-10. Exact commands and outputs are in EVIDENCE.md, "Slice 3".

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Sessions: planned → active → completed, with canvases, participants who hold access, references | `sessions` (`se_`), `feltkit/sessions.ts`, ADR 013 | continuity test "sessions…"; Work panel browser e2e (screenshot 15) |
| Decisions: proposed / accepted / rejected / superseded; acceptance is a separate explicit call; supersede keeps the old one readable | `decisions` (`dc_`), ADR 013 | continuity test "decisions…"; browser e2e (screenshot 16) |
| Commitments: open / in_progress / blocked / completed / cancelled; assignee must hold access; explicit reassignment; due dates validated | `commitments` (`cm_`), `workspace.assignees` | continuity test "commitments…" |
| Evidence references point at sources and survive their deletion or change | `refs`, `state` current / changed / deleted / missing, ADR 014 | continuity test "evidence…" |
| Stale updates refused with the current record; simultaneous changes never overwrite | `baseRevision` → `CONFLICT stale_revision` | continuity test "concurrency…" |
| Authorization: no grant, no records; a URL confers nothing; viewers read only; revocation immediate | `requireWorkspace` on every function | continuity test "authorization…" (11 calls refused, nothing leaked) |
| Agent re-entry: a deterministic, permission-filtered continuity view, the same across REST, functions, AppPort and MCP; changes since a checkpoint; no privileged bypass | `continuity:view`, `:mine`, `:checkpoint`, ADR 015 | continuity test "continuity: a new agent…"; HTTP e2e (`continuity-reentry.json`) |
| "My work" | `continuity:mine`, `commitment.assignedtome`, Work panel | browser e2e (screenshot 17) |
| Browser: the Work panel beside a visible canvas | `src/Work.tsx` | `tests/e2e/continuity.e2e.mjs` (screenshot 18) |
| Persistence, restart, export/import | export format 3; formats 1 and 2 still import | continuity test "persistence…"; container smoke (restart and replacement) |
| Every UI control from stack-ui; conformance gate with an empty exception register | ADR 017, docs/STACK-UI.md | `npm run check:stack-ui` passes (with the stack-ui branch); all browser e2e |
| Package composition: package, instance and workspace are separate identities; the workspace holds a reference and configuration; the package is independently built, installed and run | ADR 016, docs/PACKAGES.md | `tests/packages.test.ts` (7); `tests/e2e/package.e2e.mjs` (reference host; AppBoundry 1.16.0 with `APPBOUNDRY_BIN`); browser e2e (screenshots 19, 20); container smoke |

## Incomplete

- **Statuses show the unknown glyph ("?").** The `collab.*` tone mappings exist on the stack-ui branch
  (D44, awaiting the owner) and are not released. The labels are correct.
- **The stack-ui gate needs a stack-ui checkout** until `--independent` (D45) is released. Without it the
  script exits 2 (blocked).
- **Package configuration contract is a convention.** It is the arguments of `<id>.instance.create`, because
  `appboundry.app/1` has no configuration field. Proposed to FeltKit and AppBoundry.
- **Package binding is a recorded reference only.** Collab Space never calls a package host and does not check
  that the endpoint serves the referenced artifact. There is no in-workspace version upgrade of an instance.
- **No history UI for records** beyond the per-record history disclosure in the Work panel.
- **Continuity sections are bounded** (default 20, at most 100, plus counts); `mine` reports
  `bounded.complete` when its scan limit was hit. Not load-tested.
- **A file picker for package manifests**: stack-ui has none yet (needs a second product use), so manifests are
  pasted.

## Blocked

- **Releasing the stack-ui changes** (mappings, `--independent`, fixes): needs the stack-ui owner to review,
  merge and publish. No PR was opened and nothing was published, as instructed.
- Email or push notifications, scheduled agents, AI summaries and external task tools are non-goals; none
  were built.

# Slice 2 status: multiplayer collaboration, presence and conflict safety

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Every object has a monotonically increasing revision | `objects.revision`, `revs`; migration for existing data | concurrency tests; HTTP multiplayer test (revisions after restart) |
| Mutations supply their base revision; the check and the write are atomic | `decideUpdate` inside `objects:update/remove`, fenced by FeltDB at commit | concurrency test 4: 6 simultaneous writers, exactly 1 commits and the result is the winner's |
| Responses distinguish success, stale (with the current version), denied, deleted and validation failure | `CONFLICT stale_revision` + `current`, `FORBIDDEN`, `NOT_FOUND deleted`, `INVALID_ARGUMENT` | concurrency tests 1, 6, 7; HTTP multiplayer test (`multiplayer-agent-revisions.json`) |
| Unrelated fields do not conflict | field groups (geometry, layer, canvas, content) | concurrency test 3; HTTP test (a move based on rev 1 after a text change); browser test "simultaneous moves" (move + text edit both land) |
| The UI never silently discards an edit; it preserves the draft, shows the other change, and offers use theirs / keep mine / reconcile manually | `Canvas.tsx` `ConflictDialog`, conflict bar | browser tests "simultaneous text edits" (screenshots 12, 13), "simultaneous moves" (14), "deleted while editing" |
| Three-way merge for text only where safe; structured objects never merged | `shared/merge.ts` (`MERGEABLE_TEXT`) | model test 6; concurrency test 2; browser test (combined only when disjoint; overlap → manual) |
| Gestures respect revisions | move, resize, layer, colour and delete are each based on the revision on screen when they started | browser test "simultaneous moves" |
| Presence: lease and heartbeat, expiry, reconnect, duplicate sessions, independent authenticated sessions, agents typed, no credentials | `feltkit/presence.ts`, `src/presence.ts` | collaboration tests 1–3 (manual clock); browser tests (two tabs counted once; offline → reconnecting → connected); HTTP test (agent in presence, no session or token fields) |
| Cursors, labels, selection and editing indicators, participant colours; ephemeral, throttled, never in FeltDB records; correct under zoom and pan | `app.channel("workspace.cursor")`, `useCursorSender` (80 ms), `useRemoteCursors` | collaboration test 4 (no history entry, no revision); browser test "live cursors" (144% vs 100% within 4 px; screenshot 11); HTTP test (journal: no app, presence, audit or outbox record per cursor) |
| Participants, invite links, acceptance, roles, role changes, revocation, pending invitations; access requests preserved | `sharing:*`, Share panel, `/invite` | collaboration tests 5–7; browser test "invitation link" (screenshot 10); Slice 1 browser test 2 (request → approve → revoke) still passes |
| Invitation bound to workspace, optional identity, access level, expiry, secure token, single use; acceptance creates the grant | `invitations`, `acceptInvitation` (ADR 011) | collaboration tests 5–7 (expired, revoked, wrong identity, concurrent accept → one winner, no downgrade, inviter lost access); HTTP test |
| Durable, attributable history: workspace, object, op, actor, human/agent, time, previous/new revision, fields, request id; no tokens; only changed fields copied | `changes` (ADR 012), `objects:history` | concurrency test 7; HTTP test (object history after restart) |
| Agents: same model, revision checks, history, grant scope, revocation, presence; no special endpoints | same functions via REST, function API, AppPort and MCP | concurrency test 7; HTTP multiplayer test |
| No required Boundry, EVE, model provider or realtime SaaS; works after restart; container still works | DEPLOYMENT.md | HTTP restart test; container smoke (EVIDENCE.md) |

## Incomplete

- **Rejected attempts are not in the durable workspace history.** They are in FeltKit's activity log
  (bounded, newest 2000, operator-facing) with outcome and code. A durable per-workspace log of refusals is
  not provided (ADR 012).
- **Each cursor send writes one FeltKit activity-log entry.** It holds call metadata, not coordinates, and the
  log is bounded. The app asks FeltKit to log refusals only (`activity.record: "errors"`), but FeltKit 0.6.3
  ignores the option; verified in its runtime source and measured on the journal (ADR 010). So "no durable
  write per cursor event" holds for application data, presence and audit, but not for FeltKit's activity log.
- **Presence scale.** Every heartbeat re-runs every viewer's participant query, so cost grows with the square
  of the tabs in a workspace. Fine for small teams; not load-tested.
- **No history UI.** Object history and the workspace timeline are API-only (`objects:history`,
  `workspaces:history`). The UI shows who changed what only inside conflict messages.
- **Text is merged at save time**, not live character by character (ADR 009). Two people typing in one note see
  each other's text when the other saves.
- **Grant expiry has no UI** (invitations do).
- **Sign-out ending presence** was not tested specifically. A signed-out tab stops heartbeating and its lease
  expires within 30 s.
- **Multi-process deployment**: presence and cursors are per process (DEPLOYMENT.md).

## Blocked

- **Email invitations**: no verified mail integration exists, and principals carry no email address.
  Invitations are links (ADR 011). Needs a verified mail integration and an identity with verified addresses;
  both are external.
- **Honouring `activity.record`**: needs a FeltKit change (above).
- AppBoundry hosting: unchanged from Slice 1 (below).

# Slice 1 status (updated for Slice 2 where marked)

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Create a workspace with a name, slug and durable URL | `workspaces:create`, Home | domain test 1, browser test 1 |
| Open it from another browser session | `/w/{ref}` | browser test 2 (separate context = separate cookie jar) |
| Add, edit, move, resize, layer and delete notes, links, images, cards and app placeholders | `objects:*`, `Canvas.tsx` | domain test 2, browser test 1 |
| Several canvases: create, switch, rename, delete (never the last one) | `canvases:*`, tabs | domain test 3, browser test 1 |
| Zoom and pan (view only, never stored geometry) | `Canvas.tsx` (wheel, drag, buttons) | browser test 4 |
| Share URL: canonical, permalink, agent URL, URN | Share panel | browser test 2 (screenshot 02) |
| Live collaboration between sessions | FeltKit live queries | browser test 2 (screenshot 04) |
| Persistence after refresh, sign-out and server restart | FeltDB state | browser test 1 (refresh), browser test 4 (sign out and in), domain test 8, HTTP test 2 (`feltkit start` restart), container smoke (restart and replacement) |
| Agent discovery and inspection from a URL alone | `/.well-known/collab-space`, `/w/` JSON, `/v1`, AppPort, MCP | HTTP test 1 (`docs/evidence/http/agent-discovery.json`) |
| Private by default; public read-only; grants; request access; approve or deny; revoke | `sharing:*`, `effectiveLevel` | domain tests 4–6, model test 1, browser test 2 (screenshot 03) |
| Enforced server-side; refusals are structured and logged | every function; FeltKit activity log | domain test 4, HTTP test 1, `docs/evidence/authorization/recent-denials.json` |
| Grant expiry and revocation designed in | `expiresAt`, `revokedAt` | model test 1 (expired and revoked grants give no access), domain test 6 (revocation) |
| Identity independent of domain; former slugs and origins redirect | rid/URN, `slug_aliases`, `COLLAB_ORIGIN_ALIASES` | domain test 7, HTTP tests 2 and 3 (`domain-change.json`) |
| Export and restore into an independent deployment | `exportWorkspace` / `importWorkspace` | domain test 9, HTTP test 4 (`export-sample.json`) |
| Reproducible deployment with no Boundry services | `feltkit build/start`, generated container | clean-clone run and container smoke (`docs/EVIDENCE.md`) |
| History with actor attribution (person or agent) | `changes` collection | domain test 2, HTTP test 1 (agent write attributed `agent:scout`) |

## Incomplete (known, not hidden)

- ~~Grants are by principal id only~~: Slice 2 adds invitation links. There is still no email delivery and no
  user directory.
- **Grant expiry has no UI.** Expiry is enforced at call time, tested with a moved clock against the running
  application (Slice 2, collaboration test 8). Invitations do have an expiry in the UI.
- ~~Optimistic concurrency is not used by the UI~~: done in Slice 2 (ADR 008, 009).
- ~~Presence and cursors are not shown~~: done in Slice 2 (ADR 010).
- **Images are references** (http/https URLs). There is no upload.
- **Application instances are placeholders.** Nothing runs (ADR 003).
- **REST forwards bearer tokens only.** A browser session cookie does not authenticate `/v1` calls.
- **A private workspace's existence is visible** to anonymous callers (401 rather than 404). This is a
  deliberate tradeoff for request-access (ADR 005).
- **The denial log** is FeltKit's activity log: best-effort, newest 2000 entries. It is not a durable
  per-workspace access log.
- **Two deployments may hold the same rid after an import.** Which one is authoritative is not resolved; signed
  relocation records are deferred (ADR 001).
- **Import size** is bounded by FeltKit's request size limit, which was not measured.
- **Backups** (`feltkit backup`) are documented but not exercised by the tests.

## Blocked or not supported

- **AppBoundry hosting**: AppBoundry routes components by prefix only; this app needs the exact route
  `/.well-known/collab-space` (`feltkit build` reports it). Not fixable inside this app without dropping the
  standard well-known path.
- **Other hosted targets** FeltKit offers (Vercel, Cloudflare, Fly.io): not attempted; no accounts in this
  environment.
