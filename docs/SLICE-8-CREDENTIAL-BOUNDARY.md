# Slice 8: the credential boundary, credential by credential

Every credential that crosses a browser, an authority or another server in the stack Collab Space runs on (FeltKit 0.6.3 + Slice 8, AppBoundry 1.16 + Slice 8), with its issuer, audience, storage, allowed transport, allowed endpoint classes, revocation and expiry. Read from the code at the Slice 8 branches. Each row names the evidence or, when it is an exception, its owner and what blocks it. The inspection that found the gaps is `docs/SLICE-8-INSPECTION.md`.

**Endpoint classes:**

- **machine**: `/api` with a bearer, `/appport`, `/mcp`, the admin channel;
- **browser**: cookie-authenticated routes;
- **Studio**: `/_feltkit/api`;
- **console**: the services console origin;
- **authority**: AuthBoundry.

**Transport rule** (both runtimes, Slice 7 for providers and Slice 8 for authorities):

- `https:` in production;
- outside production, plain `http:` only to a loopback IP literal with an explicit opt-in;
- no redirect is ever followed;
- a refusal is decided before a socket opens.

## FeltKit

| Credential | Issuer | Audience (allowed endpoint classes) | Storage | Allowed transport | Revocation | Expiry | Evidence |
|---|---|---|---|---|---|---|---|
| Application session `fks_` (bearer) | runtime: sign-in, CLI, dev sign-in, OAuth finish | machine (`/api`, `/appport`, `/mcp`); `/api/auth/cookie` to exchange | client memory or `localStorage` (`session: "bearer"`, opt-in in a browser), CLI files; server: digest only | `Authorization: Bearer` | sign-out, revoke by ref, sign-out-others, account disable (re-resolved per request) | session TTL | Slice 7 `session-cookies.test.ts` |
| Application browser session `fkb_` | runtime (`toBrowser` at browser sign-in; `exchange` from a bearer) | browser only (cookie); **refused** as a bearer on `/api`, `/appport`, `/mcp` | cookie `__Host-fk_session` (production) / `fk_session`, HttpOnly, SameSite=Lax | cookie + `x-feltkit-csrf` for unsafe methods + same Origin | its own sign-out; parent signed out, revoked or expired; account disable | min(own, parent) | Slice 7 `session-cookies.test.ts`, parity web@1 |
| Operator session `fks_` (kind `operator`) | `signIn` from a one-time `fkg1` grant | Studio (bearer, the CLI). **Also accepted on machine endpoints as an application principal**; see risk R1 | CLI `.feltkit/<env>/operator-session.json` (0600); server: digest only. **Never in a cookie or a browser** | `Authorization: Bearer` + CSRF value + `x-feltkit-environment` | `feltkit operator signout`, Studio `/sessions` DELETE, `feltkit session revoke` | 8 h | `production-online-admin.test.ts` |
| Operator browser session `fkb_` (kind `operator`) | Studio sign-in (`toBrowser`), or `POST /operator/cookie` from an operator bearer (`exchange`) | Studio only, from the cookie; **refused** as a bearer on Studio, `/api`, `/appport`, `/mcp` | cookie `feltkit_operator_<env>`, HttpOnly, Secure, SameSite=Strict, Path=/_feltkit, Max-Age = remaining life | cookie + `x-feltkit-csrf` + same Origin + `x-feltkit-environment` | its own sign-out (`ended: "browser-session"`); parent signed out, revoked or expired; revoke by ref | own (8 h) or the parent's | **Slice 8** `production-online-admin.test.ts` (3 tests) |
| Services console browser session `fkb_` | `startManagementConsole().ticket()` (`toBrowser`), behind a 60-second one-time ticket | console only; **refused** on the app's `/api`, `/appport`, `/mcp` | cookie `feltkit_console`, HttpOnly, SameSite=Strict, no Secure (plain-HTTP loopback origin) | cookie + same Origin + JSON writes; development, loopback only | console sign-out; revoke by ref | 8 h | **Slice 8** `console.test.ts` |
| Operator grant `fkg1` | `feltkit operator grant`, HMAC under the operator key | `POST /operator/signin` (once) | Studio link fragment `#grant=`, CLI argument | request body | single use (nonce recorded); key rotation | ≤ 24 h (default 10 min) | `production-ops.test.ts` |
| Admin token `fka_` | `feltkit dev` (file `.feltkit/<env>/admin-token`) | development Studio only; **no authority in production** | tab `sessionStorage` (from the URL fragment) | `x-feltkit-admin` to a loopback-only development server | file rotation | none | exception E1 |
| AuthBoundry check credential `abc_` | AuthBoundry | authority | environment / credential custody | **https:**; development loopback literal + `authority.insecureLoopback` / `FELTKIT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`; no redirects | AuthBoundry | AuthBoundry | **Slice 8** `platform-authboundry.test.ts`, parity authority case |
| Agent credential `aga_` | AuthBoundry | authority | credential custody (local authority) / caller | same as above | AuthBoundry (revoke family, suspend) | AuthBoundry | same |
| Provider binding credential | the provider | that provider's `/appport` | `FELTKIT_CAPABILITY_BINDINGS` / env | Slice 7 rule | the provider | the provider | Slice 7 `capability-host` tests, parity capabilities@1 |
| API key `app_live_` | AppPort Services | machine | the holder; server: verifier digest | `Authorization: Bearer` | console revoke | none / set | `console.test.ts` |
| Guest link token | `ctx.grants.guestLink` | redeem once per device | URL **query** `?guest=` (removed from history by the client), device `localStorage` | request line, then body | withdraw link (ends its guest sessions) | link expiry | risk R3 |
| Guest device key | the client | re-sign-in as the same guest | `localStorage` | body | link withdrawal ends it | link expiry | by design |
| Invitation, reset, verify, magic, e-mail change tokens | runtime | one route each, single use | URL **fragment** | body | single use | short TTL | Slice 7 inventory |
| OAuth finish `#feltkit-session=` | runtime | exchanged once at `/api/auth/cookie` | URL fragment, then cleared | `Authorization: Bearer` (once) | as session | as session | Slice 7 `session-cookies.test.ts` |
| Platform session `fks_` (review page) | FeltKit platform | platform review API | tab `sessionStorage` (from the fragment) | bearer | platform revoke | session TTL | exception E2 |
| `FELTDB_TOKEN` | FeltDB | FeltDB server | environment | **`http:` accepted in production** | FeltDB | FeltDB | risk R2 |

