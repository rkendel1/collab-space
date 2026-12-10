# Slice 8 inspection: the credential boundary

Written before any Slice 8 implementation. Every finding below was read from the code at the revisions listed. The behaviour of each implementation finding was reproduced against real local HTTP servers, not inferred from documentation. Slice 7's fixes covered **provider capability transport** and the **application session cookie** (`/api/auth/cookie`). This inspection assumes nothing about paths Slice 7 did not test.

## Revisions inspected

| Repository | Branch | Commit | Package versions |
|---|---|---|---|
| AppBoundry | `claude/slice-7-transport-session-trust` | `897d638` | `@appport/appboundry` 1.16.0, `@appport/appboundry-host` 0.1.0 (pins `@appport/client` 1.2.0, `@appport/transport-http` 1.1.11, `@appport/protocol` 1.8.0, `@appport/services` 0.23.0, `@feltdb/core` 0.26.0), CLI `appport` 1.4.4 |
| FeltKit | `claude/slice-7-transport-session-trust` | `b4d9d7d` | `@feltdb/feltkit` 0.6.3 (pins `@appport/protocol` 1.8.0, `@appport/server` 1.5.1, `@appport/core` 1.14.0, `@appport/services` >=0.23.0 <1.0.0, `@feltdb/core` >=0.26.0 <1.0.0) |
| AppPort | `claude/slice-7-transport-session-trust` | `90bc22f` | published: client 1.3.0, transport-http 1.2.0, protocol 1.9.0 |
| AuthBoundry | `claude/slice-7-transport-session-trust` | `c009db7` | `@authboundry/core` 1.21.0 |
| Collab Space | `claude/slice-7-transport-session-trust` | `91d7ef2` | `@feltdb/feltkit` ^0.6.3 (regression consumer only) |

The reproduction scripts are kept outside the repositories. They were run once, and their output is quoted below. Each one becomes a committed test that fails on the code above (listed per finding).

## Authority-facing findings

### A1. FeltKit's AuthBoundry client follows redirects and accepts any scheme (**application runtime: FeltKit**)

- **Credentials.** The application check credential `abc_…` (`FELTKIT_AUTHBOUNDRY_CHECK_CREDENTIAL`), and the caller's agent credential `aga_<id>.<secret>` when an agent presents one.
- **Issuer and authority.** AuthBoundry issues both. The check credential may only query decisions. The agent credential proves an executor.
- **Stored.** In the process environment, read by `authBoundryFromEnvironment`. The agent credential exists for one request only.
- **Transmitted by.** `packages/sdk/src/runtime/authboundry.ts` `authBoundryAuthority().decide`, as `POST <url>/_authboundry/authorize/check` with the headers `x-authboundry-check-credential` and `x-authboundry-agent-credential` and the decision body.
- **Current behaviour.**
  - The URL is never checked: any scheme and any host are accepted, in production too.
  - `fetch` runs with its default `redirect: "follow"`. A cross-origin 307 re-sends the POST, and the fetch standard strips only `Authorization`/`Cookie` on a cross-origin redirect. The custom credential headers and the body go to the redirect target.
- **Reproduction.** An authority at `http://127.0.0.1:<p>` answered 307 to `http://localhost:<q>/…` (another origin), where a recorder ran. The recorder received `POST /_authboundry/authorize/check check=PRESENT agent=PRESENT body=110`. The decision outcome was `unavailable`, so the caller saw a failure while the credentials had already been disclosed.
- **Reuse.** The Slice 7 provider transport rule: `https:` in production; `http:` outside production only to a loopback IP literal with an explicit opt-in; no redirects. FeltKit has the same rule for providers in `runtime/capabilities` (Slice 7).
- **Test (to add).** In `test/platform-authboundry.test.ts`, against a real TLS authority, a plaintext recorder, same-origin and cross-origin redirectors, a timeout and an unreachable authority, the recorder must receive 0 credential bytes.

