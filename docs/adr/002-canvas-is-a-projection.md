# ADR 002: The canvas is a projection, not the model

Status: accepted (Slice 1)

## Context
A spatial editor tempts you to store "what the screen shows". Agents and other applications need the same
content without a screen.

## Decision
- The durable model is Workspace → Canvas → Object (+ Relationship), each a FeltDB collection with typed,
  validated content (`shared/model.ts` `normalizeContent`). Geometry (`x, y, w, h, z`) is an attribute of an
  object on a canvas, not the object's identity.
- Canvases use an unbounded coordinate space (`coordinates: "infinite"`). A canvas stores a *default*
  viewport (`canvas.update`). Each viewer's current pan and zoom stay in their browser and are not shared.
- Every object has a text `summary` and an address, so the REST and AppPort readers see the same content the
  canvas draws.
- The React canvas (`src/Canvas.tsx`) only renders FeltKit live queries and calls the same mutations an
  agent calls. It holds unsaved drafts locally until they commit.

## Consequences
- An agent can list, read and write objects with no rendering (`docs/evidence/http/agent-discovery.json`).
- Other projections (outline, list, timeline) can be built later without changing stored data.
- Concurrent edits are last-writer-wins per field set. `objects:update` accepts `expectedVersion` for callers
  that want a conflict instead; the UI does not use it yet.
