# collab-space

Portable collaborative workspaces. A workspace is a set of canvases holding typed objects (notes, shapes, text,
frames, tables, drawings, comments, links, embedded apps and package instances) joined by connectors. Its sessions, decisions and commitments carry the work across
meetings and visits. Every workspace has a stable identity and a shareable
URL. People use it in the browser; agents discover and use it over HTTP from the URL alone. Access is granted
explicitly by the owner.

It is a [FeltKit](https://getfeltkit.com) application (`npm create feltkit@latest`). Whoever runs a
deployment owns its workspaces, accounts, data and domain. No Boundry service is needed to run, share or
move a workspace.

**Status: Slice 3**: collaborative continuity (sessions, decisions, commitments, evidence and agent
re-entry), the UI on [stack-ui](docs/STACK-UI.md), and [package composition](docs/PACKAGES.md). It builds on
Slice 2 (multiplayer collaboration, presence and conflict safety) and Slice 1 (an addressable, persistent,
shareable workspace). See [docs/STATUS.md](docs/STATUS.md) for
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
npm test               # domain, concurrency, collaboration, continuity, package, feature and model tests on an isolated FeltDB (75)
npm run test:e2e       # build; HTTP (7); package built in isolation (1); browser (5); two sessions (6); continuity (1); canvas (5); features (8, two of them need stand-ins)
npm run check:stack-ui # stack-ui conformance over rendered screens, CSS and source (needs the dev server; docs/STACK-UI.md)
npm run test:container # after building the image (docs/DEPLOYMENT.md): container restart and replacement keep state
npm run typecheck
```

## Use it

- **People:** create a workspace and build on the canvas with the toolbar: notes, shapes, connectors, frames,
  drawing, templates and more, with multi-select, undo, presentation and PNG/SVG export
  ([docs/CANVAS.md](docs/CANVAS.md)). Use Share to copy addresses, make it public, or grant and approve access.
  Owners create invitation links under Share / invite. Everyone in a workspace sees the others' avatars,
  cursors, and what they are selecting or editing. If someone else saved first, you get a dialog that keeps
  your edit and lets you choose what to save. **Work** opens the panel beside the canvas: sessions, decisions
  (proposed, then explicitly accepted), commitments, and My work. **App** adds a running web app by its address,
  or a package from its artifact's manifest.
- **Working together:** upload images and files, @mention people in comments, run a shared timer or a vote,
  start a video call, ask AI to suggest, summarize or group notes, and send items to Slack or Jira
  ([docs/FEATURES.md](docs/FEATURES.md), including what the operator has to configure).
- **Agents:** `GET /.well-known/collab-space`, then `GET /w/{ref}` with `Accept: application/json`. To pick up
  where things stand, `GET /v1/workspaces/{ref}/continuity`, then `?since=<seq>` on later visits. See
  [docs/API.md](docs/API.md).

## Layout

| Path | What |
|---|---|
| `shared/model.ts` | pure domain: ids, URNs, paths, slugs, content validation, access levels, revision decisions |
| `shared/merge.ts` | three-way text merge (notes and cards only) |
| `shared/packages.ts`, `shared/sha256.ts` | reading a package artifact's manifest and checking instance configuration (pure) |
| `feltkit/` | the application: collections (`app.ts`) and functions (workspaces, canvases, objects, relationships, sharing, presence, sessions, decisions, commitments, continuity, packages) |
| `components/discovery.ts` | edge: origin and redirects, `/.well-known/collab-space`, `/w/` JSON, `/v1` REST |
| `src/` | React UI on stack-ui: home, workspace, canvas, conflict dialogs, presence and cursors, share panel, invitation page, Work panel, package dialog |
| `packages/checklist` | an example package: an independent FeltKit application built into an `appboundry.app/1` artifact |
| `tests/` | domain and model tests (`feltkit test`); `tests/e2e/` HTTP and browser tests |
| `scripts/` | `e2e.mjs` (one-command acceptance), `container-smoke.sh`, `stack-ui-conformance.mjs` |
| `docs/` | [ARCHITECTURE](docs/ARCHITECTURE.md), [API](docs/API.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [STATUS](docs/STATUS.md), [EVIDENCE](docs/EVIDENCE.md), [PACKAGES](docs/PACKAGES.md), [CANVAS](docs/CANVAS.md), [STACK-UI](docs/STACK-UI.md), [ADRs](docs/adr/) |

## Decisions

1. [Identity independent of hosting](docs/adr/001-identity-independent-of-hosting.md)
2. [The canvas is a projection](docs/adr/002-canvas-is-a-projection.md)
3. [Applications are executable resources](docs/adr/003-applications-are-executable-resources.md) (superseded by 16 for new instances)
4. [Agent discovery independent of registration](docs/adr/004-agent-discovery-independent-of-registration.md)
5. [Authorization independent of addressing](docs/adr/005-authorization-independent-of-addressing.md)
6. [Hosting, storage and domain are replaceable](docs/adr/006-hosting-storage-domain-replaceable.md)
7. [Workspace grants in application state](docs/adr/007-workspace-grants-in-app-state.md)
8. [Object revisions and field groups](docs/adr/008-object-revisions-and-field-groups.md)
9. [Conflict resolution and merge scope](docs/adr/009-conflict-resolution-and-merge-scope.md)
10. [Presence leases and the cursor channel](docs/adr/010-presence-leases-and-cursor-channel.md)
11. [Invitations](docs/adr/011-invitations.md)
12. [History contract](docs/adr/012-history-contract.md)
13. [Sessions, decisions and commitments are records](docs/adr/013-sessions-decisions-commitments-are-records.md)
14. [Evidence references keep provenance](docs/adr/014-evidence-references-keep-provenance.md)
15. [Continuity views are deterministic projections](docs/adr/015-continuity-views-are-deterministic-projections.md)
16. [Packages are independent artifacts](docs/adr/016-packages-are-independent-artifacts.md)
17. [UI from stack-ui](docs/adr/017-ui-from-stack-ui.md)
