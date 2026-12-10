# Slice 9 inspection: credential audience and endpoint authorization

This was written before any Slice 9 code change. Everything below comes from the code on these branches:

| Repository | Branch, commit | Package versions |
|---|---|---|
| FeltKit | `claude/slice-8-credential-boundary` `c6d8a31` (Slice 9 branched from it) | `@feltdb/feltkit` 0.6.3, `@feltdb/core` 0.26.0 |
| AppBoundry | `claude/slice-8-credential-boundary` `524b77d` | `@appport/appboundry` 1.16.0 |
| AuthBoundry | `claude/slice-7-transport-session-trust` `c009db7` | 1.21.0 |
| AppPort | `claude/slice-7-transport-session-trust` `90bc22f` | protocol 1.8.0, client 1.2.0, sdk/core 1.14.0, mcp 1.5.1 (published: client 1.3.0, transport-http 1.2.0, protocol 1.9.0) |
| FeltDB | the package in FeltKit's lockfile | `@feltdb/core` 0.26.0 |
| Collab Space | `claude/slice-8-credential-boundary` `af3011c` | consumer only |

Inputs read: `SLICE-8-CREDENTIAL-BOUNDARY.md`, ADR 022, FeltKit `docs/SECURITY.md`, `MIGRATION-SLICE-8.md`, and
AppBoundry `docs/migration-slice-8.md`.

## 1. Credential inventory

### FeltKit

Every FeltKit session is one record in `_feltkit_sessions`:
`{ id: sha256(token), principal, applicationId, createdAt, expiresAt, attributes: { kind, label, tenantId?, browser?, parent?, guestLink?, worker?, … } }`.
The token prefix says only bearer (`fks_`) or browser (`fkb_`). **`attributes.kind` is the only thing that records
what a session was issued for.** Every issuance path sets a kind (`runtime.issueSession` requires one, and guest
and worker sessions set theirs). A browser session copies its parent's attributes, kind included
(`sessions.exchange`, `sessions.toBrowser`).

| Kind | Issuer (file) | Principal | Issued for |
|---|---|---|---|
| `account` | sign-in, sign-up, OAuth, magic link, e-mail verification (`server/index.ts`, `server/oauth.ts`) | the account, re-resolved on every request (disabled → none) | the application, as that person |
| `dev` | development sign-in (`server/index.ts`) | a declared dev user | the application, development only |
| `cli` | `feltkit session create`; production direct issuance by the database owner (`server/production.ts`, `cli/main.ts`) | as given, declared roles | the application |
| `operator-issued` | Studio `POST /_feltkit/api/sessions` (operator with `feltkit.operations.write`) | a **service or agent** id, declared roles, expiry ≤ 90 days, `actor` = the operator | the application, as that machine identity |
| `agent` | Studio (development): coding-agent handoff | an agent | the application |
| `worker` | worker registration (`runtime.ts`) | re-resolved from the live registration | the application |
| `guest` | guest-link redemption (`runtime.ts`) | re-resolved from the live link; resource-bound | the application, one resource |
| `services-studio` | Studio → Services (development) | a dev identity | the application (Services) |
| `dashboard`, `dashboard-invoke` | development admin `POST /_feltkit/api/sessions` (any `kind` the caller names) and capability invoke (60 s, never leaves the server) | as given | the application, development only |
| `test` | `@feltdb/feltkit/testing` | as given | the application, tests |
| **`operator`** | `POST /_feltkit/api/operator/signin` with a one-time `fkg1` grant signed by the operator key (`server/operators.ts`) | `{ id: grant.subject, type: "user", roles: grant.roles }`. The roles must be the **application's declared roles**, and the subject is any id the grant signer chooses | the operator console (Studio's admin API) |
| **`services-console`** | `startManagementConsole().ticket()` (`server/management.ts`) | the console user | the services console origin |
| `platform` | FeltKit platform (`platform/platform.ts`), `applicationId` = the platform | platform profile | the platform's own API (its own store) |

