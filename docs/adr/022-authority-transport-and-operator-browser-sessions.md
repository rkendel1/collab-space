# ADR 022: Authority credentials over HTTPS only; operator consoles carry browser sessions

Status: accepted for Slice 8. Extends ADR 021 to the two paths it did not test. Inspection:
`docs/SLICE-8-INSPECTION.md`. Inventory: `docs/SLICE-8-CREDENTIAL-BOUNDARY.md`. Operators: `docs/MIGRATION-SLICE-8.md`.

## Context

ADR 021 applied the transport rule to providers and the browser-session rule to `/api/auth/cookie`. The inspection
found the same two gaps on paths ADR 021 did not cover:

- **Authority transport.** FeltKit's AuthBoundry client followed redirects and accepted any scheme. A reproduction
  showed a recorder on another origin receiving the check credential and the agent credential. AppBoundry's host
  authority accepted `http:` in production. The AppBoundry CLI/MCP authority and the admin channel sent `apt_`,
  `abc_` and `aga_` credentials, the management session and the operator bearer over any `http:` URL.
- **Operator consoles.** FeltKit's production Studio set the `fks_` operator bearer itself as its cookie. A
  reproduction showed that cookie value answering 200 on `/api/session`, `/mcp` and Studio as a bearer. The services
  console cookie was also a bearer session.

## Decision

1. **Authority calls use the ADR 021 transport rule**, enforced in each client before a socket opens:
   - `https:`;
   - outside production, `http:` only to a loopback IP literal with an explicit opt-in. The opt-ins are FeltKit
     `authority.insecureLoopback` / `FELTKIT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`, AppBoundry `"insecureLoopback": true`
     in `authority.json`, and `APPPORT_AUTHBOUNDRY_INSECURE_LOOPBACK=1` for the CLI/MCP host. The admin channel
     accepts plain `http:` only to a loopback literal;
   - `redirect: "manual"`, so any 3xx is refused (`REDIRECT_REFUSED`) and fails closed;
   - each runtime keeps its existing decision shape and error vocabulary.

2. **Operator consoles carry a browser session, in the existing session table.**
   - Studio sign-in converts the session it has just issued into an `fkb_` browser session of kind `operator`
     (`sessions.toBrowser`). The bearer never leaves the server.
   - The CLI asks for a bearer explicitly (`session: "bearer"`) and gets no cookie. It can make a browser session from
     that bearer with `POST /operator/cookie` (`sessions.exchange`). That session names its parent and cannot outlive it.
   - The Studio cookie path accepts only `fkb_` operator sessions, resolved through the live parent. The bearer path
     refuses `fkb_` everywhere.
   - Sign-out through the cookie ends the browser session and answers `ended: "browser-session"`. It does not claim
     that the parent ended.
   - The services console ticket now issues an `fkb_` browser session too.
   - CSRF, Origin and environment checks are unchanged.

## Not done, and why

- **The AppBoundry platform host cookie (E3).** It needs a browser-bound credential from `identity.session.create@1`.
  The host must not grow a session table of its own.
- **Audience on FeltKit sessions (R1).** An operator bearer is also an application principal on `/api`, `/appport` and
  `/mcp`. Fixing this means designing session audiences. It is not about browser credentials, so it is out of Slice 8's
  scope and is recorded instead.
- **`FELTDB_TOKEN` over `http:` (R2).** This is a topology decision for FeltDB, not a transport bug in the runtimes.

## Consequences

- A development setup against a local plain-HTTP AuthBoundry must opt in. Without the opt-in it fails closed with a
  configuration error.
- `feltkit operator signin` relies on the new `session: "bearer"` request. An older CLI talking to a new server gets a
  browser session it cannot use as a bearer, so it fails closed. The two must be upgraded together.
