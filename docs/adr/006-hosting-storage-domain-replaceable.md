# ADR 006: Hosting, storage and domain are replaceable

Status: accepted (Slice 1)

## Context
Boundry must not own the workspace. The operator chooses where it runs, where its data lives and what domain
it answers on.

## Decision
- The application is a standard FeltKit app. `feltkit build` produces a bundle; `feltkit start` runs it with
  local state in `FELTKIT_STATE_DIR`. `feltkit deploy --target container` generates a Dockerfile and compose
  file with one volume. Neither references a Boundry service.
- Domain: `COLLAB_PUBLIC_ORIGIN` and `COLLAB_ORIGIN_ALIASES` (ADR 001).
- Storage: FeltKit's local state by default. FeltKit can also target a separate FeltDB server; this app does not
  depend on either choice.
- Moving between deployments uses export/import (`collab-space.workspace/1`) or FeltKit's whole-state
  `feltkit backup`.
- The hosting adapter boundary is the discovery component (`components/discovery.ts`): it owns origin,
  redirects and the REST mapping, and calls the application only through its public function API.

## Consequences
- Proven: a clean clone builds and passes all tests with no Boundry services and no FeltDB URL (`docs/EVIDENCE.md`);
  the container image keeps state across restart and replacement (`scripts/container-smoke.sh`).
- **AppBoundry is not a supported target yet.** `feltkit build` reports the app as not portable to
  `--target appboundry` because AppBoundry routes components by prefix only, and this app needs the exact
  route `/.well-known/collab-space`. That limitation is AppBoundry's, and it does not affect any other target.
