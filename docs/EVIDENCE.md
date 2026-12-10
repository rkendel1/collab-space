# Evidence (Slice 2: multiplayer collaboration, presence and conflict safety)

Every result below came from commands in this repository, with no Boundry services, no remote FeltDB, no
EVE, no model provider and no realtime service. The `FELTDB_*` variables in the shell belong to an unrelated
application; every command unset them, and `scripts/e2e.mjs` strips them itself.

## 1. Clean-checkout reproduction

The branch was cloned fresh into an empty directory at commit `09b3748` (2026-12-10T01:11Z), on Node 26.15.0.
The next commit changes only a test's name, the container smoke script (more checks, rerun below) and this
evidence.

```
$ git clone --branch claude/slice-2-collaboration <repo> clean && cd clean
$ npm ci
added 183 packages, and audited 184 packages in 4s
$ npm run typecheck                       # ok
$ npm test
ℹ tests 30
ℹ pass 30
ℹ fail 0
$ E2E_BASE_URL=http://localhost:3300 npm run test:e2e      # exit 0
▶ build
✓ Backend   .feltkit/build/functions.mjs  (41 functions, 34 capabilities, verified by loading the bundle)
✓ Schema    10 collection(s) compile to a FeltDB state contract  (sha256:71e425cb7898…)
▶ HTTP / deployment e2e
✔ an independent agent discovers, requests access to, reads and writes a workspace from its URL alone
✔ state survives a server restart; a former slug redirects to the canonical address
✔ a domain change keeps every identity; the former origin redirects to the new one
✔ a second, independent deployment restores the workspace with the same identity (no shared services)
✔ agents follow the same revision rules over REST (If-Match/ETag, stale CONFLICT with the current object), appear in presence, and are stopped by revocation; history and revisions survive a restart
✔ invitations over HTTP: the token is shown once, accepted once, never listed; cursor sends store no workspace or presence data (measured on the journal); heartbeats renew a lease record
ℹ pass 6  ℹ fail 0
▶ browser e2e                              (Slice 1 suite, updated for the new Share panel)
ℹ pass 4  ℹ fail 0
▶ multiplayer browser e2e                  (two independently signed-in sessions: Ada and Lin)
✔ invitation link: Lin accepts once; presence shows both people; the link cannot be reused or used after revocation
✔ live cursors follow each viewer's own zoom and pan; selection and editing show who is doing what
✔ simultaneous text edits: the second save is refused, the draft is kept, and the user merges or keeps their version
✔ simultaneous moves: a stale move is held, not lost; unrelated fields (move vs. text) do not conflict
✔ deleted while editing: the text is kept and can be put back; revoking Lin ends her access and her presence
✔ a dropped connection: the tab shows it is reconnecting, rejoins on its own, and keeps an unsaved edit
ℹ pass 6  ℹ fail 0
✓ end-to-end acceptance passed
```
Stability: the multiplayer browser suite was run three more times against a fresh dev server and passed 6/6
each time.

## 2. Container (after the restart: revisions and the stale-write check)

```
$ npx feltkit deploy --target container --yes && docker build --network host --build-arg HTTPS_PROXY=… -t collab-space .feltkit/deploy
$ npm run test:container
ok: before restart                # the object is at revision 2, x 30; a write based on revision 1 → 409 stale_revision
ok: after container restart       # same checks
ok: after container replacement   # same checks, new container on the same volume
== PASS
```

## 3. Measured, not assumed

| Question | Result | Where |
|---|---|---|
| Does FeltDB already refuse truly concurrent writes to one record? | Yes: 6 simultaneous writers, exactly 1 commit, and the others get `CONFLICT` with nothing written | concurrency test 4 |
| What does a cursor send write to FeltDB? | 200 sends wrote 200 `_feltkit_activity` entries (metadata) and nothing else: no app collection, presence, audit or outbox record | [multiplayer-invitations-and-write-cost.json](evidence/http/multiplayer-invitations-and-write-cost.json) |
| What does a heartbeat write? | 10 heartbeats wrote 50 `presence`, 10 `_feltkit_audit`, 10 `_feltkit_collections` and 10 `_feltkit_activity` records | same file |
| Does `activity: { record: "errors" }` stop the cursor entries? | No: FeltKit 0.6.3 does not read the option (`runtime.js` fixes the mode by environment) | ADR 010 |
| Are cursors placed correctly at a different zoom and pan? | Yes, within 4 px at 144% (viewer) vs 100% (sender) | browser test "live cursors" |

