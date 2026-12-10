# Migration: Slice 9 (credential audience)

Collab Space itself needs no change. It neither issues nor forwards an operator credential, and its e2e suites sign
in only as application users. The changes are in the runtimes it is hosted on.

## FeltKit (Slice 9 branch on 0.6.3)

The full table is in FeltKit's `docs/MIGRATION-CREDENTIAL-AUDIENCE.md`. In short:

- An operator session (`feltkit operator signin`) used on `/api`, `/appport`, `/mcp` or `/api/auth/cookie` now gets
  401. Use `feltkit call <module:function> --input '{…}' --env production` (attributed to the operator), or give the
  script its own identity with `feltkit session create --env production --type service|agent --id <id> --role <role>`.
- Signing an operator session out through `/api/auth/signout` gets 401. Use `feltkit operator signout`.
- `runtime.issueSession` and the development admin API refuse kinds without an application audience.
- To act for a person, the person delegates to an agent at AuthBoundry. An operator credential never implies
  delegation.

## AppBoundry (Slice 9 branch on 1.16.0)

The full table is in AppBoundry's `docs/migration-slice-9.md`. In short:

- An `abo_` token sent to `/api/auth/signout` gets 401 and is not revoked. Use `appboundry admin operators revoke`.
- Cloud-portal users sign in again once: the session cookie, the OAuth state cookie and the identity credential now
  use separate keys derived from `APPBOUNDRY_SESSION_SECRET`. The secret itself does not change.
- The managed sessions contract declares `parent` and `tenantId`. This change is additive.

No compatibility flag restores the previous behavior.