Other FeltKit credentials (Slice 8 inventory, unchanged):
- AppPort Services API keys `app_live_`: service principal with `services.apiKeys.roles`, application audience;
- `fkg1` grants (body of `/operator/signin`, once);
- the `fka_` development admin token;
- invitation, reset, verify and magic tokens (one route each, single use);
- AuthBoundry `abc_`/`aga_` (outbound only);
- provider binding credentials (outbound only).

### AppBoundry (artifact host)

There is one table, `_appboundry_sessions`:
`{ id: sha256(token), sessionId, kind: user | dev | operator | browser, subject, principal?, tenantId?, parent?, createdAt, expiresAt, issuedBy }`
(`identity.ts:113-131`). The prefix follows the kind: `abo_` operator, `abb_` browser, `abs_` user and dev.

- **Operators are not users.** They live in `_appboundry_operators`, which has no roles; users and agents live in
  `_appboundry_users`.
- **Component tokens** have no prefix and no record. They are matched by SHA-256 against configured digests and
  produce a `service` principal.
- **Application principals** (`type: "application"`) exist only inside one invocation (`invocations.ts:162`), with
  the grant's roles. No HTTP route makes one.
- **connections@1:** the connected application authenticates as an ordinary user principal. The person arrives in a
  signed ES256 assertion, used once.
- **Platform host (CLI):** AuthBoundry `apt_` (Bearer) and `aga_` (header) when the authority is configured;
  otherwise `APPPORT_MCP_TOKEN` or `x-appport-scopes` from a trusted network position. The `appboundry_session`
  cookie holds the identity provider's credential.
- **Cloud portal:** an `appboundry_session` signed cookie, an `appboundry_oauth_state` signed cookie, and the
  identity-provider credential (`SignedSessionIdentityProvider`). **All three are HMAC-SHA256 over a JSON body with
  the same `APPBOUNDRY_SESSION_SECRET`, with no purpose label.** There are also `APPPORT_PROVIDER_TOKEN` and the
  `abd_` deploy tokens.

### AuthBoundry, AppPort, FeltDB

- **AuthBoundry** issues `apt_` caller sessions, `abc_` check credentials and `aga_` agent credentials.
  `/auth/session` validates an `apt_` globally; permissions are scoped per application (`<applicationId>.<permission>`).
  Delegation exists: agent → person `on_behalf_of`, given by the person, per capability, with a `delegationId`, and
  revocable.
- **The AppPort `Session`** is `{ id, principal, applicationId, createdAt, expiresAt?, permissions?, attributes? }`.
  It has no audience field. `applicationId` binds a session to an application, and `attributes` can carry the kind.
- **FeltDB** data tokens are not browser- or endpoint-facing (Slice 8 R2 is unchanged).

## 2. Issuer and intended audience

The audience is set by the issuer and recorded in the session record as its kind. It is not set by the token prefix
or by where the token is stored.

| Audience | FeltKit kinds | AppBoundry kinds | Who it is |
|---|---|---|---|
| Application (bearer) | `account`, `dev`, `cli`, `operator-issued`, `agent`, `worker`, `guest`, `services-studio`, `dashboard`, `dashboard-invoke`, `test`; API keys | `user`, `dev`; component tokens | people, agents, services and guests of the application |
| Application (browser) | a browser session whose kind is one of the above | `browser` with a `user`/`dev` parent | the same principal, from a cookie |
| Operator console | `operator` (bearer for the CLI; browser for Studio) | `operator` (`abo_`), plus the local admin socket | operators |
| Services console | `services-console` (browser) | none | the services console |
| Platform | `platform` | platform host: AuthBoundry `apt_`/`aga_` | the platform |
| Identity provider | none | cloud-portal identity credential | `identity.session.current@1` |

## 3. Endpoint acceptance matrix: observed (before Slice 9)

FeltKit observations come from `packages/sdk/test/credential-audience.test.ts`, run on `c6d8a31` (section 7).
AppBoundry observations come from the code paths cited and its existing tests.

