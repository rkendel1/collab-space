# API (v1)

Four interfaces call the **same functions** with the same authorization: REST (`/v1`), the function API
(`/api/query|mutation/<module>:<fn>`), AppPort (`/appport`) and MCP (`/mcp`). Responses are JSON. Errors are
`{ "ok": false, "error": { "code", "message", "details"? }, "requestId" }`.

Real request/response pairs recorded by the tests: `docs/evidence/http/agent-discovery.json`,
`domain-change.json`, `export-sample.json`, and for Slice 2 `multiplayer-agent-revisions.json` and
`multiplayer-invitations-and-write-cost.json`.

## 1. Discovery (no credentials needed)

```bash
curl https://collab.example.org/.well-known/collab-space
```
Returns protocol `collab-space.discovery/1`, `apiVersion` `v1`, URL patterns, the identity scheme, how to
authenticate and request access, and the interface endpoints. `GET /v1/` lists every REST route.

### Resolve a workspace URL
```bash
curl -H 'accept: application/json' https://collab.example.org/w/launch-plan     # or /w/launch-plan.json
```
| Status | When | Body `status` |
|---|---|---|
| 200 | caller may read | `ok`: identity, resource, counts, `access.level`, `operations` the caller may perform |
| 401 + `WWW-Authenticate: Bearer` | private, no token | `access_required`: identity and `access.request` (how to ask) |
| 403 | authenticated, no grant | `access_required` |
| 404 | unknown ref | `not_found` |
| 308 | former slug, or a former origin | `Location` is the canonical address |

`/w/{ref}/c/{canvasRid}` and `/w/{ref}/o/{objectRid}` resolve the same way and add a `target`. Browsers get the
app HTML with `Link: <…json>; rel="describedby"` and `rel="alternate"`.

## 2. Authentication

`Authorization: Bearer <token>`. Tokens are FeltKit sessions or API keys issued by **this** deployment:
- people: `POST /api/auth/signup` / `POST /api/auth/signin` (email and password), or the app's sign-in page;
- agents: the operator runs
  `npx feltkit session create --env production --type agent --id agent:<name> --role agent` (with the server
  stopped), or issues an API key from Studio.

A URL is never a credential. Public workspaces are readable without a token.

**Browsers (Slice 6, ADR 020).** The UI never keeps a session in script-readable storage.
- On FeltKit, people sign in with the host's cookie session.
- On AppBoundry, the sign-in page exchanges an operator-issued session once (`POST /api/auth/cookie` with
  `Authorization: Bearer`) for an HttpOnly, SameSite=Lax cookie, and keeps nothing.
- Unsafe requests that carry the cookie must send `X-FeltKit-CSRF` (the `csrf` value from `GET /api/session`) and
  a same-host `Origin`. Otherwise the host answers `403`.
- `POST /api/auth/signout` ends the session. A revoked session or a disabled user ends at the next request: a
  call that needs a principal is `401`, `/api/session` answers with no principal, and the host clears the cookie.
- `/appport`, `/mcp` and the `/v1` adapter are for agents and applications. They take bearer credentials only;
  a browser's cookie is not an AppPort credential.

## 3. REST

`{ref}` = rid, slug or former slug. Lists are paginated: objects take `?limit=` (default 100, max 500) and `?cursor=` and return `{items, cursor}`
(`cursor: null` at the end); history takes `?after=<seq>&limit=` and returns `{items, next}`.

