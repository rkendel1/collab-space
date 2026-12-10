# ADR 008: Object revisions with field groups, checked inside the mutation

Status: accepted (Slice 2)

## Context
Slice 1 had an optional `expectedVersion` that the UI never sent, so sequential edits were last-writer-wins
and could silently lose work. Slice 2 needs every write to name the state it was based on, with an atomic
check, without introducing a new sync system, CRDT or OT.

Measured before deciding (spike, FeltKit 0.6.3): FeltDB already fences the reads a mutation makes. In
`objects:update`, `find` followed by `patch` commits with `ifVersion`. Four truly concurrent updates of one
object gave 1 commit and 3 `CONFLICT` refusals (`details.feltdbCode: "PRECONDITION_FAILED"`), and the refused
calls wrote nothing. Updates to different objects did not conflict with each other. Only the shared history
sequence was retried (`retry.sequenceConflicts`). So the gap was the *sequential* case: a client editing from
a state it read seconds ago.

## Decision
- Every object has `revision` (starts at 1, +1 per committed change) and `revs`, the revision at which each
  field group last changed. The groups are `geometry` (x, y, w, h), `layer` (z), `canvas` (canvasRid) and
  `content`.
- `objects:update` and `objects:remove` **require** `baseRevision`. REST also accepts `If-Match: "<revision>"`,
  and object responses carry `ETag: "<revision>"`.
- The decision is one pure function, `decideUpdate(current, requested, base)` in `shared/model.ts`, which
  returns one of four results:
  - `invalid`: base < 1 or base > revision.
  - `noop`: every requested value equals the stored one.
  - `stale`: a group the request changes has `revs[group] > base`.
  - `apply`: changes only the fields that differ. The revision goes up by 1 and `revs` updates.
- A stale result is `CONFLICT` with `details.reason: "stale_revision"`, `conflictingFields` (the groups),
  `lastChangedBy`, and `current` (the object now). A stale delete is refused the same way.
- The check runs inside the mutation on a read that FeltDB fences at commit. If a change commits between the
  read and the commit, FeltDB refuses with a raw `CONFLICT` and nothing is written. Clients (the UI's
  `sendWithRetry`, the REST edge's `isCommitRace`) send the same call again at most 3 times. The resend is
  re-decided against the new state, so it either applies (other fields changed) or becomes `stale_revision`.
  The resend never skips the revision check.
- Editing a deleted object is `NOT_FOUND` with `details.reason: "deleted"`, `deletedBy`, `deletedAt` and
  `lastRevision`, for callers who may read the workspace.

## Why field groups
"Unrelated fields must not conflict when field-level mutation is safe." Moving an object and editing its text
are independent: neither overwrites the other, because only the fields that differ are patched. Two moves are
not independent. x and y must stay together, so geometry is one group. Content is one group because its keys
are not independent; merging inside content is the client's job, with the user's consent (ADR 009).

## Consequences
- No last-save-wins path exists for anyone (UI, REST, function API, AppPort, MCP): `baseRevision` is a
  required argument. The REST test sends a PATCH without it and gets 400.
- No global lock and no new sync service. The serialization point is FeltDB's per-record version check.
- A migration (`slice-2: object revisions and history subjects`) backfilled `revision: 1` and `revs` on
  existing objects. It ran on the development data at startup, as the dev log showed.
- Timestamps come from the server (`Date.now()` in the handler), never from the client.