| Endpoint | Should accept | FeltKit accepts today | AppBoundry accepts today |
|---|---|---|---|
| `/api/query`, `/api/mutation`, `/api/action` (bearer) | application bearer | **every bearer session kind, `operator` included** (query 200; mutation 200, and it wrote a record) | `user`/`dev` and component tokens; `abo_` gets 401 |
| `/api/*` (cookie) | application browser session | **any `fkb_`: an operator's or a services console's browser session in the application cookie resolves as its principal** | `abb_` with a `user`/`dev` parent only |
| `/api/session` | as above | **resolves an operator bearer as `{id, type:"user", roles}`** | as above |
| `/api/auth/cookie` | application bearer | **exchanges an operator bearer for an application cookie (200)** | `user`/`dev` `abs_` only |
| `/api/auth/signout` | the caller's own application credential | **deletes any presented session, operator included** | **revokes any presented session, `abo_` included** |
| `/appport` | application bearer, or an agent with `x-appport-on-behalf-of` | **operator bearer: 200 response** | `user`/`dev`/component; `abo_` gets 401 |
| `/mcp` | application bearer | **operator bearer: 200 `tools/list`** | as `/appport` |
| Studio admin API `/_feltkit/api` (production) | operator bearer, or operator browser cookie | operator only (`kindOf === "operator"`); application sessions get 401 | n/a |
| Admin channel `/_appboundry/admin/<op>`, admin socket | operator `abo_`; local actor | n/a | `abo_` only (`operatorForToken`); application sessions get 401 |
| Services console | `services-console` browser session | any `fkb_` via `principalForBrowserSession` (the cookie name differs, but nothing checks the kind) | n/a |
| Platform host `/apps/<sel>/*`, `/mcp` | AuthBoundry caller | n/a | `apt_`/`aga_`; trusted-network mode when no authority is configured |
| Cloud portal | portal session cookie | n/a | **any value signed with the shared key that parses as `{user, expiresAt: number}`, including the OAuth state cookie of a signed-in user** |

## 4. Resolution and authorization paths

- **FeltKit application bearer.**
  - `runtime.principalForToken` (`runtime.ts:1331`) refuses `fkb_` and browser records, then calls
    `#principalFromSession`.
  - That function re-resolves `guest`, `worker` and `account` sessions, then applies the tenant and the preview.
  - **It never consults the kind otherwise, and never compares `session.applicationId` with the application.**
  - Callers: `identifyRequest` (`/api`, `server/index.ts:251`), `watchSession`, the AppPort `authenticate`
    (`index.ts:318`, `:342`), the browser bridge (`index.ts:1148`), `/api/auth/cookie` (`index.ts:969`),
    `handleMcp` (`mcp.ts:156`), and Studio `/operator/cookie` (`admin.ts:1039`).
- **FeltKit application cookie.** `cookieToken` requires `fkb_` and `principalForBrowserSession` requires
  `browser: true`, resolved through the live parent. **The kind is not checked.**
- **FeltKit operator console.** `authenticateOperator` (`operators.ts:174-187`) calls
  `principalForBrowserSession`/`principalForToken` and then checks `kind === "operator"`. Authorization is
  `requireOperator(permission)` through the application's authority, with operator permissions
  `feltkit.operations.*` that the application grants to roles.
- **FeltKit services console.** `management.ts:58` calls `principalForBrowserSession` with no kind check.
- **AppBoundry.** It allow-lists by kind:
  - `principalForToken` accepts `user`/`dev` and component tokens (`identity.ts:285-293`);
  - `principalForBrowserSession` accepts `browser` with a `user`/`dev` parent (`:296-306`);
  - `operatorForToken` accepts `operator` with an enabled operator (`:338-343`);
  - `issueBrowserSession` accepts a `user`/`dev` parent only (`:244-251`).
  - The exception is `revokeToken` (`:352`), which has no kind check.

## 5. Existing contracts to reuse (no new ones)

- **The session tables and their `kind`.** FeltKit `attributes.kind` and AppBoundry `kind` already record what each
  session was issued for. Audience is a pure function of kind, written down once per runtime. No new field, token
  format or table is needed.
