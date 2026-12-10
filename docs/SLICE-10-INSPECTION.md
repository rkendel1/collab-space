# Slice 10 — Inspection: application-scoped authority and authorization evidence

Status: **inspection only. No implementation has been written.** This document records what the code does today, at the
pushed Slice 9 heads, and proposes who owns each change. Every proposal below needs the user's decision before coding.

## Starting points (verified with `git ls-remote`)

| Repository | Branch | Commit |
|---|---|---|
| FeltKit | `claude/slice-9-credential-audience` | `2246f58a3fb29f09bf1df12556b9f495e360ddef` |
| AppBoundry | `claude/slice-9-credential-audience` | `8817d41df542e75d41159cfed4d9ecdfd9b17a8d` |
| Collab Space | `claude/slice-9-credential-audience` | `ff9531db924049f28d0c107d01059cf318af7abf` |
| AuthBoundry | `main` (unchanged in Slice 9) | `c009db7` |

AppPort's role here is the capability contract that the AppBoundry hosts serve. It holds no credential logic in scope. There is
no local FeltDB checkout. FeltDB is inspected through its consumer in AppBoundry
(`packages/appboundry-host/src/managed.ts`, `state.ts`).

## Who accepts which credential, today

| Surface | Credential | Validated by | Application binding |
|---|---|---|---|
| FeltKit `/api`, `/appport`, `/mcp` | FeltKit session (Slice 9 audiences) | FeltKit `principalForToken` | `applicationId === app.name`, audience check (Slice 9) |
| AppBoundry artifact host (`appboundry-host`) `/api`, `/appport`, `/mcp` | `abs_`/`abb_` application sessions, `abo_` operator | `Identity` over the installation's FeltDB | Implicit: one application per installation, one state per installation |
| AppBoundry CLI host (`packages/cli`) `/apps/<sel>/mcp` | `APPPORT_MCP_TOKEN` (trusted-network mode) | `mcp-host.ts` `tokenMatches` | **None. One value for every hosted application** |
| AppBoundry CLI host `/apps/<sel>/capabilities/...` | network position plus `x-appport-scopes` (trusted-network mode) | `authority.ts` `trustedNetworkRequest` | **None** |
| AppBoundry CLI host, both of the above, authority mode | AuthBoundry `apt_` session, or `aga_` agent credential | AuthBoundry `GET /auth/session`; decisions via `POST /_authboundry/authorize/check` | Decisions are per hosted application (`<applicationId>.<permission>`). **Authentication does not check the session's tenant** |

FeltKit consumes no `apt_` credential. It asks AuthBoundry with an application-bound check credential
(`runtime/authboundry.ts`). The only `apt_` consumer is the AppBoundry CLI host (`authority.ts:158`). The artifact host's
`authority.ts` uses a check credential and an agent credential, with no `apt_`.

---

## S9-1 — host-wide trusted-network credential (AppBoundry CLI host)

**1. Implementation and call path**

- `packages/cli/src/mcp-host.ts`:
  - `handleMcpHostRequest` (≈ line 466) reads `configuredToken()` (line 299), which is `process.env.APPPORT_MCP_TOKEN`.
  - In trusted-network mode (`authorityState().state === "off"`), any bearer equal to that value is accepted for whatever
    `selector` the path names.
  - It then grants `caller = { kind: "scopes", scopes: grantedScopes() }`, where `grantedScopes()` (line 295) is
    `APPPORT_MCP_SCOPES`, also host-wide.
- `packages/cli/src/commands.ts`, `resolveHostCaller` (≈ line 3290) for the capability routes, in trusted-network mode:
  `scopes = trustedNetworkRequest(request) ? x-appport-scopes : []`.
  - `trustedNetworkRequest` (`authority.ts:618`) is true for a direct loopback peer, or for any peer when
    `APPPORT_TRUST_SCOPE_HEADER=always`.

**2. Actual enforcement boundary today**