## AppBoundry

| Credential | Issuer | Audience | Storage | Allowed transport | Revocation | Expiry | Evidence |
|---|---|---|---|---|---|---|---|
| User / operator session `abs_` (bearer) | host identity | machine; `/api/auth/cookie` to exchange; admin socket / `--url` (operator) | holder; host: digest | `Authorization: Bearer` | sign-out, revoke, user disable | session TTL | Slice 7 `browser-sessions.test.ts` |
| Browser session `abb_` | host (`/api/auth/cookie`, browser sign-in) | browser only; refused as a bearer | cookie, HttpOnly | cookie + CSRF + Origin | own sign-out; parent cascade | min(own, parent) | Slice 7, parity web@1 |
| Operator token on `appboundry admin --url` | host identity | remote admin channel | operator's shell | **https:**, or plain http: only to a loopback IP literal; no redirects | revoke | TTL | **Slice 8** `authority-transport.test.ts` |
| Check `abc_` / agent `aga_` credentials (artifact host authority) | AuthBoundry | authority | environment, named by the authority document | **https:** in production; development loopback literal + `"insecureLoopback": true`; no redirects | AuthBoundry | AuthBoundry | **Slice 8** `appboundry-host/test/authority-transport.test.ts`, parity authority case |
| Caller session `apt_`, check, agent and management sessions (CLI/MCP host authority) | AuthBoundry | authority (`/auth/session`, `/authorize/check`, control plane) | caller / environment | **https:**; plain http: only to a loopback IP literal with `APPPORT_AUTHBOUNDRY_INSECURE_LOOPBACK=1`; no redirects | AuthBoundry | AuthBoundry | **Slice 8** `cli/test/authority-transport.test.ts` (double + real AuthBoundry over HTTPS) |
| Provider binding credential | the provider | that provider's `/appport` | `--capabilities` document / env | Slice 7 rule | the provider | the provider | Slice 7 `capabilities-transport.test.ts` |
| Agent portal credential | portal | portal API | agent config | https:, loopback http only; `redirect: "error"` | portal | portal | unchanged (inspected) |
| Companion guest bearer | local runtime | host-local `guestUrl` | companion memory | loopback; `redirect: "error"` | runtime | runtime | unchanged (inspected) |
| Platform host `appboundry_session` (`/apps/<selector>/session`) | the identity provider (`identity.session.create@1`) | `/apps/<selector>/*`, forwarded to providers | cookie HttpOnly, Secure, SameSite=Lax; **the provider's credential itself** | cookie | DELETE clears the cookie only | provider's | exception E3 |
| Cloud portal `appboundry_session` | cloud portal (signed; GitHub token encrypted inside) | cloud portal | cookie HttpOnly, Secure, SameSite=Lax | cookie | key rotation only | portal TTL | risk R4 |
| FeltDB data key | FeltDB | FeltDB server | environment | **`http:` accepted in production** | FeltDB | FeltDB | risk R2 |
| Model API key | model provider | model endpoint | environment | https:, or http: to loopback **by name** | provider | provider | risk R5 |

