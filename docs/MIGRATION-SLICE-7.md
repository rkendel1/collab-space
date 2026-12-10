# Migrating to Slice 7: HTTPS-only providers, distinct browser sessions

Slice 7 changes how both runtimes reach a provider (Meetings) and how a browser holds its session. This guide is for
operators of an existing installation. Nothing here is released yet: the changes live on the
`claude/slice-7-transport-session-trust` branches of FeltKit and AppBoundry. See STATUS.md for the exact commits and
ADR 021 for the decision.

## What changed, and what an operator does

| Change | Before (Slice 6) | After (Slice 7) | Operator action |
|---|---|---|---|
| Provider transport in production | Any `http(s)` URL; the credential was sent over plain HTTP | `https:` only. A plain-HTTP binding is `refused INSECURE_TRANSPORT` before anything is sent, and listed as unreachable | Put Meetings behind TLS with a certificate the runtime trusts (a public CA, or `NODE_EXTRA_CA_CERTS` for a private one) and bind its `https://` URL |
| Provider transport in development | Any `http(s)` URL | `https:`, or `http:` to a loopback IP literal (`127.0.0.1`, `[::1]`) with `"insecureLoopback": true` on that binding | For a local Meetings, bind `http://127.0.0.1:<port>/appport` and add `"insecureLoopback": true`. `localhost` is not accepted for plain HTTP |
| `insecureLoopback` on anything else | Not a field | A parse error: on an `https:` URL, a non-loopback host, or any value but `true` | Remove it |
| Redirects from a provider | Not followed (AppPort), but reported like an outage | Still not followed; reported as `failed REDIRECT_REFUSED` (manifest) or `unknown MALFORMED_RESPONSE` (the call). Nothing reaches the destination | Bind the provider's final URL |
| Browser cookie (both runtimes) | The pasted or signed-in bearer session itself | A separate browser session (`abb_` on AppBoundry, `fkb_` on FeltKit), exchanged from it, with the same expiry and never longer | None. Existing cookies holding a bearer session (`abs_`/`fks_`) are no longer read: users sign in again once |
| A cookie value used as `Authorization: Bearer` | Worked on `/api`, `/appport`, `/mcp` | 401 everywhere | None |
| Browser sign-out | Ended the bearer session too | Ends the browser session only. The pasted operator-issued session stays valid until the operator revokes it or it expires | Revoke a user's operator-issued sessions with `appboundry admin sessions revoke --user <id>` (that also ends their browser sessions) |
| Revoking or disabling | Ended the session | Also ends every browser session exchanged from it, on its next request | None |

## Bindings examples

Production:

```json
{ "capability": "decisions.list", "version": 1,
  "provider": { "applicationId": "meetings", "url": "https://meetings.example/appport" },
  "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } }
```

Development with a local Meetings over plain HTTP (refused in production even with the flag):

```json
{ "capability": "decisions.list", "version": 1,
  "provider": { "applicationId": "meetings", "url": "http://127.0.0.1:3001/appport" }, "insecureLoopback": true,
  "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } }
```

## Failure modes after upgrading

| Symptom | Cause | Fix |
|---|---|---|
| Promotion refused, `INSECURE_TRANSPORT` | A plain-HTTP provider URL in production, or in development without the flag | Use HTTPS; in development, a loopback IP literal with `insecureLoopback: true` |
| Runtime refuses to start: `insecureLoopback` error | The flag on a non-loopback or HTTPS URL | Remove the flag |
| `UNAVAILABLE` against an HTTPS provider | The runtime does not trust the provider's certificate, or it is unreachable | Add the CA with `NODE_EXTRA_CA_CERTS`; check the host |
| `REDIRECT_REFUSED` | The bound URL redirects (to HTTP, to another host, or to a canonical path) | Bind the final URL |
| Users signed out after the upgrade | Old cookies carried bearer sessions, which the cookie path no longer accepts | Users sign in again |

## Unchanged

Provider identity verification (`PROVIDER_MISMATCH`), grants, the bearer path for machines and agents, CSRF and Origin
checks, the provenance states of promoted decisions (receipts remain provider-reported and unsigned: ADR 021 §3).