- The host process. Any holder of the token can reach every hosted application with the host's scopes.
- Any local process can reach every application's capability routes with whatever scopes it names.
- The application is taken from the path selector. That is the target, never the credential's binding.

**3. Defect location**

- **Runtime:** the AppBoundry CLI host.
- **Contract:** the host has no per-application trusted-network binding.

**4. Reusable contracts**

- The application's durable host policy: `hostPolicy` in its external state (`commands.ts:179`), written by
  `appport host policy <application> --authentication …` (`commands.ts:1278`) and read on every catalog read (`authentication`
  on `PortableHostCatalogEntry`).
- The existing `HostCaller` `scopes` kind.
- The existing token checks: minimum length and constant-time comparison.

**5. Smallest safe correction (proposed)**

- Extend `hostPolicy` with a trusted-network binding:
  - **Command:** `appport host policy <application> --trusted-token-env <ENV_NAME> --trusted-scopes <scopes>`.
  - **Durable state:** only the variable's name and the scopes. It never holds the secret.
- **In trusted-network mode, for `/apps/<sel>/mcp` and `/apps/<sel>/capabilities/...` alike:**
  - The bearer must equal `process.env[<that application's ENV_NAME>]`. The length rule and constant-time comparison stay.
  - The caller's scopes are that application's bound scopes.
  - `x-appport-scopes` may narrow the bound scopes, from a trusted layer or loopback. It never widens them.
- An application with no binding is refused in trusted-network mode:
  - MCP answers 503 `TRUSTED_NETWORK_UNBOUND`, matching today's "disabled" answer.
  - Capability routes answer 401.
- **Separate tokens:** at start, and on every catalog read, two applications whose bindings resolve to the same token value
  are refused as misconfigured. Each application then needs its own token. Configuration cannot silently rebuild a host-wide
  credential.
- **Removal:** `APPPORT_MCP_TOKEN` and `APPPORT_MCP_SCOPES` stop granting anything.
  - When they are set, the host refuses to start with a migration message. It does not silently ignore them.
  - **No transition mode is proposed.** Any transition mode would bring host-wide trust back.
- **Installation:** the CLI host is one installation, its state directory. A binding's token lives in that host's
  environment, so another host accepts it only if an operator configures the same value there. Binding the token to an
  installation id would need S9-6's identity first (see below).

**6. Test that reproduces the old behavior (to be written first, on Slice 9 code)**

Two applications on one CLI host, with `APPPORT_MCP_TOKEN` set:

- The same bearer lists tools and invokes a capability on application A **and** on application B.
- A loopback request with `x-appport-scopes` invokes B's protected capability with no credential.

Both are expected to pass on `8817d41` and fail after the change.

**7. Compatibility and migration**

- **Breaking:** every trusted-network deployment of the CLI host must run `appport host policy … --trusted-token-env`
  for each application and set one variable per application.
- **Affected tests that configure `APPPORT_MCP_TOKEN`:**
  - `mcp-host.test.ts`, `synapse-host-harness.ts`;
  - `capability-server-contract.test.ts`, `http-bridge.test.ts`;
  - `authority-*.test.ts`.
- **Affected loopback workflows:** loopback capability calls with `x-appport-scopes`. Collab Space's cross-product e2e and
  FeltKit's parity harness drive the CLI host this way, and need the binding configured.
- Authority mode is unaffected.

---

## S9-2 — AuthBoundry `apt_` is not bound to an application

**1. Implementation and call path**

- **Issuance:**
  - `crates/runtime/src/mesh.rs:2038` `open_session` calls `SessionStore::create_session(tenant, identity, expires_at, None)`.
  - The `Session` record (`crates/storage/src/session_store.rs:36`) holds `{ id, identity_id, tenant_id, created_at,
    expires_at, revoked_at }`.
  - The credential is `apt_<tenant>.<session>` (`crates/boundary/src/request.rs:170–206`).
  - **There is no application field, and sign-in is not application-aware.**
