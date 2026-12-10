# ADR 019: One product, two hosts. The AppBoundry artifact is built from the same domain modules

Status: accepted for Slice 5. Builds on ADR 006 (hosting, storage and domain are replaceable), ADR 016 (packages
are independent artifacts) and ADR 018 (cross-product promotion). What was verified before deciding is in
`docs/SLICE-5-INSPECTION.md`.

## Context
Collab Space has to be independently deployable as an AppBoundry application (`appboundry.app/1`: `module.wasm`
plus a manifest), without becoming a different product. The installed platform (FeltKit 0.6.3, AppBoundry 1.16.0)
was checked against its code, not its documentation:

- **Cross-product calls.** FeltKit's runtime refuses `ctx.capabilities`, and the artifact build refuses
  `ctx.integrations` / `app.integration`. So no single source line can call Meetings on both hosts (P1).
- **Unsupported features.** The artifact build refuses presence collections, channels, `visibility: "internal"` and
  exact component routes. The 1.16 host runs no components at all (P3, P4, P8).
- **Scanner scope.** The build's source scanner checks only files physically under `<project>/feltkit/`. It
  follows symlinks.
- **Sessions.** The AppBoundry host serves operator-issued sessions as `Authorization: Bearer` only. It has no
  cookie sessions and no built-in accounts (P5, P9).
- **Actions.** It answers actions once and refuses `Accept: text/event-stream`. FeltKit's React `useAction`
  always asks for a stream (P10).

## Decision

**1. One domain implementation, and a target-neutral `feltkit/app.ts`.** Every domain module is the same file on
both hosts:
- workspaces, canvases, objects, relationships, sharing, sessions, decisions, commitments, continuity, packages
  and the shared helpers.

Nothing is copied. `scripts/build-artifact.mjs` refuses to build if any file under `artifact/feltkit/` is not a
symlink to its `feltkit/` original, except the two host adapters listed below.

**2. Host-only features live in host-only modules.**
- **`feltkit/presence.ts` (FeltKit only).** Declares the presence collection and the cursors channel. It registers
  itself in the host-feature registry (`feltkit/_host.ts`), and `sharing.revoke` calls it only if it is
  registered.
- **The discovery component (`/.well-known/collab-space`, `/w/`, `/v1`).** Declared only when
  `COLLAB_SPACE_HOST !== "appboundry"`. The artifact build sets that variable. If it is missing, the build fails,
  because the exact route is refused; it never quietly builds a different product.

**3. One adapter boundary: the Meetings source reader.** The promotion logic is shared in `feltkit/_promotion.ts`:
- `previewOf`, `proposalOf`, `writeProposal`, `checkOf`, `recordCheck`;
- consumer records;
- refusal mapping.

Each host supplies only a `SourceReader`:

| Host | Adapter | How it reads Meetings |
|---|---|---|
| FeltKit | `feltkit/promotions.ts` | `app.integration("meetings")` and `ctx.integrations` |
| AppBoundry | `artifact/feltkit/promotions.ts` | `ctx.capabilities.invoke` (capabilities@1) |

On AppBoundry, reading and writing happen in one mutation. The public actions (`promotions:preview`, `promote`,
`checkSource`) keep the same names, arguments and results on both hosts.

**4. Collab Space reaches Meetings only through what the operator binds.**
- **Optional requirements.** The artifact declares `appport.manifest@1`, `decisions.list@1` and
  `meetings.context@1` as optional. It has no network permission, no URL and no credential.
- **What the operator holds.** The operator's bindings file names the provider and the grant. The host holds the
  credential.
- **Status.** `host:features` reports each source's state: `available`, `not_granted` or `not_configured`.
- **What a promotion records.** `readAs: { via: "capability", outboundId }`. The `outboundId` names the host's own
  ledger entry (`_appboundry_outbound`), not a principal. capabilities@1 does not report which principal Meetings
  resolved the credential to (P2), and the product does not invent one.

**5. The same UI on both hosts.** The same `src/` is built into the artifact's `assets/`. It differs only where
the host contract differs:
- **Sessions.** Under AppBoundry the client holds the operator-issued session as a bearer token. This is set at
  build time with `__COLLAB_SPACE_HOST__`, because the host has no cookie sessions.
- **Actions.** Actions are called once, without streaming (`src/useCall.ts`). This works on both hosts.
- **Unavailable features.** Missing features are shown, not hidden:
  - "Presence not available here";
  - "Meetings: not configured here" / "not granted here".

**6. Separate identities.**

| Identity | What it is |
|---|---|
| Package | `collab-space@<version>`, plus the module sha256 |
| Instance | A state directory, a bindings file and a port. The host pins `applicationId` and `incarnation` in the state record |
| Workspace | Its own rid, inside an instance; portable by `collab-space.workspace/4` export and import |

Two instances of one package share nothing.

## Consequences

- **Domain changes reach both hosts.** A change to a domain module changes both hosts at once, and FeltKit's
  scanner checks the real code for the artifact.
- **Two build commands.** `npm run build` (FeltKit) and `npm run build:artifact` (`artifact/dist-app/collab-space.app`).
- **What does not exist under AppBoundry:**
  - presence and cursors;
  - the discovery/REST edge;
  - account sign-up;
  - live rebinding (a binding change needs a restart, P7);
  - a lifecycle command (P6).

  Each is reported in the UI or in `host:features`, and none is simulated.
- **Backups.** A host backup (`admin export`) never contains sessions. After a restore the operator issues new
  sessions; users, their types and roles, all data and the outbound ledger are restored.
- **Host rules the FeltKit runtime does not enforce.** For example, `ctx.crypto.token` needs at least 16 bytes
  under AppBoundry. Only the real-host e2e (`tests/e2e/artifact.e2e.mjs`) catches these, so it is part of
  `npm run test:e2e`.