### A2. AppBoundry host authority binding accepts `http:` in production (**application runtime: AppBoundry host**)

- **Credentials.** The check credential `abc_…` and the agent credential `aga_…`, from the operator authority document (`checkCredentialEnv`/`agentCredentialEnv`).
- **Stored.** In the process environment, named by the authority document; held in an `AuthorityBinding`.
- **Transmitted by.** `appboundry-host/src/authority.ts` `decideOnBehalfOf`, as `POST <url>/_authboundry/authorize/check`. It is called from `CapabilityHost` (`host.ts:316` passes `options.authority` and `environment === "production"` to the capability host, but not to the authority decision).
- **Current behaviour.**
  - `parseAuthorityBinding` accepts `http:` and `https:` in every environment.
  - `redirect: "manual"`, so redirects are not followed. A 3xx is reported as the generic `AUTHORITY_UNAVAILABLE` "answered N without a decision"; the redirect is not distinguished.
  - It fails closed: a deny, a 401/403 and an inexact allow are never access.
- **Reproduction.** A binding at a plaintext `http://127.0.0.1:<p>` recorder was accepted. `decideOnBehalfOf` sent `POST /_authboundry/authorize/check check=PRESENT agent=PRESENT`. No production gate exists.
- **Reuse.** `transportRefusal` and the `insecureLoopback` binding field from `appboundry-host/src/capabilities.ts` (Slice 7), unchanged.
- **Test (to add).** `appboundry-host/test/authority-transport.test.ts`, beside `capabilities-transport.test.ts`, using the same `support/transport-fixtures.ts`.

### A3. AppBoundry CLI/MCP host authority sends three credentials over any `http:` origin (**application runtime: AppBoundry CLI**)

- **Credentials.**
  1. The caller's AuthBoundry session `apt_…` (`Authorization: Bearer`) on `GET /auth/session`.
  2. The check credential `abc_…` and the agent credential `aga_…` on `POST /_authboundry/authorize/check`.
  3. The AuthBoundry operator session (`x-authboundry-session`, `APPPORT_AUTHBOUNDRY_OPERATOR_SESSION`) on `GET /_authboundry/control-plane/applications/<id>`.
- **Stored.** Check and operator credentials in the environment (`APPPORT_AUTHBOUNDRY_*`). Caller credentials for one request only.
- **Transmitted by.** `packages/cli/src/authority.ts` `authenticateCredential`, the decision function, and `readAuthorityApplicationPolicy`. Used by `mcp-host.ts` and `commands.ts`.
- **Current behaviour.**
  - `authorityState` accepts `http:` to any host. The CLI host has no production/development notion.
  - All three requests use `redirect: "manual"`, and a 3xx becomes "unavailable" without naming the redirect.
- **Reproduction.** `authorityState({APPPORT_AUTHBOUNDRY_URL: "http://127.0.0.1:<p>", …})` returned `on`. `authenticateCredential(config, "apt_…")` sent `GET /auth/session bearer=PRESENT` to the plaintext recorder.
- **Reuse.** The same rule. Because the CLI host has no environment, the development exception is an explicit opt-in that can only reach a loopback IP literal: `APPPORT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`. A loopback literal cannot be a remote production authority. Existing tests that use `http://127.0.0.1` must set the opt-in; the assertions themselves do not change.
- **Test (to add).** `cli/test/authority-transport.test.ts`.

### A4. AppBoundry remote admin channel sends the operator bearer over any `http:` URL (**application runtime: AppBoundry host**)

- **Credential.** An AppBoundry operator session token (`Authorization: Bearer`), the full administrative authority of an installation.
- **Transmitted by.** `appboundry-host/src/admin-channel.ts` `httpCall` (`appboundry admin --url <url> --token …`).
- **Current behaviour.**
  - Only the scheme is checked (`http:` or `https:`), against any host.
  - Node's `http.request` does not follow redirects. A 3xx is returned as a status and then reported as a failure.
