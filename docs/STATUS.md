# Slice 6 status: unified application interoperability and trust

Verified on 2026-12-10 against:
- AppBoundry from the Slice 6 branch (CLI 1.16.0);
- FeltKit from the Slice 6 branch (packed 0.6.3 plus `ctx.capabilities` on its own runtime);
- AppPort from the Slice 6 branch (packed), with the published `@appport/client` 1.2.0 checked separately;
- real Meetings (`meetings@0.1.0`, FeltKit 0.5.3, `feltkit dev`, its own state).

Design: ADR 020. Inspection: SLICE-6-INSPECTION.md. Operators: MIGRATION-SLICE-6.md. Commands and results:
EVIDENCE.md, "Slice 6". Nothing was merged, published or deployed. No upstream version was bumped.

| Repository | Branch | Commits |
|---|---|---|
| AppPort | `claude/slice-6-receipt` | `0b10151`, `3843071`, `2fcfb64`, `90bc22f` |
| AppBoundry | `claude/slice-6-interop-trust` | `54e79c6`, `181445c`, `edb1a82`, `2727c9d` |
| FeltKit | `claude/slice-6-interop-trust` | `e696df1`, `8a261ce`, `060f435` |
| Collab Space | `claude/slice-6-interop-trust` | `d49bafb` (inspection) and the Slice 6 commit(s) on top (see `git log`) |
| AuthBoundry | none | no code change (gaps below) |

## Implemented and verified

| Requirement | Evidence |
|---|---|
| One invocation contract: the same `feltkit/promotions.ts` reads Meetings through `ctx.capabilities` on FeltKit's runtime and on AppBoundry, from the same bindings document | `tests/e2e/interop.e2e.mjs`: results identical field by field on both runtimes |
| The runtime verifies the provider: a binding to a URL whose manifest is another application is `PROVIDER_MISMATCH`, nothing sent | interop "wrongBinding"; FeltKit and AppBoundry unit tests; parity suite |
| The provider's receipt is recorded as reported: Meetings named `collab-space`, with its decision id and authorizer. Nothing is filled in (no `principalType` because Meetings sent none) | interop A/B; `docs/evidence/interop/journal.json` |
| Three provenance states in data and UI (known, unknown with the reason, legacy), and legacy records are never upgraded | `tests/crossproduct.test.ts` "Slice 6: readAs…"; `src/Promotion.tsx` (`data-testid="read-provenance"`); crossproduct screenshot |
| Distinguishable failures: no binding, wrong binding, unpublished version, malformed answer, foreign protocol version, provider down, provider rejects the principal, principal revoked, resource inaccessible. Each has its own `reason`/`code` | interop C (9 cases, both runtimes) |
| Invariants: a promotion is a proposal; an agent cannot accept (`person_required`); a viewer cannot promote; accepting changes nothing in Meetings; a binding grants no access to a meeting Collab Space is not invited to; revocation in Meetings applies on the next call | interop D |
| The existing ledger answers the operational questions (app, principal, provider, capability, provider principal and decision, result, time, correlation) without the credential | interop "ledger" (both runtimes); FeltKit and AppBoundry unit tests |
| Mixed versions: with the published `@appport/client` 1.2 both runtimes give identical outcomes and no `receipt` field (recorded `receipt-unreadable`) | FeltKit parity suite, published clients, exit 0 |
| Runtime parity: 12 cases plus replay, key reuse, undeclared and query refusal are identical on both runtimes, with every difference classified | FeltKit `tests/e2e/capabilities-parity.test.mjs`, `docs/CAPABILITIES-PARITY.md` |
| Browser sessions without a token in JavaScript: the pasted session is exchanged once for an HttpOnly, SameSite=Lax cookie (`__Host-`, Secure, in production). The page keeps nothing | `tests/e2e/artifact.e2e.mjs` "Browser sessions" (localStorage, sessionStorage, `document.cookie` and DOM checked) |
| CSRF: a mutation without `X-FeltKit-CSRF` is 403; another `Origin` is 403 even with the value | same |
| Sign-out ends the session in the host: the cookie is cleared; the replayed cookie is anonymous (`/api/session`: no principal) and the exchanged bearer session is `UNAUTHORIZED` | same |
| Revocation (`admin users disable`) applies at the next request: no principal, cookie cleared by the host | same |
| Isolation: a second installation on the same host name does not accept the first one's cookie | same |
| Machine paths ignore the cookie: `/appport` and an `/mcp` `tools/call` answer `UNAUTHORIZED` (MCP discovery answers anonymously) | same |
| Three cross-product applications still compose: Meetings → Collab Space (FeltKit runtime, over HTTPS) → checklist (AppBoundry) | `tests/e2e/crossproduct.e2e.mjs`, now on bindings |
| Credential leak fixed upstream: FeltKit echoed the bearer token as AppPort `sessionId`. Fixed in FeltKit (`e696df1`), and AppPort no longer returns a session id. The token found in this repository's evidence was redacted | EVIDENCE.md "Slice 6" |

