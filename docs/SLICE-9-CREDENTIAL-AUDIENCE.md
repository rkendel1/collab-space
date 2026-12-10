# Slice 9: credential audience and endpoint authorization

Inspection, with the observed "before" state and the reproductions: `docs/SLICE-9-INSPECTION.md`.
Decision: `docs/adr/023-credential-audience.md`.

## 1. Credential kinds and their audience (enforced)

| Kind (FeltKit) | Kind (AppBoundry) | Audience | Issued by | Principal |
|---|---|---|---|---|
| `account`, `dev`, `cli`, `test`, `dashboard`, `dashboard-invoke`, `services-studio` | `user`, `dev` | application | sign-in, dev sign-in, CLI, Studio | the person (`user`) |
| `operator-issued`, `agent`, `worker` | component tokens | application | an operator (`POST /_feltkit/api/sessions`), Studio, worker registration / AppBoundry admin | service or agent |
| `guest` | none | application | a guest link | the guest, scoped to its resource |
| browser session (`fkb_`) | `browser` (`abb_`) | the parent's audience | `/api/auth/cookie`, Studio sign-in, console sign-in | the parent's principal |
| `operator` | `operator` (`abo_`) | operator | a signed grant (FeltKit); bootstrap or the admin channel (AppBoundry) | the operator. In FeltKit this is a `user` carrying the app's declared roles; that principal exists **only** on Studio |
| `services-console` | none | services console | the services console sign-in | the console user |
| `platform` | AuthBoundry `apt_`/`aga_` | platform | the platform / AuthBoundry | the platform caller |
| none | cloud-portal session cookie | portal (own key) | GitHub OAuth | the portal user |
| none | cloud-portal OAuth state cookie | OAuth callback only (own key) | `/auth/github` | none |
| none | identity credential | `identity.session.current@1` (own key) | the portal's identity provider | the session's subject, bound to `applicationId` |

FeltKit API keys (`services.apiKeys`) are application credentials, resolved only by the keyed path.

A kind that is not in the map has no audience. It is refused everywhere, and FeltKit refuses to issue it.

## 2. Endpoint acceptance matrix (enforced)

The refusal code is the existing 401 `UNAUTHORIZED` unless stated otherwise. FeltKit records every audience refusal as
`credential.refused` (`auth` activity: `surface`, `reason` ∈ {audience, application, parent-audience}, `kind`,
`audience`, `expected`, `ref`).

| Endpoint | Accepted | Required audience | Principal | Tenant / installation | Authorization after authentication | Revocation | Refusal |
|---|---|---|---|---|---|---|---|
| `/api/query\|mutation\|action` (bearer) | application session; API key | application; `applicationId` = this app | user, agent, service, guest | FeltKit: the session's tenant, re-checked against the membership on each request. AppBoundry: its own state per installation | the function's `access` rule; tenant scoping | next request | 401; a refusal by the access rule is 403 |
| `/api/*` (cookie) | browser session whose parent is an application session | application (parent) | the parent's | as above | as above, plus Origin and CSRF | ends with its parent, sign-out, or revocation | 401; 403 for CSRF/Origin |
| `/api/session` | as the two rows above | application | as above | as above | none (it reads identity) | — | `principal: null` |
| `/api/auth/cookie` | application bearer | application | — | — | same-origin | — | 401 |
| `/api/auth/signout` | the caller's own application credential | application | — | — | Origin (cookie) | ends that credential | 401 for a live credential of another audience, which is left intact |
| `/appport` | application bearer; an agent's session with `x-appport-on-behalf-of` | application | user, agent, service | as `/api` | published capability, its access rule; on behalf of a person, AuthBoundry's `on_behalf_of` decision per call | next request; a revoked delegation is refused on the next call | 401 (credential); 403 (no delegation, wrong capability, wrong person) |
| `/mcp` | application bearer | application | as above | as above | as above; never on behalf of anyone (the header is ignored) | next request | 401 |
| Studio `/_feltkit/api` (production) | operator bearer; operator browser cookie | operator | operator | its environment | `feltkit.operations.read`/`.write` plus each action's own permission; Origin, CSRF, environment header | sign-out, expiry, key rotation for unused grants | 401; 403 |
| `/_feltkit/api/operator/cookie` | operator bearer | operator | — | — | — | — | 401 |
| Services console | `services-console` browser session | services-console | console user | — | console permissions | sign-out, expiry | 401 |
| FeltKit dev admin `/_feltkit/api` (development) | `fka_` admin token | development only | — | — | issues application kinds only | — | 400 for any other kind |
| AppBoundry admin channel and admin socket | `abo_`; the local actor | operator | operator | one installation's state | operator actions, each audited | `operators revoke` | 401 |
| AppBoundry platform host | `apt_`/`aga_` via AuthBoundry | platform | the platform caller | per app selector | AuthBoundry decision | AuthBoundry | 401/403; trusted-network mode when no authority is configured (intentional, §4) |
| Cloud portal pages and APIs | portal session cookie | portal | portal user | per GitHub installation | portal role checks | expiry; secret rotation | redirect to sign-in / 401 |
| Identity provider `identity.session.current@1` | identity credential | its own key; `applicationId` must match | the subject | bound application | — | expiry | `INVALID_SESSION`, `SESSION_APPLICATION_MISMATCH`, `SESSION_EXPIRED` |