- **Validation:**
  - `GET /auth/session` (`crates/server/src/server.rs:379`) runs `runtime.authenticate`, which checks the session against
    stored state, expiry and revocation.
  - It returns `ClientAuthContext` (`crates/boundary/src/context.rs:173`): `principal_id`, `principal_kind`, **`tenant_id`**,
    claims, capabilities and expiry.
- **Consumer:**
  - AppBoundry CLI host `authenticateCredential` (`packages/cli/src/authority.ts:158`) accepts any 200 with
    `authenticated: true`. It **never compares `tenant_id`** with the application's authority tenant.
  - It then asks `authorize/check` with the application's check credential and `principal_id` from that answer
    (`authority.ts:280`).
  - AuthBoundry's `fast_authorization_check` (`control_routes.rs:1695`) binds the check credential to its application, and
    evaluates the named principal in the application's authority tenant (`ApplicationRecord.authority_tenant_id`,
    `crates/storage/src/control_plane.rs:29`).

**2. Actual enforcement boundary today**

- **Authentication:** any live session in any tenant of that AuthBoundry.
- **Authorization:** per application, through the check credential and the capability `<applicationId>.<permission>`, for
  the principal id that AppBoundry asserts.
- **The defect:** AppBoundry asserts a principal id from one tenant into another tenant's decision.
  - Interactive principal ids are `prn_<hash(tenant|connector|subject)>` (`crates/runtime/src/resolution.rs:23`), so a
    collision across tenants is improbable.
  - Named principals, such as `agent:factory-service` (`control_routes.rs:2919`), are not tenant-qualified.
  - **Unverified:** whether a named principal can hold an `apt_` session.

**3. Defect location**

- **Contract (AuthBoundry):** a session cannot name an application. Sessions are a tenant's sign-in, shared by every
  application in that tenant by design.
- **Validator/consumer (AppBoundry):** the tenant that `/auth/session` reports is ignored.

**4. Reusable contracts**

- `tenant_id` in the `/auth/session` answer.
- `ApplicationRecord.authority_tenant_id`.
- The check-credential-bound decision.
- AuthBoundry's own precedent for a credential that is proven on the decision: `agent_credentials::authenticate_for_decision`,
  called from `fast_authorization_check`. It derives the principal and refuses tenant or application mismatches.

**5. Smallest safe correction: two options, user decision needed**

- **(a) Consumer-side tenant binding (AppBoundry only; no AuthBoundry change).**
  - Add a required `APPPORT_AUTHBOUNDRY_TENANT`, trusted runtime configuration, in authority mode.
  - `authenticateCredential` refuses an `apt_` whose `tenant_id` differs (401, recorded under S9-3).
  - Missing tenant configuration makes authority mode `misconfigured`, which already fails closed.
  - **Limit:** this checks the application's tenant, not the application. AuthBoundry still does not validate `apt_`
    against an application.
- **(b) Validator-side (AuthBoundry change, the better owner).**
  - `authorize/check` accepts the session credential next to the check credential, in a new header `x-authboundry-session`,
    following the agent-credential pattern.
  - AuthBoundry derives the principal from the session, and refuses a session whose tenant is not the application's authority
    tenant (`403 session_tenant_mismatch`) and any conflicting `principal_id`.
  - AppBoundry then stops asserting `principal_id` for sessions.
  - **Cost:** an AuthBoundry contract extension in Rust, with tests in `crates/server/tests`, and the consumer changes in
    AppBoundry. No new token format, issuer or policy engine.
  - **Limit:** still tenant-scoped, not per application.
- **Either way: per-application `apt_` binding is a missing upstream contract.** It would need application-aware sign-in and
  an application field on `Session`. I propose to **report it as blocked**, not to build it.
- **Recommendation:** (b), with (a)'s consumer check kept as defense in depth only if (b) cannot ship in this slice.