## Incomplete, untested or recorded as gaps

- **The cookie carries the operator-issued session itself.** The pasted token stays a valid bearer credential
  until it is revoked or expires. An exchange that mints a cookie-only session and retires the pasted one would be
  stronger. Recorded in the e2e evidence (`carriesThePastedSession`); not changed upstream.
- **No sliding renewal.** The cookie lives as long as the session (`Max-Age`), and an expired session means a new
  sign-in. Expiry at the boundary was not exercised in a browser (unit tests in AppBoundry cover `Max-Age`).
- **`Secure` under real HTTPS** was not exercised in a browser. Production mode on `http://127.0.0.1` set the
  `__Host-…; Secure` cookie, which Chromium accepts on a loopback origin.
- **Plain-HTTP provider URLs** are accepted by both runtimes in production (FeltKit's older integrations refused
  them). This belongs in both runtimes together.
- **Receipts are unsigned** (AppPort §9.2.1). Signed receipts and an application principal kind are AuthBoundry
  gaps. No AuthBoundry code was changed.
- **FeltKit's client** has no public way to announce a session changed outside a sign-in call. `src/auth.tsx` uses
  `setToken(null)` after the cookie exchange, which only notifies.
- **FeltKit's runtime** fixes `consumer.incarnation` at 1 (documented in CAPABILITIES-PARITY.md).
- **Nothing is released.** Collab Space's FeltKit build needs the unreleased FeltKit. On 0.6.3, `host:features`
  says Meetings is not configured and names the upgrade.

---

# Slice 5 status: Collab Space as an independently deployable AppBoundry application

Verified on 2026-12-10 against AppBoundry 1.16.0 (CLI), FeltKit 0.6.3, and a real Meetings (`meetings@0.1.0`,
`feltkit dev`, its own state). Design: ADR 019. Platform facts and gaps: SLICE-5-INSPECTION.md. Commands and
results: EVIDENCE.md, "Slice 5". Nothing was deployed, published or merged.

## Implemented and verified (`tests/e2e/artifact.e2e.mjs`, real host, real Meetings, real bindings)

| Requirement | Evidence |
|---|---|
| Real artifact: `appboundry.app/1`, `module.wasm` 4.18 MB, 76 functions, 15 collections, network and filesystem `none`, three **optional** requirements, no components | `npm run build:artifact`; `appboundry artifact verify` (OK, "76 functions match the manifest") |
| No second domain: every domain module in `artifact/feltkit/` is a symlink to `feltkit/`; the build refuses a copy | `scripts/build-artifact.mjs` |
| The host refuses what it cannot run: malformed binding (`INVALID_ARGUMENT`), no operator sessions (`ARTIFACT_IDENTITY_UNSUPPORTED`) | e2e phase 0 |
| Identity from the operator, not from the caller: types `user`/`agent` set by `admin users add --type`; an agent cannot create a workspace; anonymous refused | e2e A |
| Domain on the artifact: workspaces, objects with revisions (stale write → `CONFLICT`), grants, viewer read-only | e2e A |
| Integrated: promotion through operator-bound capabilities@1 creates a **proposal**; duplicate = same record; meeting Collab Space is not in → Meetings' `NOT_FOUND`; agents and viewers cannot accept; stale accept → `CONFLICT`; reject; supersede by a person only; consumer becomes stale | e2e A |
| Source changed / revoked by Meetings (`inaccessible`) / Meetings down (`unavailable`) / recovered are distinct; the decision never moves | e2e A (8 timed checks) |
| Revocation on the next call: a revoked grant → `FORBIDDEN`; `admin users disable` → `UNAUTHORIZED` | e2e A |
| Standalone (B): native work; Meetings "not configured"; a binding without a grant → "not granted", never invoked | e2e B |
| Isolation: A's session is 401 at B; A's rids are `NOT_FOUND` at B; own state directories, own users, own ledgers | e2e B, Isolation |
| Restart: state identical to the moment the process stopped | e2e R |
| Container replacement (host level): `admin export` → `admin restore` into an empty directory → a new process: identical records, revisions, history and actors; outbound ledger carried; sessions deliberately not (re-issued) | e2e R |
| Workspace portability: A's workspace imported into B with the same ids and provenance; its source there is "not configured" | e2e B |
| Upgrade 0.1.1 on the same state; incompatible 0.2.0 refused (`SCHEMA_INCOMPATIBLE`, nothing changed); rollback to 0.1.0 | e2e L |
| Removal of an installation leaves Meetings' records untouched | e2e L |
| Same UI under the AppBoundry host: operator-session sign-in, promote dialog, accept, re-read the source, origin panel; "Presence not available here"; "Meetings: not configured here" in B | e2e UI (5 screenshots) |
| FeltKit host unchanged: 51/51 unit tests; existing e2e suite | `npm test`, `npm run test:e2e` |