- **Reuse.** The same rule, without an environment: `https:`, or `http:` only to a loopback IP literal. The remote admin channel exists to reach a host on another machine, so plaintext is never right there.
- **Test (to add).** In `appboundry-host/test/production-ops.test.ts` (which already exercises `adminRequest({kind:"remote"})`): a non-loopback `http:` URL is refused before any socket opens.

### A5. FeltDB data credential over `http:` in production (**separate finding, not on the authority path**)

- **Credential.** `FELTDB_TOKEN` (the FeltDB data key), sent to `FELTDB_URL` by the FeltDB client in both runtimes.
- **Current behaviour.** Both runtimes accept `http:` in production: AppBoundry `managed.ts:121` and FeltKit `runtime/environment.ts`.
- **Classification.** This is not an authority, identity, policy or verification URL. It does not share the authority transport code; it is the FeltDB client in `@feltdb/core`, which is upstream. A common topology is a FeltDB server on a private network (`http://feltdb:8080` inside a container network), so refusing it is a deployment-topology decision, not a mechanical fix.
- **Disposition.** Recorded as a remaining risk; not changed in Slice 8. The owner is FeltDB (`@feltdb/core` client) together with both runtimes' configuration validation. The blocking decision is whether private-network plaintext is a supported production topology.

### A6. AppBoundry model endpoint: `http:` on loopback *by name*, without an opt-in (**minor, separate**)

- **Where.** `appboundry-host/src/model.ts:65`: `https:`, or `http:` to a host in a `LOOPBACK` name set (including `localhost`), in any environment.
- **Credential.** The model API key, when configured.
- **Disposition.** Recorded. It is not an authority path. `localhost` resolution is a weaker check than an IP literal, but the destination is still the local machine. Changing it would break local model servers that run without TLS.

### Authority paths already correct (verified, unchanged)

- **AppBoundry agent portal client** (`appboundry-agent/src/config.ts:106`, `portal-client.ts`): `https:`, or plain `http:` to loopback only; `redirect: "error"`.
- **AppBoundry companion → local runtime** (`appboundry-companion/src/companion.ts`): host-local `guestUrl`; `redirect: "error"`.
- **FeltKit OAuth integrations and integration base URLs** (`oauth-credentials.ts:139`, `integrations.ts:213`): `https:` required in production.
- **FeltKit provider connections** (`provider-connections.ts:190`): credentials are sent only over `https:`.
- **FeltKit broker** (`broker/server.ts:79,105`): `https:`, or loopback with explicit `allowLoopback`.
- **AuthBoundry itself:** the check endpoint answers JSON and does not redirect (Slice 7 inspection). The fix belongs to the clients.

## Browser-facing findings

### B1. FeltKit production Studio (operator console): the cookie *is* the operator bearer (**application runtime: FeltKit**)