**6. Test that reproduces the old behavior**

Real local AuthBoundry, with tenants T1 and T2, and the application in T1:

- Sign in a T2 identity.
- Call the CLI host in authority mode with that `apt_`.
- **Today:** authentication succeeds, and the host proceeds to `authorize/check` naming T2's principal. The observable result
  is 403 (deny for an unknown principal) or worse, never 401.
- **After the change:** 401 before any decision is requested, and the refusal is recorded.

**7. Compatibility and migration**

- With (a): authority-mode hosts must set `APPPORT_AUTHBOUNDRY_TENANT`.
- With (b): AuthBoundry must be deployed first. The new header is additive, but AppBoundry would require it, so the deployment
  order is AuthBoundry, then AppBoundry.
- Sessions from the application's own tenant keep working.
- Platform-management flows are unaffected: control-plane routes use `x-authboundry-session` with owner checks, and the S9-4
  operator paths are unchanged.

---

## S9-3 — AppBoundry keeps no evidence of credential refusals

**1. Implementation and call path**

- **Artifact host (`packages/appboundry-host/src/http.ts`):**
  - `identify` (≈ line 150) throws `HostError("UNAUTHORIZED")` for a bearer that does not verify.
  - `identifyApi` (≈ line 133) does the same for an ended cookie session.
  - The Slice 9 audience refusals: an operator token on application sign-out (≈ line 283), and cookies or bearers of a kind
    that does not belong to the surface (`identity.ts`).
  - `/appport` and `/mcp` call `identify` (≈ lines 378–387).
  - All of these answer 401 or 403 and write nothing.
- **CLI host:**
  - `resolveHostCaller` (`commands.ts` ≈ line 3290) answers 401 for an invalid `apt_` or `aga_`, and 503 when unavailable.
  - `handleMcpHostRequest` answers 401 for a wrong token.
  - Neither writes anything.
- **FeltKit already records** `credential.refused` as an `auth` activity entry: `{surface, reason, kind, audience, expected, ref}`.

**2. Actual enforcement boundary today**

Enforcement is correct: refusals fail closed. **Evidence is absent.**

**3. Defect location**

The runtime, in both AppBoundry hosts.

**4. Reusable contracts (existing evidence models, no second ledger)**

- **Artifact host:** `_appboundry_audit` (`admin.ts:34`, entry built by `#audit`, line 77).
  - It is read by `appboundry admin audit` (`admin.ts:269`), carried in backups (`backup.ts:12`), and declared in
    `HOST_COLLECTIONS` (`managed.ts:516`).
- **CLI host:** the application's invocation records, `records` in its external state (`PortableAppInvocationRecord`, read by
  `host usage` and `host verify`).

**5. Smallest safe correction (proposed)**

- **Artifact host:** write a `credential.refused` audit entry in its own FeltDB transaction **before** sending the refusal.
  - Actor: `unauthenticated`.
  - `details`:
    - `{ surface, reason, kind?, audience?, expected, application, installation, requestRef }`;
    - reason codes:
      - `invalid` (unknown, signed out or revoked; revoked sessions are deleted and so indistinguishable);
      - `expired`;
      - `audience`;
      - `unsupported_kind`;
      - `wrong_installation` (once S9-6 lands);
    - field names aligned with FeltKit's `credential.refused`.
  - Kind and audience are recorded only when the token resolves to a stored record. Nothing about the token itself is stored:
    no token, prefix, hash, cookie or header.
- **CLI host:** append a `status: "refused"` record to the target application's `records`.
  - Fields: credential kind (`trusted-network` / `apt_` / `aga_`), reason, the AuthBoundry decision id when there is one,
    request ref, and time.
  - An unknown selector has no application to record against. It is answered without evidence, and this is documented.
- **Persistence failure:** the request is still refused with the same status. The response carries
  `evidence: "unrecorded"` and a non-secret log line is written. The response never says or implies that evidence was recorded.
