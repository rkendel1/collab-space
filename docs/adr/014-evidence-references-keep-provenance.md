# ADR 014: Evidence is a reference, and provenance survives its source

Status: accepted (Slice 3)

## Context
A decision is only as good as what it rests on. Its evidence must point at the source (a canvas object,
another decision, a history entry) and must not quietly disappear or change when the source does.

## Decision
- A reference is `{ kind, rid, revision?, seq?, relation, note?, addedBy, addedAt }`:
  - `kind` is one of `object`, `canvas`, `session`, `decision`, `commitment`, `change`;
  - `relation` is one of `supports`, `source`, `related`;
  - at most 50 references per record.
- **The server records the provenance:**
  - it resolves the target in the same workspace, refusing anything else;
  - it stamps the target's revision at the time it is referenced;
  - it records who added it and when.
- **Reading a record reports what became of each reference** (`state`):
  - `current`: unchanged since it was referenced;
  - `changed`: now at `currentRevision`;
  - `deleted`: with `deletedAt` and `deletedBy`, taken from history;
  - `missing`.
- **A deleted source does not erase provenance.** The reference stays on the record, and the deleted object's
  history is still readable (`objects:history`).
- **References are pointers, not copies.** No content is duplicated into the decision. The history entry
  holds what the source said at that revision.

## Consequences
- What an agent receives is exactly the contract: the state is computed at read time from durable records,
  not stored.
- Cross-workspace references are not possible: a reference is checked against the record's own workspace.
