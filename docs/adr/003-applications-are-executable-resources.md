# ADR 003: Application instances are resources, not embeds

Status: superseded by ADR 016 for new instances (a package artifact reference and a workspace instance record). Objects of this form still load, shown as unverified descriptions.

## Context
Workspaces will host running applications. If an "app" is an iframe URL, the workspace cannot reason about
what it is, what it may do, or where its state lives.

## Decision
- An application instance is an object of type `app` with structured content:
  `{ appId, appVersion, manifest, config, stateRef, capabilities[], status }`. `status` defaults to
  `placeholder`.
- `manifest` is a URL (http/https) to the application's own description, for example an AppPort manifest.
  `stateRef` names where the instance's state lives. The workspace stores the reference, not the state.
- `GET /v1/workspaces/{ref}/applications` lists them for agents.

## Consequences
- Slice 1 stores and displays instances; it does not run, authorize or embed them. Execution, capability
  grants between a workspace and an app, and sandboxing are later slices.
- The model does not assume FeltKit or AppBoundry: any app with a manifest URL fits.
