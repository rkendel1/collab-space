# Slice 6 — Inspection (step 0)

**Status:** inspection only. No code was changed while this document was written.
**Date:** 2026-12-10.
**Collab Space starting point:** branch `claude/slice-5-appboundry` at `c5ea4bc`. This document is on `claude/slice-6-interop-trust`.

Everything below was read from the checked-out source or observed by running it. A claim from an exploration pass was checked against the cited lines before it went in. **Verified** means read in source or observed live. **Inferred** means read in source but not exercised.

---

## 1. Repositories as inspected

| Repo | Remote | Branch | Commit | Tree | Packages |
|---|---|---|---|---|---|
| AppPort | `github.com/rkendel1/appport` (private) | `main` | `c34f85c` (2026-12-06) | clean | protocol 1.8.0 · core 1.14.0 · server 1.5.1 · client 1.2.0 · authorization 1.4.0 · sdk 1.14.0 · testing 1.7.0 · mcp 1.5.1 · integration 1.2.8 · schema 1.2.2 · cli `appport` 1.4.4 |
| AppBoundry | `github.com/rkendel1/appboundry` (private) | `main` | `a27e6ed` (2026-12-09) | clean, no `node_modules` | `@appport/appboundry` 1.16.0; host/runtime/companion/agent/route 0.1.0 |
| FeltKit | `github.com/rkendel1/feltkit` (private) | `main` | `0278cb1` "Release 0.6.3" | clean | `@feltdb/feltkit` 0.6.3, `create-feltkit` 0.6.3 |
| AuthBoundry | `github.com/rkendel1/authboundry` (private) | `main` | `c009db7` (fast-forwarded from `579216d` during this inspection) | clean | `@authboundry/core` 1.21.0, `authboundry` 2.21.0, bridge 0.1.4, local 0.2.0 |
| Collab Space | `github.com/rkendel1/collab-space` | `claude/slice-5-appboundry` | `c5ea4bc` | clean | `@feltdb/feltkit` 0.6.3 installed |
| Meetings (reference, read-only) | `rkendel1/meetings` | `claude/gallant-cannon-k8j6e9` | `b24ec4a` | — | FeltKit app |

AuthBoundry moved during the inspection. Its two new commits are `c5de0b8`, which is **breaking**: a delegation now answers only a request that names its delegator. The other is `b41ffaa`: "bind named delegators, project the deciding grant". The `on_behalf_of`/`delegation_id` reading below reflects `c009db7`.

**Runtimes:**
- Node v26.15.0 (`/opt/node26`) and pnpm 10.28.0.
- FeltDB 0.26.0 (local).
- Installed AppBoundry CLI 1.16.0.
- cargo 1.97.0 is installed, but there is no AuthBoundry `target/` directory and no vendored crates. A Rust build needs crates.io, so AuthBoundry server changes cannot be verified offline.

**Verification commands that exist:**

| Repo | Command | Needs |
|---|---|---|
| AppPort | `pnpm test` (vitest), `pnpm typecheck` | `pnpm install` |
| AppBoundry | `pnpm test` (vitest), `pnpm typecheck` | `pnpm install` |
| FeltKit | `npm test` (sdk + create-feltkit), `npm run typecheck`, `npm run test:e2e` | `npm install` |
| AuthBoundry | `npm test` (fragments, FeltDB version, integration), `npm run test:appport-conformance` (`run-matrix.sh`) | cargo build plus network |
| Collab Space | `npm test` (51), `npm run test:e2e` (cross-product, artifact), `scripts/artifact-container-smoke.sh` | FeltDB, AppBoundry CLI, Docker |

**AppPort conformance:**
- `npx appport conformance` is documented but **not implemented**.
- The lists in `conformance/appport-1/*.ts` are not imported anywhere.
- The working suite is `describeTransport()` in `packages/testing/src/conformance.ts`.

---

## 2. Concern matrix

