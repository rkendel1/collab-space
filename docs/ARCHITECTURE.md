# Architecture (Slices 1–5)

collab-space is a FeltKit application (`npm create feltkit@latest`, FeltKit 0.6.3). Every workspace lives in the
deployment that serves it. Whoever runs that deployment owns the data, the domain and the accounts. Nothing in
the domain model or the runtime refers to Boundry.

```
browser (React canvas) ──┐                                  ┌── FeltDB state (FELTKIT_STATE_DIR / volume)
agent (REST, JSON)  ─────┼─► discovery component ─► FeltKit functions ─┤   workspaces, canvases, objects,
agent (AppPort / MCP) ───┘   /.well-known, /w/, /v1   (one authority)   │   relationships, grants, access_requests,
                                                                        │   slug_aliases, changes, invitations,
                                                                        │   presence (leases)
browser ◄── live queries (objects, presence) and the workspace.cursor channel (never stored)
                                                                        └── FeltKit: accounts, sessions, roles,
                                                                            audit trail, activity log
```

## Across products (Slice 4, ADR 018, docs/CROSS-PRODUCT.md)

```
Meetings (own deployment) ◄── integration "meetings": POST /appport, credential in FeltKit custody,
                              each call in _feltkit_integration_calls ── feltkit/promotions.ts
Collab Space decisions: origin = collab-space.resource-ref/1 (a reference, never a copy), decisionConsumers
checklist on AppBoundry ──► capabilities@1 → Collab Space /appport (decision.get, decision.consumer.record),
                              each call in B's own _appboundry_outbound
```

Collab Space never writes to another product and never runs a package. It reads a source as its own principal
there. Applications reach it as ordinary principals with ordinary grants. Changes are pulled and recorded
(source checks, consumer records); there is no event bus. Pure contract code is in `shared/crossproduct.ts`.

## Two hosts, one product (Slice 5, ADR 019)

```
feltkit/<domain modules> ── the only implementation ──┬─ FeltKit host:    feltkit/app.ts + presence.ts + promotions.ts (integration)
                                                      │                  + discovery component (/.well-known, /w/, /v1)
artifact/feltkit/<same files, symlinked> ─────────────┴─ AppBoundry host: artifact/feltkit/host.ts + promotions.ts
                                                                          (capabilities@1, operator-bound) → module.wasm
src/ (same UI) ── built into both; host differences come from host:features and __COLLAB_SPACE_HOST__ (sessions only)
```

Shared promotion logic is in `feltkit/_promotion.ts`; each host contributes only a source reader. The host-feature
registry (`feltkit/_host.ts`) lets shared modules use host-only features (presence) only where they exist, and
`host:features` tells the UI and agents what this installation offers. `scripts/build-artifact.mjs` refuses a
private copy of any domain module.

## Domain model (`shared/model.ts`, `feltkit/app.ts`)

| Entity | Identity | Notes |
|---|---|---|
| Workspace | `ws_…` rid; optional unique slug; former slugs in `slug_aliases` | `ownerId`, `visibility` private\|public, `config.defaultCanvas`, `importedFrom` provenance |
| Canvas | `cv_…` | ordered (`position`), unbounded coordinates, default viewport; a workspace always has at least one |
| Object | `ob_…` | `type` note\|link\|image\|card\|app, geometry `x y w h z`, typed `content`, `revision` and per-group `revs` (ADR 008) |
| Package instance | `packageInstances` (`pi_`), shown by an `app` object `{ instance }` | package reference (`appboundry.app/1` id, version, manifest SHA-256, capabilities, owned collections, permissions), configuration checked against the package's contract, optional binding to the package's host (ADR 016, docs/PACKAGES.md). Earlier `app` objects `{appId, appVersion, …}` (ADR 003) still load |
| Session | `se_…` | planned → active → completed; canvases, participants (who hold access), references (ADR 013) |
| Decision | `dc_…` | proposed → accepted \| rejected; accepted → superseded (linked both ways); acceptance is a separate explicit call (ADR 013) |
| Commitment | `cm_…` | open \| in_progress \| blocked → completed \| cancelled; assignee holds access; due date (ADR 013) |
| Evidence reference | on sessions, decisions, commitments | `{kind, rid, revision?, seq?, relation, note?, addedBy, addedAt}`; read with `state` current \| changed \| deleted \| missing (ADR 014) |
| Checkpoint | record per workspace and principal | "seen up to seq N": the only per-person continuity state (ADR 015) |
| Relationship | `rl_…` | `from`/`to` object rids, `kind` (containment and explicit links) |
| Participant | FeltKit principal | `user` (account), `agent`, `service`; recorded as `{id, type}` on every write |
| Grant | record | `principalId`, `role` viewer\|editor\|owner, `expiresAt?`, `revokedAt?`, `via` direct\|request\|invitation (ADR 005, 007, 011) |
| Invitation | `iv_…` | role, `intendedFor?`, `expiresAt`, `tokenHash` (the token is never stored), pending → accepted \| revoked (ADR 011) |
| Presence lease | FeltKit lease | one per connection; holder, type, display name, canvas, activity, object; 30 s TTL (ADR 010) |
| Access request | record | `pending → approved \| denied`; approval creates a grant |
| Change | record per write, `seq` per workspace | `op`, resource, `subjectRid`, actor, time, changed fields' before/after, `fromRevision`/`toRevision`, `fields`, `requestId` (ADR 012) |

