# Slice 10: application-scoped authority, refusal evidence and installation identity

This report covers what Slice 10 changed, what was tested, and what is still open. The findings are described in
SLICE-10-INSPECTION.md, and the user's decisions are recorded there. Operator steps are in AppBoundry
`docs/migration-slice-10.md` and MIGRATION-SLICE-10.md. Status and evidence are in STATUS.md and EVIDENCE.md.

| Item | Classification | Basis |
|---|---|---|
| S9-1: host-wide trusted-network credential | **implemented, verified** | real-host tests in AppBoundry (`trusted-network-application-scope.test.ts`, `mcp-host.test.ts`, and every migrated test); the Slice 9 reproduction now fails as intended |
| S9-2: `apt_` not bound to the application's tenant | **implemented, verified** for tenant alignment. `apt_` is **still not application-bound**, by design | AuthBoundry integration tests (`agent_credentials.rs`, 7 new) and an AppBoundry test against the real AuthBoundry process |
| S9-3: no refusal evidence in AppBoundry | **implemented, verified** in both AppBoundry hosts, persistence failure included | `credential-refusal-evidence.test.ts`, `authority-boundary.test.ts`, `trusted-network-application-scope.test.ts`, and parity against FeltKit |
| S9-6: installation identity outside the copyable store | **partially verified; blocked** for a byte-for-byte copy of a local state | `installation-copy.test.ts`: restart and backup restore hold; a raw copy is a documented known gap (§5) |

## 1. S9-1: per-application trusted-network bindings (AppBoundry CLI host)

**Before** (reproduced on `8817d41`, `docs/evidence/slice-10/`): with one `APPPORT_MCP_TOKEN`, the todos token listed and
used notes's four tools over MCP (200). A loopback request wrote to notes with `x-appport-scopes` alone (201).

**Now:**
- A binding belongs to one application. It is set with `appport host policy <app> --trusted-token-env VAR --trusted-scopes
  <list|declared> [--trusted-loopback]`, or with the same flags on `app deploy`, `app start` and `host add`.
- The catalog stores only the variable's name, the scopes and the loopback flag, never the token.
- `--trusted-unbind` removes a binding.
- The binding reuses the existing `hostPolicy` record. There is no new store and no new endpoint.