| Concern | AppPort | AppBoundry | FeltKit | AuthBoundry | Decision |
|---|---|---|---|---|---|
| **App identity** | The manifest's `application.id` is checked against the discovery document by `discover()`. It is unsigned; `contractDigest` only checks freshness. The calling application is **not on the wire**. | The binding names `provider.applicationId`, but the host **never checks it against the provider manifest's `application.id`** (`capabilities.ts`). The consumer id is the installation's own app id, recorded in the outbound ledger. | `app.integration` has a base URL only; there is no provider identity concept. The caller's app id is not sent. | Applications are control-plane records that authenticate with a check credential. **There is no application principal** (`PrincipalKind = Human, Agent, Service`). | Provider identity comes from the operator binding and is **verified against the fetched manifest** on both runtimes, so a mismatch refuses the call. The caller's application id is recorded in the caller's ledger only. It is not asserted on the wire, because nothing could verify it there. |
| **Provider binding** | `RequirementManifestEntry` and `AuthorizedCapabilityBinding` exist in core (`binding.ts`), with an in-process `context.invoke`. | `requires` in the app plus an operator bindings file `{capability, version, provider{applicationId,url}, credential\|credentialEnv, grant?, timeoutMs?}`. Unknown keys are ignored. | **None for capabilities.** `ctx.capabilities` is refused with CONFIGURATION (`runtime/required-capabilities.ts:100-108`), and the runtime never reads `requires`. `app.integration` is a REST connector configured in code (baseUrl env plus `credential-ref:`). | Grants bind principal → capability. A binding is not a grant. | **One mechanism:** `requires` in the app plus an operator bindings file, with the **same file format on both runtimes**. FeltKit's runtime implements `ctx.capabilities` from that file, reusing the shared `required-capabilities.ts` types. `app.integration` stays for plain REST APIs. |
| **Invocation** | Envelope protocol `appport/1`; `client.call` returns `output` only. | `ctx.capabilities.invoke` → AppPort client with `Bearer <binding.credential>`, requestId `req_<ULID>` (not recorded), traceId `<hostRequestId>.<attempt>`, timeout. | `ctx.integrations.invoke` is a `fetch` with no envelope and returns the raw body. Collab Space builds the AppPort envelope itself (`feltkit/promotions.ts`). | — | **Same call on both:** `ctx.capabilities.invoke(name, version, input)`. Each runtime builds the envelope through the AppPort client. App code stops building envelopes. |
| **Principal identity** | `Principal.type` is `user\|service\|device\|application`; there is no `agent`. `InvocationContext.actor` is a claim. | `user\|agent\|service\|application`, set by the operator. `agent` maps to `application` on AppPort. Principals are re-resolved on each request. | `user\|agent\|service`. `feltkit session create` defaults to `agent`. | Human/Agent/Service principals; the decision echoes `principal_id`. | The provider-side principal is whatever **the provider** resolved from the binding credential. The caller never sends one. The consumer-side initiator (the user or agent who triggered the action) stays in the consumer ledger. |
| **Authorization result** | `AppSuccessResponse.authorizationDecision?: {decisionId, evidenceId?, authorizer, capability, principalId?, sessionId?}` (`protocol/src/authorization.ts:21-38`). **It is not in spec §9.2 or `envelope.schema.json`** (`additionalProperties:false`). **The reference parser drops it** (`validate.ts:230-236`), and so does replay (`application.ts:1310-1313`). Core **synthesizes** one when the authorizer returns none (`application.ts:943-954`). | It drops the provider's decision; the guest sees `{outcome, value, outboundId, attempt}`. As provider, its authorizer supplies none, so core synthesizes one with `sessionId: "principal:<id>"`. | `integrations.invoke` returns the raw body, so the decision survives by accident. As provider, `feltkit-policy` allows and core synthesizes `dec_trace_…`. With a delegated authorizer, AuthBoundry's decision id is used. | `POST /_authboundry/authorize/check` returns `{decision, application_id, principal_id, capability, reason, authority_revision, decision_source, decision_id, …}`. It is **unsigned** and has no timestamp. There is no JWKS, and no cross-deployment verification (federation is future work). | **Receipt = provider's `authorizationDecision`, added to the AppPort spec and schema as an optional, additive field.** The parser preserves it, and the runtime (never the app) extracts it into the outcome and the ledger. Add `principalType`, `decidedAt` and `grantRef` as optional fields. Absent fields stay absent: **they are never fabricated**. A **signed** receipt is an upstream blocker (§5). |
| **Evidence** | `evidenceId?` is optional and seldom set. | Ledger `_appboundry_outbound`, written before send: consumer, capability, provider app id, grant, initiator, `inputSha256`, input, attempts (requestId = traceId, outcome, error, consumer `authority`), result. **No provider decision.** | Ledger `_feltkit_integration_calls` stores `output` **unredacted** (`integrations.ts:384`). No outbound capability ledger. | `ApplicationAuthorizationEvidence` is stored per decision, plus the audit log. | Extend the **existing** ledgers; there is no new audit system. AppBoundry stores the provider receipt and provider requestId on each attempt. FeltKit gets a `_feltkit_capability_calls` ledger with the same record shape, beside the existing integration ledger. It is the FeltKit equivalent of `_appboundry_outbound`, not a second system on either runtime. No credentials, no session ids, input as a digest. |
| **Browser sessions** | — | **Bearer only.** `abs_` tokens are kept by sha256, with a fixed expiry and no renewal. **No cookie, CSRF or SameSite support anywhere in `appboundry-host`** (grep verified). Collab Space therefore keeps the bearer in `localStorage` (the Slice 5 `__COLLAB_SPACE_HOST__` flag). The separate `appport` CLI control-plane runner has an `appboundry_session` cookie on another code path (`packages/cli/src/commands.ts:1925-1950`). | HttpOnly cookie `__Host-fk_session` (Secure) / `fk_session`, `SameSite=Lax`, CSRF header `x-feltkit-csrf` = HMAC(authSecret, sha256(token)), Origin check on unsafe methods, `POST /api/auth/cookie` exchange, sign-out clears it. 7-day TTL, no sliding renewal, SSE rechecked every 15 s. | Not a browser session provider here. | **The AppBoundry host implements FeltKit's cookie contract** (same endpoint, header and `/api/session` fields), so the unchanged FeltKit browser client works in cookie mode and Collab Space **drops the bearer flag**. Machine bearer stays as it is. |
| **Revocation** | — | `disableUser` deletes sessions; principals are re-resolved on each request, so revocation takes effect on the next request. SSE is checked at connect only. | Session lookup on each request; revocation on the next request; SSE rechecked every 15 s. | Fresh decision on each request; `authority_revision`. | Keep next-request semantics on both hosts. The cookie path must use the same session table, so revoking deletes the session behind the cookie. Conformance tests prove it on both hosts. |
| **Error semantics** | 17 codes plus `vendor.CODE` extensions. No `UNAVAILABLE`. Outcome classes: succeeded/rejected/failed/unknown. | refused (NOT_DECLARED, CAPABILITY_UNAVAILABLE, NOT_GRANTED, …), failed UNAVAILABLE (connect errors only), failed with the provider code, unknown (timeout, non-JSON, other transport errors; **a 401 with an empty body becomes unknown**). Error `details` and `retryable` are dropped. | Integrations: UNAVAILABLE / OUTCOME_UNKNOWN / UPSTREAM_REJECTED (body truncated to 200 characters). Collab Space recovers Meetings' code **by regex over that text**. | `decision` plus `reason`. | **One outcome shape on both runtimes** (`CapabilityOutcome` from the shared `required-capabilities.ts`). The provider's machine code is carried as a field, never parsed from text. The ten negative cases of the spec map to distinct `(outcome, code)` pairs (§3). |
| **Test parity** | `describeTransport()` conformance. | Host vitest suites with an inline fake provider. `createArtifactTestApp` runs artifacts on the reference host. | `createTestApp` is in-process, with no HTTP limits, no AppBoundry rules and no capabilities. Parity tests exist for tenancy, ownership, crypto token, model, actions, contract and transactions. **No integration or capabilities parity test.** | `run-matrix.sh` (cargo). | A **shared capability-conformance suite** that runs one case list against both real hosts, with a real provider over HTTP. Differences are classified in a parity table. |

