# Migration: Slice 10 (application-scoped authority)

This file covers deployment order and operator steps. For Collab Space itself, nothing changes: Collab Space and its e2e
run on the single-application host with per-application sessions, and use no host-wide trusted-network credential.

## Deployment order

1. **AuthBoundry `claude/slice-10-session-tenant`.**
   - It accepts `x-authboundry-principal-session` on `authorize/check`, and checks the tenant on `GET /auth/session`
     when a check credential is presented.
   - It is backward compatible: callers that send neither keep their old answers.
2. **AppBoundry `claude/slice-10-application-scope`.**
   - First bind every application that is called without AuthBoundry authority (below).
   - A Slice 10 AppBoundry in front of an older AuthBoundry answers 503 for permissioned capabilities, because the
     executor is not proven. This fails closed.
   - Unpermissioned capabilities then rely only on the `/auth/session` tenant check, which an older AuthBoundry does not
     make. **Do not run that combination.**
3. **FeltKit.** No change is required. The Slice 10 parity test is a test-only addition.

**Rollback:** roll back AppBoundry first, then AuthBoundry. An older AppBoundry ignores the new AuthBoundry behaviour.
An older AppBoundry still honours the host-wide variables, so restore them only together with it.

## AppBoundry CLI host operators

- **Remove** `APPPORT_MCP_TOKEN`, `APPPORT_MCP_SCOPES` and `APPPORT_TRUST_SCOPE_HEADER`. The host refuses to start
  while any of them is set.
- **Bind each application:**
  ```bash
  appport host policy <app> --trusted-token-env <APP>_TOKEN --trusted-scopes declared
  ```
  - Give each application its own token. A token shared by two applications refuses startup.
  - Add `--trusted-loopback` only where a same-machine console must act without the token.
- **Clients** send that application's token. A token for one application is refused by every other application.
- **Nested calls** from a portal to another application are refused. Call the application directly with its own token.

Details: AppBoundry `docs/migration-slice-10.md`.

## Evidence consumers

- `_appboundry_audit` (single-application host) now contains `credential.refused` entries, with actor
  `unauthenticated`.
- The CLI host's application records contain `AppBoundry/credential-refusal/1` records.
- Tools that count audit or invocation records must filter by action or protocol. Two AppBoundry test helpers needed
  that change.
- These records can grow without bound under unauthenticated traffic (R10-1). Watch their size.