- **AppPort `Session.applicationId`.** It is already on every FeltKit session record and binds a session to its
  application.
- **Explicit operator paths that already exist in FeltKit:**
  - `feltkit call` / `POST /_feltkit/api/functions/call`: the function runs as the operator, under its own access
    rule, recorded as the operator's `function.called`;
  - operator-issued service/agent sessions (`POST /_feltkit/api/sessions`): attributable (`actor`, label,
    `session.issued` evidence), bounded (declared roles, ≤ 90 days), and revocable by ref;
  - operator administration through the admin API.
- **AppBoundry's matching paths:** `appboundry admin users …`, `sessions issue --user` and the admin channel.
- **Delegation.** The FeltKit `x-appport-on-behalf-of` header plus an AuthBoundry `on_behalf_of` decision per
  invocation (`runtime/delegation.ts`), recorded with the agent, the person, `decisionId` and `delegationId`.
  AppBoundry has the same through connections@1 and `decideOnBehalfOf`. An operator-initiated delegation composes
  from these: the operator issues an agent identity (attributed to the operator), and the person delegates a
  capability to it at AuthBoundry.
- **Not expressible today:** an operator acting **as** a specific person without that person's delegation. No
  contract represents operator impersonation, and Slice 9 must not invent one.

## 6. Compatibility and migration risks

- **Measured.** I added a temporary trace (not committed) that logs every resolution of an `operator` or
  `services-console` session, and ran all 42 FeltKit test files that mention operators, consoles or grants.
  - Each of those sessions was resolved only on its own surface: 236 resolutions in total, through `operators.ts`,
    the Studio admin routes, `/operator/cookie` and `management.ts`.
  - **No test and no first-party client uses an operator credential on `/api`, `/appport` or `/mcp`.** The CLI sends
    the operator session only to `/_feltkit/api` (`cli/main.ts` `adminRequest`, `adminBackup`).
  - Studio's `/api/session` call reads only the environment.
- **At risk.** Scripts outside the repository that took the operator session file
  (`.feltkit/production/operator-session.json`) and used its token on `/api`, `/appport` or `/mcp`. They now get
  401. The migration is `feltkit call` (as the operator, attributed) or `feltkit session create --type service|agent`
  (a machine identity of their own).
- **Development admin.** Its `POST /_feltkit/api/sessions` mints any `kind`. A kind with no audience will be refused
  everywhere, so the route must reject such kinds at issuance.
- **AppBoundry cloud portal.** Separating the three signed formats by purpose invalidates current portal sessions
  and identity credentials once: users sign in again.
- **Sign-out.** A client that signs an operator token out through the application route gets 401 instead of a silent
  revocation. Operators sign out on their own surface (`feltkit operator signout`, admin channel `operators revoke`).

## 7. Reproductions (each is a test that asserts the intended boundary, so it fails on the old code)