- **Credential.** An operator session `fks_…`, kind `operator`, with the roles a signed grant names.
- **Issuer and intended authority.** `signIn` exchanges a one-time `fkg1` grant (HMAC with the deployment's operator key, 10-minute lifetime) for the session. Its intended authority is Studio's production admin API, `/_feltkit/api/*`.
- **Stored.**
  - On the server, the session record is keyed by token digest.
  - In the browser, the cookie `feltkit_operator_<env>` holds **the token itself**, with `Path=/_feltkit; HttpOnly; SameSite=Strict; Secure; Max-Age=28800`.
  - In the CLI, `feltkit operator signin` parses the token **out of `Set-Cookie`** (`cli/main.ts:1965`) into `.feltkit/production/operator-session.json` (mode 0600).
- **Resolved by.**
  - `authenticateOperator` accepts the cookie **or** `Authorization: Bearer`.
  - `runtime.principalForToken` accepts the same token on `/api/*`, `/appport` and `/mcp`.
- **Reproduction.** After a browser sign-in, the cookie's value was used as a Bearer:
  - `/api/session` answered 200 with principal `op1`;
  - `/mcp` `tools/list` answered 200;
  - `/_feltkit/api/overview` answered 200.
  - The `/appport` probe sent a malformed body (400), so it does not decide either way. The code path is the same `principalForToken`.
- **Missing properties.**
  - The browser credential is a machine bearer.
  - CSRF is derived from the bearer itself.
  - Sign-out deletes the only session, which is correct in that case, but nothing separates browser from bearer.
- **Reuse.** No new contract is needed:
  - Slice 7's browser kind (`fkb_`, `attributes.browser`, `attributes.parent`) and the existing session table.
  - `sessions.toBrowser` for a browser's own sign-in (the issued token is replaced before it leaves the server; this is exactly what `sendSession` does for application sign-in).
  - `sessions.exchange` for a bearer holder who opens a browser (parent-bound, with the parent cascade on revocation).
  - `runtime.principalForBrowserSession`.
  - The CLI keeps a bearer by **asking for one explicitly**, with the token in the JSON body and no cookie. This is the same split as `sendSession`, cookie versus `token`.
- **Test (to add).** Extend `test/session-cookies.test.ts` (Slice 7):
  - browser sign-in yields an `fkb_` cookie that is refused as a Bearer on `/api`, `/appport`, `/mcp` and Studio;
  - bearer → browser exchange;
  - sign-out ends only the browser session;
  - parent revocation and expiry are bounded by the parent;
  - CSRF and Origin;
  - environment isolation.
  - Update `production-online-admin.test.ts` and `cli-online-production.test.ts` to the explicit bearer request.

### B2. FeltKit AppPort Services console: the cookie is a full session (**application runtime: FeltKit, development only**)

- **Credential.** A session `fks_…`, kind `services-console`, issued for a declared development identity.
- **Issuer.** `startManagementConsole().ticket()` issues it and keeps it server-side behind a 60-second one-time ticket. `GET /_feltkit/console/login?ticket=` sets it.
- **Stored.** In the cookie `feltkit_console=<token>; HttpOnly; SameSite=Strict; Path=/` on a separate loopback origin `http://127.0.0.1:<port>`. There is no `Secure` flag, because the origin is plain-HTTP loopback.
- **Resolved by.** The console router via `runtime.principalForToken(cookie)`. The same token is a valid Bearer on the application server's `/api`, `/appport` and `/mcp`.
- **Reuse.** As for B1: `toBrowser` at ticket time and `principalForBrowserSession` in the router. Sign-out already deletes the session; it will delete only the browser session.
- **Test (to add).** In `test/console.test.ts`: the console cookie is `fkb_`, it is refused as a Bearer on the app server, and sign-out leaves no usable credential.

### B3. FeltKit development Studio: the environment admin token in `sessionStorage` (**documented development exception**)

- **Credential.** `fka_…`, the environment's admin token (`.feltkit/<env>/admin-token` on the developer's machine).
- **Transmitted.**
  - `feltkit dev` prints `…/_feltkit/#token=fka_…` (a fragment, never sent in a URL).
  - Studio moves it into `sessionStorage` and sends it as `x-feltkit-admin`.
- **Limits.** It is refused in production (`handleAdmin` → `handleProduction`, "the admin token carries no authority here"). The development server answers only loopback host names (`index.ts:1081`).
- **Disposition.** This is not a cookie and not production. Any script on the Studio origin can read it, but the token is already a file on the same machine. Recorded in the inventory as an intentional development-only exception. The owner is FeltKit. Removing it needs a development Studio session contract (admin token → browser session), which no consumer requires today.

### B4. AppBoundry platform host `/apps/<selector>/session`: the identity provider's credential *is* the cookie (**blocked by an upstream contract**)