## 4. Recorded HTTP exchanges (Slice 2)

| File | Shows |
|---|---|
| [http/multiplayer-agent-revisions.json](evidence/http/multiplayer-agent-revisions.json) | an agent's note (rev 1); its stale text change with `If-Match: "1"` → 409 `stale_revision` with the current object and who changed it; its move based on rev 1 → 200 (rev 3, a different field group); the agent in presence beside the owner; object history with revisions and human/agent actors; the revoked agent's write → 403 |
| [http/multiplayer-invitations-and-write-cost.json](evidence/http/multiplayer-invitations-and-write-cost.json) | an invitation created, accepted (201), refused when reused (`already_used`); the journal measurement above |

## 5. Screenshots (two browser sessions, Chromium 1280×800)

| | |
|---|---|
| [10-participants-and-invitations.png](evidence/screenshots/10-participants-and-invitations.png) | the owner's view after Lin accepted an invitation: two avatars and "2 here", Lin listed "by invitation" with a role selector and Revoke |
| [11-cursor-and-editing-indicator.png](evidence/screenshots/11-cursor-and-editing-indicator.png) | Ada at 144% zoom sees Lin's cursor on the note's corner and "Lin Chen is editing" in Lin's colour |
| [12-conflict-dialog-mergeable.png](evidence/screenshots/12-conflict-dialog-mergeable.png) | Ada's save after Lin's: her version, the saved version, and both combined (the edits did not overlap) |
| [13-conflict-dialog-overlap.png](evidence/screenshots/13-conflict-dialog-overlap.png) | overlapping edits: no combination offered; use saved / keep mine / reconcile manually |
| [14-move-conflict.png](evidence/screenshots/14-move-conflict.png) | Lin moved the note while Ada was dragging it: Ada's draft is still where she dropped it, with "Apply my change" or "Keep theirs" |

## 6. Test index (Slice 2)

- **Concurrency** (`tests/concurrency.test.ts`):
  1. stale refused with the current object
  2. three-way merge, then stale again
  3. field groups
  4. simultaneous writers, one commit
  5. different objects do not conflict
  6. deletes and deleted details
  7. agents
- **Collaboration** (`tests/collaboration.test.ts`):
  1. presence: typed, duplicate tabs, no secrets
  2. heartbeat, expiry, rejoin (manual clock)
  3. revocation ends presence
  4. cursors change no workspace data
  5. invitation happy path
  6. expired, revoked, wrong identity, concurrent accept
  7. no downgrade, inviter lost access, people only, role change
  8. grant expiry at call time
- **Model**: 5 `decideUpdate`, 6 `merge3` / `mergeContent`.
- **HTTP**: 5 agent revisions, presence, revocation and restart; 6 invitations and write cost.
- **Browser, two sessions** (`tests/e2e/collab.e2e.mjs`):
  1. invitations and presence
  2. cursors and indicators
  3. text conflicts
  4. move conflicts and field independence
  5. deleted while editing and revocation
  6. reconnect

---

# Evidence (Slice 1, kept below Slice 2)

Everything below was produced by commands in this repository, without Boundry services, a remote FeltDB, or an
AI provider. The shell this ran in had `FELTDB_*` variables for an unrelated application. Every command unset
them, and `scripts/e2e.mjs` strips them itself.

## 1. Clean-checkout reproduction

A fresh `git clone` of the branch into an empty directory, Node 26.15.0:

```
$ git clone <repo> clean && cd clean    # commit 99fccfe, 2026-12-10T00:28:37Z
$ node --version
v26.15.0
$ npm ci
added 183 packages in 4s
$ npm run typecheck
typecheck ok
$ npm test
ℹ tests 13
ℹ pass 13
ℹ fail 0
$ E2E_BASE_URL=http://localhost:3300 npm run test:e2e
exit 0
▶ build
✓ Backend   .feltkit/build/functions.mjs  (28 functions, 23 capabilities, verified by loading the bundle)
✓ Schema    8 collection(s) compile to a FeltDB state contract  (sha256:901b7beb140c…; installed at start, or `feltkit migrate`)
✓ Frontend  dist/client  (scanned: no server-only values)
✓ Component discovery  .feltkit/build/components/discovery.mjs  (/.well-known/collab-space, /w/, /v1/; required; sha256:40fe39b03ab4…)
▶ HTTP / deployment e2e
✔ an independent agent discovers, requests access to, reads and writes a workspace from its URL alone (1360.074338ms)
✔ state survives a server restart; a former slug redirects to the canonical address (1599.691605ms)
✔ a domain change keeps every identity; the former origin redirects to the new one (1284.694279ms)
✔ a second, independent deployment restores the workspace with the same identity (no shared services) (1633.629889ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
• starting a development server on port 3300
▶ browser e2e
✔ create a workspace, add/edit/move/resize/delete objects, and restore exactly after refresh (3316.710641ms)
✔ share the URL: a second browser session requests access, is approved, collaborates live, and is revoked (1991.154231ms)
✔ an object address opens the workspace focused on that object (687.443135ms)
✔ zoom and pan change only the view; signing out and back in restores the same workspace (1358.175458ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
✓ end-to-end acceptance passed
```
"Not portable to --target appboundry (1)" is printed by the build too; see ADR 006.
`grep -i boundry` over `feltkit/ components/ shared/ src/ package.json` finds 4 lines, all comments.
`package.json` depends only on `@feltdb/feltkit`, `react` and `react-dom`.