## Incomplete or not verified

- **Docker container replacement** of an AppBoundry instance was not run; replacement is shown at host level
  (export → restore into new state → new process), which is what a container with a volume would do.
- **Principal Meetings acted as** is not recorded on AppBoundry (`readAs.principalId: "unreported"`); the outbound
  ledger id is (P2).
- **Presence, cursors, the discovery/REST edge, account sign-up** do not exist under AppBoundry 1.16 (P3–P5).
- **Rebinding** needs a restart (P7); there is no lifecycle command (P6).
- **Managed AppBoundry** and any real deployment were not exercised.

## Upstream platform changes required (SLICE-5-INSPECTION.md P1–P11)

One cross-product call API on both runtimes (P1); provider authorization decision in capability outcomes (P2);
exact component routes and a component host (P3); presence/channels in artifacts (P4); accounts (P5); a lifecycle
manager (P6); live rebinding (P7); internal visibility (P8); HttpOnly cookie sessions in the host (P9); a
non-streaming `useAction` or streamed actions in the host (P10); FeltKit test-time parity with host rules such as
`crypto.token` bounds (P11).

---

# Slice 4 status: cross-product work promotion and application participation

Verified on 2026-12-10. Exact commands and outputs are in EVIDENCE.md, "Slice 4". The design is in ADR 018 and
CROSS-PRODUCT.md.

## Implemented and verified (with real applications)

| Requirement | Where | Verified by |
|---|---|---|
| A creates work; Collab Space reads it through A's own AppPort, as its own principal there, and records it as a **proposal** with a resource reference, evidence and provenance | `feltkit/promotions.ts`, `shared/crossproduct.ts` | cross-product e2e, steps 1–3 (real Meetings) |
| Reference ≠ copy; one promotion per workspace and source resource; forged ids and unlisted evidence refused | `promotion.promote` | e2e steps 2–3; unit "reference contract" |
| Only an authorized person accepts or rejects; stale and concurrent decisions refused; rejection distinct from supersession | `person_required`, Slice 3 lifecycle | e2e steps 4–6; unit "only a person…" |
| B (an AppBoundry artifact) discovers, reads with provenance, references, tracks revision, detects rejected and superseded, cannot change or decide | checklist 1.1.0, `decision.get`, `decision.consumer.record` | e2e steps 6–8, 12 (AppBoundry 1.16.0) |
| Ownership: A's record unchanged by acceptance; B's item stays in B; nobody writes into another product | — | e2e step 8 (four refusals) |
| Authority: discovery ≠ authorization; reference ≠ grant; evidence stays under the source's authorization; revocation; cross-workspace isolation; unauthenticated refused | grants, Meetings registration, AppBoundry bindings | e2e steps 3, 4, 8, 11, 12 |
| Change propagation: source changed, unavailable and recovered, refused and restored, superseded, revoked; each side keeps and marks its last reading | `promotion.checksource`, B's `checkBasis` | e2e steps 9–12 |
| Restart of all three; export/import `/4` with origins and consumers | `collab-space.workspace/4` | e2e steps 10, 13; unit "export /4…" |
| Audit: person, application principal, initiator, originating application, workspace, capability, resource, grant | history, consumer records, B's `_appboundry_outbound` | e2e step 13 and ledger check |
| UI: promote dialog, origin panel (a dashed reference, not an owned record), re-read the source, consumers with staleness, superseded state | `src/Promotion.tsx` | e2e browser stage (3 screenshots); stack-ui gate passes over them |

## Incomplete

- **`retired`** is implemented and unit-tested, but the real Meetings cannot remove a decision, so it is not
  shown end to end.
- **One source.** `SOURCES` holds Meetings only. Another product needs its own reader; the contract is generic.
- **Source checks are explicit.** Nothing schedules them, and each is a history entry.
- **checklist instances from Slice 3 stay 1.0.0**: there is no instance upgrade.
- **The new indicators are label-only** until stack-ui releases `collab.source.standing` and
  `collab.consumer.state` (D46, on the stack-ui branch).
