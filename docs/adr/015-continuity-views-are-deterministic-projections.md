# ADR 015: Continuity views are deterministic, permission-filtered projections

Status: accepted (Slice 3)

## Context
People and agents both need to pick up where things stand: a person returning after a week, an agent
arriving for the first time. The answer must be the same whichever interface asks (browser, REST, functions,
AppPort, MCP), must show only what the caller may read, and must never be a model's narrative.

## Decision
- **`workspace.continuity`** (`continuity:view`, `GET /v1/workspaces/{ref}/continuity`). Read access.
  - **Returns:**
    - sessions: active, planned and completed;
    - accepted and proposed decisions;
    - outstanding commitments with assignees and due dates;
    - counts per status;
    - the workspace's current history seq (the checkpoint to resume from).
  - **Paging:** each section is bounded (`limit`, default 20, at most 100) and says whether there is more,
    and which list call pages it.
  - **Catching up:** `since=<seq>` adds the changes after a checkpoint.
- **`workspace.mywork`** (`continuity:mine`, `GET /v1/workspaces/{ref}/my-work`). The caller's own view:
  - commitments assigned to them (and which are overdue);
  - commitments they created;
  - sessions they took part in;
  - decisions they own, proposed or decided;
  - session, decision and commitment changes since their checkpoint.

  It is derived from the records; nothing is copied per person. A scan bound is reported honestly
  (`bounded.complete`).
- **`workspace.checkpoint`** stores the only new per-person state: "seen up to seq N" (`checkpoints`, one per
  workspace and principal). **`commitment.assignedtome`** lists the caller's outstanding commitments across
  the workspaces they can still read.
- **One implementation, no bypass.** Every interface calls the same functions as the caller, with the same
  authorization (ADR 005). The REST adapter forwards the caller's own token. There is no privileged agent
  path, and no grant means no view.
- **No AI.** No summaries and no model calls: ids, statuses, revisions, actors, timestamps and references.

## Consequences
- An agent re-enters a workspace with two calls: the continuity view, then `since=<seq>` on later visits.
  `tests/e2e/continuity.e2e.mjs` and the HTTP e2e exercise that path.
- The browser's Work panel (overview, sessions, decisions, commitments, My work) renders the same views beside
  the canvas, which stays visible.
