# Slice 4, step 0: what exists before cross-product work

Inspected on 2026-12-10, before any Slice 4 code was written. Collab Space was at `7930e07`
(branch `claude/slice-3-continuity`, clean working tree). Every claim below names where it was read or how it was run.

| Repository | Commit | How it was used |
|---|---|---|
| `rkendel1/meetings` | `b24ec4a` | Read; ran locally with `feltkit dev` (FeltKit 0.5.3) |
| `rkendel1/multiplayer` | `12b6fb5` | Read |
| `rkendel1/appport` | `c34f85c` | Read (protocol 1.8.0, client 1.2.0, server 1.5.1, authorization 1.4.0) |
| `rkendel1/authboundry` | `579216d` | Read (`@authboundry/core` 1.20.0) |
| `rkendel1/appboundry` | `a27e6ed` | Read; the published runtime `@appport/appboundry` 1.16.0 was run in Slice 3 |
| `rkendel1/feltkit` | `0278cb1` | Read (release 0.6.3, the version Collab Space uses) |

## 1. Which application is A, and which is B

**Meetings is application A.** It is a real, independently deployed FeltKit app with an outcome model. Its decisions
are `proposed`, `decided` or `superseded` (`feltkit/_records.ts`, `decisions` collection). Only a person decides
(`decisions.confirm` refuses agents). It publishes them over its own AppPort as `decisions.list@1` and
`meetings.context@1`, which together give:

- the decision;
- the timeline line it came from (`origin`);
- action items with linked evidence;
- observations (screen captures by SHA-256).

It already authorizes outside agents in two steps. An administrator registers the agent (`orgagents.register`), and the
host invites it to a meeting. This was verified against a running Meetings:

- **Before registration:** Collab Space's agent session got `FORBIDDEN` "This agent is not one of this organization's
  active agents".
- **After registration and invitation:** `meetings.context@1` answered `ok: true`. The response carried Meetings' own
  `authorizationDecision` with `principalId: "collab-space"`.

**Multiplayer is not used.** Its outcome records (foundry tasks with review decisions, checks and SHA-256 artifacts) are
real. However, it cannot be built as an AppBoundry artifact: `app.agent` is refused (its `docs/ARCHITECTURE.md:49`). It
also needs its fleet component and unkernel machines to run. Using it would mean more infrastructure for a weaker proof.

**Application B is the `checklist` package from Slice 3, extended to consume decisions.** It is the only application
here that is already a verified, independently built `appboundry.app/1` artifact, and it runs on the real AppBoundry
1.16.0 runtime. Being an artifact is what lets B reach Collab Space through AppBoundry's own `capabilities@1` path (see
section 3) and not through a FeltKit-only feature.

## 2. Reuse / build / gap

| Need | Decision | Where it comes from |
|---|---|---|
| A's outcome and evidence | **Reuse, unchanged** | Meetings `decisions.list@1` and `meetings.context@1`. Meetings needs no Slice 4 code. |
| A authorizes who may read its outcomes | **Reuse** | Meetings `orgagents.register` and meeting invitations, checked by Meetings on every call |
| Collab Space calling A | **Reuse** | `app.integration(..., path "/appport")` with an AppPort `request` envelope. This is the pattern Meetings itself uses to call its Eve application (`feltkit/app.ts`, `eveApp`). The credential is in FeltKit custody (`FELTKIT_CREDENTIAL_<ID>`), and each call is written to `_feltkit_integration_calls` before it is sent. |
| B calling Collab Space | **Reuse** | AppBoundry `capabilities@1`. The artifact declares `requires`, and the operator binds each requirement to a provider URL, a credential and a grant. `ctx.capabilities.invoke` writes the attempt to the host's `_appboundry_outbound` ledger before sending (`appboundry-host/src/capabilities.ts`). |
| Discovery | **Reuse** | `appport.manifest@1`, which gives the application id and version and each capability's versions and schemas. AppPort states that discovery grants nothing (`spec/appport-1.0.md` §16.1), and `ctx.capabilities.list` separates `offered` from `granted`. |
| Decision lifecycle and acceptance | **Reuse, one rule added** | Slice 3 `decision.accept`, `reject` and `supersede`: base revision, `stale_revision`, history. The added rule: only a person may accept, reject or supersede. |
| Workspace authority | **Reuse** | Slice 1–2 grants (`feltkit/_access.ts`). Applications get ordinary grants; there is no application-specific permission system. |
| Revocation | **Reuse** | Collab Space grant revocation, Meetings `orgagents.setStatus` and uninvite, and AppBoundry `admin sessions revoke`. Each is checked on the next call. |
| Package and instance identity | **Reuse** | Slice 3 `packageInstances`: digest, instance, configuration and binding |
| History and provenance | **Reuse** | Slice 3 `record()` history and evidence references |
| Cross-product resource reference | **Build (contract)** | AppPort has no instance-level reference to another application's record (`experiments/stable-references` concludes "do not build a shared reference primitive yet"). The closest types, `ResourceDeclaration` and `AuthorizationResource`, describe kinds of resource, not instances. Collab Space defines `collab-space.resource-ref/1` out of AppPort's own fields: `application.{id,version}` from the manifest, `capability.{name,version}`, and AppPort error codes. |
| Promotion (import) | **Build** | Collab Space reads the source itself, as its own principal there. It never trusts a caller's description of a source. |
| Consumer record | **Build** | B tells Collab Space which of its own resources references a decision and which revision it saw. This is what lets Collab Space show which applications consume a decision. |
| Source and consumer checks | **Build** | Durable records of each check's outcome; no notification channel (see gaps) |