- **Credential.** Whatever the configured identity provider's `identity.session.create@1` returns as `credential`. With AuthBoundry, that is a session bearer.
- **Stored.** In the cookie `appboundry_session=<credential>; Path=/apps/<selector>; HttpOnly; Secure; SameSite=Lax`.
- **Resolved by.** `platformProviderInvocation` forwards the cookie value as the invocation `credential` to the platform providers (`commands.ts:3082`).
- **Why it is blocked.**
  - `identity.session.create@1` has no notion of a browser-bound credential.
  - The host stores no session of its own; it is a pass-through.
  - Giving the browser a non-bearer credential needs either a provider contract field (a browser-only credential and its parent) or a host-side session table, which the task forbids building.
- **Disposition.** A remaining exception. The owner is AppBoundry; the blocking contract is `identity.session.create@1` / `identity.session.current@1`.

### B5. AppBoundry cloud portal session (**recorded; not a bearer**)

- **What it is.** `apps/cloud-portal/src/github-auth.ts`: a signed `appboundry_session` cookie holding `{user, githubToken: encrypt(token), expiresAt}`. The GitHub token is encrypted with the portal's key and cannot be recovered from the browser.
- **Remaining risk.** The session is stateless: a cookie cannot be revoked before its expiry except by rotating the key. Recorded; the owner is AppBoundry cloud-portal.

### Browser paths already correct (Slice 7, re-verified by reading)

- **FeltKit application cookie:**
  - `__Host-fk_session` / `fk_session` holds only `fkb_`;
  - the bearer path refuses `fkb_`;
  - `/api/auth/cookie` exchanges a bearer for a parent-bound browser session;
  - browser sign-in uses `toBrowser`.
- **AppBoundry application cookie:** `abb_` sessions from `browser-session.ts`, parent-bound.
- **FeltKit OAuth state, broker state and OAuth finish.**
  - The `feltkit_oauth` and `feltkit_broker` cookies hold state, not credentials.
  - The `#feltkit-session=` fragment is exchanged once for the cookie (`client/index.ts:1467`) and cleared from history.

### Other browser storage (inventory only)

- **FeltKit client `session: "bearer"`.** Opt-in in a browser; the default elsewhere. It stores the bearer in `localStorage` and the docs say so (`client/index.ts:251`). Cookie mode is the browser default.
- **FeltKit guest device key and last guest link** in `localStorage` (`guests` store). This is by design: a returning guest is the same principal while the link lasts. Revocation of the link ends it (`#principalFromSession`, kind `guest`).
- **FeltKit guest link `?guest=<token>` in the query string.** It reaches the server's request line, and the client removes it from history. It is a capability URL by design; recorded as a remaining risk (owner FeltKit).
- **FeltKit platform review page** (`platform/review.ts`): a platform session `fks_…` from the URL fragment into `sessionStorage`. An operator-only page; recorded (owner FeltKit platform).
- **Collab Space** (regression consumer): a pasted `abs_` session is exchanged once at `/api/auth/cookie` and held only in React state; the invitation token travels in the fragment. No change.

## Scope decision for implementation

| Finding | Slice 8 action |
|---|---|
| A1 FeltKit AuthBoundry client | Fix (same rule; redirects refused) |
| A2 AppBoundry host authority | Fix (reuse `transportRefusal`, production flag) |
| A3 AppBoundry CLI authority | Fix (explicit loopback opt-in, no environment) |
| A4 AppBoundry admin channel | Fix (`https:` or loopback literal) |
| A5 FeltDB data key | Record (owner FeltDB/runtimes; topology decision) |
| A6 Model endpoint | Record |
| B1 FeltKit operator console | Fix (browser session; explicit CLI bearer) |
| B2 FeltKit services console | Fix (browser session) |
| B3 Dev Studio admin token | Record (dev-only exception) |
| B4 AppBoundry platform `/apps/*/session` | Record (blocked by `identity.session.create@1`) |
| B5 Cloud portal stateless cookie | Record |