- **No record** is written for a request with no credential (anonymous).
- **Not fabricated by callers:** only server-derived values are recorded. A caller cannot write audit entries; the admin
  routes need an operator.
- **Risk:** this adds an unauthenticated write path. A flood of bad credentials grows the audit log. I propose to record
  every refusal in this slice and register volume and retention as a risk, rather than add a rate limiter.

**6. Test that reproduces the old behavior**

- On `8817d41`: present an invalid bearer, an expired session, and an operator token to application sign-out.
- Assert that `admin audit` shows nothing new.

**7. Compatibility and migration**

- Additive. Existing audit consumers see a new action name.
- Backups grow.
- No breaking change.

---

## S9-6 — installation identity and isolation (AppBoundry artifact host, FeltDB)

**1. Implementation and call path**

- An installation is one FeltDB state:
  - **Local:** a state directory, opened by one process (`state.ts:97` `OPEN`, `state.ts:153–176`), and bound to its
    application id and backend at first open (`state.ts:162`).
  - **Managed:** a FeltDB application environment, `FELTDB_APPLICATION_ID` plus `FELTDB_ENVIRONMENT` (`managed.ts:8–11`).
    - Its data key, `FELTDB_TOKEN`, is a credential **FeltDB scopes to that environment**.
    - A runtime lease (`_appboundry_runtime/lease`, `managed.ts:25–28`) refuses a second runtime, and fences every
      transaction with the lease version.
- **Records:** sessions, users, operators, audit and tenancy carry **no installation field** (`managed.ts` `HOST_COLLECTIONS`).
- **The installation's only identity** is its `stateDir` path, used for example to scope browser cookie names
  (`browser-session.ts:55`). The path is not stable: it changes if the directory moves, and in managed mode it is only the
  binding file.

**2. Actual enforcement boundary today**

- **Managed:** FeltDB's environment-scoped data key, plus the lease. **That is a store authorization primitive, not
  convention.**
- **Local:** filesystem ownership plus the process lock.
- **Two installations cannot serve from one store at once:** the second is refused by the lease, or by the open lock.
- **Unprotected cases:**
  - A store copied byte-for-byte into another installation would accept the original installation's tokens. This is not a
    backup restore: backups drop sessions (`backup.ts:12`).
  - Nothing stamps or checks an installation identity.

**3. Defect location**

- **AppBoundry runtime and contract:** there is no stable installation identity, and records are not stamped.
- **FeltDB:** the isolation primitive exists, but it is the **environment**. FeltDB has no primitive for several installations
  sharing one environment, and AppBoundry's one-runtime-per-environment lease forbids it by design.

**4. Reusable contracts**

- The managed binding record and the local state metadata, both written once at first open: the identity can live there.
- The lease.
- `Identity` session records.
- `_appboundry_audit`.

**5. Smallest safe correction: user decision needed**

The requirement "two installations sharing one store, both working independently" conflicts with the current architecture,
where installation = FeltDB environment and a single lease holder. Two readings:

- **(A) Installation = FeltDB environment stays the boundary (recommended).** Add, in AppBoundry:
  1. **A stable installation id** (`ins_<random>`), written once at first open into the state's binding metadata.
     - It is verified on every open against trusted runtime configuration where given (`APPBOUNDRY_INSTALLATION_ID`).
     - Missing identity on a legacy state is minted once, recorded in the audit log, and reported by `admin status`. This is
       the explicit migration.
     - A configured id that does not match fails closed.
  2. **Stamping:** sessions, operators, users and grants, and audit entries, get `installation`.
  3. **Enforcement:** token resolution, revocation, sign-out, grants, tenancy and audit reads and writes are scoped to it.
     A record with a different installation is treated as nonexistent, and the refusal is recorded as `wrong_installation`.
  4. **Adversarial test:** two installations over one shared store, written by a raw copy or by pointing both at one local
     FeltDB with the lease bypassed through the test-only `noLease` path that already exists for inspection.
     - It proves A cannot read, mutate, revoke or resolve B's records, nor impersonate B, nor write evidence as B.
     - A real concurrent shared store stays refused by the lease, which is tested as the production behavior.
