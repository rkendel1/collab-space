# Collab Space and stack-ui

Every control, form, dialog, tab set, status, notice, timeline and layout shell in the browser app comes from
[stack-ui](https://github.com/rkendel1/stack-ui) (`@stack-ui/tokens`, `@stack-ui/core`, `@stack-ui/react`,
pinned to exactly **0.11.0**). The app owns only what stack-ui does not cover: the canvas, which shows
positioned objects, cursors, grid, zoom and the three-way compare, and the layout classes that place the
shared components. Collab Space is **not** a Boundry portfolio product. It uses stack-ui as an independent
adopter and does not carry the "A Boundry product" family link.

## What comes from stack-ui

| Area | stack-ui |
|---|---|
| Frame, navigation, account, theme, sidebar collapse | `Shell` (+ `readThemePreference` / `setThemePreference`, `THEME_INIT_SCRIPT` inline in `index.html`) |
| Every button and action | `Button` |
| Sign-in, account, reset, create/open workspace, request access, share, grant, invitations, sessions, decisions, commitments | `Form`, `TextField`, `Select`, `Checkbox`, `FieldGroup` |
| New / rename canvas, rename workspace, add object, conflict resolution | `Dialog`; deleting a canvas is `ConfirmAction` (no `prompt()`/`confirm()` remain) |
| Canvas switcher, Work views | `Tabs`, `TabPanel` |
| Notices, conflict and edit warnings, invitation state | `Alert` |
| Loading, empty, error, page titles, live state | `Loading`, `EmptyState`, `ErrorPanel`, `PageHeader`, `FreshnessLabel` |
| Record details, history, "my work" | `MetadataList`, `ActivityTimeline` |
| Statuses (session, decision, commitment, connection, app object) | `StatusIndicator` (label only, see gaps) |
| Colours, spacing, type, radii, focus | `--stack-*` tokens; the product's own values are `--collab-space-*` tokens |

The participant colours are part of the data model: the API returns them so that agents and other clients
show the same colour for the same person. The browser paints them through `--collab-space-participant-N`
tokens of the same values (`participantPaint`, `shared/model.ts`). A unit test keeps the tokens and the model
equal.

## The gate

```bash
npm run check:stack-ui
```

The command needs the dev server running at `E2E_BASE_URL` (default `http://localhost:3000`).
`scripts/stack-ui-conformance.mjs` renders six screens in Chromium (home, canvas, share, work overview,
session detail, a dialog) into `node_modules/.cache/stack-ui-snapshots`. The snapshots stay outside the
project because a file written inside it makes the dev server reload the page mid-run. The script then runs
stack-ui's conformance tool in app mode over:

- those snapshots;
- `src/styles.css`;
- `src/`;
- the exception register `stack-exceptions.json`.

**Result (2026-12-10):** passed with **no exceptions**, using the stack-ui branch below:

```bash
STACK_UI_CONFORMANCE=../stack-ui/packages/core/bin/conformance.mjs npm run check:stack-ui
```

**Blocked with the released 0.11.0.** Its tool accepts only portfolio product ids, so it cannot check Collab
Space at all. The script says so and exits 2 (blocked), never 0. It becomes a plain `npm run check:stack-ui`
once a stack-ui release includes `--independent`.

The first run reported two real findings, and both are fixed:

1. **Literal participant colours in inline styles.** Fixed in this repo with tokens, as described above.
2. **A false positive in stack-ui itself.** `role="alertdialog"` passed to stack-ui's own `Dialog` was
   reported as a local dialog. Fixed in stack-ui, with a test.

## Added to stack-ui for this (branch `claude/collab-space-foundation-gaps`, not released, no PR)

These are gaps any Boundry product would hit, so they were fixed in stack-ui, not worked around here:

| Change | Why | Evidence |
|---|---|---|
| React camel-cases hyphenated SVG attributes | The Shell sidebar toggle made React warn about `stroke-width` on every render | Browser parity test, fails without the fix |
| `TextField` types accept `date`, `time`, `datetime-local` | The core already rendered them; the React types did not allow them | Type test and fixture |
| `collab.session.status`, `collab.decision.status`, `collab.commitment.status` mappings (D44, needs owner confirmation) | Tones are decided in the foundation; `direct-tone` forbids a product choosing them | Unit tests pin every value; contract table |
| `collab.source.standing`, `collab.consumer.state` mappings (D46, Slice 4, needs owner confirmation) | A refused read and a silent source must not look alike; the product may not pick tones itself | Unit tests pin every value; contract table |
| `conformance.mjs --independent <id>` and rule `family-claim` (D45) | 0.11.0 cannot check an application outside the portfolio | 4 unit tests |
| `--source` no longer reports a `role` passed to the shared `Dialog`/`ConfirmAction` | False positive found by this gate | Unit test, fails without the fix |

stack-ui `pnpm test` on that branch: build, boundary, types, unit (142), conformance (30) pass. Browser: 201
of 202 pass. The one failure, "a product's bare-element styles cannot reshape the shared header and footer",
also fails on stack-ui `main` in this container. Chromium here reports `flow-start` where the test expects
`flex-start`.

## Gaps that remain in this app (until a stack-ui release includes the above)

- **Statuses show the unknown glyph ("?").** They are label-only `StatusIndicator`s, because 0.11.0 has no
  `collab.*` mappings and conformance forbids choosing a tone. Once released, switch to
  `field="collab.session.status"` (and similar) with `value`. Connection state ("Connected" / "Reconnecting…")
  and the app object's status have no mapping proposed yet.
- **Date inputs need a cast.** `src/Work.tsx` passes `"date" as "text"` (and `"datetime-local"`) because the
  0.11.0 type declarations lack those types. The rendered DOM is correct. Remove the cast with the release.
- **The gate needs a stack-ui checkout** (above).
- **Canvas-specific UI is product-owned on purpose.** Note and card bodies, link and app tiles, resize handles,
  remote cursors, the dotted grid, the zoom transform and the side-by-side compare are not general-purpose
  components. No second product needs them, and stack-ui's rule is two real uses before a component.