| Request | MCP (`/mcp/<app>`) | Capability route |
|---|---|---|
| No credential | 401 before any lookup, so an unknown or unbound application looks like a bound one | anonymous: public capabilities only; a permissioned capability gets 403 `missingScopes` |
| The application's own token | the bound scopes | the bound scopes |
| Another application's token | 401: it is not a credential for this application; refused and recorded in the target's records | 401 on the route and invoke, the same. A **nested** call from one application into another is 403 `CREDENTIAL_APPLICATION_MISMATCH` |
| An application with no binding, with any bearer | 503 `TRUSTED_NETWORK_UNBOUND` | refused |
| `x-appport-scopes` | intersected with the binding (narrows only) | the same |
| Loopback, no token | never (MCP takes only the application's token) | only with `--trusted-loopback`, and only within the binding |

**Refused at startup:**
- `APPPORT_MCP_TOKEN`, `APPPORT_MCP_SCOPES` and `APPPORT_TRUST_SCOPE_HEADER` are refused, and the message names the
  migration step.
- Two applications whose bindings resolve to the same token are refused.
- A binding cannot name host configuration (`APPPORT_AUTHBOUNDRY_*`, `FELTDB_*`, `APPBOUNDRY_*`).

**Nested calls:**
- A portal's trusted-network caller is bound to the portal. A nested call to another application is refused with 403.
- Tests that relied on the old behaviour call the target directly with its own binding.

**Tests:**
- `trusted-network-application-scope.test.ts` (9 tests) covers:
  - a token for todos works on todos and is refused by notes, on both surfaces;
  - narrowing only;
  - unbound applications fail closed;
  - duplicate tokens refuse startup;
  - each legacy variable refuses startup;
  - reserved variable names;
  - refusal with unwritable evidence.
- `mcp-host.test.ts` (13 tests) has the anonymous-before-lookup case.
- About 60 existing tests now bind their applications explicitly. Three more were found by the full suite and fixed:
  `artifact-formats`, `pr206` and PR58 (`pr57-provider-boundary-e2e`). PR58 now asserts both halves:
  - without the bound token, `x-appport-scopes` gets 403;
  - with it, the portal's own authentication answers.

## 2. S9-2: AuthBoundry enforces the session's tenant

**Contract** (AuthBoundry `docs/ENFORCEMENT.md`, "Session-proven decisions and tenant alignment"):
- `POST /_authboundry/authorize/check`, with the check credential (`abc_`), may carry
  `x-authboundry-principal-session: apt_…`.
- AuthBoundry resolves the session the way `GET /auth/session` does.
- It refuses before any decision or evidence is written:

| Session | Answer |
|---|---|
| Valid, tenant = the application's authority tenant, principal = the asked principal | the decision, with `executor {proven: true, method: "principal_session", principal_id, tenant_id}` |
| Tenant ≠ the application's tenant | 403 `principal_session_tenant_mismatch` |
| Expired, revoked (`DELETE /auth/session`), unknown, malformed, relabelled tenant, not `apt_` | 401 `principal_session_invalid` |
| For a different principal than the one asked about | 403 `principal_session_mismatch` |
| Together with an agent credential | 400 `ambiguous_principal_proof` |
| Without the check credential | 401 `check_credential_required` |

**Other AuthBoundry behaviour:**
- `GET /auth/session` with a check credential is tenant-checked the same way. Without one it is unchanged.
- The agent-credential path is unchanged.
- An application that requires an agent credential still refuses a session alone (`agent_credential_required`).

**Named principals:**
- A non-human principal (e.g. `agent:named`) holds an `apt_` session when an external identity is bound to it.
- Such a session decides for that name, and is refused across tenants like a human's.
- Principals registered over HTTP get `prn_` ids.

**What stays true:**
- **Same-tenant access to another application** is a policy decision, not a refusal (tested).
- **`apt_` is tenant-scoped, not application-bound.** A session from tenant A works on every application of tenant A
  that grants it. This is documented, not claimed fixed.
- **The legacy path** (asserting a principal with no session) fails closed for a foreign principal. Principal records
  carry their tenant, so the result is `authority_unavailable`. Granting a foreign principal is refused (503).

**The AppBoundry consumer:**
- The host sends the session it authenticated. It accepts an allow only with the proven executor for that principal.
  Otherwise the answer is 503: "upgrade AuthBoundry before AppBoundry".
- A deny is final without proof.
- A foreign-tenant session is refused on the direct route and on MCP, and recorded with reason `tenant`.

**Tests:**
- AuthBoundry `cargo test --workspace`: 593 passed, 0 failed. This includes 7 new tests in `agent_credentials.rs`
  (40/40). It runs against the real server, stores and FeltDB bridge.
- AppBoundry `authority-boundary.test.ts`: "refuses a session of another tenant before it authorizes anything, on every
  path, and records why (Slice 10)". It passes against the in-process double **and the real AuthBoundry process**
  (`AUTHBOUNDRY_DIR`).

## 3. S9-3: refusal evidence

**Single-application host (`appboundry-host`):**
- A credential refused on `/api`, `/appport` or `/mcp` is written to `_appboundry_audit` with:
  - `action: "credential.refused"`, actor `unauthenticated`, target = surface;
  - details `{surface, transport, reason, expected, httpStatus, outcome: "refused"}`.
- Reasons: `invalid`, `expired`, `audience` (an operator token, or a browser session as a bearer).
- An ended browser cookie is recorded with `transport: "cookie"`.
- A request with no credential records nothing.

**CLI host:**
- Refusals go into the target application's invocation records with protocol `AppBoundry/credential-refusal/1`:
  - kind: `trusted-network`, `apt`, `aga`;
  - reason: `unauthenticated`, `tenant`, `application`, …;
  - the capability, when known;
  - the status.

**Never recorded:** the token, any fragment of it, a hash or other derived value, cookies, authorization headers, or
exception text. The tests search the audit, the backup and the response for the token and its fragments.

**If the record cannot be written:**
- The answer is the same refusal with the same status, marked `evidence: "unrecorded"` (asserted on both hosts).
- The host logs only the error code.

**Flood risk (registered, not mitigated):**
- Each refused request writes one record. An unauthenticated caller can grow the audit without bound.
- No rate limiter or retention was added in this slice (§6).

**Parity:** FeltKit's fifth parity test compares the evidence on both runtimes (§4).

## 4. Conformance (FeltKit `tests/e2e/capabilities-parity.test.mjs`)

The new test, "credential refusal evidence answers the same", runs against a real FeltKit server and a real AppBoundry
host built from the Slice 10 branch.

**On both runtimes:**
- The application bearer is 200 and records nothing.
- No credential records nothing.
- An operator credential gets 401 on `/api`, `/appport` and `/mcp`, with `credential.refused`, reason `audience`, once
  per surface.
- No presented credential, and no 12-character run of one, appears in either store.

**Intentional differences:**
- **Unknown and revoked credentials:** AppBoundry records them (`invalid`); FeltKit does not.
- **Token-derived refs:** FeltKit records a public `ref` derived from the token. AppBoundry records no derived value.

**Not comparable**, because FeltKit has no counterpart:
- per-application bindings;
- the CLI host's records;
- AuthBoundry session proof.

These are covered in AppBoundry and AuthBoundry against real services. Delegation, operator, platform and revocation
cases are unchanged by Slice 10 and keep their earlier coverage.

## 5. S9-6: installation identity (blocked for a raw local copy)

The instruction was: "an installation ID stored only inside FeltDB is not a security boundary." A copy carries such an
id with it. The inspection's option A (an id in the state metadata) therefore does not establish an identity outside
the copyable store, and it was **not** built.

**Verified** (`installation-copy.test.ts`, real host processes):

| Scenario | Result |
|---|---|
| Restart of the same installation | user and operator credentials still work |
| Backup restored with `restoreBackup` into another directory | the original's user tokens get 401 on read and write; `/api/session` principal is `null`; its operator token is refused on the admin channel; new sign-ins work; each refusal is recorded (at least 6 `credential.refused`) |
| **Byte-for-byte copy of a local state directory** | **the copy accepts the original's user and operator tokens.** Asserted as a KNOWN GAP, so a fix will flip the test |

**Why restore holds:** backups exclude `_appboundry_sessions` and `_appboundry_runtime`.

**Why the raw copy does not:**
- Sessions are stored as plain `sha256(token)`.
- Nothing outside the copied bytes takes part in resolving them.

**Managed mode:**
- The FeltDB environment, its environment-scoped data key and the lease bound an installation.
- A byte-level copy between environments by the FeltDB authority itself was not tested. Its result is **unknown**.

**Capability required:**
- **What:** a per-installation secret held outside the copyable store. Two forms would work:
  - (a) a host-provided secret, such as an environment variable, a file outside `stateDir`, or the OS keychain;
  - (b) a FeltDB-provided environment identity or secret that is not part of the data a copy carries.
- **How it is used:** to key credential digests (HMAC instead of plain SHA-256), so that a copied digest is useless
  without the original's secret.
- **Cost:** adopting it invalidates existing sessions once, which needs an explicit migration.
- **Where (b) would live:** no FeltDB primitive provides (b) today.
- **What (a) needs:** a product decision on where the secret lives, and on what an operator does when it is lost.

**S9-6 is not fixed.**

## 6. Risks (register)

| # | Risk | State |
|---|---|---|
| R10-1 | Unauthenticated evidence-write flood (both AppBoundry hosts; FeltKit for live misplaced sessions) | open; registered by instruction, no limiter or retention added |
| R10-2 | Deployment order: a Slice 10 AppBoundry with an older AuthBoundry answers 503 for permissioned capabilities (fails closed). Unpermissioned capabilities rely on the tenant check of `GET /auth/session` | documented: deploy AuthBoundry first |
| R10-3 | `--trusted-loopback`: any local process can act within that application's binding without the token | opt-in per application, documented |
| R10-4 | `apt_` is tenant-scoped, not application-bound | by design; documented in AuthBoundry `ENFORCEMENT.md` |
| R10-5 | A raw copy of a local state directory accepts the original's credentials | blocked (§5) |
| R10-6 | FeltKit refusal evidence carries a token-derived `ref`; AppBoundry's does not | intentional difference, recorded in FeltKit `CAPABILITIES-PARITY.md`; aligning would change FeltKit's operator tooling |
| R10-7 | `host policy` serves the catalog in the calling process after writing the binding, so a policy change on a host run by another process must be made with that process stopped (found by PR58) | existing CLI behaviour, unchanged; noted in the migration |