- **(B) Truly shared environment with partitioned installations.**
  - This means record-level multi-installation tenancy inside AppBoundry, with per-installation leases over one FeltDB
    environment.
  - In effect it is a second isolation layer over FeltDB's environment primitive, which the slice rules out ("no second
    storage layer").
  - The FeltDB primitive it would need is an environment-scoped sub-namespace with its own data key. That primitive does not
    exist in the FeltDB version AppBoundry consumes.
  - **(B) would be reported as blocked by a missing FeltDB primitive.**
- **Recommendation:** (A) now, with (B) recorded as blocked upstream.

**6. Test that reproduces the old behavior**

- Copy installation A's local state directory to B.
- Open B and present A's `abs_` token: today it resolves (200), because records carry no installation.
- After (A): 401 `wrong_installation`, with evidence.

**7. Compatibility and migration**

- Legacy states get an id minted on first open. This is explicit, recorded and visible in `admin status`.
- Deployments that set `APPBOUNDRY_INSTALLATION_ID` are verified against it.
- Backups carry the id, and a restore into a new installation keeps the new installation's id (sessions are dropped already).
- **Rollback:** older AppBoundry ignores the extra field.

---

## Decisions (recorded before implementation)

| Question | Decision | Consequence in the implementation |
|---|---|---|
| S9-1: transition mode for the host-wide token | **None.** `APPPORT_MCP_TOKEN`, `APPPORT_MCP_SCOPES` and `APPPORT_TRUST_SCOPE_HEADER` refuse startup | an operator must bind each application before upgrading (AppBoundry `docs/migration-slice-10.md`) |
| S9-2: where the session's tenant is enforced | **Option B: AuthBoundry.** The session travels on `authorize/check`; AuthBoundry refuses a foreign tenant before any decision | AuthBoundry is deployed before AppBoundry; AppBoundry does not simulate the check |
| S9-6: the installation boundary | **Option A: the FeltDB environment**, one runtime per environment | a local byte-for-byte copy of a state directory is the open gap (blocked, see SLICE-10-APPLICATION-SCOPE.md §5) |

The remote heads were re-checked with `git ls-remote` before any code was written. They were unchanged from the table
above.

## Proposed ownership

| Finding | Repository that changes | What | Repositories that do not change |
|---|---|---|---|
| S9-1 | AppBoundry (`packages/cli`) | per-application trusted-network binding in `hostPolicy`; remove host-wide token | FeltKit, AuthBoundry, AppPort |
| S9-2 | AuthBoundry (option b) and AppBoundry `packages/cli` consumer; or AppBoundry only (option a) | session proven on the decision / tenant check | FeltKit (consumes no `apt_`) |
| S9-3 | AppBoundry (both hosts) | refusal evidence in `_appboundry_audit` / application `records` | FeltKit (already records; field alignment only if parity shows a difference) |
| S9-6 | AppBoundry (`appboundry-host`) | installation identity, stamping, scoped resolution | FeltDB (blocked for option B only) |
| Conformance | FeltKit `tests/e2e/capabilities-parity.test.mjs` | extend the Slice 9 harness | — |
| Docs, matrix, evidence | Collab Space | this branch | — |

FeltKit's runtime is expected to need **no** change. Its sessions are already application-bound (`applicationId`), its MCP has
no host-wide token, and it already records refusals. That will be confirmed by the parity cases, not assumed.

## Out of scope (unchanged risks)

- S9-4 and S9-5.
- R2–R5 and E1–E3.
- Signed receipts and provider key discovery.
- AppBoundry lifecycle.
- New IdPs or credential formats.
