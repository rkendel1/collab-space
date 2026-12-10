# Architecture (Slice 1)

collab-space is a FeltKit application (`npm create feltkit@latest`, FeltKit 0.6.3). Every workspace lives in the
deployment that serves it. Whoever runs that deployment owns the data, the domain and the accounts. Nothing in
the domain model or the runtime refers to Boundry.

```
browser (React canvas) ──┐                                  ┌── FeltDB state (FELTKIT_STATE_DIR / volume)
agent (REST, JSON)  ─────┼─► discovery component ─► FeltKit functions ─┤   workspaces, canvases, objects,
agent (AppPort / MCP) ───┘   /.well-known, /w/, /v1   (one authority)   │   relationships, grants, access_requests,
                                                                        │   slug_aliases, changes
                                                                        └── FeltKit: accounts, sessions, roles,
                                                                            audit trail, activity log
```

## Domain model (`shared/model.ts`, `feltkit/app.ts`)

| Entity | Identity | Notes |
|---|---|---|
| Workspace | `ws_…` rid; optional unique slug; former slugs in `slug_aliases` | `ownerId`, `visibility` private\|public, `config.defaultCanvas`, `importedFrom` provenance |
| Canvas | `cv_…` | ordered (`position`), unbounded coordinates, default viewport; a workspace always has at least one |
| Object | `ob_…` | `type` note\|link\|image\|card\|app, geometry `x y w h z`, typed `content`, `version` |
| Application instance | an object of type `app` | `{appId, appVersion, manifest, config, stateRef, capabilities, status}` (ADR 003) |
| Relationship | `rl_…` | `from`/`to` object rids, `kind` (containment and explicit links) |
| Participant | FeltKit principal | `user` (account), `agent`, `service`; recorded as `{id, type}` on every write |
| Grant | record | `principalId`, `role` viewer\|editor\|owner, `expiresAt?`, `revokedAt?` (ADR 005, 007) |
| Access request | record | `pending → approved \| denied`; approval creates a grant |
| Change | record per write, `seq` per workspace | `op`, resource, actor, time, before/after: workspace history |

Addresses (`paths` in `shared/model.ts`): `/w/{ref}`, `/w/{ref}/c/{canvasRid}`, `/w/{ref}/o/{objectRid}`,
`/v1/workspaces/{ref}`. `{ref}` = rid, slug or former slug. URN: `urn:collab-space:{kind}:{rid}`.

## Layers

| Layer | Files | Responsibility |
|---|---|---|
| Pure domain | `shared/model.ts` | ids, slugs, paths, content validation, access levels. No I/O; unit-tested. |
| Functions | `feltkit/*.ts` | the only code that reads or writes state. Each resolves the workspace, checks the level, writes, and records a change. 28 functions, 23 AppPort capabilities. |
| Edge / hosting adapter | `components/discovery.ts` | origin, former-origin redirects, `/.well-known/collab-space`, `/w/` content negotiation, the `/v1` REST mapping. Calls functions over the public HTTP API **as the caller** (forwards the bearer token), so it holds no authority of its own. |
| UI | `src/*.tsx` | live queries plus the same mutations; nothing the API cannot do. |

## Reuse / build / external assessment

Inspected: FeltKit (repo and installed 0.6.3 docs), AppPort, AuthBoundry, AppBoundry, rkendel1/multiplayer
(including EVE). "FeltDB" is FeltKit's storage engine (`@feltdb/core`).

| Need | Decision | Why |
|---|---|---|
| Persistence, schema, transactions, live queries | **Reuse FeltKit/FeltDB** | `app.collection` + `ctx.db`; schema enforced by FeltDB; live queries give multi-session updates. No other store. |
| Identity: accounts, sessions, agents, API keys | **Reuse FeltKit's local authority** | accounts are per deployment, so the operator owns them. AuthBoundry is a separate hosted authority service. Depending on it would tie workspaces to Boundry infrastructure. |
| Roles, audit trail, activity log | **Reuse FeltKit** | `roles` in `app.ts`. Committed mutations are in the append-only audit trail; refusals are in the activity log. |
| Per-workspace sharing, requests | **Build (app collections)** | FeltKit resource grants refuse ungranted agents, which breaks public agent reads, and have no request flow (ADR 007). |
| Agent interface | **Reuse AppPort + MCP via FeltKit capabilities**; **build** a thin REST mapping and discovery doc | AppPort/MCP come from `capability:` declarations. REST and `/.well-known/collab-space` exist so an agent with only a URL and an HTTP client can start (ADR 004). |
| Real-time collaboration | **Reuse FeltKit live queries** | Multiplayer is itself a FeltKit app and uses the same mechanism. Presence and cursors are not in Slice 1. |
| Rooms, threads, EVE | **Not reused** | Multiplayer's model is conversation and work, not spatial objects. EVE can participate as an ordinary agent principal; nothing depends on it. |
| FeltKit Boards | **Not reused** | channels, threads and messages, not spatial objects. It is a precedent for app-level scope grants. |
| Hosting | **Reuse `feltkit build/start/deploy`** | bare Node or the generated container. AppBoundry is not a target yet (exact component route; ADR 006). |
| Canvas editor | **Build** (small React component) | no canvas exists in these repositories; external editors (tldraw, Excalidraw) would make the editor's document the model, against ADR 002. |

## Collaboration semantics

- Every open session subscribes to live queries; a write by anyone (UI, REST, MCP) reaches the others
  (browser test "share the URL: a second browser session … collaborates live").
- Writes are last-writer-wins on the fields given. `objects:update` takes `expectedVersion` and refuses a stale
  write with `CONFLICT`; the UI does not send it yet.
- Every write appends to `changes` with a per-workspace sequence (FeltKit `ctx.db.sequence`), which gives an
  ordered, paginated history (`workspace.history`, `GET /v1/workspaces/{ref}/history`).
