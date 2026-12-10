# Slice 9: credential audience and endpoint authorization

Inspection, with the observed "before" state and the reproductions: `docs/SLICE-9-INSPECTION.md`.
Decision: `docs/adr/023-credential-audience.md`.

## 1. Credential kinds and their audience (enforced)

| Kind (FeltKit) | Kind (AppBoundry) | Audience | Issued by | Principal |
|---|---|---|---|---|
| `account`, `dev`, `cli`, `test`, `dashboard`, `dashboard-invoke`, `services-studio` | `user`, `dev` | application | sign-in, dev sign-in, CLI, Studio | the person (`user`) |
| `operator-issued`, `agent`, `worker` | component tokens | application | an operator (`POST /_feltkit/api/sessions`), Studio, worker registration / AppBoundry admin | service or agent |
| `guest` | none | application | a guest link | the guest, scoped to its resource |
| browser session (`fkb_`) | `browser` (`abb_`) | the parent's audience | `/api/auth/cookie`, Studio sign-in, console sign-in | the parent's principal |
| `operator` | `operator` (`abo_`) | operator | a signed grant (FeltKit); bootstrap or the admin channel (AppBoundry) | the operator. In FeltKit this is a `user` carrying the app's declared roles; that principal exists **only** on Studio |
| `services-console` | none | services console | the services console sign-in | the console user |
| `platform` | AuthBoundry `apt_`/`aga_` | platform | the platform / AuthBoundry | the platform caller |
| none | cloud-portal session cookie | portal (own key) | GitHub OAuth | the portal user |
| none | cloud-portal OAuth state cookie | OAuth callback only (own key) | `/auth/github` | none |
| none | identity credential | `identity.session.current@1` (own key) | the portal's identity provider | the session's subject, bound to `applicationId` |

FeltKit API keys (`services.apiKeys`) are application credentials, resolved only by the keyed path.

A kind that is not in the map has no audience. It is refused everywhere, and FeltKit refuses to issue it.

## 2. Endpoint acceptance matrix (enforced)

The refusal code is the existing 401 `UNAUTHORIZED` unless stated otherwise. FeltKit records every audience refusal as
`credential.refused` (`auth` activity: `surface`, `reason` ∈ {audience, application, parent-audience}, `kind`,
`audience`, `expected`, `ref`).

| Endpoint | Accepted | Required audience | Principal | Tenant / installation | Authorization after authentication | Revocation | Refusal |
|---|---|---|---|---|---|---|---|
| `/api/query\|mutation\|action` (bearer) | application session; API key | application; `applicationId` = this app | user, agent, service, guest | FeltKit: the session's tenant, re-checked against the membership on each request. AppBoundry: its own state per installation | the function's `access` rule; tenant scoping | next request | 401; a refusal by the access rule is 403 |
| `/api/*` (cookie) | browser session whose parent is an application session | application (parent) | the parent's | as above | as above, plus Origin and CSRF | ends with its parent, sign-out, or revocation | 401; 403 for CSRF/Origin |
| `/api/session` | as the two rows above | application | as above | as above | none (it reads identity) | — | `principal: null` |
| `/api/auth/cookie` | application bearer | application | — | — | same-origin | — | 401 |
| `/api/auth/signout` | the caller's own application credential | application | — | — | Origin (cookie) | ends that credential | 401 for a live credential of another audience, which is left intact |
| `/appport` | application bearer; an agent's session with `x-appport-on-behalf-of` | application | user, agent, service | as `/api` | published capability, its access rule; on behalf of a person, AuthBoundry's `on_behalf_of` decision per call | next request; a revoked delegation is refused on the next call | 401 (credential); 403 (no delegation, wrong capability, wrong person) |
| `/mcp` | application bearer | application | as above | as above | as above; never on behalf of anyone (the header is ignored) | next request | 401 |
| Studio `/_feltkit/api` (production) | operator bearer; operator browser cookie | operator | operator | its environment | `feltkit.operations.read`/`.write` plus each action's own permission; Origin, CSRF, environment header | sign-out, expiry, key rotation for unused grants | 401; 403 |
| `/_feltkit/api/operator/cookie` | operator bearer | operator | — | — | — | — | 401 |
| Services console | `services-console` browser session | services-console | console user | — | console permissions | sign-out, expiry | 401 |
| FeltKit dev admin `/_feltkit/api` (development) | `fka_` admin token | development only | — | — | issues application kinds only | — | 400 for any other kind |
| AppBoundry admin channel and admin socket | `abo_`; the local actor | operator | operator | one installation's state | operator actions, each audited | `operators revoke` | 401 |
| AppBoundry platform host | `apt_`/`aga_` via AuthBoundry | platform | the platform caller | per app selector | AuthBoundry decision | AuthBoundry | 401/403; trusted-network mode when no authority is configured (intentional, §4) |
| Cloud portal pages and APIs | portal session cookie | portal | portal user | per GitHub installation | portal role checks | expiry; secret rotation | redirect to sign-in / 401 |
| Identity provider `identity.session.current@1` | identity credential | its own key; `applicationId` must match | the subject | bound application | — | expiry | `INVALID_SESSION`, `SESSION_APPLICATION_MISMATCH`, `SESSION_EXPIRED` |

## 3. Results

Pending. The full FeltKit and AppBoundry suites, the cross-runtime parity test and the Collab Space e2e runs are in progress. This section will record their exact results and classifications; nothing here is yet claimed as verified.

## 4. Intentional differences and why they do not weaken a boundary

- **AppBoundry component tokens are application credentials on every application path.** They are issued only by an
  operator for a declared component, and they resolve to that component's principal and roles, never to a person.
- **`APPPORT_MCP_TOKEN` / `x-appport-scopes`** is the CLI/MCP host's trusted-network mode. It is an explicit,
  documented deployment choice, off unless configured. It is reported in §5 as a remaining risk, not hidden.
- **connections@1** authenticates the connected application as a user session of the provider. That is the
  connection's contract: a user-approved, revocable grant, recorded on both sides.
- **AuthBoundry validates `apt_` globally.** Platform tokens are AuthBoundry's own audience and are not accepted by
  application endpoints.
- **The FeltKit operator principal is `type: "user"` with the application's declared roles.** That shape is kept;
  what changed is that it exists only on Studio.
