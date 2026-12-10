# Slice 2 status: multiplayer collaboration, presence and conflict safety

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Every object has a monotonically increasing revision | `objects.revision`, `revs`; migration for existing data | concurrency tests; HTTP multiplayer test (revisions after restart) |
| Mutations supply their base revision; the check and the write are atomic | `decideUpdate` inside `objects:update/remove`, fenced by FeltDB at commit | concurrency test 4: 6 simultaneous writers, exactly 1 commits and the result is the winner's |
| Responses distinguish success, stale (with the current version), denied, deleted and validation failure | `CONFLICT stale_revision` + `current`, `FORBIDDEN`, `NOT_FOUND deleted`, `INVALID_ARGUMENT` | concurrency tests 1, 6, 7; HTTP multiplayer test (`multiplayer-agent-revisions.json`) |
| Unrelated fields do not conflict | field groups (geometry, layer, canvas, content) | concurrency test 3; HTTP test (a move based on rev 1 after a text change); browser test "simultaneous moves" (move + text edit both land) |
| The UI never silently discards an edit; it preserves the draft, shows the other change, and offers use theirs / keep mine / reconcile manually | `Canvas.tsx` `ConflictDialog`, conflict bar | browser tests "simultaneous text edits" (screenshots 12, 13), "simultaneous moves" (14), "deleted while editing" |
| Three-way merge for text only where safe; structured objects never merged | `shared/merge.ts` (`MERGEABLE_TEXT`) | model test 6; concurrency test 2; browser test (combined only when disjoint; overlap → manual) |
| Gestures respect revisions | move, resize, layer, colour and delete are each based on the revision on screen when they started | browser test "simultaneous moves" |
| Presence: lease and heartbeat, expiry, reconnect, duplicate sessions, independent authenticated sessions, agents typed, no credentials | `feltkit/presence.ts`, `src/presence.ts` | collaboration tests 1–3 (manual clock); browser tests (two tabs counted once; offline → reconnecting → connected); HTTP test (agent in presence, no session or token fields) |
| Cursors, labels, selection and editing indicators, participant colours; ephemeral, throttled, never in FeltDB records; correct under zoom and pan | `app.channel("workspace.cursor")`, `useCursorSender` (80 ms), `useRemoteCursors` | collaboration test 4 (no history entry, no revision); browser test "live cursors" (144% vs 100% within 4 px; screenshot 11); HTTP test (journal: no app, presence, audit or outbox record per cursor) |
| Participants, invite links, acceptance, roles, role changes, revocation, pending invitations; access requests preserved | `sharing:*`, Share panel, `/invite` | collaboration tests 5–7; browser test "invitation link" (screenshot 10); Slice 1 browser test 2 (request → approve → revoke) still passes |
| Invitation bound to workspace, optional identity, access level, expiry, secure token, single use; acceptance creates the grant | `invitations`, `acceptInvitation` (ADR 011) | collaboration tests 5–7 (expired, revoked, wrong identity, concurrent accept → one winner, no downgrade, inviter lost access); HTTP test |
| Durable, attributable history: workspace, object, op, actor, human/agent, time, previous/new revision, fields, request id; no tokens; only changed fields copied | `changes` (ADR 012), `objects:history` | concurrency test 7; HTTP test (object history after restart) |
| Agents: same model, revision checks, history, grant scope, revocation, presence; no special endpoints | same functions via REST, function API, AppPort and MCP | concurrency test 7; HTTP multiplayer test |
| No required Boundry, EVE, model provider or realtime SaaS; works after restart; container still works | DEPLOYMENT.md | HTTP restart test; container smoke (EVIDENCE.md) |

## Incomplete

- **Rejected attempts are not in the durable workspace history.** They are in FeltKit's activity log
  (bounded, newest 2000, operator-facing) with outcome and code. A durable per-workspace log of refusals is
  not provided (ADR 012).
- **Each cursor send writes one FeltKit activity-log entry.** It holds call metadata, not coordinates, and the
  log is bounded. The app asks FeltKit to log refusals only (`activity.record: "errors"`), but FeltKit 0.6.3
  ignores the option; verified in its runtime source and measured on the journal (ADR 010). So "no durable
  write per cursor event" holds for application data, presence and audit, but not for FeltKit's activity log.
- **Presence scale.** Every heartbeat re-runs every viewer's participant query, so cost grows with the square
  of the tabs in a workspace. Fine for small teams; not load-tested.
- **No history UI.** Object history and the workspace timeline are API-only (`objects:history`,
  `workspaces:history`). The UI shows who changed what only inside conflict messages.
- **Text is merged at save time**, not live character by character (ADR 009). Two people typing in one note see
  each other's text when the other saves.
- **Grant expiry has no UI** (invitations do).
- **Sign-out ending presence** was not tested specifically. A signed-out tab stops heartbeating and its lease
  expires within 30 s.
- **Multi-process deployment**: presence and cursors are per process (DEPLOYMENT.md).

## Blocked

- **Email invitations**: no verified mail integration exists, and principals carry no email address.
  Invitations are links (ADR 011). Needs a verified mail integration and an identity with verified addresses;
  both are external.
- **Honouring `activity.record`**: needs a FeltKit change (above).
- AppBoundry hosting: unchanged from Slice 1 (below).

# Slice 1 status (updated for Slice 2 where marked)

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

- ~~Grants are by principal id only~~: Slice 2 adds invitation links. There is still no email delivery and no
  user directory.
- **Grant expiry has no UI.** Expiry is enforced at call time, tested with a moved clock against the running
  application (Slice 2, collaboration test 8). Invitations do have an expiry in the UI.
- ~~Optimistic concurrency is not used by the UI~~: done in Slice 2 (ADR 008, 009).
- ~~Presence and cursors are not shown~~: done in Slice 2 (ADR 010).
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