| Method | Path | Level | Function |
|---|---|---|---|
| GET | `/v1/workspaces/{ref}` | read | `workspaces:get` |
| GET | `/v1/workspaces/{ref}/capabilities` | read | `workspaces:capabilities` |
| GET | `/v1/workspaces/{ref}/canvases` | read | `canvases:list` |
| GET | `/v1/workspaces/{ref}/objects?canvas=&type=&cursor=&limit=` | read | `objects:list` |
| GET | `/v1/workspaces/{ref}/objects/{rid}` | read | `objects:get` |
| GET | `/v1/workspaces/{ref}/applications` | read | `objects:list` (type `app`) |
| GET | `/v1/workspaces/{ref}/relationships` | read | `relationships:list` |
| POST | `/v1/workspaces/{ref}/relationships` `{from, to, kind, label?, style?, fromSide?, toSide?}` | write | `relationships:create` |
| PATCH | `/v1/workspaces/{ref}/relationships/{rid}` `{from?, to?, kind?, label?, style?, fromSide?, toSide?}` | write | `relationships:update` |
| DELETE | `/v1/workspaces/{ref}/relationships/{rid}` | write | `relationships:remove` |
| GET | `/v1/workspaces/{ref}/history?after=&limit=` | read | `workspaces:history` |
| GET | `/v1/workspaces/{ref}/export` | owner | `workspaces:exportWorkspace` |
| POST | `/v1/workspaces/{ref}/access-requests` `{role, message}` | authenticated | `sharing:requestAccess` |
| POST | `/v1/workspaces/{ref}/objects` `{canvas, type, x, y, w?, h?, content}` | write | `objects:create` |
| PATCH | `/v1/workspaces/{ref}/objects/{rid}` `{x?, y?, w?, h?, z?, canvas?, content?, baseRevision}` or `If-Match: "<revision>"` | write | `objects:update` |
| DELETE | `/v1/workspaces/{ref}/objects/{rid}?baseRevision=` or `If-Match: "<revision>"` | write | `objects:remove` |
| GET | `/v1/workspaces/{ref}/objects/{rid}/history?after=&limit=` | read | `objects:history` |
| GET | `/v1/workspaces/{ref}/presence` | read | `presence:list` |
| POST | `/v1/workspaces/{ref}/presence` `{connection, client?, canvas?, activity?, object?}` | read | `presence:join` |
| PUT | `/v1/workspaces/{ref}/presence/{lease}` `{canvas?, activity?, object?}` | read | `presence:heartbeat` |
| DELETE | `/v1/workspaces/{ref}/presence/{lease}` | read | `presence:leave` |
| POST | `/v1/workspaces/{ref}/cursor` `{connection, canvas, x, y}` | read | `presence:cursor` (not stored) |
| GET | `/v1/workspaces/{ref}/participants` | owner | `sharing:participants` |
| GET | `/v1/workspaces/{ref}/invitations` | owner | `sharing:invitationList` |
| POST | `/v1/workspaces/{ref}/invitations` `{role, ttlMs?, intendedFor?, note?}` | owner (people only) | `sharing:invite` |
| DELETE | `/v1/workspaces/{ref}/invitations/{invitationRid}` | owner | `sharing:revokeInvitation` |
| POST | `/v1/invitations/accept` `{token}` | authenticated | `sharing:acceptInvitation` |

Success: `{ "ok": true, "value": … }`, 201 for POST. Object responses carry `ETag: "<revision>"`. REST forwards the caller's bearer token. **Browser cookies
are not forwarded**: use a token.

### Example: an agent arriving with only a URL
```bash
O=https://collab.example.org; T="Authorization: Bearer $AGENT_TOKEN"
curl -H 'accept: application/json' $O/w/launch-plan                       # 401: access_required, how to ask
curl -X POST -H "$T" -H 'content-type: application/json' \
     -d '{"role":"editor","message":"I summarise research notes"}' \
     $O/v1/workspaces/launch-plan/access-requests                        # 201 {status:"pending", requestId}
# … the owner approves in the Share panel (or sharing:decide) …
curl -H "$T" $O/v1/workspaces/launch-plan/canvases
curl -H "$T" "$O/v1/workspaces/launch-plan/objects?limit=50"
curl -X POST -H "$T" -H 'content-type: application/json' \
     -d '{"canvas":"cv_…","type":"note","x":40,"y":40,"content":{"text":"Summary: …"}}' \
     $O/v1/workspaces/launch-plan/objects                                # 201, createdBy {id:"agent:…",type:"agent"}
```

### Revisions and conflicts (ADR 008)

Every object has a `revision`, which goes up by one per committed change, and `revisions`, the revision at
which each field group last changed: `geometry` (x, y, w, h), `layer` (z), `canvas` and `content`.

An update or delete must say which revision it is based on. It is refused if a field group it changes has
changed since that revision. Changes to other groups do not conflict.

```bash
curl -X PATCH -H "$T" -H 'If-Match: "1"' -H 'content-type: application/json' \
     -d '{"content":{"text":"agent'"'"'s text"}}' $O/v1/workspaces/ws_…/objects/ob_…
```
```json
HTTP/1.1 409
{ "ok": false, "error": { "code": "CONFLICT",
  "message": "This object changed after revision 1 (content): it is at revision 2. Nothing was written.",
  "details": { "reason": "stale_revision", "rid": "ob_…", "baseRevision": 1, "revision": 2,
    "conflictingFields": ["content"], "lastChangedBy": { "id": "acct_…", "type": "user", "displayName": "Owner" },
    "current": { "rid": "ob_…", "revision": 2, "revisions": { "geometry": 1, "layer": 1, "canvas": 1, "content": 2 }, "content": { "text": "owner's text" }, … } } } }
```
- The same agent's `{"x": 40, "baseRevision": 1}` succeeds (revision 3), because geometry has not changed
  since revision 1.