- **"Inspect the original"** is a server-side re-read shown in Collab Space, not a link into Meetings. The
  browser holds no Meetings session, and a link would authorize nothing.

## Blocked (platform, not built around)

- **Delegated application access across deployments:** hosted AuthBoundry refuses on-behalf-of.
- **Push notification of changes:** AppPort events are at-most-once; AppBoundry does not deliver webhooks.
- **An application principal type:** AuthBoundry has human, agent and service only. Applications are agent
  principals.
- **Meetings and Collab Space as AppBoundry artifacts:** refused by the build (integrations, agents, presence,
  channels).

# Slice 3 status: collaborative continuity, stack-ui adoption, package composition

Verified on 2026-12-10. Exact commands and outputs are in EVIDENCE.md, "Slice 3".

## Implemented and verified

| Requirement | Where | Verified by |
|---|---|---|
| Sessions: planned → active → completed, with canvases, participants who hold access, references | `sessions` (`se_`), `feltkit/sessions.ts`, ADR 013 | continuity test "sessions…"; Work panel browser e2e (screenshot 15) |
| Decisions: proposed / accepted / rejected / superseded; acceptance is a separate explicit call; supersede keeps the old one readable | `decisions` (`dc_`), ADR 013 | continuity test "decisions…"; browser e2e (screenshot 16) |
| Commitments: open / in_progress / blocked / completed / cancelled; assignee must hold access; explicit reassignment; due dates validated | `commitments` (`cm_`), `workspace.assignees` | continuity test "commitments…" |
| Evidence references point at sources and survive their deletion or change | `refs`, `state` current / changed / deleted / missing, ADR 014 | continuity test "evidence…" |
| Stale updates refused with the current record; simultaneous changes never overwrite | `baseRevision` → `CONFLICT stale_revision` | continuity test "concurrency…" |
| Authorization: no grant, no records; a URL confers nothing; viewers read only; revocation immediate | `requireWorkspace` on every function | continuity test "authorization…" (11 calls refused, nothing leaked) |
| Agent re-entry: a deterministic, permission-filtered continuity view, the same across REST, functions, AppPort and MCP; changes since a checkpoint; no privileged bypass | `continuity:view`, `:mine`, `:checkpoint`, ADR 015 | continuity test "continuity: a new agent…"; HTTP e2e (`continuity-reentry.json`) |
| "My work" | `continuity:mine`, `commitment.assignedtome`, Work panel | browser e2e (screenshot 17) |
| Browser: the Work panel beside a visible canvas | `src/Work.tsx` | `tests/e2e/continuity.e2e.mjs` (screenshot 18) |
| Persistence, restart, export/import | export format 3; formats 1 and 2 still import | continuity test "persistence…"; container smoke (restart and replacement) |
| Every UI control from stack-ui; conformance gate with an empty exception register | ADR 017, docs/STACK-UI.md | `npm run check:stack-ui` passes (with the stack-ui branch); all browser e2e |
| Package composition: package, instance and workspace are separate identities; the workspace holds a reference and configuration; the package is independently built, installed and run | ADR 016, docs/PACKAGES.md | `tests/packages.test.ts` (7); `tests/e2e/package.e2e.mjs` (reference host; AppBoundry 1.16.0 with `APPBOUNDRY_BIN`); browser e2e (screenshots 19, 20); container smoke |

## Incomplete

- **Statuses show the unknown glyph ("?").** The `collab.*` tone mappings exist on the stack-ui branch
  (D44, awaiting the owner) and are not released. The labels are correct.
- **The stack-ui gate needs a stack-ui checkout** until `--independent` (D45) is released. Without it the
  script exits 2 (blocked).
- **Package configuration contract is a convention.** It is the arguments of `<id>.instance.create`, because
  `appboundry.app/1` has no configuration field. Proposed to FeltKit and AppBoundry.
- **Package binding is a recorded reference only.** Collab Space never calls a package host and does not check
  that the endpoint serves the referenced artifact. There is no in-workspace version upgrade of an instance.
- **No history UI for records** beyond the per-record history disclosure in the Work panel.
- **Continuity sections are bounded** (default 20, at most 100, plus counts); `mine` reports
  `bounded.complete` when its scan limit was hit. Not load-tested.
- **A file picker for package manifests**: stack-ui has none yet (needs a second product use), so manifests are
  pasted.

## Blocked

- **Releasing the stack-ui changes** (mappings, `--independent`, fixes): needs the stack-ui owner to review,
  merge and publish. No PR was opened and nothing was published, as instructed.
- Email or push notifications, scheduled agents, AI summaries and external task tools are non-goals; none
  were built.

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