## 3. Results

Versions: FeltKit 0.6.3 (branch `claude/slice-9-credential-audience`, `2246f58`); AppBoundry 1.16.0 (same branch,
`8817d41`); AuthBoundry 1.21.0 (`c009db7`); AppPort as in Slice 8; Node v26.15.0.

### Reproductions (tests that assert the boundary; they fail on the Slice 8 code)

| Id | Test | On Slice 8 code | On Slice 9 code |
|---|---|---|---|
| F1–F3, F5, F6 | FeltKit `test/credential-audience.test.ts` (first 8 cases) | 6 failed, 2 passed (the 2 cover behavior that was already correct) | 10/10 pass (2 cases added: expiry, unknown kinds) |
| F4 (FeltKit) | the same file, "application sign-out does not end a credential of another audience" | failed (200, then Studio 401) | pass |
| F4 (AppBoundry) | `packages/appboundry-host/test/credential-audience.test.ts` | 1 of 2 failed (sign-out with `abo_` gave 200) | 2/2 pass |
| A1 | `apps/cloud-portal/test/signed-credential-purpose.test.ts` | 3 of 4 failed | 4/4 pass |
| A2 | `packages/appboundry-host/test/session-contract.test.ts` | failed (`parent`, `tenantId` undeclared) | pass |
| Delegation | FeltKit `test/credential-delegation.test.ts` (real local AuthBoundry) | n/a (new) | 7/7 pass |

### Evidence recorded per refusal

Each refusal is recorded as a FeltKit `credential.refused` entry. For an operator session presented on `/appport`,
the entry is:

- `surface: "appport"`, `reason: "audience"`;
- `kind: "operator"`, `audience: "operator"`, `expected: "application"`;
- `ref`: a digest prefix, never the token. The test asserts that the token appears nowhere in the entry.

The test also asserts that nothing ran and nothing was written.

AppBoundry records nothing for a sign-out refused this way. It answers 401, as it does for every refusal of `abo_` on
application paths, and nothing changes. (AppBoundry audits operator actions on the admin channel; it has no
per-refusal entry for application paths. This is recorded in the risks below.)

### Cross-runtime conformance (FeltKit `tests/e2e/capabilities-parity.test.mjs`, real FeltKit server and real AppBoundry host)

4/4 pass: `capabilities@1`, `web@1`, credential audience (new) and authority transport. The credential-audience test
gave the same outcome on both runtimes:

- **Application bearer:** `/api` 200, `/appport` 200, `/mcp` 200; principal `ada`.
- **Operator credential** (FeltKit `operator` session, AppBoundry `abo_`): query 401, mutation 401, `/appport` 401,
  `/mcp` 401, principal `null`, cookie exchange 401, no cookie set.
- **Application sign-out with the operator credential:** 401, and 401 again. The credential was not ended.
- **Browser session:** as a bearer on `/mcp`, 401. As a cookie on `/appport` and `/mcp`, the answer is identical to an
  anonymous request: the same body and authorization decision, apart from per-request ids.
- **Revoked application session:** 401 on `/api`, `/appport` and `/mcp`; principal `null`.
- **Anonymous `/mcp`** differs. FeltKit answers 401; AppBoundry answers 200 with the app's public tools (0 here). This
  is classified Intentional, and each runtime's own value is asserted.

One expectation changed during the run. The first draft expected 401 for a cookie on `/appport` and `/mcp`. Both
runtimes answered 200, because the endpoints are public. The cookie had not authenticated anything: the bodies were
compared byte for byte, and they differ only in trace and decision ids. The assertion now states the boundary
directly: the cookie is not a credential there, and the answer equals the anonymous one. The full classification is
in FeltKit `docs/CAPABILITIES-PARITY.md`.

Cases covered elsewhere and not repeated here:

- **Cross-tenant:** FeltKit `tenancy.test.ts` and `tenancy-parity.test.ts`, the latter on both runtimes. Resolution
  checks audience first, then tenant membership.
- **Cross-installation:** AppBoundry keeps a separate state database per installation, and a token of one is unknown to
  another (Slice 5 e2e).
- **Disabled principal:** AppBoundry `userPrincipal` (disabled gives null); FeltKit account re-resolution.

### Regression

