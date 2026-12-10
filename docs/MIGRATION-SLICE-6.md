# Migrating to Slice 6: one invocation contract, receipts, cookie sessions

Slice 6 changes how Collab Space reaches Meetings, what it records about each read, and how a browser holds its
session. This guide is for operators of an existing installation. Nothing here is released yet: the changes live on
the `claude/slice-6-*` branches of AppPort, AppBoundry, FeltKit and Collab Space (see STATUS.md for exact commits).

## What changed, and what an operator does

| Change | Before | After | Operator action |
|---|---|---|---|
| How the FeltKit build reaches Meetings | `app.integration("meetings")` with `MEETINGS_URL` and `FELTKIT_CREDENTIAL_MEETINGS` | `ctx.capabilities` (capabilities@1) with the operator's bindings: the same document on both runtimes | Write a bindings file (below) and set `FELTKIT_CAPABILITY_BINDINGS` to it; remove `MEETINGS_URL` / `FELTKIT_CREDENTIAL_MEETINGS` (they are no longer read) |
| Runtime | FeltKit 0.6.3 | FeltKit with `ctx.capabilities` on its own runtime (unreleased) | Upgrade FeltKit when it is released. On 0.6.3 promotion refuses (see Failure modes) |
| Provider identity | A binding's `provider.applicationId` was not checked | The runtime reads the provider's manifest first; a different `application.id` is `PROVIDER_MISMATCH` and nothing is sent | Make `provider.applicationId` the id Meetings' manifest reports (`meetings`) |
| What a promoted decision records about the read | `readAs.principalId`: Meetings' reported principal (FeltKit integration) or `"unreported"` (AppBoundry) | `readAs.provenance` plus the provider's receipt as received: `provider-reported`, `not-reported` or `receipt-unreadable` | None. Existing records are kept as they are and shown as *legacy*; they are never upgraded to "known" |
| Browser session on AppBoundry | Pasted session kept in the page's `localStorage` and sent as a bearer token | The pasted session is exchanged once for an HttpOnly cookie (`POST /api/auth/cookie`); unsafe requests carry a CSRF value | Run an AppBoundry with web@1 cookie sessions (the Slice 6 AppBoundry branch). Users sign in again once |
| Machine and agent access | Bearer | Bearer, unchanged; `/appport` and `/mcp` accept only bearer credentials | None |

## The bindings file

The same file serves both runtimes (`FELTKIT_CAPABILITY_BINDINGS=<file>` for `feltkit start`, `--capabilities <file>`
for `appboundry run`):

```json
{ "bindings": [
  { "capability": "appport.manifest", "version": 1, "provider": { "applicationId": "meetings", "url": "https://meetings.example/appport" },
    "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } },
  { "capability": "decisions.list", "version": 1, "provider": { "applicationId": "meetings", "url": "https://meetings.example/appport" },
    "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } },
  { "capability": "meetings.context", "version": 1, "provider": { "applicationId": "meetings", "url": "https://meetings.example/appport" },
    "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } }
] }
```

`CS_MEETINGS_CREDENTIAL` is the session a Meetings administrator issued to Collab Space's principal there (formerly
`FELTKIT_CREDENTIAL_MEETINGS`). The credential stays in the environment; the file names the variable.

A binding without `grant` is discoverable (`host:features` reports `not_granted`) but cannot be invoked. A grant is
the operator's statement that this installation may call; Meetings still decides, on every read, what Collab Space's
principal may see.

## Failure modes after upgrading, and what they mean

| What you see | Cause | Fix |
|---|---|---|
| `host:features` → Meetings `not_configured`, detail `this runtime does not serve capabilities@1` | FeltKit 0.6.3 or earlier | Upgrade FeltKit |
| Promotion refused `source_not_configured` naming `CAPABILITY_UNAVAILABLE` | No bindings (`MEETINGS_URL` alone is no longer read) | Write the bindings file and set `FELTKIT_CAPABILITY_BINDINGS` |
| Refused `source_not_configured` naming `NOT_GRANTED` | A binding without `grant` | Add `grant` |
| Refused `source_refused` with `PROVIDER_MISMATCH` | The URL serves an application whose id is not the binding's `applicationId` | Correct the URL or the id |
| `source_refused` with `UNAUTHORIZED` | Meetings refused the credential (revoked or expired) | Issue a new credential in Meetings |
| `source_refused` with `INVALID_PROTOCOL` | With the published AppPort transport (1.1.x), Meetings' refusal of a revoked or expired credential is misread (fixed on the AppPort branch, unreleased) | Check the credential first; upgrade AppPort when released |
| Sign-in page: "This host does not offer browser sessions" | AppBoundry 1.16 (no `/api/auth/cookie`) | Upgrade AppBoundry |

## Compatibility

- Data: no migration. `origin.readAs` gained optional fields; `reference.access.readAs` became optional (it is
  written only when Meetings reported a principal). Export format 4 is unchanged; records exported before Slice 6
  import as legacy provenance.
- API: `promotions:preview`, `promotions:promote` and `promotions:checkSource` keep their names, arguments and results
  on both runtimes. The FeltKit build's internal functions `promotions:access`, `promotedFrom`, `write`,
  `originOf` and `checked` are gone; the build now has the artifact's `readSource`, `promoteFromSource` and
  `checkSourceNow` mutations (each checks access itself).
- Mixed versions: with the published `@appport/client` 1.2 the runtime reads no receipt, so new promotions record
  `receipt-unreadable` (shown as "Unknown"), never a guessed principal.
  Run both runtimes on the same AppPort generation: an installation on each with different generations records
  different provenance for the same read (each is honest about what its runtime could read).
- AppPort idempotency: FeltKit's AppPort session id is no longer the bearer token, so a retry that spans the
  FeltKit upgrade is treated as a new request once.
