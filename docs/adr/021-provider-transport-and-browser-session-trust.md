# ADR 021: Providers over HTTPS only, browser sessions distinct from bearer credentials, receipts unsigned

Status: accepted for Slice 7. Builds on ADR 020. What was verified before deciding is in
`docs/SLICE-7-INSPECTION.md`. Operators: `docs/MIGRATION-SLICE-7.md`.

## Context
Slice 6 left three gaps, each found in the installed code:
- **Transport.** Both runtimes sent a binding's credential to whatever URL it named, plain `http:` included. On the
  Slice 6 FeltKit runtime a plain-HTTP provider URL received the `Authorization` header in clear text (reproduced
  with a dummy credential, `SLICE-7-INSPECTION.md` §1).
- **Browser sessions.** `/api/auth/cookie` moved the operator-issued bearer session itself into the cookie. The cookie
  and the machine credential were the same token: a stolen cookie value was a working `Authorization: Bearer`
  credential on `/api`, `/appport` and `/mcp`, and signing out in the browser ended the machine session too.
- **Receipts.** AppPort receipts are provider-reported and unsigned. Nothing in AppPort, AuthBoundry or the FeltKit
  broker can sign one under the provider's identity.

## Decision

**1. One transport policy in both runtimes (FeltKit `capability-host.ts`, AppBoundry `capabilities.ts`).**
- `https:` everywhere. In production nothing else: a plain-HTTP binding is `refused INSECURE_TRANSPORT` before a
  ledger record, a client or a socket exists, and its listing entry is `reachable: false` without a manifest read.
- Outside production, `http:` only to a loopback IP literal (`127.0.0.0/8`, `[::1]`; not the name `localhost`, which a
  resolver can point anywhere) and only with `insecureLoopback: true` on that binding. The flag is rejected at parse
  time on any other URL, so it cannot be left on a real provider by accident, and it has no effect in production.
- Redirects are never followed (AppPort `transport-http` already uses `redirect: "manual"`). On the manifest read they
  are `failed REDIRECT_REFUSED`; on the call itself `unknown MALFORMED_RESPONSE` (the request was sent, so its effect
  is unknown). No byte reaches a redirect's destination.
- Provider identity (the manifest's `application.id` against the binding) stays mandatory and in the call path.

**2. A browser session is its own session (web@1), in the existing session table of each runtime.**
- `/api/auth/cookie` exchanges a presented bearer session for a new browser session (`abb_` on AppBoundry, `fkb_` on
  FeltKit). Its record names its parent (the parent's id, a token digest) and has the parent's expiry; the cookie's
  `Max-Age` is never later. The bearer token is never returned to script and never set as a cookie.
- Every cookie request resolves through the live parent: revoking or expiring the parent, or disabling the account,
  ends the browser session on its next request (401 and a cleared cookie).
- The bearer path refuses browser sessions and the cookie path accepts only browser sessions, so a cookie value is
  not a machine credential (401 on `/api`, `/appport`, `/mcp`, and not exchangeable again), and a bearer token planted
  in the cookie is not a browser session.
- Browser sign-out ends the browser session only; ending the parent ends its browser sessions.
- CSRF (HMAC of the browser session) and Origin checks are unchanged and keyed to the browser session.
- No second identity system or session store: a new kind in the table each runtime already owns.

**3. Receipts stay unverified.** Signing needs three contracts that do not exist (an AppPort receipt-signature
format, key discovery bound to the provider's application identity with rotation, and a signing issuer at the
provider boundary). Reusing the AuthBoundry HMAC secret or the FeltKit broker key would be a parallel trust system.
Collab Space keeps its provenance states (`provider-reported`, `not-reported`, `receipt-unreadable`, legacy) and
claims no verification.

## Consequences
- Development bindings to a local plain-HTTP provider must name `127.0.0.1` and set `insecureLoopback: true`.
  Production providers must be reachable over HTTPS with a certificate the runtime trusts.
- A browser and a machine holding the same user's credentials are separately revocable.
- Known gaps: FeltKit's operator console and dashboard cookies still carry `fks_` sessions (not web@1, out of scope);
  AppBoundry's AuthBoundry `authority` URL is not under this transport policy; FeltKit's parent cascade scans the
  session table.
