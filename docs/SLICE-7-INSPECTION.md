# Slice 7 inspection: capability transport and browser session trust

Written before any Slice 7 implementation change. Every statement below was checked against code on the pushed
Slice 6 branches and the packages actually installed. It was not inferred from documentation.

| Repository | Branch inspected (Slice 6 head) | Slice 7 branch |
|---|---|---|
| AppPort | `claude/slice-6-receipt` `90bc22f` | `claude/slice-7-transport-session-trust` |
| FeltKit | `claude/slice-6-interop-trust` `060f435` | `claude/slice-7-transport-session-trust` |
| AppBoundry | `claude/slice-6-interop-trust` `2727c9d` | `claude/slice-7-transport-session-trust` |
| AuthBoundry | `main` `c009db7` (read only) | `claude/slice-7-transport-session-trust` (created, no change expected) |
| Collab Space | `claude/slice-6-interop-trust` `3cdab82` | `claude/slice-7-transport-session-trust` |

## Installed versions (verified from `package.json` in `node_modules`)

| Package | Where | Version |
|---|---|---|
| `@feltdb/feltkit` | Collab Space root | 0.6.3 (published) |
| `@appport/client` | Collab Space, AppBoundry host (pinned `1.2.0`) | 1.2.0 (published) |
| `@appport/transport-http` | Collab Space, FeltKit, AppBoundry host (pinned `1.1.11`) | 1.1.11 (published) |
| `@appport/sdk` | FeltKit SDK dependency | 1.14.0 |
| FeltKit SDK source | `feltkit/packages/sdk` | 0.6.3 (unreleased changes on the branch) |
| AppBoundry CLI / host source | `appboundry/packages/appboundry`, `appboundry-host` | 1.16.0 / 0.1.0 |
| AppPort source | client / transport-http / protocol | 1.2.0 / 1.1.11 / 1.8.0 (unreleased changes, no version bump) |
| Meetings (real provider, read only) | `rkendel1/meetings` | FeltKit 0.5.3 |

## 1. Provider transport

### Current behaviour

| Concern | Code path | What it does today |
|---|---|---|
| Binding URL scheme | FeltKit `packages/sdk/src/runtime/capability-host.ts` `parseCapabilityBindings` (line 126); AppBoundry `packages/appboundry-host/src/capabilities.ts` `parseCapabilityBindings` (line 158) | Both accept `/^https?:\/\//`. A production runtime sends `Authorization: Bearer <binding credential>` to an `http://` provider, first for the `appport.manifest` read and then for the call. The environment is never consulted. **Gap.** |
| Loopback | Same | Accepted in every environment, with no opt-in. **Gap.** |
| Credentials in the URL (`https://u:p@host`) | Same | Not checked. fetch refuses such URLs at request time, so this fails late and unclearly. **Gap.** |
| Redirects | `@appport/client` `safe-fetch.ts` `guardRedirects`; `@appport/transport-http` `createHttpTransport` (default `redirects: "refuse"`) | Both runtimes build their client with `createHttpTransport({ url, headers: { authorization }, fetch })`, so the published 1.1.11 default applies. Requests go out with `redirect: "manual"`, and a 3xx (or an opaque redirect) throws `INVALID_PROTOCOL` with `details.reason = "redirect.refused"` without contacting the destination. The default is verified in the installed `dist` of both runtimes. **Already enforced; reused.** |
| Redirect outcome | `capability-host.ts` manifest-unread branch (FeltKit about line 296; AppBoundry the same shape) | A redirect on the manifest read becomes `failed UNAVAILABLE` ("manifest could not be read"). That is not distinct from an unreachable provider. **Gap (refusal codes).** |
| Provider identity | Both `invoke`: manifest read with the binding credential, then `application.id` compared with `binding.provider.applicationId` | `failed PROVIDER_MISMATCH`, and the call is not sent. **Kept unchanged.** |
| Timeout / cancel | Slice 6 (`AppTransport.request(…, { signal })` on the AppPort branch) | `unknown TIMEOUT`; the parity case `slow` covers it. **Kept.** |
| Older FeltKit rule to reuse | `runtime/integrations.ts` lines 213–214 and `oauth-credentials.ts` line 139 | In production, a non-HTTPS URL is refused, and so is a loopback host. This is the same rule the platform already applies to outbound integrations. |

Which runtime is production in the parity harness (`feltkit/tests/e2e/runtimes.mjs`): FeltKit's `nodeRuntime` runs the
**production** environment, but `appboundryRuntime` runs AppBoundry in **development** (it uses dev sign-in). Any rule
that depends on the environment would make the two runtimes differ for reasons of setup, not behaviour. The harness
needs a production mode for AppBoundry, as Collab Space already runs it:
`--environment production --accounts operator-sessions`, an operator bootstrap, and an operator-issued user session.