## 2. Container deployment

```
$ npx feltkit deploy --target container --yes
✓ Built and verified: the production build booted against a temporary state directory and answered health and capability checks.
$ docker build --network host --build-arg HTTPS_PROXY=$https_proxy -t collab-space .feltkit/deploy
$ npm run test:container
== start collab-space on fresh volume collab-space-smoke
== sign up, create a workspace, place an object
ok: before restart
== docker restart
ok: after container restart
== remove the container, start a new one on the same volume
ok: after container replacement
== PASS (evidence: docs/evidence/container/smoke.json)
```
The generated Dockerfile and compose file contain no Boundry reference, and the container sees no `FELTDB_*`
variable (the smoke script checks).

## 3. Recorded HTTP exchanges

| File | Shows |
|---|---|
| [http/agent-discovery.json](evidence/http/agent-discovery.json) | an agent with only a URL: discovery document → 401 access_required → 403 without grant → access request 201 → descriptor with level write → canvases, objects → object created as `agent:scout` → anonymous read once public |
| [http/domain-change.json](evidence/http/domain-change.json) | the same urn and rid on the new origin; 308 from the former origin |
| [http/export-sample.json](evidence/http/export-sample.json) | a `collab-space.workspace/1` export, as restored by a second deployment |
| [container/smoke.json](evidence/container/smoke.json) | the object read back before restart, after restart, after replacement |
| [authorization/recent-denials.json](evidence/authorization/recent-denials.json) | refusals as FeltKit's activity log records them: principal, function, code, request id |

## 4. Screenshots (browser tests, Chromium 1280×800)

| | |
|---|---|
| [01-canvas-after-refresh.png](evidence/screenshots/01-canvas-after-refresh.png) | after a reload: the edited note and a link, at their saved positions (only part of the canvas is in view) |
| [02-share-panel.png](evidence/screenshots/02-share-panel.png) | the owner's Share panel: canonical URL, permalink, agent URL, URN, visibility, slug, grant form |
| [03-access-requested.png](evidence/screenshots/03-access-requested.png) | a second session (Lin) on the URL with no access, after requesting it |
| [04-live-collaboration.png](evidence/screenshots/04-live-collaboration.png) | the owner's session showing Lin's note, which arrived live after approval; Lin is listed as editor and can be revoked |

## 5. Test index

The numbers are the ones used in [STATUS.md](STATUS.md).

- **Domain** (`tests/domain.test.ts`, real FeltDB via `createTestApp`): 1 create, 2 objects and history,
  3 canvases, 4 private by default, 5 public read-only, 6 request → approve → write → revoke, 7 former slugs,
  8 restart, 9 export → import.
- **Model** (`tests/model.test.ts`): access levels incl. expired and revoked grants, paths, content, slugs.
- **HTTP** (`tests/e2e/http.e2e.mjs`, `feltkit start` processes): 1 agent discovery, 2 restart and slug redirect,
  3 domain change, 4 second deployment.
- **Browser** (`tests/e2e/browser.e2e.mjs`): 1 objects and refresh, 2 share, request, approve, live, revoke,
  3 object address, 4 zoom, pan, sign-out.

## 6. Environment notes

- Node 26 was installed at `/opt/node26` for this work; the base image had Node 22.
- The Docker daemon was started by hand (`dockerd`) for the container proof.
- Inside this sandbox, `docker build` needed the HTTPS proxy as a build argument. That comes from the sandbox,
  not the image.