## 3. Platform limits that shape the design (measured or read, not assumed)

| Limit | Evidence | Consequence |
|---|---|---|
| An AppBoundry artifact has no network: no `ctx.integrations` and no `app.integration` | `feltkit build --target appboundry` in Meetings refused with "integrations call external HTTP APIs, and an artifact has no network access"; AppBoundry gap A1/A5 | An artifact reaches another application only through `capabilities@1` |
| `ctx.capabilities` is refused on FeltKit's own runtime | FeltKit `docs/APPBOUNDRY.md:174` ("there it has no provider yet") | The two runtimes have different outbound mechanisms. Collab Space (FeltKit runtime) uses an integration; B (artifact) uses `capabilities@1`. No single app code path works on both. |
| Meetings cannot be an AppBoundry artifact | The same build also refused `app.agent` (its scribe), `visibility: "internal"` and the `auth.authenticate` hook | A runs on FeltKit's runtime. It is still independently deployed: its own process, state, identity and version. |
| Collab Space cannot be an AppBoundry artifact | `app.presence` and `app.channel` (Slice 2) are refused by the build (FeltKit `docs/APPBOUNDRY.md`, "What the build refuses") | Collab Space runs on FeltKit's runtime, as it has since Slice 2 (container deployment) |
| AppPort has no durable cross-app notification | `spec/appport-1.0.md` §11.1: events are at-most-once and "MUST NOT" be described as durable. AppBoundry records webhooks but never delivers them (gap A4). | No push. Every consumer checks the decision's revision and status, and each check is a durable record. |
| No application principal type, and no originating-application field on the wire | AuthBoundry `PrincipalKind {Human, Agent, Service}`; FeltKit `Principal.type` is `user`, `agent` or `service`; AppPort's request envelope does not identify the calling application | An application appears to another application as an agent principal that the other application registered. The originating application's id and version come from the source's own manifest, read by Collab Space. A consumer's application id is a claim, recorded as such. |
| On-behalf-of is local-authority only | FeltKit `docs/LOCAL-AUTHORITY.md:147` ("with a hosted AuthBoundry … every on-behalf-of call is refused"); AppBoundry forwards an actor only inside `connections@1` deliveries | A person's delegation to an application is not carried across these three deployments. The audit records the person who acted where the call started (B's own ledger keeps `initiator`) and the application principal where it landed. This is designed, not implemented. |
| `ctx.grants` | Refused in artifacts (FeltKit `docs/APPBOUNDRY.md:327`). Collab Space keeps its own grants in app state (ADR 007). | Unchanged: Collab Space grants stay portable |
| Meetings does not separate "gone" from "not yours" | `meetingFor`: "Unknown and forbidden look the same: a code is the secret" | Collab Space reports `inaccessible` for both. It reports `retired` only when the meeting is readable and the decision is no longer listed. |
| Meetings decisions have no revision number | `decisions` collection fields | The reference records `revision.native: null` and an observed digest (SHA-256 of the canonical record as read). A change in the source is detected by the digest changing. |

## 4. What runs where in the proof

```
Meetings (FeltKit 0.5.3 runtime, its own state)
    ▲  decisions.list@1, meetings.context@1 over POST /appport
    │  as Meetings principal "collab-space" (registered by a Meetings admin, invited by the host)
Collab Space (FeltKit 0.6.3 runtime, its own state)
    ▲  decision.get@1, decision.consumer.record@1 over POST /appport
    │  as Collab Space principal "app:checklist" (an agent session with a viewer grant on the workspace)
checklist (appboundry.app/1 artifact on AppBoundry 1.16.0, its own state)
```

No process shares a database, a type definition or a test adapter with another. Each reads the other only through the
other's published AppPort capability, with a credential the other issued.
