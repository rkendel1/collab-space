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

## Cross-product promotion (optional configuration; changed in Slice 6)

Promotion reads decisions from a Meetings deployment (docs/CROSS-PRODUCT.md, ADR 018, ADR 020). Without this
configuration everything else works, and `promotion.*` answers `FAILED_PRECONDITION` (`source_not_configured`).

Since Slice 6 both runtimes read the same **bindings file** (capabilities@1; example under Option C below; full
migration in docs/MIGRATION-SLICE-6.md). It needs a FeltKit whose runtime serves `ctx.capabilities` (unreleased after
0.6.3; on 0.6.3 `host:features` reports Meetings `not_configured` and says to upgrade).

| Variable | Meaning |
|---|---|
| `FELTKIT_CAPABILITY_BINDINGS` | Path to the bindings file (`feltkit start`). AppBoundry reads the same file from `--capabilities`. |
| `CS_MEETINGS_CREDENTIAL` (the name the file's `credentialEnv` gives) | A Meetings session for the principal Collab Space reads as (an agent session, e.g. id `collab-space`). Sent as a bearer token to the bound provider only after its manifest names the bound application; never recorded in the outbound ledger, never shown to callers. |
| `MEETINGS_URL`, `FELTKIT_CREDENTIAL_MEETINGS` | **No longer read** (Slice 5 and earlier). Remove them. |

Use an `https://` provider URL in production. Neither runtime enforces this for bindings yet (a recorded gap,
ADR 020); FeltKit's older integrations did.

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

## Option C: AppBoundry artifact (Slice 5, ADR 019)

The same product, built as an `appboundry.app/1` artifact (`module.wasm` + manifest + the same UI) and run by the
AppBoundry 1.16 host. Verified end to end by `tests/e2e/artifact.e2e.mjs` (docs/EVIDENCE.md, "Slice 5").

```bash
npm ci
npm run build:artifact                    # → artifact/dist-app/collab-space.app (checks: no components, no network)
appboundry artifact verify artifact/dist-app/collab-space.app
```

One **installation** = one state directory + one (optional) bindings file + one port. Two installations of the
same package share nothing.

```bash
appboundry admin bootstrap --operator op --artifact artifact/dist-app/collab-space.app --state /srv/cs-a
appboundry admin users add ada --role member --name "Ada Lovelace" --type user --state /srv/cs-a
appboundry admin users add scout --role agent --name "Scout" --type agent --state /srv/cs-a   # type is the operator's statement
appboundry admin sessions issue --user ada --state /srv/cs-a           # hand the abs_… session to Ada, who pastes it at sign-in
appboundry run artifact/dist-app/collab-space.app --state /srv/cs-a --port 8080 \
  --environment production --accounts operator-sessions [--capabilities bindings.json]
```

- `--accounts operator-sessions` is required: the host serves no sign-up (it refuses to start without it).
- Browser sessions (Slice 6, needs the AppBoundry with web@1 cookie sessions): the person pastes the operator-issued
  session once; the page exchanges it at `POST /api/auth/cookie` for an HttpOnly, SameSite cookie (`__Host-`,
  Secure under HTTPS) and forgets it. Unsafe requests carry the CSRF value from `/api/session`. Sign-out ends the
  session in the host. AppBoundry 1.16 has no such endpoint: the sign-in page says to upgrade instead of keeping the
  token in the page. Agents and applications use bearer credentials as before (`/appport`, `/mcp` accept only those).
- Revocation: `appboundry admin users disable <id>` ends that user's sessions; the next call is refused.

**Meetings (optional).** Without `--capabilities` the installation is standalone: everything native works, and the
UI and `host:features` say "Meetings: not configured here". To compose it with a Meetings deployment, a Meetings
administrator registers Collab Space's principal there (`orgagents:register`) and invites it to the meetings it may
read; the operator then binds the three optional requirements:

```json
{ "bindings": [
  { "capability": "appport.manifest", "version": 1, "provider": { "applicationId": "meetings", "url": "https://meetings.example.org/appport" },
    "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { "id": "grant:collab-space→meetings:decisions" } },
  { "capability": "decisions.list",  "version": 1, "provider": { … same … }, "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { … } },
  { "capability": "meetings.context", "version": 1, "provider": { … same … }, "credentialEnv": "CS_MEETINGS_CREDENTIAL", "grant": { … } }
] }
```

The credential lives in the host's environment, never in the artifact or its state. A binding without `grant` is
*offered* but never invoked ("not granted here"). Bindings are read when `run` starts; changing one needs a
restart (P7). Every call is recorded in the instance's `_appboundry_outbound` ledger before it is sent (on FeltKit's
runtime: `_feltkit_outbound`); the record answers who called, as whom, which provider and capability, what Meetings
reported it authorized (its receipt), the result, when, and the provider's request id. Before a call the runtime reads
the provider's manifest and refuses (`PROVIDER_MISMATCH`) if it is not the application the binding names.

**Backups, replacement, upgrade, removal.**
- `appboundry admin export --out backup.ndjson --state /srv/cs-a` (stopped), then
  `appboundry admin restore --from backup.ndjson --state <empty dir> --artifact <app>`. Sessions are never in a
  backup: issue new ones (`admin sessions issue`) on the replacement.
- Upgrade = run a newer artifact on the same state; an incompatible contract is refused with
  `SCHEMA_INCOMPATIBLE` before serving and nothing is changed. Rollback = run the previous artifact on the same
  state (accepted only while its contract admits the data). There is no install/upgrade/rollback/remove command
  (`appboundry app install` refuses the directory, EISDIR; P6).
- Removal = stop the process and delete its state directory. Nothing in Meetings is touched.

**Not available under AppBoundry 1.16** (shown as such, never simulated): presence and cursors; the
`/.well-known/collab-space`, `/w/` and `/v1` edge (the host runs no components); account sign-up; live rebinding.

## Not supported yet

- Managed AppBoundry hosting and `feltkit deploy --target appboundry*` were not exercised; Slice 5 ran the artifact
  locally under the AppBoundry 1.16 CLI only. Nothing was deployed.
- Hosted targets FeltKit offers (Vercel, Cloudflare, Fly.io, app + separate FeltDB) were not exercised.
- Multi-instance or multi-region: one process owns the state (and, since Slice 2, the presence leases and the
  cursor channel).
