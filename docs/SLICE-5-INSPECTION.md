# Slice 5 inspection: Collab Space as an AppBoundry application

Written before any Slice 5 code. Every "available" below was checked against the **installed** implementation (source read or a
run against it), not against documentation. Where documentation and behaviour disagree, the behaviour is recorded.

## Versions verified

| Component | Version | How verified |
| --- | --- | --- |
| FeltKit | 0.6.3 | `node_modules/@feltdb/feltkit/package.json`; `feltkit build` banner |
| AppBoundry | 1.16.0 | `@appport/appboundry` 1.16.0 in the scratch install; host code vendored at `vendor/@appport/appboundry-host` |
| AppPort SDK / client / transport-http | as vendored by AppBoundry 1.16.0 | `node_modules/@appport/*` of that install |
| FeltDB core | 0.26.0 | AppBoundry state record (`feltdb` field) |
| stack-ui | 0.11.0 (`@stack-ui/core`, `@stack-ui/react`) | `node_modules/@stack-ui/*/package.json` |
| Meetings | `b24ec4a` (read-only clone) | `git -C ../rkendel1/meetings rev-parse` |

## How it was verified

1. **Build probe on the unchanged source** (`feltkit build --target appboundry`, scratch output only). It was refused, with these uses
   named (all real, all in Collab Space's own code):
   - `ctx.presence` in `feltkit/presence.ts:79`, `:99` and `:113`, and in `feltkit/sharing.ts:20`;
   - `ctx.channels` in `feltkit/presence.ts:143`;
   - `ctx.integrations` in `feltkit/promotions.ts:42`;
   - `app.integration("meetings")`, `app.presence("presence")` and `app.channel("workspace.cursor")`;
   - `visibility: "internal"` on `promotions:access`, `promotedFrom`, `write`, `originOf` and `checked`;
   - the exact component route `/.well-known/collab-space`.
2. **Code reading of the installed host and guest:**
   - FeltKit: `appboundry/build.js`, `appboundry/guest.js`, `runtime/required-capabilities.js`, `runtime/loader.js`,
     `component.js`, `server/project.js`;
   - AppBoundry host: `identity.js`, `capabilities.js`, `manifest.js`, `host.js`, `contract.js`, `routing.js`;
   - AppBoundry: `composition.js`.
3. **Run probe** (scratch copy, not committed). It removes presence, channels and the Meetings integration, and adds `requires` and a
   capability-invoking mutation and action. It built a 4.2 MB `module.wasm`, passed `appboundry artifact verify`, and ran under
   `appboundry run` 1.16.0 against a real Meetings (`feltkit dev`, its own state), with a real bindings file and operator-issued
   sessions. Observed:

   | What | Observed |
   | --- | --- |
   | Principal types | `ctx.auth.principal.type` was `user` for `admin users add ada` and `agent` for `--type agent` |
   | Agent permissions | An agent principal was refused `workspaces.create` (FORBIDDEN, from the role table) |
   | Anonymous caller | principal `null` |
   | Capability calls | `ctx.capabilities.invoke` for `appport.manifest`, `decisions.list` and `meetings.context` succeeded from a mutation **and** from an action. Each call was recorded in `_appboundry_outbound` |
   | `capabilities.list` | Returned `granted`, the provider's application id, `reachable` and its schemas |
   | Hosting | `/` served `index.html`; `/w/<slug>` fell back to the SPA; `/appport/manifest` answered 200; `/api/events` answered `text/event-stream`; `/mcp` is served (Streamable HTTP) |
   | Revocation | `admin users disable ada` revoked the session; the next call was 401 |
4. **`appboundry app install <artifact>.app`** failed with `EISDIR`, although the code's own message says `app install` accepts an
   `appboundry.app/1` artifact. The composition registry (`app install`, `apps`, `bind`) is the AppPort-bundle path. **It is not a
   lifecycle manager for FeltKit artifacts in 1.16.0.**

## Concern table

| Concern | Existing implementation | Reusable contract | Gap | Decision |
| --- | --- | --- | --- | --- |
| **Domain logic** | `feltkit/*.ts` (workspaces, canvases, objects, relationships, sharing, sessions, decisions, commitments, continuity, packages, promotions) and `shared/*.ts` (pure model, `crossproduct.ts`) | FeltKit functions compile unchanged into the guest. The guest runs the same `ctx.db`, `ctx.auth`, the same errors and the same validation (`appboundry/guest.js`). Function names come from module file names | Four modules mix domain logic with FeltKit-runtime-only features: presence and channels, the Meetings integration, internal visibility, and presence-ending in `sharing.ts` | Keep **one** domain. Move FeltKit-runtime-only declarations out of `app.ts` into the FeltKit-only modules that use them. Split promotion into shared logic (`_promotion.ts`) plus one small source adapter per host |
| **Durable storage** | FeltDB through FeltKit (`ctx.db`); 16 collections; state contract | The AppBoundry host keeps the artifact's state in FeltDB (`--state` dir, or `--feltdb managed`). Mutations are atomic with version preconditions (`collections.js`). The state record binds application id, incarnation and environment (`host.js:227–258`) | None for the domain. Presence leases are not durable state and have no host interface | The artifact's state is the host's FeltDB state directory: one per instance. No other store. Presence is not part of the artifact |
| **Identity** | FeltKit sessions, `auth.accounts` (email and password), dev users, agent sessions via `feltkit session create` | Host sessions: `admin users add <id> --type user\|agent\|service`, `admin sessions issue`. The principal is re-read from the user record on **every** request (`identity.js:160–166`), so disable and role changes apply to the next call | `auth.accounts` is not served (SUPPORTED_IDENTITY_FEATURES = tenancy only; FK-GAP-013). `run` refuses the artifact unless `--accounts operator-sessions` | Run with `--accounts operator-sessions`. People and agents get operator-issued sessions; the type is the operator's, never a caller string. The UI's existing session sign-in form is used |
| **Authorization** | `_access.ts` (owner, grants, visibility; checked every call). `requirePerson` (`principal.type === "user"`) for accept, reject and supersede | The guest enforces function `access` against the host's role table, then the app's own checks run unchanged | `visibility: internal` does not exist in the artifact: every manifest function is callable from `web@1`, `/appport` and `/mcp` (`build.js` comment) | No internal functions in the artifact. Promotion writes only after reading the source in the **same mutation** (`capabilities.invoke` is allowed in mutations), so no caller-supplied source content is trusted |
| **AppPort** | FeltKit serves `/appport` from `capability:` declarations (61 capabilities in the probe) | The artifact manifest carries the same AppPort contract (`appportContract`, built from the same definitions). The host serves `/appport`, `/appport/manifest`, `/appport/events` and `/mcp` | FeltKit's own MCP endpoint and Studio are not in the artifact (the host's `/mcp` serves instead) | Reuse as is. Presence capabilities are absent in the artifact, and `workspaces:capabilities` must not advertise them there |
| **Meetings integration** | `app.integration("meetings")`, `MEETINGS_URL`, `FELTKIT_CREDENTIAL_MEETINGS`; reads `appport.manifest`, `decisions.list` and `meetings.context` as Collab Space's principal in Meetings | capabilities@1: `feltkit({ requires })`. The operator binding file holds `{capability, version, provider:{applicationId,url}, credential\|credentialEnv, grant:{id}}`. Outcomes: `succeeded`, `failed`, `unknown`, `refused` (`CAPABILITY_UNAVAILABLE` unbound, `NOT_GRANTED` ungranted), never thrown. The provider authorizes with its own credential check. Verified with a real Meetings | (a) `ctx.capabilities` refuses on the FeltKit runtime and `ctx.integrations` refuses in the artifact, so **the same call cannot serve both**. (b) The outcome carries only the provider's output, not its `authorizationDecision`: the principal Meetings saw is not visible to the guest. (c) Bindings are read at `run` start: changing or revoking one needs a restart | A source-reader adapter per host, both returning the same `Read` result to shared code. `requires` is declared optional (installation B runs without it). (b) is recorded honestly, with the host's outbound id in its place (upstream gap). (c) is documented |
| **UI** | React plus stack-ui; `@feltdb/feltkit/react` live queries; session sign-in form for hosts without dev users or accounts; presence avatars and cursors | The host serves `assets/` (`frontend` in the manifest, hashed), with SPA fallback and SSE `/api/events` for live queries (verified) | Presence and cursor calls have no functions in the artifact. Account sign-up is not served | Reuse the same `src/` build. Presence UI degrades to "not available on this host" when presence functions are absent. Sign-in uses the existing session form |
| **Export/import** | `workspaces:exportWorkspace` / `importWorkspace` (`collab-space.workspace/4`) | Plain query and mutation: compiled unchanged. The host also has `admin export --out`, a whole-state NDJSON backup, and `admin restore --from --state <empty>` | None found | Both: the product's own workspace export (portable between FeltKit and AppBoundry installations), and the host's whole-state backup and restore for the instance |
| **Deployment** | FeltKit server (`feltkit start`), container smoke (`scripts/container-smoke.sh`) | `appboundry run <app> --state --port --environment production --accounts operator-sessions --capabilities <file>`. FeltKit also has `feltkit deploy --target appboundry-self-hosted` (a Dockerfile installing `@appport/appboundry`) | Companion components are **not run** by this host ("This host does not run them", `manifest.js`; `@appport/appboundry-companion` is not installed). `app install` refuses the artifact (EISDIR). Managed AppBoundry execution is gated | One instance = one state directory plus one bindings file plus one port. No registry is invented. The discovery/REST component stays a FeltKit-deployment edge and is not declared in the artifact |
| **Upgrade** | FeltKit state contract plus `app.migration` | Host: the state record pins application id and incarnation. A new artifact on the same state is checked against the stored contract and migrations (`SCHEMA_INCOMPATIBLE` refuses before serving, `contract.js`). Production binding is one-way | Rollback is "run the previous artifact on the same state", accepted only if its contract admits the data. No `upgrade` or `rollback` command exists | Exercise upgrade (version bump), an incompatible artifact (refused), and rollback (previous artifact) for real. Document that there is no lifecycle command |

