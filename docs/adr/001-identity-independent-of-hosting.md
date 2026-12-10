# ADR 001: Workspace identity is independent of hosting

Status: accepted (Slice 1)

## Context
A workspace must survive a move to another host, domain or operator. If its identity is its URL, every move
breaks every reference, and the product's host or domain owner, Boundry included, owns the workspace.

## Decision
- Every resource has a **rid** minted by the application: `ws_`, `cv_`, `ob_` or `rl_` followed by 22 URL-safe
  characters from `ctx.crypto.token(16)`. The rid is the identity. `urn:collab-space:<kind>:<rid>` names it with
  no origin in it.
- URLs are **addresses derived from identity**: `{origin}/w/{ref}`, where `{ref}` is the rid, the current slug, or
  a former slug. A changed slug keeps its old one as an alias (`slug_aliases`) and `/w/<old>` answers 308.
- Export (`collab-space.workspace/1`) carries the rids. Import keeps them and records `importedFrom`
  (origin, workspace rid, time) as provenance.
- The origin comes from deployment configuration (`COLLAB_PUBLIC_ORIGIN`), never from the data.
  `COLLAB_ORIGIN_ALIASES` lists former origins; requests to them answer 308 to the same path on the new origin.

## Consequences
- A domain change is configuration, not a migration. `tests/e2e/http.e2e.mjs` "a domain change keeps every
  identity" proves the urn and rid stay the same and the old origin redirects.
- A second deployment that imports a workspace serves it under the same urns
  (`docs/evidence/http/export-sample.json`).
- Two deployments can hold the same rid after an import. Slice 1 has no global registry to resolve which one is
  authoritative; signed relocation records are deferred (see `docs/STATUS.md`).
