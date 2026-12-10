# Evidence (Slice 1)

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
