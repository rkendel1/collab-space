# ADR 023: One audience per credential kind; operators act through explicit paths

Status: accepted for Slice 9. Inspection: `docs/SLICE-9-INSPECTION.md`. Matrix and results:
`docs/SLICE-9-CREDENTIAL-AUDIENCE.md`. Migrations: FeltKit `docs/MIGRATION-CREDENTIAL-AUDIENCE.md`, AppBoundry
`docs/migration-slice-9.md`.

## Context

The inspection reproduced the following:

- FeltKit resolved an operator session (`fks_`, issued for Studio) as an ordinary application user on `/api`,
  `/appport`, `/mcp` and the cookie exchange. A mutation through it wrote a record.
- A grant naming `ada` produced a principal indistinguishable from Ada.
- Any browser session (an operator's, a services console's) was accepted as the application cookie.
- A session recorded for another application was accepted.
- Application sign-out ended any presented session, in FeltKit and in AppBoundry. In AppBoundry this included `abo_`.
- AppBoundry's cloud portal signed its session cookie, OAuth state cookie and identity credential under one key with
  no purpose, so the state cookie verified as a session.

The session record already carried the information needed (its `kind` and `applicationId`). No surface read it.

## Decision

1. **The audience comes from the recorded kind, mapped once.**
   - FeltKit: `SESSION_AUDIENCES` maps every kind to `application`, `operator`, `services-console` or `platform`. An
     unknown kind has no audience: it is refused everywhere, and `issueSession` refuses to issue it.
   - AppBoundry already allow-listed kinds per surface. Its sign-out now passes `APPLICATION_SESSION_KINDS`.
   - The prefix (`fks_`, `fkb_`, `abo_`) and the storage location (cookie, header) are not evidence of audience.
2. **Every resolution states the audience it expects.**
   - The default is `application`. Studio and `/operator/cookie` expect `operator`; the services console expects
     `services-console`.
   - The session's `applicationId` must be this application.
   - A browser session is accepted only if its parent's audience is the one expected.
   - Refusal is the existing 401 `UNAUTHORIZED`. It is recorded as an `auth` activity entry `credential.refused`
     with `{surface, reason, kind, audience, expected, ref}`; the token never appears in the entry.
3. **Sign-out ends only a credential of its own audience.** A live session of another audience is refused (401) and
   left intact.
4. **Operators act in the application only through paths that already exist and are attributed to them:**
   - `functions/call` (`function.called`);
   - operator-issued application sessions for declared principals (`session.issued`, at most 90 days, revocable).
5. **An operator acts for a person only through that person's delegation.** The operator issues an agent identity.
   The person delegates capabilities to it at AuthBoundry. Each `/appport` call carrying `x-appport-on-behalf-of` is
   decided and recorded by AuthBoundry. The runtime never infers delegation from an operator credential: an operator
   session naming a person is refused on audience before delegation is considered.
6. **The cloud portal derives one key per signed purpose** (`session`, `oauth-state`, `identity-credential`) from its
   secret.

There is no compatibility flag.

## Missing contract (documented, not invented)

None of FeltKit, AuthBoundry or AppPort has a contract for an **operator acting as a person without that person's
delegation** ("break-glass impersonation"). It would need at least:

- an AuthBoundry decision type naming the operator, the person, the reason and the scope;
- an approval or notification to the person;
- evidence the person can see.

Slice 9 does not add one. The supported alternatives are the function's own access rule (`feltkit call` as the
operator) or the person's delegation.

## Consequences

- Scripts that used the operator session on application endpoints get 401 and move to `feltkit call` or their own
  operator-issued identity. The measured trace found no first-party client doing this.
- Cloud-portal users sign in again once after the deploy.
- Application sessions can no longer be minted with invented kinds; tests use `test` with a `label`.