- A request without a base revision is `INVALID_ARGUMENT` (400). There is no last-save-wins path.
- Editing a deleted object returns `NOT_FOUND` with `details.reason: "deleted"`, `deletedBy`, `deletedAt` and
  `lastRevision`.
- A `CONFLICT` without `details.reason` means a commit raced this one. Nothing was written, and the same call
  may be sent again. The REST edge does this itself, up to 3 times.

### Presence (ADR 010)

- `POST …/presence` returns `{lease, ttlMs, heartbeatMs, expiresAt, color}`. Renew with
  `PUT …/presence/{lease}` every `heartbeatMs`.
- After the lease has ended (expired, revoked, replaced), the heartbeat answers 404 `presence_ended`; join
  again.
- The participant list contains `principalId`, `type` (user or agent), `displayName`, `client`, `canvasRid`,
  `activity` and `objectRid`, but never sessions or credentials.
- Agents appear in presence like people, but nothing requires them to.

### Refusal shape
```json
{ "ok": false, "error": { "code": "FORBIDDEN", "message": "You do not have access to this workspace. You can request it.",
  "details": { "workspace": "ws_…", "level": "none", "needed": "read",
    "requestAccess": { "capability": "workspace.requestaccess", "function": "sharing:requestAccess",
                       "rest": "POST /v1/workspaces/ws_…/access-requests" } } } }
```
Codes:
- `UNAUTHORIZED`: no principal.
- `FORBIDDEN`: includes an invitation meant for someone else (`wrong_identity`).
- `NOT_FOUND`: includes `deleted` and `presence_ended`.
- `INVALID_ARGUMENT`.
- `CONFLICT`: `stale_revision`, a commit race, a taken slug, or an existing rid on import.
- `FAILED_PRECONDITION`: for example deleting the last canvas, or an invitation that is `already_used`,
  `revoked`, `expired` or has `inviter_lost_access`.
- `RATE_LIMITED`: the cursor channel quota.

Object types and their content, and how relationships are drawn as connectors, are in [CANVAS.md](CANVAS.md).

## 4. Function API (everything, including what REST does not map)

`POST /api/query/<module>:<fn>` or `/api/mutation/<module>:<fn>` with `{"args": {…}}`.

| Module | Functions |
|---|---|
| `workspaces` | `create {name, description?, slug?}`, `mine`, `get {ref}`, `update {ref, name?, description?, slug?, visibility?}`, `describe {ref}`, `capabilities {ref}`, `history {ref, after?, limit?}`, `exportWorkspace {ref}`, `importWorkspace {document, keepSlug?}` |
| `canvases` | `list {ref}`, `create {ref, name}`, `update {rid, name?, viewport?}`, `remove {rid}` |
| `objects` | `list {ref, canvas?, type?, cursor?, limit?}`, `onCanvas {ref, canvas}` (live), `get {rid}`, `create {ref, canvas, type, x, y, w?, h?, content?}`, `update {rid, …, baseRevision}`, `remove {rid, baseRevision}`, `history {rid, after?, limit?}` |
| `presence` | `join {ref, connection, client?, canvas?, activity?, object?}`, `heartbeat {lease, canvas?, activity?, object?}`, `leave {lease}`, `list {ref}` (live), `cursor {ref, connection, canvas, x, y}` (channel `workspace.cursor`, received with `useEvent`/`client.subscribe` and scope = workspace rid) |
| `relationships` | `list {ref}`, `onCanvas {ref, canvas}` (live), `create {ref, from, to, kind, label?, style?, fromSide?, toSide?}`, `update {rid, from?, to?, kind?, label?, style?, fromSide?, toSide?}`, `remove {rid}` |
| `sharing` | `list {ref}`, `grant {ref, principalId, role, ttlMs?, note?}`, `revoke {ref, grantId}`, `requestAccess {ref, role?, message?}`, `decide {ref, requestId, approve, role?}`, `myRequests {ref}`, `participants {ref}`, `changeRole {ref, grantId, role}`, `invite {ref, role, ttlMs?, intendedFor?, note?}` → `{invitation, token, path}` (token shown once), `invitationList {ref}`, `revokeInvitation {ref, invitation}`, `inspectInvitation {token}`, `acceptInvitation {token}` |

## 5. AppPort and MCP

