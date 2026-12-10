# ADR 018: Cross-product promotion is a reference plus a proposal; applications participate as principals

Status: accepted for Slice 4. Builds on ADR 013 (decisions are records), ADR 014 (evidence references keep
provenance), ADR 016 (packages are independent artifacts) and ADR 007 (grants in app state).

## Context
Work produced in one product (application A) has to become a shared outcome in a Collab Space workspace and then
be used by another product (application B). Each product keeps its own state, identity, authorization and
deployment. What was inspected before deciding is in `docs/SLICE-4-INSPECTION.md`. The constraints that shaped
this decision:

- AppPort has no instance-level reference to another application's record. Its own experiment concludes "do not
  build a shared reference primitive yet".
- AppPort events are at-most-once, and AppBoundry never delivers webhooks, so there is no durable push.
- There is no application principal type (AuthBoundry: human, agent, service). AppPort's request envelope does not
  name the calling application, and on-behalf-of works only with local authority.
- An AppBoundry artifact has no network: it reaches other applications only through `capabilities@1`. FeltKit's
  own runtime refuses `ctx.capabilities` and uses integrations instead.
- FeltKit production refuses an integration endpoint that is not HTTPS or that is a loopback address.

## Decision

**1. A promoted outcome is Collab Space's own decision, carrying a reference.** `promotion.promote` reads the source
itself, server-side, through the source's published AppPort capabilities and as Collab Space's own principal there.
It never takes the caller's word for what the source says. It writes a decision with `status: proposed` and an
`origin` holding a `collab-space.resource-ref/1` reference (format in `docs/CROSS-PRODUCT.md`):
- source application id and version, from the source's manifest;
- resource type, id and container;
- the capability used;
- the observed revision (a digest, since Meetings has no native revision);
- the original owner and the source's creation time;
- whose authority decides access, and the principal Collab Space read as, with the source's own authorization
  decision id;
- the evidence the person chose: pointers into the source, never copies.

The reference is not a copy and is never authoritative for the source record. Its identity is
`(application id, resource type, resource id)`. A workspace holds at most one promotion of a given source resource,
so promoting it again returns the existing decision.

**2. It always enters as a proposal.** Whatever the source says ("decided" in Meetings), the decision is proposed
here. It is accepted, rejected or superseded only through the existing Slice 3 lifecycle: base revision,
`stale_revision`, and history with actor and time. Those three acts now require a person (`person_required`).
Agents and application principals may propose, record consumption and read; they may not decide.

**3. Applications participate as ordinary principals with ordinary grants.** B reaches Collab Space with a Collab
Space agent session issued for `app:checklist` and a viewer grant on one workspace. There is no
application-specific permission system. Discovery (`appport.manifest@1`, `capabilities.list`) grants nothing, a
reference grants nothing, and accepting a decision grants no access to its evidence, which stays in the source
under the source's authorization.

**4. Consumption is recorded by the consumer and checked against the decision.** `decision.consumer.record@1` stores
one record per (decision, principal, resource type, resource id):
- the principal, from the session (authoritative);
- the application and resource, as the consumer stated them (recorded as its claim);
- the revision and status the consumer read, and its processing state.

`decision.consumers` reports a record as `stale` when the decision's revision or status has moved since. Recording
needs read access and changes nothing about the decision.

**5. Change propagation is pull, recorded durably.** There is no event bus and no in-memory source of truth:
- `promotion.checksource` re-reads the source and records `current`, `changed`, `retired`, `inaccessible` or
  `unavailable` on the decision's origin, with a history entry. It never changes the decision itself.
- B re-reads with its own `checkBasis`.

Each side keeps its last reading and marks it, so "the source did not answer" is never shown as "the source
refused", and neither is shown as current.

**6. Each runtime's own outbound mechanism.**
- Collab Space (FeltKit runtime) calls Meetings through `app.integration("meetings")`. The credential is in FeltKit
  custody, and every call is recorded in `_feltkit_integration_calls`.
- B (an artifact) calls Collab Space through `capabilities@1`. The operator binds each `requires` entry to Collab
  Space's `/appport` with a credential and a grant id, and every call is recorded in `_appboundry_outbound` with its
  `initiator`.

No sidecar, no shared library and no new protocol were added.

**7. Packages stay referenced, never run by Collab Space.** The checklist package (1.1.0) declares its two
requirements in its own manifest, which names no Collab Space type. Collab Space never invokes a package; a package
reference is not evidence that the package is running.

## Consequences
- **Export.** The export format is `collab-space.workspace/4`. It carries origins and consumer records, and never
  any source record. Formats 1–3 still import.
- **Audit across three ledgers.** An action is traced through three products, each holding its own part:
  - Meetings authorization decisions (`readAs.decisionId`);
  - Collab Space history (actor, op, revision);
  - B's `_appboundry_outbound` (initiator, grant id).

  There is no single cross-product ledger.
- **Delegation is not carried.** A person's delegation to an application is not carried across deployments. Where
  a call lands, the actor is the application principal, and the person who started it is visible only in the
  ledger of the application that started it. This is designed, not implemented (no hosted on-behalf-of exists).
- **Meetings' limits.** Meetings conflates "gone" with "not yours" (NOT_FOUND for both), so `inaccessible` covers
  both. `retired` is reported only when the meeting is readable and the decision is no longer listed, which the
  real Meetings never does today (it has no way to remove a decision). Retirement is therefore covered by unit
  tests only.
- **Check volume.** Every source check is a history entry. Checks are manual (a person or a test); nothing
  schedules them.