## Available today vs. needing platform work

**Available in the installed implementation, and used:**
- `appboundry.app/1` build from the FeltKit project;
- `artifact verify`;
- `run` with FeltDB state;
- operator users typed `user` / `agent` / `service`, and sessions;
- per-request principal re-resolution (disable and role change apply to the next call);
- capabilities@1 with operator bindings, grants and an outbound ledger;
- actions@1;
- transactions@1 (sequences);
- frontend hosting with SPA fallback and live-query events;
- AppPort and MCP surfaces;
- `admin export` / `restore`;
- contract-checked upgrades;
- incarnation pinning.

**Not available: needs platform work (documented, not worked around):**

| # | Gap | Where |
| --- | --- | --- |
| P1 | The same FeltKit code cannot call another application on both runtimes: FeltKit's runtime refuses `ctx.capabilities`, and the artifact refuses `ctx.integrations` | FeltKit |
| P2 | `capabilities@1` does not return the provider's authorization decision, so the guest cannot record which principal the provider acted on | AppBoundry / AppPort client |
| P3 | Exact component routes: FeltKit requires an exact route under `/.well-known/` (it reserves the prefix); the artifact builder accepts prefixes only. The 1.16 host does not run components anyway (companion host required) | FeltKit and AppBoundry |
| P4 | Presence leases and channels have no host interface in the artifact | FeltKit / AppBoundry |
| P5 | Built-in accounts (FK-GAP-013) | AppBoundry |
| P6 | No lifecycle manager for artifacts: no install, upgrade, rollback or remove command. `app install` refuses the directory despite its own message | AppBoundry |
| P7 | Bindings are fixed for the life of a `run` process: rebinding or revoking a binding needs a restart | AppBoundry |
| P8 | `visibility: internal` has no artifact equivalent | FeltKit / AppBoundry |
| P9 | The host has no cookie sessions: a browser page has to hold the operator-issued session as a bearer token (localStorage), readable by any script on the page. Found by the artifact e2e | AppBoundry |
| P10 | Actions are answered once (`Accept: text/event-stream` is refused), but FeltKit's React `useAction` always asks for a stream. Collab Space calls actions without streaming (`src/useCall.ts`) | FeltKit / AppBoundry |
| P11 | Host rules that `feltkit test` does not enforce: `ctx.crypto.token(n)` needs 16 ≤ n ≤ 256 under AppBoundry, and FeltKit accepted 12. Only a real-host run catches such differences | FeltKit / AppBoundry |

## What this decides

See ADR 019. In short:
- one domain implementation;
- a target-neutral `app.ts`;
- FeltKit-runtime-only features in FeltKit-only modules;
- an `artifact/` FeltKit project whose backend modules *are* the domain modules (symlinked, so FeltKit's own source scanner checks
  their real code), plus one host adapter: the Meetings source reader over capabilities@1.
