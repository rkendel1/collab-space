# ADR 005: Authorization is independent of addressing

Status: accepted (Slice 1)

## Context
Shareable URLs invite "anyone with the link" access. That makes the address the permission, so permission can
never be revoked without changing the address.

## Decision
- Every function resolves the workspace first, then computes the caller's level with
  `effectiveLevel(workspace, grants, principalId, now)` in `shared/model.ts`: the owner is `admin`, an
  active grant gives `viewer→read`, `editor→write` or `owner→admin`, and a public workspace gives `read` to
  everyone. Otherwise there is no access.
- Grants have optional expiry (`expiresAt`, from `ttlMs`) and are revoked by marking `revokedAt`/`revokedBy`,
  never deleted.
- Refusals are structured: anonymous callers get `UNAUTHORIZED` (HTTP 401 with `WWW-Authenticate`), others
  `FORBIDDEN` (403) with `details.requestAccess` naming the capability, function and REST endpoint to ask.
- Access requests are records (`access_requests`) the owner approves or denies. Approval creates a grant.
- Roles (FeltKit) decide *which operations* a principal type may call; grants decide *where*.

## Consequences
- Moving or renaming a workspace changes no permission, and revoking a grant needs no new URL.
- A private workspace's existence is revealed to an anonymous caller (401, not 404). This is deliberate: it
  makes request-access possible. It is listed in `docs/STATUS.md`.
- Refused calls appear in FeltKit's activity log (bounded, best-effort; `docs/evidence/authorization/`).
  Committed changes are in both the app's `changes` history and FeltKit's append-only audit trail.