| Suite | Result | Classification |
|---|---|---|
| FeltKit unit (`node --test`, 1199 tests) | 1196 pass, 1 fail, 1 skipped, 1 todo | the failure is `generation.test.ts` "real provider" (external provider HTTP 402), the Slice 8 baseline |
| FeltKit conformance (vitest) | 75/75 | — |
| FeltKit typecheck (`npm run typecheck`, sdk, dashboard, composition, examples) | exit 0 | — |
| FeltKit build | exit 0 | — |
| AppBoundry full vitest with the real AuthBoundry | 10 failed files of 255; 17 tests failed, 1992 passed | the same 10 files as the Slice 8 baseline, and the same two real-AuthBoundry restart tests (`authority-agent-hardening` 1b, `authority-runtime-conformance` restart). No new failure |
| AppBoundry build (packages, cloud portal) | exit 0 | — |
| Collab Space e2e (`npm run test:e2e`), Slice 9 builds (FeltKit `fk-s9`, AppBoundry `8817d41` pack) | run twice: 23 pass, 0 fail, exit 0 both times | — |
| Collab Space e2e, Slice 8 builds (comparison) | run twice: 21 pass, 1 fail, exit 1 both times. The failure is `collab.e2e.mjs` "simultaneous moves" (a 15 s wait for the conflict notice). The runner stops after it, so 2 tests did not run | **Unexplained, not attributed to Slice 9.** This test runs on Collab Space's own development server with registry FeltKit 0.6.3; neither packed build reaches it. It passed 2/2 in the Slice 8 session on the same builds, and it passes 2/2 here on the Slice 9 builds. No processes were left behind. Not investigated further |
| Clean clone of the three pushed branches | all steps exit 0 (EVIDENCE.md, "Slice 9" §3) | the first cloud-portal build exited 1 because the clean-clone script had not built the workspace dependency `@feltdb/appport`; after that was built, exit 0 |

## 4. Intentional differences and why they do not weaken a boundary

- **AppBoundry component tokens are application credentials on every application path.** They are issued only by an
  operator for a declared component, and they resolve to that component's principal and roles, never to a person.
- **`APPPORT_MCP_TOKEN` / `x-appport-scopes`** is the CLI/MCP host's trusted-network mode. It is an explicit,
  documented deployment choice, off unless configured. It is reported in §5 as a remaining risk, not hidden.
- **connections@1** authenticates the connected application as a user session of the provider. That is the
  connection's contract: a user-approved, revocable grant, recorded on both sides.
- **AuthBoundry validates `apt_` globally.** Platform tokens are AuthBoundry's own audience and are not accepted by
  application endpoints.
- **The FeltKit operator principal is `type: "user"` with the application's declared roles.** That shape is kept;
  what changed is that it exists only on Studio.

## 5. Remaining credential and authorization risks

| Id | Risk | Owner | Status |
|---|---|---|---|
| R1 (Slice 8) | FeltKit operator bearer accepted as an application principal | FeltKit | **Fixed in Slice 9** (above) |
| R2 (Slice 8) | `FELTDB_TOKEN` over `http:` in production (both runtimes) | FeltDB client + runtimes | **Unchanged.** Not in Slice 9's scope |
| R3 (Slice 8) | Guest link tokens travel in the URL query | FeltKit | **Unchanged.** Guest-link redesign is a Slice 9 non-goal |
| R4 (Slice 8) | Cloud-portal session is stateless: no revocation before expiry except key rotation | AppBoundry cloud portal | **Unchanged.** Purpose separation (A1) does not add revocation |
| R5 (Slice 8) | AppBoundry model endpoint accepts `http:` to loopback by name, without an opt-in | AppBoundry | **Unchanged** |
| E1 (Slice 8) | Development Studio keeps `fka_` in `sessionStorage` | FeltKit | **Unchanged** |
| E2 (Slice 8) | Platform review page keeps a platform `fks_` in `sessionStorage` | FeltKit platform | **Unchanged** |
| E3 (Slice 8) | AppBoundry platform host puts the identity credential in its cookie | AppBoundry | **Unchanged.** The identity credential now has its own key, so it can no longer be presented as a portal session, but it still travels in the cookie |
| S9-1 | `APPPORT_MCP_TOKEN` (AppBoundry CLI/MCP host) is a host-wide shared token with caller-asserted `x-appport-scopes` | AppBoundry | Intentional trusted-network mode, off unless configured. Not audience-scoped. Its owner should decide whether production may use it |
| S9-2 | AuthBoundry validates `apt_` globally, not per application | AuthBoundry | Its own audience: application endpoints refuse it. Per-application binding would be an AuthBoundry contract change |
| S9-3 | AppBoundry records no evidence when an application endpoint refuses a credential (it answers 401 and changes nothing) | AppBoundry | FeltKit records `credential.refused`; AppBoundry has no per-refusal audit on application paths. Gap in evidence, not in enforcement |
| S9-4 | No contract for an operator acting as a person without that person's delegation | FeltKit / AuthBoundry | **Missing upstream contract** (ADR 023). Not offered |
| S9-5 | FeltKit sessions recorded before this slice with an invented kind are refused | FeltKit | Intended. Migration says to reissue |
| S9-6 | AppBoundry's identity record has no installation field: isolation relies on a separate state database per installation | AppBoundry | Holds today: a token from one installation is unknown to another. It would not hold if installations ever shared a state database |
