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
verification, password reset) is not configured in Slice 1; accounts are email and password.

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
- Multi-instance or multi-region: one process owns the state.
