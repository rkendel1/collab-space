# Navigation (AppPort/ui/1)

Collab Space publishes its own navigation so a host, such as Boundry Workplace, can link to it without keeping
a copy of its routes. It uses the existing AppPort/ui/1 contract (`@appport/protocol` 1.8.0, `ui.ts`). It adds no
other protocol.

## What is published

`GET /v1/ui` is served by `components/discovery.ts` from the data in `shared/navigation.ts`. It is anonymous,
the same document for every caller, and `Cache-Control: no-store`.

| Surface id | Title | Route | What it is |
|---|---|---|---|
| `workspaces` | Workspaces | `/` | The workspace list every signed-in person opens (`src/App.tsx`) |
| `workspace` | Workspace | `/w` | The prefix of every resource address. It is not a page of its own: see below |

Navigation has one entry, `workspaces`, labelled "Workspaces" in the group "Collab Space". Every `capabilities`
list is empty, and `composition.requires` is empty.

The publication names no workspace, canvas, person or title. Resource names belong to the people who may see
them, and the document is the same for everyone who asks.

## Resource addresses

Each address is the product's own route, unchanged. All of them sit under the `workspace` surface's route:

| Resource type | Address | Built by |
|---|---|---|
| `canvas` | `/w/<workspaceRef>/c/<canvasRid>` | `paths.canvas` (`shared/model.ts`) |
| `session` | `/w/<workspaceRef>/s/<rid>` | `paths.session` |
| `decision` | `/w/<workspaceRef>/d/<rid>` | `paths.decision` |
| `commitment` | `/w/<workspaceRef>/m/<rid>` | `paths.commitment` |

The last path segment is the resource's own id. A host can therefore check that an address is a Collab Space
resource address, and which resource it names, without knowing anything else about Collab Space.

**Following an address confers nothing.** The workspace's own access rules decide what the person sees, exactly
as for any other visit. A workspace the person may not open is refused by the workspace's own access rules. A canvas or object address
inside a workspace they can open, but which no longer resolves, shows "This canvas does not exist" ("Nothing in
this workspace has that canvas address. It may have been deleted. Nothing else was opened in its place.";
`src/WorkspaceView.tsx` `Missing`, `data-testid="missing-resource"`). Before this slice, an unknown canvas id
silently opened the workspace's default canvas.

## Handing a person back to Workplace

When the deployment names a Workplace (`WORKPLACE_ORIGIN`), the app shows **Back to Workplace** in its navigation.

- The origin is configuration, read server-side by the `navigation:workplace` query (`feltkit/navigation.ts`)
  and checked by `parseWorkplaceOrigin`:
  - https only, except http on loopback or `*.localhost`;
  - no credentials, path, query or fragment;
  - `none` or empty turns the link off.
- The link is a plain GET to `<WORKPLACE_ORIGIN>/return/collab-space` with these parameters:
  - `surface`;
  - `type`, `id` and `route` for what is on screen (the canvas, session, decision or commitment).

  It carries ids and a path only: no title, no text, no credential.
- The link only says where the person was. Workplace checks it against this product's publication and does
  not take it as authority for anything.

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `WORKPLACE_ORIGIN` | The Workplace this deployment hands people back to | unset: no link |

## Tests

`tests/navigation.test.ts` (5 tests) checks:
- the publication is a valid AppPort/ui/1 contribution, the same for anyone;
- every published route resolves to a page of the app, and none names a resource;
- the Workplace link carries a real resource address, under the `workspace` surface, by rid;
- only a configured https (or loopback http) origin is a Workplace;
- `navigation:workplace` reports no Workplace unless the operator configured one.

The Workplace browser e2e runs against this server: a canvas is handed back and reopened, and a gone canvas says
so.
