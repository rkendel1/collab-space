# ADR 017: Every control comes from stack-ui; gaps are fixed in stack-ui

Status: accepted (Slice 3)

## Context
Every UI control, box and action has to come from stack-ui (`rkendel1/stack-ui`, the `@stack-ui/*` npm
packages). Where Collab Space needs something stack-ui lacks and other products would also want, it is added
to stack-ui, not built locally.

## Decision
- **Dependencies.** `@stack-ui/tokens`, `@stack-ui/core` and `@stack-ui/react`, pinned to exactly **0.11.0**.
  `Shell` replaces the header and theme switch; `Dialog` and `ConfirmAction` replace `prompt()` and
  `confirm()`; `Tabs`, forms, fields, `Alert`, the state components, `MetadataList`, `ActivityTimeline` and
  `StatusIndicator` cover the rest. docs/STACK-UI.md maps each area.
- **What stays product-owned:** only canvas-specific rendering (objects, cursors, grid, zoom, compare panes),
  layout classes, and product tokens (`--collab-space-*`, including participant colours).
- **Gate.** `npm run check:stack-ui` runs stack-ui's own conformance tool in app mode over rendered
  snapshots, `styles.css` and `src/`, with an exception register that is currently empty. It passes.
- **Collab Space is not a Boundry portfolio product.** It runs under `--independent collab-space`, a mode
  added to stack-ui for applications outside the portfolio. The page must not claim the family link.
- **Gaps were fixed in stack-ui** (branch `claude/collab-space-foundation-gaps`, D44 and D45):
  - React SVG attribute names;
  - `TextField` date types;
  - `collab.*` status mappings;
  - `--independent`;
  - a `--source` false positive on the shared `Dialog`.

## Consequences
- **Until a stack-ui release includes those changes:**
  - statuses render label-only, with the unknown glyph;
  - date fields need a type cast;
  - the gate needs a stack-ui checkout (`STACK_UI_CONFORMANCE`). Without it the script exits 2 (blocked),
    never 0.
- **A file field is not added.** stack-ui requires two real product uses before a component exists; package
  manifests are pasted into a `TextField` until a second use appears.
