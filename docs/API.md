# API (v1)

Four interfaces call the **same functions** with the same authorization: REST (`/v1`), the function API
(`/api/query|mutation/<module>:<fn>`), AppPort (`/appport`) and MCP (`/mcp`). Responses are JSON. Errors are
`{ "ok": false, "error": { "code", "message", "details"? }, "requestId" }`.

Real request/response pairs recorded by the tests: `docs/evidence/http/agent-discovery.json`,
`domain-change.json`, `export-sample.json`.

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
| GET | `/v1/workspaces/{ref}/history?after=&limit=` | read | `workspaces:history` |
| GET | `/v1/workspaces/{ref}/export` | owner | `workspaces:exportWorkspace` |
| POST | `/v1/workspaces/{ref}/access-requests` `{role, message}` | authenticated | `sharing:requestAccess` |
| POST | `/v1/workspaces/{ref}/objects` `{canvas, type, x, y, w?, h?, content}` | write | `objects:create` |
| PATCH | `/v1/workspaces/{ref}/objects/{rid}` `{x?, y?, w?, h?, z?, canvas?, content?, expectedVersion?}` | write | `objects:update` |
| DELETE | `/v1/workspaces/{ref}/objects/{rid}` | write | `objects:remove` |

Success: `{ "ok": true, "value": … }`, 201 for POST. REST forwards the caller's bearer token. **Browser cookies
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

### Refusal shape
```json
{ "ok": false, "error": { "code": "FORBIDDEN", "message": "You do not have access to this workspace. You can request it.",
  "details": { "workspace": "ws_…", "level": "none", "needed": "read",
    "requestAccess": { "capability": "workspace.requestaccess", "function": "sharing:requestAccess",
                       "rest": "POST /v1/workspaces/ws_…/access-requests" } } } }
```
Codes: `UNAUTHORIZED` (no principal), `FORBIDDEN`, `NOT_FOUND`, `INVALID_ARGUMENT`, `CONFLICT` (stale
`expectedVersion`, taken slug, existing rid on import), `FAILED_PRECONDITION` (e.g. deleting the last canvas).

## 4. Function API (everything, including what REST does not map)

`POST /api/query/<module>:<fn>` or `/api/mutation/<module>:<fn>` with `{"args": {…}}`.

| Module | Functions |
|---|---|
| `workspaces` | `create {name, description?, slug?}`, `mine`, `get {ref}`, `update {ref, name?, description?, slug?, visibility?}`, `describe {ref}`, `capabilities {ref}`, `history {ref, after?, limit?}`, `exportWorkspace {ref}`, `importWorkspace {document, keepSlug?}` |
| `canvases` | `list {ref}`, `create {ref, name}`, `update {rid, name?, viewport?}`, `remove {rid}` |
| `objects` | `list {ref, canvas?, type?, cursor?, limit?}`, `onCanvas {ref, canvas}` (live), `get {rid}`, `create {ref, canvas, type, x, y, w?, h?, content?}`, `update {rid, …, expectedVersion?}`, `remove {rid}` |
| `relationships` | `list {ref}`, `create {ref, from, to, kind}`, `remove {rid}` |
| `sharing` | `list {ref}`, `grant {ref, principalId, role, ttlMs?, note?}`, `revoke {ref, grantId}`, `requestAccess {ref, role?, message?}`, `decide {ref, requestId, approve, role?}`, `myRequests {ref}` |

## 5. AppPort and MCP

FeltKit publishes 23 capabilities (`workspace.*`, `canvas.*`, `object.*`, `relationship.*`) from the same
functions: manifest at `/appport/manifest`, discovery at `/.well-known/appport`. MCP at `/mcp` with a bearer
token. Tools are named by capability, for example `object_list`, `object_create`.

## 6. Export format `collab-space.workspace/1`

`GET /v1/workspaces/{ref}/export` (owner). The document holds `format`, `exportedAt`, `identity` (urn, rid, slug,
aliases), the workspace, canvases, objects, relationships and history, and `notIncluded` (grants and access
requests, accounts and sessions: principals are local to a deployment). `workspaces:importWorkspace`
on any deployment restores it with the same rids. The importer becomes the owner, grants are not carried, and
`importedFrom` records the source. The whole document is one function argument, so FeltKit's request size
limit bounds an import (not measured in Slice 1).