FeltKit publishes Collab Space's **79 capabilities** from the same functions, counted in the live manifest
(2026-12-14):

| Namespace | Count |
|---|---|
| `workspace.*` | 21 |
| `commitment.*` | 7 |
| `decision.*` | 9 (with `decision.consumer.record` and `decision.consumers`, Slice 4) |
| `object.*` | 6 |
| `package.*` | 6 |
| `session.*` | 6 |
| `canvas.*` | 4 |
| `presence.*` | 4 |
| `promotion.*` | 3 (Slice 4) |
| `relationship.*` | 4 |
| `record.history` | 1 |
| `host.*` | 1 |
| `vote.*` | 3 ([FEATURES.md](FEATURES.md)) |
| `timer.*` | 2 |
| `call.participants` | 1 |
| `notification.list` | 1 |

The manifest also lists 13 AppPort protocol capabilities (`appport.*`), 92 in all. Agents get the same
revision checks, grant scoping and revocation through every interface. There is no separate agent endpoint:

- the manifest is at `/appport/manifest`, and discovery at `/.well-known/appport`;
- MCP is at `/mcp`, with a bearer token. Tools are named by capability, for example `object_list`,
  `object_create`.

## 6. Export format `collab-space.workspace/4`

`GET /v1/workspaces/{ref}/export` (owner only). The document holds:

- `format` and `exportedAt`;
- `identity`: the urn, rid, slug and aliases;
- the workspace, canvases, objects and relationships;
- `sessions`, `decisions` and `commitments` (format 2, Slice 3);
- `packageInstances` (format 3: package reference and configuration only, ADR 016);
- decision `origin` references and `decisionConsumers` (format 4, Slice 4: references to other products' resources and consumers' statements, never their records);
- history;
- `notIncluded`. Not included: grants and access requests, accounts and sessions (principals are local to a
  deployment), personal checkpoints, presence, package artifacts and package state, and any other product's records (a promoted decision's source and evidence stay in that product).

`workspaces:importWorkspace` on any deployment restores the document with the same rids. Formats 1, 2, 3 and 4
are accepted. The importer becomes the owner, grants are not carried, and `importedFrom` records the source.
The whole document is one function argument, so FeltKit's request size limit bounds an import. That limit
was not measured.

## 7. Continuity: sessions, decisions, commitments (Slice 3, ADR 013–015)

