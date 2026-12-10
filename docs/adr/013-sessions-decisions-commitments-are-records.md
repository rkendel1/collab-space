# ADR 013: Sessions, decisions and commitments are explicit workspace records

Status: accepted (Slice 3)

## Context
Collaboration has to continue after the meeting ends: what was worked on, what was decided, and who took
what on. The workspace is the source of truth, the canvas is a projection, and the history is the evidence.
Nothing may be inferred from ambiguous language: no AI summaries, no guessed owners.

## Decision
- **Three new collections**, each with a stable rid, a `revision`, `createdBy`/`updatedBy` and the shared
  `changes` history (ADR 012):

  | Collection | rid | Lifecycle |
  |---|---|---|
  | `sessions` | `se_` | planned → active → completed |
  | `decisions` | `dc_` | proposed → accepted or rejected; accepted → superseded |
  | `commitments` | `cm_` | open / in_progress / blocked → completed or cancelled; a finished one can only be reopened |

  The allowed transitions are pure functions in `shared/model.ts` (`sessionTransition`, `decisionTransition`,
  `commitmentTransition`): the same code the server enforces and the UI hints with.
- **Acceptance is a separate, explicit act.**
  - `decision.propose` records a proposal. Only `decision.accept` or `decision.reject` decides it, and that
    call records who decided, when and an optional note.
  - An accepted statement is never edited in place. A change of mind is a new decision that supersedes the
    old one, and both stay readable.
- **Named people must hold access.**
  - Assignees, decision owners and session participants must be principals with access to the workspace
    when they are named: the owner, or an active grant.
  - `workspace.assignees` lists exactly those. An unknown or unauthorised id is refused; nothing is resolved
    from a display name.
  - Reassignment is explicit (`commitment.assign`), and the previous assignee stays in history.
- **Revisions on every update.** Updates and transitions take `baseRevision`. A stale one is refused with
  `CONFLICT stale_revision` and the current record, the same rule as objects (ADR 008). Simultaneous changes
  never overwrite each other.
- **Records reference each other; nothing is copied.**
  - A session names its canvases; decisions and commitments name their session.
  - Completing a session leaves its decisions and commitments where they are; outstanding commitments stay
    outstanding.
- **Addresses.** `/w/{ref}/s/{rid}`, `/w/{ref}/d/{rid}` and `/w/{ref}/m/{rid}`, plus REST under
  `/v1/workspaces/{ref}/sessions|decisions|commitments`.
- **Export.** Export format 2 (now 3, ADR 016) carries all three, with their rids, statuses, revisions,
  references and attribution.

## Consequences
- These are records, not documents: no rich text, no comments, no notifications (all non-goals).
- A named principal who later loses access stays named, because the record keeps what was true when it was
  written. Their access is checked again whenever they act.
