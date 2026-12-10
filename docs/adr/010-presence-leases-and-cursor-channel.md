# ADR 010: Presence as FeltKit leases; cursors on a FeltKit channel

Status: accepted (Slice 2)

## Context
Presence must be ephemeral and lease/heartbeat based. It must expire on disconnect, recover after
reconnect, handle duplicate sessions and distinguish agents from humans. Cursors and selections must be
ephemeral and throttled, never persisted, and must carry no revisions. No realtime SaaS, no EVE, no new sync
system.

## Inspected and not reused
- **rkendel1/multiplayer.** Its presence is a hand-built collection with `lastSeenAt`: no lease expiry, no
  session binding, and no cursors. Its typing indicator uses `app.event`. Reusing it would mean depending on
  another app's code for less than FeltKit already offers.
- **FeltKit Boards.** Not spatial, and has no presence.

## Decision
- **Presence** is `app.presence("presence", …, {ttlMs: 30 s, history: false})`, one lease per connection (a
  browser tab, or an agent's connection id):
  - `presence:join` holds the lease under key `<workspace>.<connection>`, so joining again from the same tab
    replaces it. It returns `heartbeatMs` = ttl/3.
  - `heartbeat` renews it and reports the canvas, the activity (viewing, selecting, editing, moving, idle) and
    the object.
  - `leave` ends it. `list` is a live query that sees only live leases, because FeltKit hides expired ones and
    its timer ends them.
  - The holder, the holder type (user/agent) and the display name come from the verified principal only.
  - No session reference, token or email is returned; the HTTP and domain tests check this.
  - Revoking a grant ends that principal's leases in the same transaction.
  - A heartbeat re-checks read access and answers NOT_FOUND `presence_ended` when the lease is gone, and the
    client then joins again. A heartbeat that cannot reach the server turns the status to "Reconnecting…" and
    retries every 3 s.
- **Cursors** go on `app.channel("workspace.cursor")`:
  - `presence:cursor` sends `{connection, principal, type, name, canvas, x, y}` in canvas coordinates to the
    workspace scope.
  - Each recipient is authorized by `authorize.receive` (read access to the workspace), checked at
    subscription and again before every delivery.
  - Limits: `maxBytes` 1024, and a quota of 2400 per principal per minute.
  - The client throttles to one send per 80 ms, always sending the last position. Each viewer places a
    received cursor through its *own* pan and zoom, so viewers at different zooms see it on the same spot of
    the canvas. A browser test checks this at 144% vs 100% within 4 px.
  - Cursors from connections that are no longer present, or silent for 10 s, are dropped.
- **Selection and editing indicators** come from presence (`activity`, `objectRid`), not from object records:
  a coloured outline and "Lin is editing". Colours are a hash of the principal id (`colorFor`), so the same
  principal has the same colour in every tab.

## Measured cost (FeltKit 0.6.3, `tests/e2e/http.e2e.mjs`, from the FeltDB journal)
| Call | FeltDB records written |
|---|---|
| 200 cursor sends | `_feltkit_activity`: 200 (call metadata, never coordinates). Nothing in app collections, presence, the audit trail or the outbox. |
| 10 heartbeats | `presence`: 50, `_feltkit_audit`: 10, `_feltkit_collections`: 10, `_feltkit_activity`: 10 |

- **Known limitation, in FeltKit.** The app declares `activity: { record: "errors" }` so that successful
  calls would not be logged, since the workspace history and FeltKit's audit trail already record successful
  writes. FeltKit 0.6.3's runtime does not read this option: the mode is fixed at "all" in development and
  "writes" in production (`runtime.js`, `new ActivityLog(…, { mode: environment.production ? "writes" :
  "all" })`). So each cursor send still appends one bounded activity entry, retained to 2000 and pruned in
  batches. The coordinates are not stored. A moving pointer also pushes older activity entries out of the
  ring sooner. The fix belongs in FeltKit; when the option is honoured, the HTTP test's assertions show the
  change.
- **Heartbeats are real writes**: one lease renewal per tab every 10 s, plus one whenever the tab's activity
  changes (a click to select, opening an editor). Each renewal re-runs every viewer's `presence:list` live
  query, so the cost grows with (tabs in a workspace)². This is fine for small teams. For large rooms, the
  roster should move to a channel and only join and leave should be written.
- **Per-delivery authorization** reads the workspace and grants once per recipient per cursor message.

## Consequences
- One process owns presence (FeltKit's in-process lease timer and channel delivery). Multi-instance
  deployment would need FeltKit's channel and presence to span processes. Not in scope; one process per
  state directory is already the deployment model (DEPLOYMENT.md).
- Leases are FeltDB records with `history: false` (ended leases are deleted). What happens to a lease that
  was live when the server stopped was not tested. Nothing about presence is exported with a workspace.