---

## 3. Negative cases: today versus target

These are the spec's cases. "Today" is the AppBoundry path from Slice 5. FeltKit has no capability path today, and its integration path collapses several of these cases together.

| Case | AppBoundry today | FeltKit integration today | Target `(outcome, code)` on both |
|---|---|---|---|
| No binding | refused `CAPABILITY_UNAVAILABLE` | CONFIGURATION (env missing) | refused `CAPABILITY_UNAVAILABLE` |
| Wrong binding (provider id ≠ manifest) | **not detected** | not detected | refused `PROVIDER_MISMATCH` |
| Unknown capability (undeclared by the app) | refused `NOT_DECLARED` | — | refused `NOT_DECLARED` |
| Capability not offered by the provider | failed `UNKNOWN_CAPABILITY` | UPSTREAM_REJECTED + regex | failed `UNKNOWN_CAPABILITY` |
| Provider unavailable | failed `UNAVAILABLE` (connect errors) | UNAVAILABLE | failed `UNAVAILABLE` |
| Provider rejects the principal (bad credential) | **unknown** (401 with an empty body) | UPSTREAM_REJECTED | failed `UNAUTHORIZED` |
| Principal revoked | as above | as above | failed `UNAUTHORIZED` on the next call |
| Resource inaccessible | failed `NOT_FOUND`/`FORBIDDEN` | regex | failed `NOT_FOUND`/`FORBIDDEN` (provider's own code) |
| Malformed response | failed `INVALID_REQUEST` (inferred) or unknown | UNAVAILABLE/OUTCOME_UNKNOWN | failed `MALFORMED_RESPONSE` |
| Unsupported protocol version | failed `UNSUPPORTED_VERSION` (inferred) | — | failed `UNSUPPORTED_VERSION` |
| Timeout | unknown | UNAVAILABLE/OUTCOME_UNKNOWN | unknown `TIMEOUT` |

`PROVIDER_MISMATCH` and `MALFORMED_RESPONSE` are runtime outcome codes, not AppPort wire codes, so they need no protocol change.

---

## 4. Decisions

### 4.1 Unified invocation contract (P1)
- **Contract.** Apps declare `requires: [{capability, version}]`, which they already do on AppBoundry. They call `ctx.capabilities.invoke(capability, version, input)` and receive `CapabilityOutcome`. The `CapabilityOutcome` shape is extended with two runtime-filled fields: `provider` and `receipt`.

  ```ts
  type CapabilityOutcome =
    | { outcome: "succeeded"; value; outboundId; attempt; provider: ProviderRef; receipt: Receipt | null }
    | { outcome: "refused" | "failed" | "unknown"; code; message; retryable?; details?; outboundId?; provider?: ProviderRef; receipt?: Receipt | null };
  type ProviderRef = { applicationId: string; requestId: string };       // requestId = the AppPort requestId the runtime sent
  type Receipt = {                                                     // the provider's authorizationDecision as received, no field invented
    decisionId: string; authorizer: string; capability: {name; version};
    principalId?: string; principalType?: string; grantRef?: string; decidedAt?: string; evidenceId?: string;
  };
  ```

- **Who writes it.** Only the runtime builds `provider` and `receipt`. The guest or app receives them as data and has no API to set them. On AppBoundry the guest boundary is WASM, so the app could only fabricate a *copy* of them. The ledger record written by the host is the authority, and the UI's evidence comes from the outbound id.
- **Same on both runtimes.** FeltKit's runtime implements the same `capabilitiesContext` against a bindings file passed with `--capability-bindings <file>` (the AppBoundry flag name) or `FELTKIT_CAPABILITY_BINDINGS`.

### 4.2 Authorization receipt (P2)
**AppPort protocol 1.9.0 (minor, additive):**
- `authorizationDecision` goes into spec §9.2 and `envelope.schema.json`, with optional `principalType`, `grantRef`, `decidedAt` and `evidenceId`.
- The parser preserves the decision.
- Replay preserves it.
- **`sessionId` is removed from what core emits.** It stays parseable for old providers, but the client **strips it** before returning the decision (§6.1).
- Core fills `decidedAt` and `principalType` from the session principal it already has.
- A synthesized decision is marked `synthesized: true`, so a receipt never presents an allow-all observe authorizer as a policy decision.

**Providers:**
- FeltKit and AppBoundry as providers return the decision the core produced.
- With AuthBoundry delegation, `decisionId` and `grantRef` come from AuthBoundry's `decision_id` and the deciding grant. That deciding grant is projected since `b41ffaa`; *to be confirmed in code before use*.

**Collab Space:** distinguishes three provenance states:
- `known`: a receipt with `principalId`.
- `unknown`: the provider answered without a receipt or without `principalId`. It is shown as "Meetings did not report…", never as a guessed value.
- `legacy`: a stored proposal from before Slice 6, with no provenance fields at all.

**What the receipt is *not*:**
- It is not signed, so it proves what the provider *said* over an authenticated TLS channel the operator bound. It does not prove anything a third party can verify.
- It is not a standing authorization: the provider decides again on every call.

### 4.3 Secure AppBoundry browser sessions (P9)
**AppBoundry host gains:**
- `POST /api/auth/cookie`: bearer → HttpOnly cookie, reusing the existing session row. No new store.
- The cookie is named `__Host-ab_session` under HTTPS (with `Secure`) or `ab_session` on plain-HTTP loopback dev. Attributes: `Path=/; HttpOnly; SameSite=Lax; Max-Age=<remaining>`.
- CSRF token = HMAC(host session secret, sha256(token)), required in `x-feltkit-csrf` on unsafe methods, plus a same-origin check of `Origin`/`Host`. The header name is FeltKit's, so the browser client is unchanged.
- `/api/session` returns `csrf` and `transport: "cookie"`.
- Sign-out clears the cookie and deletes the session.
- Renewal: a sliding refresh of `Max-Age` when less than half the TTL remains, with the expiry bounded by the operator's maximum.
- Sign-in still issues the bearer once, in the `/api/auth/*` response body. The client immediately exchanges it and forgets it, which is exactly FeltKit's flow today.

**Three modes stay separate:**
- Browser = cookie + CSRF.
- Agent/machine = `Authorization: Bearer`, unchanged; a bearer request never needs CSRF.
- App-to-app = binding credential, sent only by the host to the provider.

**Collab Space** removes `__COLLAB_SPACE_HOST__` and its bearer branch.

### 4.4 Runtime parity (P11)
**FeltKit.** Add `packages/sdk/test/capability-parity.test.ts` (FeltKit repo), which runs one case table against:
- (a) a FeltKit `serve` app with a bindings file;
- (b) the same app built as an artifact on the AppBoundry reference host via `createArtifactTestApp`.

Both call a **real HTTP provider**, a small AppPort server built from `@appport/server` and run in the test, with real bearer auth. There is no stubbed `invoke`.

**Collab Space.** The real-Meetings proof (A, B, C, D) runs in Collab Space e2e.

**Parity table.** It is written into FeltKit's docs, with each row classified Equivalent, Intentional, Unsupported or Defect.

### 4.5 Operational evidence
- The ledger rows answer: app, initiating principal, provider app id, capability, provider principal, decision id, outcome, time, correlation (provider requestId + traceId).
- Neither host stores credentials, session tokens or the `sessionId` field.
- FeltKit's integration ledger redacts `authorizationDecision.sessionId` from stored `output` (§6.1).

---

## 5. Reuse unchanged / build or extend / upstream blockers

**Reuse unchanged:**
- The AppPort envelope, error codes, client, and `@appport/server`.
- `required-capabilities.ts` types.
- The AppBoundry bindings file format.
- The AppBoundry and FeltKit session tables.
- FeltKit's cookie/CSRF contract and browser client.
- AuthBoundry decisions.
- The outbound ledger.

**Build or extend:**

| Repo | Change |
|---|---|
| AppPort | spec/schema/parser/replay for `authorizationDecision`; optional receipt fields; `synthesized` flag; stop emitting `sessionId` |
| AppBoundry | verify the provider manifest identity; pass the receipt and provider requestId into the outcome and the ledger; carry error `details`/`retryable`; map 401/403 with an empty body to `UNAUTHORIZED`/`FORBIDDEN` instead of unknown; cookie + CSRF sessions |
| FeltKit | **AppPort session id ≠ token** (security fix, `server/index.ts` authenticate); runtime `ctx.capabilities` from a bindings file, plus a ledger; integration-ledger redaction; parity suite |
| Collab Space | replace the Meetings integration adapter with `requires` + `ctx.capabilities`; known/unknown/legacy provenance; drop the bearer flag; e2e A/B/C/D; docs |

**Upstream blockers (documented, not worked around):**
1. **Signed or verifiable receipts.** AuthBoundry decisions are unsigned and there is no JWKS. Closing this is an AuthBoundry feature: a signing key plus a published key set. It cannot be built or tested here without a cargo build, which needs network. Until then, receipts are *provider-attested over the operator's TLS binding*, and the docs say exactly that.
2. **Application principal.** AuthBoundry has no `Application` principal kind. A calling application therefore authenticates at the provider as whatever principal the provider issued for the binding credential, typically an `agent`/`service` named after the consumer. The receipt reports that principal honestly. It does not invent an application principal.
3. **Caller application identity on the wire.** Nothing can verify a claimed caller app id, so it is not sent as an authority. It is recorded in the consumer ledger.
4. **`npx appport conformance`** is unimplemented. The parity suite uses `describeTransport()` and its own case table instead.

---

## 6. Security risks

### 6.1 Live: FeltKit providers return the caller's bearer token in every response (CRITICAL, verified)

**Mechanism:**
- `feltkit/packages/sdk/src/runtime/sessions.ts:303-305`: `#toSession(token, record)` returns `{ id: token, … }`.
- `server/index.ts:296-316` passes that session to AppPort.
- AppPort core `application.ts:943-949` copies `session.id` into `authorizationDecision.sessionId` of every success response.

**Observed:** a Meetings dev server probe returned `"sessionId": "fks_…"`, byte-equal to the bearer token the probe sent.

**Exposure:**
- Any response logger, proxy or cache between consumer and provider sees the credential.
- FeltKit's integration ledger stores `output` unredacted (`integrations.ts:384`), so **Collab Space's `_feltkit_integration_calls` holds its Meetings credential** in FeltDB.
- **This repository's committed evidence holds one.** `docs/evidence/http/continuity-reentry.json:477`. It was introduced in commit `2a408a6`. It is the token of an ephemeral e2e agent session against a temporary Meetings data directory that was deleted after that run, so it authenticates nothing today. It is still a credential in public history, and evidence capture must never have recorded it.

**Fix plan (three layers, each independently sufficient against the next leak):**
- (a) FeltKit hands AppPort a session whose `id` is a non-secret reference (`ses_` + sha256(token), the key the session table already uses), never the token. The runtime's own `Session.id` is left alone: `admin.ts:377`, `sessions.ts:125` and `eve.ts:1250` use it as the token internally, so changing the public type would be a wider, riskier change than the leak needs. The delegated path already hashes (`delegatedSessionId`, `runtime/delegation.ts:48`).
- (b) AppPort core stops emitting `sessionId` in `authorizationDecision`, and the client strips it from responses of older providers.
- (c) FeltKit's integration ledger and Collab Space's evidence writer redact `sessionId`.

The committed file is redacted in a normal commit. **Rewriting history is not done without approval.**

### 6.2 Other risks

| # | Risk | Severity | Where | Plan |
|---|---|---|---|---|
| 2 | Integration ledger stores unredacted output despite a comment saying it is redacted | High (enables 6.1) | FeltKit `integrations.ts:384` | Redact `sessionId`; fix the comment to say what is actually stored |
| 3 | Provider identity not verified against the binding; a mis-set URL silently attributes results to the wrong app | High | AppBoundry `capabilities.ts` | Fetch the manifest, compare `application.id`, refuse `PROVIDER_MISMATCH` |
| 4 | Browser bearer in `localStorage`, so XSS can steal the session | High | Collab Space on AppBoundry (Slice 5 workaround) | Host cookie sessions (§4.3) |
| 5 | Synthesized decisions look like policy decisions | Medium (misleading provenance) | AppPort core | `synthesized: true` flag |
| 6 | Receipt dropped by schema, parser and replay | Medium (P2 root cause) | AppPort | §4.2 |
| 7 | Error `details`/`retryable` dropped; 401 classified as `unknown` | Medium (wrong retry behaviour) | AppBoundry | Carry the fields; map the status |
| 8 | Regex error recovery | Low–Medium | Collab Space `feltkit/promotions.ts` | Removed by the move to `ctx.capabilities` |
| 9 | SSE authenticated only at connect on AppBoundry | Low (out of scope: no streaming in this slice) | AppBoundry | Documented only |
| 10 | Unsigned receipts | Accepted, documented | AuthBoundry | Upstream blocker 1 |

---

## 7. Breaking changes and migration

**Wire compatibility.** AppPort 1.9.0 is additive on the wire. Old clients ignore the new fields and new clients accept old responses. The one behavioural change: core no longer emits `authorizationDecision.sessionId`. Anything that *read* it was reading a credential, so that removal is the fix.

**Code changes required:**
- **FeltKit:** the AppPort-facing session id changes from the token to `ses_<sha256>`. AppPort uses that id as the idempotency scope, so an idempotency key first sent *before* the upgrade and retried *after* it is treated as new. That is a one-time effect at deploy, documented in the migration guide. The runtime's internal `Session.id` is unchanged.
- **AppBoundry:** a provider whose manifest `application.id` does not match `binding.provider.applicationId` now fails `PROVIDER_MISMATCH`.

  **Migration:** set `applicationId` in the bindings file to what the provider's `/appport/manifest` reports. The error message prints both values.
- **Collab Space:** existing FeltKit deployments keep `MEETINGS_URL` + `FELTKIT_CREDENTIAL_MEETINGS`. A migration note maps those to a bindings file. If the bindings file is absent but the legacy environment variables are present, the runtime refuses with an actionable CONFIGURATION message naming the file to create. It does not silently keep the old path.

  Stored proposals with no provenance render as `legacy`.

**Artifacts:** Slice 5 Collab Space artifacts keep running on an unchanged host. On an upgraded host they keep working, but they show `unknown` provenance until they are rebuilt.

---

## 8. Scope honesty

This slice touches four upstream repositories. The ones not owned by Collab Space (AppPort, AppBoundry, FeltKit, AuthBoundry) are changed on dedicated `claude/` branches and **not published**.

Consequence for Collab Space: the Collab Space proof must run against **locally built** platform packages, linked into the e2e run, and not against npm releases. The final report states which commits each run used. Collab Space's committed `package.json` keeps the published 0.6.3 until the platform branches are approved and released, so a fresh clone of the Collab Space branch alone cannot reproduce the Slice 6 behaviour. The report will say so.

AuthBoundry changes needing a Rust build are out of reach offline. AuthBoundry is used as it is, and its gaps are listed as blockers.
