# ADR 007: Workspace grants live in application state, not FeltKit resource grants

Status: accepted (Slice 1)

## Context
FeltKit offers resource-level sharing (guest links, admitted agents). The spec says not to build a parallel
authorization framework without a documented limitation.

## Decision
Use FeltKit for identity (accounts, sessions, agents, API keys), roles, the audit trail and the activity log.
Keep per-workspace grants and access requests in this app's own collections (`grants`, `access_requests`).

## Limitation that forced it
A FeltKit resource configured with `agents: "grant"` refuses every agent that has no explicit grant. That
includes reads of public workspaces, which an independent agent must be able to do without being granted
anything (ADR 004). FeltKit's resource grants also have no access-request flow.

## Consequences
- The grant check is one pure function (`effectiveLevel`), tested directly (`tests/model.test.ts`) and through
  the functions (`tests/domain.test.ts`).
- FeltKit's own Boards module (`@feltdb/feltkit/boards`) keeps scope grants in application collections in the
  same way. That is a precedent, not a dependency.
- When FeltKit's resource grants support public read for unknown agents plus requests, this should move to them.
