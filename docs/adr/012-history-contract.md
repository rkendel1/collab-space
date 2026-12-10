# ADR 012: One history: the workspace `changes` log, extended; FeltKit's logs stay FeltKit's

Status: accepted (Slice 2)

## Context
History must be attributable: workspace, object, mutation type, actor, human or agent, time, previous and new
revision, change metadata and request id. It must hold no credentials and no unnecessary copies of sensitive
content. There must be no duplicate audit system, and rejected attempts must stay distinguishable from
successful ones.

## Decision
- The app's history stays the `changes` collection from Slice 1: per-workspace `seq`, `op`, resource, actor
  `{id, type, displayName}` and server time. Slice 2 adds:
  - `subjectRid` (indexed with `seq`, for object history)
  - `fromRevision` and `toRevision`
  - `fields` (the groups that changed)
  - `requestId` (`ctx.requestId`, the link to FeltKit's audit trail and activity log)
- Only the changed fields are copied into `before` and `after` (`pick`). For a move, that is x and y, not the
  whole object.
- New queries: `objects:history {rid}` (object history, which survives deletion), plus the existing
  `workspaces:history` (the workspace timeline).
- History records only committed changes. **Rejected attempts** (stale, denied, invalid) are not in `changes`.
  They are in FeltKit's activity log with their outcome and error code, and the activity log keeps refusals in
  every mode. FeltKit's audit trail (`_feltkit_audit`) records each committed mutation with its writes. These
  are FeltKit's own logs. The app adds no third one, and `app.auditTrail` was not enabled because it would
  duplicate `changes`.
- Invitation tokens are never recorded: `invitation.created` records the role, the intended principal and the
  expiry only.

## Consequences
- Rejected attempts are visible to operators (activity log: bounded, newest 2000), not in the per-workspace
  history. A durable per-workspace log of refusals is not provided; see STATUS.md.
- Presence and cursors are not history (ADR 010).
