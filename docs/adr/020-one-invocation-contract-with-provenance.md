# ADR 020: One invocation contract on both runtimes, with the provider's provenance and cookie browser sessions

Status: accepted for Slice 6. Builds on ADR 018 (cross-product promotion) and ADR 019 (one product, two hosts).
What was verified before deciding is in `docs/SLICE-6-INSPECTION.md`. Operators: `docs/MIGRATION-SLICE-6.md`.

## Context
After Slice 5 the same product reached Meetings in two ways:
- **FeltKit build:** `app.integration("meetings")`, with the URL and credential in FeltKit custody.
- **AppBoundry artifact:** `ctx.capabilities`, through capabilities@1 and the operator's bindings.

The two diverged in three places:
- **What a promoted decision recorded about the read.** The FeltKit build recorded the principal from Meetings'
  `authorizationDecision`. That object also echoed the caller's bearer token as `sessionId` (a credential leak,
  found in Step 0 and fixed upstream). The artifact recorded the literal `"unreported"`.
- **Provider identity.** Neither runtime checked that the URL it called belonged to the application the binding
  named.
- **Errors.** Errors lost their codes at runtime boundaries, so a missing binding, a refusal, an outage and a
  malformed answer could look alike.

In the browser, the artifact kept a pasted bearer session in `localStorage`, readable by any script on the page.

## Decision

**1. One contract: capabilities@1 on both runtimes.** `feltkit/promotions.ts` is one file, symlinked into the
artifact like every other domain module. It reads Meetings only through `ctx.capabilities`.
- FeltKit's runtime now serves `ctx.capabilities` itself, from the same bindings document AppBoundry reads
  (`FELTKIT_CAPABILITY_BINDINGS`).
- The app declares requirements. The operator binds them, with a grant id. The runtime resolves the binding and
  enforces it. Meetings evaluates its own policy on every read.
- Nothing in Collab Space chooses the provider, its principal or the outcome.

**2. Provenance is recorded as the provider reported it, and never filled in.** `origin.readAs.provenance` is one of:
- `provider-reported`: Meetings' receipt, with `principalId`, `principalType`, `decisionId`, `authorizer`,
  `grantRef` and `decidedAt` as received;
- `not-reported`: Meetings answered and reported no receipt;
- `receipt-unreadable`: the runtime's AppPort client cannot read receipts.

Records without `provenance` are *legacy*. The UI shows three states (known, unknown with the reason, legacy), and
legacy records are never upgraded. `reference.access.readAs` is written only when Meetings named a principal.
- A receipt covers one read. A binding or an earlier success authorizes nothing.
- Every read is re-asked of Meetings, so revocation applies on the next call.

**3. Each outcome stays distinguishable.** These reach the user as distinct `reason` and `code` pairs:
- the runtime's `refused` codes;
- `failed` with the provider's own code and details;
- `unknown` with a code (`TIMEOUT`, `MALFORMED_RESPONSE`, …).

Collab Space maps them only to its own vocabulary (`source_not_configured`, `source_refused`, standing
`unavailable` / `inaccessible`). It does not merge them.

**4. The runtime's ledger is the audit record.** Each read is one entry in `_feltkit_outbound` or
`_appboundry_outbound`, and the proposal's `readAs.outboundId` names it. The entry answers these questions:

| Question | Field |
| --- | --- |
| app | `consumer` |
| principal | `initiator` |
| provider | `provider` |
| capability | `capability` |
| provider principal and decision | `attempts[].receipt` |
| result | `state`, `result` |
| time | `attempts[].startedAt` / `endedAt` |
| correlation | `providerRequestId` |

Collab Space adds no second audit system, and neither ledger holds the credential.

**5. Browser sessions are host cookies.** The sign-in form exchanges a pasted session once, at
`POST /api/auth/cookie`, for an HttpOnly, SameSite cookie (Secure and `__Host-` under HTTPS). It then forgets the
token.
- Unsafe requests carry the CSRF value the host returns from `/api/session`.
- Agents and applications keep bearer credentials. `/appport` and `/mcp` accept nothing else.
- This is the host's mechanism (AppBoundry web@1, the FeltKit wire contract), not a Collab Space workaround.

## Consequences
- One source line calls Meetings on both runtimes. `tests/e2e/interop.e2e.mjs` runs the same scenario on both
  against real Meetings and requires the results to be identical, field by field.
- FeltKit 0.6.3 cannot serve the FeltKit build's promotions. `host:features` says so, and says what to upgrade.
- The `MEETINGS_URL` / `FELTKIT_CREDENTIAL_MEETINGS` configuration is no longer read. The migration guide gives the
  bindings file that replaces it.
- With the published `@appport/client` 1.2, promotions record `receipt-unreadable`. This is honest, not guessed.
- Gap, recorded rather than built: neither runtime refuses a plain-HTTP provider URL in production. FeltKit's older
  integrations did. This belongs in both runtimes together, not in Collab Space.
- Gap: receipts are unsigned (AppPort §9.2.1). A receipt is the provider's statement over the channel the binding
  authenticated, not a verifiable proof. Signed receipts are AuthBoundry work.