Addresses (`paths` in `shared/model.ts`): `/w/{ref}`, `/w/{ref}/c/{canvasRid}`, `/w/{ref}/o/{objectRid}`,
`/v1/workspaces/{ref}`. `{ref}` = rid, slug or former slug. URN: `urn:collab-space:{kind}:{rid}`.

## Layers

| Layer | Files | Responsibility |
|---|---|---|
| Pure domain | `shared/model.ts`, `shared/merge.ts`, `shared/packages.ts`, `shared/sha256.ts` | ids, slugs, paths, content validation, access levels, `decideUpdate` (revision decisions), three-way text merge, continuity transitions, package manifest reading and configuration checks. No I/O; unit-tested. |
| Functions | `feltkit/*.ts` | the only code that reads or writes state. Each resolves the workspace, checks the level, writes, and records a change. 72 functions, 65 AppPort capabilities (2026-12-10). The continuity views (ADR 015) are queries over the same records, with no stored projection. |
| Edge / hosting adapter | `components/discovery.ts` | origin, former-origin redirects, `/.well-known/collab-space`, `/w/` content negotiation, the `/v1` REST mapping. Calls functions over the public HTTP API **as the caller** (forwards the bearer token), so it holds no authority of its own. |
| UI | `src/*.tsx`, `src/presence.ts` | live queries plus the same mutations; nothing the API cannot do. Drafts, conflict dialogs, presence heartbeats and cursor throttling are client state only. Every control is a stack-ui component (ADR 017); only canvas rendering is product-owned. |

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
| Real-time collaboration | **Reuse FeltKit live queries** | Multiplayer is itself a FeltKit app and uses the same mechanism. |
| Concurrency (Slice 2) | **Reuse FeltDB's commit-time read fence; build** revisions + field groups in the app | Spike: FeltDB already refuses truly concurrent writes to one record. What was missing was a revision the client names (ADR 008). No CRDT/OT: the requirements are met by revision checks plus client-side resolution (ADR 009). |
| Presence (Slice 2) | **Reuse `app.presence`** (leases, expiry timer, live view) | Multiplayer's presence is a hand-built collection with no expiry or session binding (inspected, not reused). |
| Cursors (Slice 2) | **Reuse `app.channel`** (transient, per-delivery authorization, quota) | No realtime SaaS. Coordinates are never stored; the remaining cost is FeltKit's activity log entry per send (ADR 010). |
| Invitations (Slice 2) | **Build** (app collection) | FeltKit's guest links are not bound to workspace grants. Tokens are hashed with WebCrypto; generated with `ctx.crypto.token` (ADR 011). |
| Email delivery | **External, not added** | No verified mail integration; principals have no email. Links are copied (ADR 011). |
| Rooms, threads, EVE | **Not reused** | Multiplayer's model is conversation and work, not spatial objects. EVE can participate as an ordinary agent principal; nothing depends on it. |
| FeltKit Boards | **Not reused** | channels, threads and messages, not spatial objects. It is a precedent for app-level scope grants. |
| Hosting | **Reuse `feltkit build/start/deploy`** | bare Node or the generated container. AppBoundry is not a target yet (exact component route; ADR 006). |
| Sessions, decisions, commitments, evidence, continuity (Slice 3) | **Build** (app collections and queries) | No existing collection models explicit decisions with separate acceptance or assignees who must hold workspace access. History, revisions and authorization reuse the Slice 1–2 mechanisms (ADR 013–015). No AI summaries. |
| UI components (Slice 3) | **Reuse stack-ui 0.11.0**; gaps **added to stack-ui** | Shell, forms, dialogs, tabs, states and timelines all exist there; missing mappings, date types, `--independent` conformance and two bugs were fixed upstream on a branch (ADR 017, docs/STACK-UI.md). |
| Packages (Slice 3) | **Reuse `appboundry.app/1`** (FeltKit build, AppBoundry runtime); **build** only the workspace's instance record | The artifact already declares identity, version, capabilities, permissions, dependencies, owned state and upgrades. Only an instance configuration contract is missing; it is read from `<id>.instance.create` (ADR 016). |
| Canvas editor | **Build** (small React component) | no canvas exists in these repositories; external editors (tldraw, Excalidraw) would make the editor's document the model, against ADR 002. |

## Collaboration semantics

- Every open session subscribes to live queries; a write by anyone (UI, REST, MCP) reaches the others.
- **No last-writer-wins.** Every update and delete names `baseRevision`. A change to a field group that changed
  after it is refused with the current object (ADR 008). The UI keeps the user's draft and asks (ADR 009).
  Changes to different field groups, such as a move and a text edit, both commit.
- **Presence** is a lease per tab or agent connection, renewed every 10 s and expiring 30 s after the last
  heartbeat. Revocation ends it immediately. **Cursors** are channel messages, throttled to one every 80 ms
  and placed through each viewer's own pan and zoom (ADR 010).
- Every committed write appends to `changes`, with a per-workspace sequence and the revisions it moved between.
  This history is the object history and the workspace timeline (ADR 012).
