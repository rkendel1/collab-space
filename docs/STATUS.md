# Slice 1 status

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Create a workspace with a name, slug and durable URL | `workspaces:create`, Home | domain test 1, browser test 1 |
| Open it from another browser session | `/w/{ref}` | browser test 2 (separate context = separate cookie jar) |
| Add, edit, move, resize, layer and delete notes, links, images, cards and app placeholders | `objects:*`, `Canvas.tsx` | domain test 2, browser test 1 |
| Several canvases: create, switch, rename, delete (never the last one) | `canvases:*`, tabs | domain test 3, browser test 1 |
| Zoom and pan (view only, never stored geometry) | `Canvas.tsx` (wheel, drag, buttons) | browser test 4 |
| Share URL: canonical, permalink, agent URL, URN | Share panel | browser test 2 (screenshot 02) |
| Live collaboration between sessions | FeltKit live queries | browser test 2 (screenshot 04) |
| Persistence after refresh, sign-out and server restart | FeltDB state | browser test 1 (refresh), browser test 4 (sign out and in), domain test 8, HTTP test 2 (`feltkit start` restart), container smoke (restart and replacement) |
| Agent discovery and inspection from a URL alone | `/.well-known/collab-space`, `/w/` JSON, `/v1`, AppPort, MCP | HTTP test 1 (`docs/evidence/http/agent-discovery.json`) |
| Private by default; public read-only; grants; request access; approve or deny; revoke | `sharing:*`, `effectiveLevel` | domain tests 4–6, model test 1, browser test 2 (screenshot 03) |
| Enforced server-side; refusals are structured and logged | every function; FeltKit activity log | domain test 4, HTTP test 1, `docs/evidence/authorization/recent-denials.json` |
| Grant expiry and revocation designed in | `expiresAt`, `revokedAt` | model test 1 (expired and revoked grants give no access), domain test 6 (revocation) |
| Identity independent of domain; former slugs and origins redirect | rid/URN, `slug_aliases`, `COLLAB_ORIGIN_ALIASES` | domain test 7, HTTP tests 2 and 3 (`domain-change.json`) |
| Export and restore into an independent deployment | `exportWorkspace` / `importWorkspace` | domain test 9, HTTP test 4 (`export-sample.json`) |
| Reproducible deployment with no Boundry services | `feltkit build/start`, generated container | clean-clone run and container smoke (`docs/EVIDENCE.md`) |
| History with actor attribution (person or agent) | `changes` collection | domain test 2, HTTP test 1 (agent write attributed `agent:scout`) |

## Incomplete (known, not hidden)

- **Grants are by principal id.** There is no invitation by email and no user directory. The owner types an id
  (the Share panel shows the signed-in user's own id) or approves a request.
- **Grant expiry has no UI**, and runtime expiry is tested in the pure model only, not with a clock against a
  running server. Expiry is enforced at read time, so no background job is needed.
- **Optimistic concurrency** (`expectedVersion`) exists in the API, but the UI does not use it, so it is
  last-writer-wins.
- **Presence and cursors** are not shown.
- **Images are references** (http/https URLs). There is no upload.
- **Application instances are placeholders.** Nothing runs (ADR 003).
- **REST forwards bearer tokens only.** A browser session cookie does not authenticate `/v1` calls.
- **A private workspace's existence is visible** to anonymous callers (401 rather than 404). This is a
  deliberate tradeoff for request-access (ADR 005).
- **The denial log** is FeltKit's activity log: best-effort, newest 2000 entries. It is not a durable
  per-workspace access log.
- **Two deployments may hold the same rid after an import.** Which one is authoritative is not resolved; signed
  relocation records are deferred (ADR 001).
- **Import size** is bounded by FeltKit's request size limit, which was not measured.
- **Backups** (`feltkit backup`) are documented but not exercised by the tests.

## Blocked or not supported

- **AppBoundry hosting**: AppBoundry routes components by prefix only; this app needs the exact route
  `/.well-known/collab-space` (`feltkit build` reports it). Not fixable inside this app without dropping the
  standard well-known path.
- **Other hosted targets** FeltKit offers (Vercel, Cloudflare, Fly.io): not attempted; no accounts in this
  environment.
