# Deploying collab-space

A deployment is one Node 26 process (or one container) plus one state directory. It needs no Boundry
service, no external database and no AI provider. The operator owns the state, the accounts and the domain.

## Configuration

| Variable | Required | Meaning |
|---|---|---|
| `COLLAB_PUBLIC_ORIGIN` | recommended | The origin addresses are built from, e.g. `https://collab.example.org`. Without it the edge falls back to `FELTKIT_PUBLIC_URL`, then the request's `Host`. |
| `COLLAB_ORIGIN_ALIASES` | no | Comma-separated former origins. Requests whose `Host` matches one get a 308 to the same path on `COLLAB_PUBLIC_ORIGIN`. |
| `FELTKIT_STATE_DIR` | yes for `feltkit start` | Where all state lives (FeltDB, accounts, sessions, keys). Back it up. The container sets `/data/state`. |
| `PORT` | no | Listen port (default 3000). |
| `FELTDB_*` | **must be unset** | The container image refuses them. With bare `feltkit start`, `FELTDB_URL` would point the app at a remote FeltDB instead. |

TLS termination is the operator's job (a reverse proxy or the platform in front of the process). Email (sign-up
verification, password reset, invitations) is not configured; accounts are email and password, and
invitation links are copied by the owner (ADR 011).

## Multiplayer (Slice 2): no extra service

- Presence, cursors, conflict detection and invitations add **no runtime service**: no realtime provider,
  message broker, Redis, mail server, EVE or model provider.
- Presence leases and their expiry timer and cursor channel delivery run inside the FeltKit process. Revisions
  and invitations are FeltDB records in the same state directory.
- Live updates and cursor messages reach browsers over the connection the FeltKit client already holds to the
  same origin. A reverse proxy must pass it through as for Slice 1; nothing new needs to be opened.
- **One process per state directory**, as before. Presence and channel delivery are per process, so two
  processes behind a load balancer would not see each other's cursors. FeltDB's state lock already refuses a
  second process on the same volume.
- **Write cost to budget for** (measured, ADR 010):
  - a heartbeat per open tab every 10 s, a lease renewal and its audit record;
  - one activity-log entry per cursor send, at most 12.5 per second per moving pointer, bounded to the
    newest 2000 entries. FeltKit 0.6.3 ignores the app's request to log refusals only.
- After a restart, open tabs see their heartbeat refused (`presence_ended`) or their lease expire, and join
  again on their own. Object revisions, history and invitations are durable: `tests/e2e/http.e2e.mjs`
  restarts a production server and checks that the revision and object history survived the restart and that
  a stale write is still refused.

## Slice 3: no extra service

- **Sessions, decisions, commitments and checkpoints** are collections in the same FeltDB state. Nothing new is
  opened or configured. A restart keeps them; `npm run test:container` checks this across a container restart
  and replacement.
- **Exports are `collab-space.workspace/3`.** A deployment running this version imports formats 1, 2 and 3. An
  older deployment refuses format 3, so upgrade the target first.
- **Packages** (docs/PACKAGES.md) are built, installed and run on their own: on AppBoundry, or on any host of
  `appboundry.app/1` artifacts. A Collab Space deployment stores only references and configuration. It needs
  no AppBoundry, makes no outbound call to a package host, and holds no credentials for one.
- **The UI ships with stack-ui 0.11.0** (bundled by Vite). No CDN or runtime fetch is involved.

## Slice 4: cross-product promotion (optional configuration)

Promotion reads decisions from a Meetings deployment (docs/CROSS-PRODUCT.md, ADR 018). Without this
configuration everything else works, and `promotion.*` answers `FAILED_PRECONDITION` (`source_unavailable`).

| Variable | Meaning |
|---|---|
| `MEETINGS_URL` | Meetings' base URL. In production FeltKit refuses one that is not HTTPS or is a loopback address. |
| `FELTKIT_CREDENTIAL_MEETINGS` | A Meetings session for the principal Collab Space reads as (an agent session, e.g. id `collab-space`). Held by FeltKit, sent as a bearer token, never shown to callers. |

On the Meetings side, an administrator registers that principal (`orgagents.register`), and each meeting's host
invites it. Meetings checks both on every read and can revoke either at any time.

For an application that consumes decisions (e.g. the checklist package on AppBoundry):
- Issue it a Collab Space agent session (`feltkit session create --env production --type agent --id app:<name>
  --role agent`, before the server starts) and grant that principal `viewer` on the workspaces it may read.
- Its operator binds `decision.get@1` and `decision.consumer.record@1` to `https://<collab-space>/appport` with
  that session as the credential (`appboundry run … --capabilities bindings.json`; example in
  docs/CROSS-PRODUCT.md §5).

Revoking the grant, or the session, cuts it off on the next call.

Exports are now `collab-space.workspace/4`: upgrade a target deployment before importing one.

## Option A: bare Node

```bash
npm ci
npm run build
FELTKIT_STATE_DIR=/srv/collab/state COLLAB_PUBLIC_ORIGIN=https://collab.example.org PORT=3000 npm start
```
Verified by `tests/e2e/http.e2e.mjs`, which runs `feltkit start` on throwaway state and restarts it.

## Option B: container

```bash
npx feltkit deploy --target container --yes      # writes .feltkit/deploy/{Dockerfile,docker-compose.yml,DEPLOY.md}
docker build -t collab-space .feltkit/deploy
docker run -d -p 3000:3000 -v collab-space-data:/data \
  -e COLLAB_PUBLIC_ORIGIN=https://collab.example.org collab-space
```
`scripts/container-smoke.sh` (`npm run test:container`) checks this: it creates data, restarts the container,
replaces it on the same volume, and reads the data back each time (`docs/evidence/container/smoke.json`).
One container per volume: a second process refuses the volume's lock.

Building behind an HTTP proxy: pass it as a build argument
(`docker build --build-arg HTTPS_PROXY=… --network host …`). In the environment where this was verified,
`npm install` in the image failed without it.

## Agents and API access

People sign up on the deployment. Agent identities are issued by the operator:
```bash
FELTKIT_STATE_DIR=/srv/collab/state npx feltkit session create --env production \
  --type agent --id agent:scout --role agent --ttl 30     # prints a bearer token; run while the server is stopped
```
FeltKit refuses to create a production session while that project's production server is running. With the
server running, issue an API key from Studio (`FELTKIT_DASHBOARD=1`, `npx feltkit operator grant`) instead.

## Backups and moves

- Whole deployment: with the server stopped, `FELTKIT_STATE_DIR=… npx feltkit backup create --env production`
  (`backup verify`, `backup restore <file> --env production` into empty state), or snapshot the volume with
  the container stopped. Not exercised in Slice 1's tests.
- One workspace: the owner exports it (`GET /v1/workspaces/{ref}/export`); the owner on the target deployment
  imports it (`workspaces:importWorkspace`). The rids, urns and history are kept (ADR 001). Grants are not
  carried; re-share on the new deployment.
- New domain: set `COLLAB_PUBLIC_ORIGIN` to the new origin and put the old one in `COLLAB_ORIGIN_ALIASES`,
  with DNS for both pointing at the deployment. Nothing in the data changes.

## Not supported yet

- **AppBoundry** (`feltkit deploy --target appboundry`): `feltkit build` reports the app is not portable because
  AppBoundry routes components by prefix and this app needs the exact route `/.well-known/collab-space`.
- Hosted targets FeltKit offers (Vercel, Cloudflare, Fly.io, app + separate FeltDB) were not exercised.
- Multi-instance or multi-region: one process owns the state (and, since Slice 2, the presence leases and the
  cursor channel).