## Collab Space (regression consumer)

| Credential | Storage | Transport | Note |
|---|---|---|---|
| Pasted `abs_` session (AppBoundry artifact sign-in) | React state only | `Authorization: Bearer` once, to `/api/auth/cookie` | exchanged for the `abb_` cookie; never stored |
| Invitation token | URL fragment | body | removed from history once spent |
| Session cookies | the runtime's (above) | cookie | no Collab Space code reads a credential |

## Exceptions and remaining risks

Each has an owner and, where something blocks it, the blocking contract.

| Id | What | Owner | Blocking contract or decision |
|---|---|---|---|
| E1 | Development Studio keeps `fka_` in `sessionStorage`. Development only, loopback-only server, no production authority | FeltKit | none required; a development Studio session contract would remove it |
| E2 | Platform review page keeps a platform `fks_` in `sessionStorage` | FeltKit platform | none; same pattern as E1 |
| E3 | AppBoundry platform host puts the identity provider's credential in its cookie | AppBoundry | `identity.session.create@1` / `identity.session.current@1` have no browser-bound credential; the host keeps no session table and must not grow one |
| R1 | A FeltKit **operator** bearer (`fks_`, kind `operator`) is also accepted as an application principal on `/api`, `/appport` and `/mcp` (session kinds are not audience-restricted). Not a browser credential: browser sessions are refused everywhere a bearer is | FeltKit | an audience field on sessions (which kinds each surface accepts); not designed in Slice 8 |
| R2 | `FELTDB_TOKEN` over `http:` in production (both runtimes) | FeltDB client + runtimes | whether private-network plaintext is a supported production topology |
| R3 | Guest link tokens travel in the URL query (request line, server logs) | FeltKit | the guest-link URL format (a capability URL by design) |
| R4 | Cloud portal session is stateless: no revocation before expiry except key rotation | AppBoundry cloud-portal | a server-side session record |
| R5 | AppBoundry model endpoint accepts `http:` to loopback by name, in any environment, without an opt-in | AppBoundry | none; not an authority path |

## Examined, not changed

- AuthBoundry itself: the check endpoint answers JSON and does not redirect.
- FeltKit OAuth integrations and integration base URLs (`https:` in production).
- FeltKit provider connections (`https:` only).
- FeltKit broker (`https:` or explicit loopback).
- AppBoundry agent portal client and companion (`redirect: "error"`).
- OAuth state cookies (`feltkit_oauth`, `feltkit_broker`, `appboundry_oauth_state`): state, not credentials.