### Reusable contract and owner

- The redirect policy is owned by AppPort (`guardRedirects`). It is already the default, so no AppPort change is needed.
- The scheme and loopback policy for capability bindings is owned by each runtime's binding parser and capability host.
  The same rule is implemented in both. FeltKit's integration rule already says what that rule is: HTTPS in production,
  and never a loopback host in production.
- Development exception: an explicit per-binding opt-in (`"insecureLoopback": true`). It is valid only with an `http:`
  URL whose host is a loopback IP literal (127.0.0.0/8 or `[::1]`; not the name `localhost`, which DNS or a hosts file
  could resolve elsewhere). A production runtime refuses it. A production runtime cannot be put into this mode: there is
  no environment variable or global switch.

### Compatibility

- Development bindings that use `http://127.0.0.1` and do not set `insecureLoopback` change from "sent" to
  "refused `INSECURE_TRANSPORT`". This affects the FeltKit unit tests, the parity suite, and the Collab Space
  interop e2e test, which point at local providers over HTTP. Each must either opt in explicitly in development or move
  behind a TLS front.
- A production binding with an `http:` URL, or with `insecureLoopback`, stops working. That is the intended fix.
- Neither published package (`@feltdb/feltkit` 0.6.3, `@appport/appboundry` 1.16.0) changes until a release.

### Reproduction (to be shown failing on the Slice 6 code)

- FeltKit `test/capabilities-transport.test.ts`. A production consumer bound to `http://127.0.0.1:<recorder>` sends
  the bearer credential: the raw-socket recorder sees `authorization: Bearer fks_…`. Expected after the fix:
  `refused INSECURE_TRANSPORT` and zero connections.
- A redirect from an HTTPS provider front is reported as `UNAVAILABLE`. Expected after the fix: `REDIRECT_REFUSED`,
  with zero connections at the destination.
- The same cases run in AppBoundry `test/capabilities-transport.test.ts`.

## 2. Browser sessions and operator bearer credentials

### Current behaviour

| Runtime | Code path | Behaviour |
|---|---|---|
| AppBoundry | `browser-session.ts`; `http.ts` `/api/auth/cookie` (line 268), `/api/auth/dev` cookie mode (line 258), `identifyApi` (line 133) | The cookie value is the pasted `abs_` bearer token itself (Slice 6 evidence: `carriesThePastedSession: true`). That cookie value works as `Authorization: Bearer` on `/appport`, `/mcp` and `/api/*`. Sign-out deletes the pasted session itself. |
| AppBoundry | `identity.ts` | One session table (`_appboundry_sessions`) with kinds `user`, `dev` and `operator`, keyed by the SHA-256 of the token. Resolution happens on every request (`#session`, `principalForToken`, `userPrincipal`). Revocation is `admin.ts revokeSessions`: one session by handle, or `--user` (filtered to kinds `user` and `dev`). |
| FeltKit | `server/session-http.ts`; `server/index.ts` `/api/auth/cookie` (line 944), `sendSession` (line 340) | The cookie value is the `fks_` session token, and the same token is a valid bearer. A sign-in answered in cookie mode issues an ordinary session and puts it in the cookie. |
| FeltKit | `runtime/sessions.ts`; `runtime.ts principalForToken` (line 1330) | One session table. Each session has `attributes.kind`. Derived sessions already exist and are resolved from their parent on every request: `guest` (from its link) and `worker` (from its registration). |

### Can the existing session model support a distinct browser session?

**Yes, in both runtimes, without a second identity system or a second session store.** Each runtime already has:

- a single session table, keyed by token digest, with a kind or attributes field;
- expiry checked on every resolution;
- derived sessions resolved through a live parent (FeltKit `guest` and `worker`). AppBoundry resolves its users live in
  the same way.

The safe design adds a `browser` session kind in each runtime's existing table:

- It has its own 256-bit token. The prefix is `abb_` on AppBoundry and `fkb_` on FeltKit; this only routes the token,
  and authority comes from the record kind.
- It records the parent session's digest.
- Its `expiresAt` is no later than the parent's.
- Every request resolves it through the live parent and the live principal. A revoked parent, a disabled user, or an
  expired parent ends it on the next request.
- The bearer path refuses it (`principalForToken`), so it can never act as a machine credential.
- The cookie path accepts only browser sessions. A bearer token planted in the cookie is not accepted.
- Sign-out deletes the browser session, not the operator-issued credential, which the browser never stored.
- CSRF stays bound to the browser session token. The Origin check is unchanged.

