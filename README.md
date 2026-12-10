# collab-space

Portable collaborative workspaces. A workspace is a set of canvases holding typed objects: notes, links,
image references, cards and application instances. Every workspace has a stable identity and a shareable
URL. People use it in the browser; agents discover and use it over HTTP from the URL alone. Access is granted
explicitly by the owner.

It is a [FeltKit](https://getfeltkit.com) application (`npm create feltkit@latest`). Whoever runs a
deployment owns its workspaces, accounts, data and domain. No Boundry service is needed to run, share or
move a workspace.

**Status: Slice 2** (multiplayer collaboration, presence and conflict safety), on top of Slice 1 (addressable,
persistent, shareable workspace). See [docs/STATUS.md](docs/STATUS.md) for
what is implemented, incomplete and blocked, and [docs/EVIDENCE.md](docs/EVIDENCE.md) for the proof.

## Run it

Requires Node 26+.

```bash
npm install
npm run dev            # http://localhost:3000 — signed in as the development user Ada
```

If your shell has `FELTDB_*` variables for some other application, unset them first. Otherwise FeltKit connects
to that FeltDB instead of local state.

## Test it

```bash
npm test               # domain, concurrency, collaboration and model tests against an isolated FeltDB (30)
npm run test:e2e       # build; production servers over HTTP (6); one browser session (4); two signed-in sessions (6)
npm run test:container # after building the image (docs/DEPLOYMENT.md): container restart and replacement keep state
npm run typecheck
```

## Use it

- **People:** create a workspace, add objects from the toolbar, double-click a note or card to edit it, drag to move,
  use the corner handle to resize, and use Share to copy addresses, make it public, or grant and approve access.
  Owners create invitation links under Share / invite. Everyone in a workspace sees the others' avatars,
  cursors, and what they are selecting or editing. If someone else saved first, you get a dialog that keeps
  your edit and lets you choose what to save.
- **Agents:** `GET /.well-known/collab-space`, then `GET /w/{ref}` with `Accept: application/json`. See
  [docs/API.md](docs/API.md).

## Layout

| Path | What |
|---|---|
| `shared/model.ts` | pure domain: ids, URNs, paths, slugs, content validation, access levels, revision decisions |
| `shared/merge.ts` | three-way text merge (notes and cards only) |
| `feltkit/` | the application: collections (`app.ts`) and functions (workspaces, canvases, objects, relationships, sharing, presence) |
| `components/discovery.ts` | edge: origin and redirects, `/.well-known/collab-space`, `/w/` JSON, `/v1` REST |
| `src/` | React UI: home, workspace, canvas, conflict dialogs, presence and cursors, share panel, invitation page |
| `tests/` | domain and model tests (`feltkit test`); `tests/e2e/` HTTP and browser tests |
| `scripts/` | `e2e.mjs` (one-command acceptance), `container-smoke.sh` |
| `docs/` | [ARCHITECTURE](docs/ARCHITECTURE.md), [API](docs/API.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [STATUS](docs/STATUS.md), [EVIDENCE](docs/EVIDENCE.md), [ADRs](docs/adr/) |

## Decisions

1. [Identity independent of hosting](docs/adr/001-identity-independent-of-hosting.md)
2. [The canvas is a projection](docs/adr/002-canvas-is-a-projection.md)
3. [Applications are executable resources](docs/adr/003-applications-are-executable-resources.md)
4. [Agent discovery independent of registration](docs/adr/004-agent-discovery-independent-of-registration.md)
5. [Authorization independent of addressing](docs/adr/005-authorization-independent-of-addressing.md)
6. [Hosting, storage and domain are replaceable](docs/adr/006-hosting-storage-domain-replaceable.md)
7. [Workspace grants in application state](docs/adr/007-workspace-grants-in-app-state.md)
8. [Object revisions and field groups](docs/adr/008-object-revisions-and-field-groups.md)
9. [Conflict resolution and merge scope](docs/adr/009-conflict-resolution-and-merge-scope.md)
10. [Presence leases and the cursor channel](docs/adr/010-presence-leases-and-cursor-channel.md)
11. [Invitations](docs/adr/011-invitations.md)
12. [History contract](docs/adr/012-history-contract.md)