| # | Mismatch | Reproduction | Observed on `c6d8a31` |
|---|---|---|---|
| F1 | An operator bearer is an application principal on `/api`, `/appport`, `/mcp`, `/api/session`, and is exchangeable at `/api/auth/cookie` | FeltKit `test/credential-audience.test.ts` "an operator bearer is not an application credential" | query 200; mutation 200 and **1 record written**; `/appport` 200; `/mcp` `tools/list` 200; `/api/session` → `{"id":"root","type":"user","roles":["admin"]}`; `/api/auth/cookie` 200 with `fk_session` set |
| F2 | An operator grant naming an application user's id resolves **as that user** | "an operator cannot become an application user by naming that user's id" | `{"id":"ada","type":"user","roles":["admin"]}` |
| F3 | A browser session of another audience is accepted as the application cookie | "a browser session is accepted only on its own surface" | operator browser session → `{"id":"root","type":"user","roles":["admin"]}`; services console browser session → `{"id":"ada","type":"user","roles":["operator"]}` |
| F4 | Application sign-out ends a non-application credential (FeltKit and AppBoundry) | FeltKit "application sign-out does not end a credential of another audience"; AppBoundry `appboundry-host/test/credential-audience.test.ts` "an operator session is refused on every application surface, sign-out included" | FeltKit: 200, then Studio answers 401 to that operator (session ended); AppBoundry: 200 |
| F5 | FeltKit does not bind a session to its application (`applicationId` never compared); isolation between installations rests only on separate stores | FeltKit "a session recorded for another application is not this application's credential" | `/api` 200 |
| F6 | Development admin can mint sessions of kinds with no audience (`operator` included) | FeltKit "development: the admin API issues only application sessions" | 200 for `kind: "operator"` |
| A1 | Cloud portal: the OAuth state cookie of a signed-in user verifies as a portal session; the session cookie, state cookie and identity credential share one key and format | AppBoundry `apps/cloud-portal/test/signed-credential-purpose.test.ts` | the state value returns `{ id: 42, login: 'ada' }` as the portal user. A portal session or state value sent to the identity provider **passes the signature check**, and is refused only by the `applicationId` comparison (`SESSION_APPLICATION_MISMATCH`, not `INVALID_SESSION`) |
| A2 | The AppBoundry managed contract omits `parent` and `tenantId` from `_appboundry_sessions`. A managed authority that refuses undeclared fields would refuse browser exchange and tenant selection. This fails closed, but the revocation link cannot be stored | AppBoundry `appboundry-host/test/session-contract.test.ts` | undeclared: `parent`, `tenantId` |
| — | FeltKit: application credentials on the operator console | "application credentials are not operator credentials" | 401: **already correct** |
| — | AppBoundry: `abo_` on `/api`, `/appport`, `/mcp`, `/api/auth/cookie`; `abs_` and `abb_` on the admin channel | `production-ops.test.ts`, `browser-sessions.test.ts`, and the new `credential-audience.test.ts` (the first to try `abo_` on `/appport` and `/mcp`, and `abb_` on the admin channel) | 401 everywhere: **already correct** |

Also recorded as intentional (not defects):
- **AppBoundry component tokens** are accepted on every application bearer path. They are machine credentials of the
  application audience.
- **`APPPORT_MCP_TOKEN` and `x-appport-scopes`** are the platform host's documented trusted-network mode, which is
  used only when no authority is configured.
- **connections@1** authenticates a connected application as a user principal by design. The person comes only from
  the signed assertion.
- **AuthBoundry's global `apt_` validation** is AuthBoundry's contract, with permissions scoped per application.

## 8. Proposed acceptance rule (to be implemented)

1. **One audience per kind, written once per runtime.** FeltKit gets an `audienceOf(session)` table in
   `runtime/sessions.ts`. AppBoundry already has its kind allow-lists. A kind not in the table has no audience and is
   refused everywhere (fail closed). A browser session is accepted only if its own kind and its parent's kind have
   the requested audience.
2. **Resolution takes the audience it serves.** FeltKit `principalForToken` / `principalForBrowserSession` take an
   audience, defaulting to the application. The operator console asks for `operator`, and the services console
   asks for `services-console`. They also require `session.applicationId === app.name`.
3. **Every application surface accepts only application credentials.** That covers `/api`, `/api/session`,
   `/api/auth/cookie`, `/api/auth/signout`, `/api/auth/sessions*`, `/appport`, `/mcp`, the browser bridge and the
   events stream. A refusal is 401 `UNAUTHORIZED`, the same as any credential that does not authenticate, so it
   discloses nothing about the credential.
4. **The operator console keeps accepting only `operator`**, and the services console only `services-console`.
5. **Operators act on the application only through the explicit paths in section 5.** These are already attributed
   and recorded. The presence of an operator credential never implies delegation.
6. **Evidence.** An audience refusal on an application endpoint is recorded once per request as an `auth` activity
   entry `credential.refused`. It carries `{ kind, audience, surface, ref }`, where ref is the 12-hex digest prefix,
   never the token.
7. **AppBoundry:**
   - application sign-out accepts only application credentials;
   - the cloud portal signs each of its three formats under a purpose-derived key;
   - the managed contract declares every field the identity table writes;
   - the parity and security suites add the cases listed in section 7.