| REST | Function | What |
|---|---|---|
| `GET /v1/workspaces/{ref}/continuity[?since=<seq>&limit=]` | `continuity:view` | Where things stand: sessions (active, planned, completed), accepted and proposed decisions, outstanding commitments, counts, the current checkpoint seq; with `since`, the changes after it |
| `GET /v1/workspaces/{ref}/my-work[?since=]` | `continuity:mine` | The caller's commitments (and overdue), created, sessions, decisions, changes since their checkpoint |
| `PUT /v1/workspaces/{ref}/checkpoint {seq?}` | `continuity:checkpoint` | "Seen up to seq N" (the caller's own record) |
| `GET /v1/workspaces/{ref}/assignees` | `continuity:assignees` | Who can be named: the owner and active grants (write access) |
| `GET/POST /v1/workspaces/{ref}/sessions`, `GET/PATCH …/sessions/{rid}`, `POST …/{rid}/start`, `POST …/{rid}/complete` | `sessions:*` | planned → active → completed |
| `GET/POST /v1/workspaces/{ref}/decisions`, `GET/PATCH …/decisions/{rid}`, `POST …/{rid}/accept`, `/reject`, `/supersede` | `decisions:*` | Propose; accept or reject is a separate explicit call; supersede links two accepted decisions |
| `GET/POST /v1/workspaces/{ref}/commitments`, `GET/PATCH …/commitments/{rid}`, `POST …/{rid}/status`, `POST …/{rid}/assign` | `commitments:*` | The assignee must hold access; reassignment is explicit |
| `GET …/{sessions\|decisions\|commitments}/{rid}/history` | `sessions:history` | Every committed change to the record |
| `GET /v1/my/commitments` | `continuity:assignedToMe` | Outstanding commitments across workspaces the caller can read |

Every update takes `baseRevision`. A stale one gets `409 CONFLICT` with `details.reason = "stale_revision"`
and the current record.

References (`refs`) are `{ kind, rid, seq?, relation?, note? }`:

- `kind` is one of `object`, `canvas`, `session`, `decision`, `commitment`, `change`;
- `relation` is one of `supports`, `source`, `related`.

The server adds the target's revision, `addedBy` and `addedAt`. A read reports each reference's `state`
(`current`, `changed`, `deleted` or `missing`).

Agent re-entry:

```bash
curl -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" "$ORIGIN/v1/workspaces/$WS/continuity"
```

The response's `checkpoint.seq` is the resume point for the next visit:

```bash
curl -H "Authorization: Bearer $TOKEN" -H "Accept: application/json" "$ORIGIN/v1/workspaces/$WS/continuity?since=$SEQ"
```

## 8. Packages (ADR 016, docs/PACKAGES.md)

| REST | Function | What |
|---|---|---|
| `GET /v1/workspaces/{ref}/packages` | `packages:list` | The workspace's package instances |
| `POST /v1/workspaces/{ref}/packages {manifest, config?, title?, canvas?, x?, y?}` | `packages:introduce` | `manifest` is the exact text of an `appboundry.app/1` artifact's `manifest.json`; config is checked against the package's contract |
| `GET /v1/workspaces/{ref}/packages/{rid}` | `packages:get` | One instance: `package` reference, `config`, `binding`, `shownOn`, `notHeld` |
| `PATCH /v1/workspaces/{ref}/packages/{rid} {config, title?, revision}` | `packages:configure` | |
| `PUT /v1/workspaces/{ref}/packages/{rid}/binding {endpoint, instanceRef, revision}` | `packages:bind` | Records where the package's host runs it |
| `DELETE /v1/workspaces/{ref}/packages/{rid}` | `packages:remove` | Refused while a canvas object shows it |

A canvas object of type `app` that shows an instance has content `{ "instance": "pi_…" }` and nothing else.

## 9. Cross-product promotion and consumption (Slice 4, ADR 018, docs/CROSS-PRODUCT.md)

| Function | Capability | Access | What it does |
|---|---|---|---|
| `promotions:preview {ref, source: "meetings", meeting}` (action) | `promotion.preview` | write | Reads the meeting from Meetings as Collab Space's principal there: decisions and the evidence on offer |
| `promotions:promote {ref, source, meeting, decision, evidence?[]}` (action) | `promotion.promote` | write | Re-reads the source; writes a **proposed** decision with an `origin` reference. Idempotent per workspace and source resource |
| `promotions:checkSource {rid}` (action) | `promotion.checksource` | read | Re-reads the source; records `origin.lastCheck` (`current`, `changed`, `retired`, `inaccessible`, `unavailable`). Never changes the decision |
| `promotions:recordConsumer {rid, application, resource, observedRevision, processing?}` | `decision.consumer.record` | read | The calling principal states which of its resources rests on the decision and which revision it read |
| `promotions:consumers {rid}` | `decision.consumers` | read | Those records, each with `stale` (revision or status moved since) |

Every decision now carries `standing` (`proposed`, `current`, `historical`, `rejected`) and, when promoted,
`origin`. `decision.accept`, `decision.reject` and `decision.supersede` refuse any principal that is not a person
(`FORBIDDEN`, `details.reason: "person_required"`). Promotion needs the deployment to be configured with
`MEETINGS_URL` and `FELTKIT_CREDENTIAL_MEETINGS` (docs/DEPLOYMENT.md).


## 10. Host features and the AppBoundry artifact (Slice 5, ADR 019)

- `host:features {}` (capability `host.features`) → `{host: "feltkit"|"appboundry", presence, edge, sources: [{id:
  "meetings", via: "integration"|"capability", status: "available"|"not_granted"|"not_configured", detail}]}`.
  Clients use it instead of guessing what an installation offers.
- On AppBoundry there are no `presence:*` functions and no discovery/REST edge; `workspaces:describe` and
  `workspaces:capabilities` then list operations without `method`/`path` and without presence operations.
- `promotions:preview`, `promotions:promote` and `promotions:checkSource` keep their names, arguments and results
  on both hosts. When Meetings is not bound or not granted they are refused with `FAILED_PRECONDITION`,
  `details.reason: "source_not_configured"`, `details.code: "NOT_CONFIGURED"`; a source check records
  `standing: "unavailable"` with that code.
- A decision promoted on AppBoundry carries `origin.readAs: {principalId: "unreported", via: "capability",
  outboundId}`: the host's outbound ledger id. capabilities@1 does not report which principal Meetings acted as,
  and none is claimed (P2). On FeltKit, `via: "integration"` with the principal and authorization decision.
- Actions are answered once on AppBoundry; do not request `text/event-stream`.
- Sessions on AppBoundry are operator-issued (`appboundry admin sessions issue`) and sent as `Authorization:
  Bearer abs_…`.