Owner: AppBoundry (`identity.ts`, `browser-session.ts`, `http.ts`, `admin.ts`) and FeltKit (`runtime/sessions.ts`,
`runtime.ts`, `server/index.ts`, `server/session-http.ts`, `mcp.ts`, `management.ts`). AuthBoundry is not involved.
These are the hosts' own application sessions.

Compatibility:

- Browsers holding a Slice 6 cookie that carries a bearer token are signed out on their next request, and FeltKit's
  client exchanges again.
- `@feltdb/feltkit` clients 0.6.x already call `/api/auth/cookie` and read `csrf` from `/api/session`, so the wire
  contract is unchanged.
- Tools that took the cookie value and used it as a bearer token stop working. That is the fix.

Reproduction: the Collab Space `artifact.e2e` test records `carriesThePastedSession: true`. A request to `/appport`
with `Authorization: Bearer <cookie value>` succeeds today. Expected after the fix: UNAUTHORIZED.

## 3. Receipts and provenance

| Candidate contract | Where | Finding |
|---|---|---|
| AppPort receipt (§9.2.1) | `appport/spec`, `packages/protocol` | Unsigned fields only: `decisionId`, `authorizer`, `capability`, `principalId`, `principalType`, `grantRef`, `decidedAt`, `evidenceId`, `synthesized`. It has no signature field, key id or algorithm. `digest.ts` says of itself: "a freshness pin, not a signature". |
| AuthBoundry proxy signature | `crates/server/src/proxy_signature.rs` | HMAC-SHA256 with a **shared secret** between the AuthBoundry proxy and its upstream, a 30 s replay window, and a nonce cache. It is symmetric: anyone who can verify can also forge, so it cannot show a third party that the provider said something. Its subject is a forwarded request, not an authorization decision. |
| AuthBoundry approval tokens | `crates/boundary/src/control.rs` | HMAC keyed by the boundary's own key, for approvals that the same boundary checks again. Symmetric, and not published. |
| FeltKit broker assertions | `packages/sdk/src/broker/` | Ed25519 / ML-DSA-65 signatures with key discovery at `/.well-known/feltkit-broker-keys.json` and retired keys. They are sign-in assertions issued by a broker, a different issuer for a different purpose. No provider application holds a broker key. |
| Real provider | Meetings on FeltKit 0.5.3 | Sends `principalId`, `decisionId` and `authorizer`. Signs nothing. |

**Conclusion: signed receipts are not possible with existing contracts.** Building them would need three things, none of
which exists:

1. An AppPort receipt signature contract: the signed fields, a canonical encoding, the algorithm, and `kid`.
2. A key-discovery contract that binds a public key to the provider's application identity, as the consumer verifies it
   (the manifest's `application.id`), including rotation and retired keys.
3. A signing issuer at the provider boundary that holds the private key. That would be AuthBoundry, as the authorizer,
   or the provider host.

Using the AuthBoundry HMAC secret or the FeltKit broker key for this would create the parallel trust system that Slice 7
rules out. Slice 7 therefore keeps the honest provenance states: `provider-reported`, `not-reported`,
`receipt-unreadable` and legacy. It claims no verification.

## 4. Parity suite

- The FeltKit suite `tests/e2e/capabilities-parity.test.mjs` already runs one consumer artifact on both runtimes against
  one real FeltKit provider, and compares the outcomes with `deepEqual`.
- To extend it:
  - an HTTPS front for the provider;
  - a raw-socket recorder that proves nothing was sent;
  - redirect fronts (HTTPS to HTTP, and HTTPS to another host);
  - production mode for AppBoundry;
  - browser-session cases using each runtime's HTTP surface.
- Mixed published and unreleased AppPort: run the suite with and without `APPPORT_TARBALLS`, as in Slice 6.

## 5. Collab Space

- `src/auth.tsx` exchanges a pasted session through `/api/auth/cookie` and never stores it, so no code change is
  expected there.
- `tests/e2e/artifact.e2e.mjs` records `carriesThePastedSession` and must assert the new separation.
- `tests/e2e/interop.e2e.mjs` (both runtimes, production) and `tests/e2e/artifact.e2e.mjs` (AppBoundry, production)
  bind Meetings over `http://127.0.0.1`. That is exactly the production plaintext transport this slice refuses. Both
  tests must reach Meetings through a TLS front. A production runtime has no opt-in.
- `tests/e2e/crossproduct.e2e.mjs` already reaches Meetings through a TLS front.
