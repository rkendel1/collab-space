# Cross-product work: promotion and application participation (Slice 4)

How an outcome made in one product becomes a shared decision in a Collab Space workspace and is then used by
another product, with every product keeping its own state, identity and authority. The decision behind this is
ADR 018, and the inspection that preceded it is `SLICE-4-INSPECTION.md`. The evidence is in `EVIDENCE.md` (Slice 4)
and `evidence/crossproduct/`.

```
Application A: Meetings        own process and state; FeltKit runtime
   ▲  decisions.list@1, meetings.context@1 (AppPort, POST /appport)
   │  as Meetings principal "collab-space": registered by a Meetings admin, invited to the meeting
Collab Space                   own process and state; FeltKit runtime, production
   ▲  decision.get@1, decision.consumer.record@1 (AppPort, POST /appport)
   │  as Collab Space principal "app:checklist": agent session, viewer grant on one workspace
Application B: checklist 1.1.0 appboundry.app/1 artifact on AppBoundry 1.16.0; own state; no network
```

## 1. The resource reference: `collab-space.resource-ref/1`
Defined in `shared/crossproduct.ts` (`ResourceRef`, built by `meetingsReference`) and validated by the `resourceRef`
schema in `feltkit/_contracts.ts`.

| Field | Meaning | Source of truth |
|---|---|---|
| `format` | `collab-space.resource-ref/1` | — |
| `application.{id,version}` | The owning application | The source's own `appport.manifest@1`, read by Collab Space |
| `resource.{type,id,within}` | Which record: `meetings.decision`, the Meetings decision id, the meeting code | The source's record |
| `capability.{name,version}` | How it was read | The capability actually invoked |
| `revision.native` | The source's revision number | `null`: Meetings has none, and none is invented |
| `revision.observed` | `sha256:` of the canonical record as read (id, text, status, source, maker, decider, time, supersededBy) | Computed by Collab Space |
| `owner.{id,name,kind}` | Who made it in the source (person or agent) | The source's record |
| `sourceCreatedAt` | When it was made there | The source's record |
| `access.{decidedBy,readAs,requirement}` | Whose authority decides access (`meetings`), the principal Collab Space read as, and in words what the source requires | — |

The decision's `origin` wraps the reference with:
- `sourceStatus`: the source's status when promoted;
- `sourceLine`: where the outcome came from in the meeting, when the source gives it;
- `evidence[]`: `{kind, id, sha256?, by?, at?}` pointers into the source;
- `promotedBy` and `promotedAt`;
- `readAs.{principalId, decisionId}`: Meetings' own authorization decision for the read;
- `lastCheck`: the latest source check.

Three identities stay apart, and none is a second identity for the others:

| Identity | Example |
|---|---|
| Application | `meetings@0.1.0`, `collab-space`, `checklist@1.1.0` |
| Resource in its owner | Meetings decision `mxh2…`, checklist item `mxh2…` |
| Workspace record that refers to it | `urn:collab-space:decision:dc_…` in `ws_…` |

A reference's identity is `(application.id, resource.type, resource.id)`. The same Meetings decision promoted into
two workspaces gives two decisions with the same reference identity, and each is governed by its own workspace.

## 2. Promotion lifecycle

| Step | Capability | Who | What happens |
|---|---|---|---|
| Preview | `promotion.preview` (action) | Someone with write access to the workspace | Collab Space reads the manifest and `meetings.context@1` from Meetings, and returns the decisions and the evidence on offer, marking any already promoted |
| Promote | `promotion.promote` (action) | Write access | Re-reads the source. Refuses a decision the source does not list (`NOT_FOUND`, `source_not_listed`) and evidence the source does not hold (`evidence_not_in_source`). Writes a **proposed** decision with its origin and history `decision.promoted`. Idempotent per workspace and source resource. |
| Decide | `decision.accept` / `reject` / `supersede` | **A person** with write access | The Slice 3 lifecycle: base revision; a stale one is refused (`stale_revision`). Agents and applications get `FORBIDDEN`, `person_required`. |
| Check source | `promotion.checksource` (action) | Read access | Re-reads the source and records `lastCheck` and history `decision.source.checked`. The decision is not changed. |
| Consume | `decision.get`, `decision.consumer.record` | Any principal with read access | See section 3 |

Standings are pure functions in `shared/crossproduct.ts`, so they are tested without a network.

**Source standings** (`lastCheck.standing`):

| Standing | Meaning |
|---|---|
| `current` | Same observed digest as when promoted |
| `changed` | The source answered, and the record differs |
| `retired` | The source answered and no longer lists it |
| `inaccessible` | The source refused: NOT_FOUND, FORBIDDEN, UNAUTHORIZED or UNAUTHENTICATED |
| `unavailable` | No answer, a 5xx, or an unknown outcome |

**Decision standings** (`standing` on every decision):

| Status | Standing |
|---|---|
| proposed | proposed |
| accepted | current |
| superseded | historical |
| rejected | rejected |

## 3. Application participation

| An application can | How |
|---|---|
| Publish a reference to its outcome | Its own AppPort capability; Meetings needed no change |
| Have it submitted as a proposal | A person (or an agent with write access) promotes it; it always arrives as `proposed` |
| Attach evidence | Pointers chosen from what the source itself lists |
| Learn of updates | By re-reading: `decision.get` (revision, status, standing) or `promotion.checksource`. There is no push. |
| Consume an accepted outcome | `decision.get@1`, then reference it from its own resource |
| Report its processing status | `decision.consumer.record@1` with `processing` |

| An application cannot | Enforced by |
|---|---|
| Accept, reject or supersede | `person_required` in `feltkit/decisions.ts`; tested over AppPort |
| Impersonate a person | Its session is an agent principal; the recorded actor is that principal |
| Change the decision | `decision.update` needs write access; B holds viewer (`FORBIDDEN`, tested) |
| Read beyond its grant | Grants per workspace; another workspace gives `FORBIDDEN` (tested) |
| Keep access after revocation | A revoked grant makes `decision.get` `FORBIDDEN` on the next call (tested); B marks its reading `inaccessible` |

**Audit.** Each part of an action is recorded by the product it happened in:

| Fact | Where it is recorded |
|---|---|
| Person who acted in Collab Space | Collab Space history `actor` (`user:…`) |
| Application principal | Collab Space history `actor` (`agent:app:checklist`), and the consumer record's `principal` |
| Person who started an application's call | B's `_appboundry_outbound.initiator` (`ada`) |
| Originating application | `origin.reference.application`, from the source's manifest |
| Workspace | The decision's `workspaceRid`, and the consumer record's `workspaceRid` |
| Capability used | `origin.reference.capability`, and `_appboundry_outbound.capability` |
| Resulting resource | The consumer record's `resource`, as B stated it |
| Grant | `_appboundry_outbound.grantId` |
| Source's authorization decision | `origin.readAs.decisionId` |

## 4. Authority and ownership boundaries
- **A keeps its resource.** Collab Space never writes to Meetings. In the test, both Collab Space's principal and
  B's principal are refused `decisions.confirm` by Meetings itself, and the Meetings record is byte-for-byte the
  same after Collab Space accepts.
- **B keeps its resource.** The checklist item lives in AppBoundry state. Collab Space holds only B's statement that
  it exists.
- **Discovery is not authorization.** A manifest lists capabilities; every call is authorized when made.
- **A reference is not a grant.** Holding or exporting a reference opens nothing in the source.
- **Accepting a decision grants no access to its evidence.** The evidence stays in Meetings under Meetings'
  authorization. B, which is not registered in Meetings, gets `FORBIDDEN` reading the meeting (tested).
- **Unauthenticated callers are refused** (REST 401, tested). Cross-workspace isolation is tested for people and for
  B's principal.

## 5. AppPort examples (as sent in the test)
Collab Space → Meetings (by the integration, with the Collab Space credential held by FeltKit):
```json
{ "protocol": "appport/1", "type": "request", "requestId": "cs-…",
  "capability": { "name": "decisions.list", "version": 1 }, "input": { "code": "pxn-yqxb-qsj" } }
```
B → Collab Space (by the AppBoundry host, with the bound credential; the guest never sees it):
```json
{ "protocol": "appport/1", "type": "request", "requestId": "…",
  "capability": { "name": "decision.consumer.record", "version": 1 },
  "input": { "rid": "dc_…", "application": { "id": "checklist", "version": "1.1.0" },
             "resource": { "type": "checklist.item", "id": "mxh2…", "label": "Email the design partners" },
             "observedRevision": 2, "processing": "open" } }
```
The operator's binding for B (`appboundry run … --capabilities bindings.json`):
```json
{ "bindings": [ { "capability": "decision.get", "version": 1,
    "provider": { "applicationId": "collab-space", "url": "https://collab.example/appport" },
    "credentialEnv": "CS_CHECKLIST_TOKEN", "grant": { "id": "grant:checklist→collab-space:decisions" } } ] }
```

## 6. Walkthrough: A → Collab Space → B (`tests/e2e/crossproduct.e2e.mjs`)
Values are from the recorded run (`evidence/crossproduct/journal.json`).

**Set-up**
1. **A creates work.**
   - Meetings runs on its own state.
   - Collab Space's principal is refused (`FORBIDDEN`, "not one of this organization's active agents") until a
     Meetings admin registers it.
   - A notetaker agent proposes "Ship the beta to design partners on Friday"; Ada records "Freeze the public API on
     Thursday" as decided.
   - Ada adds an action item with a pull-request evidence link.

**Promotion and acceptance**

2. **A publishes; Collab Space discovers and records a proposal.**
   - `promotion.preview` reads the meeting, then `promotion.promote` writes a proposed decision.
   - Its origin carries `meetings@0.1.0` and the decision id, `readAs: collab-space` with Meetings' authorization
     decision id, and the pull-request evidence.
   - The Meetings "decided" outcome also arrives as `proposed`.
   - Promoting again returns the same decision.
   - A forged decision id is refused, a viewer cannot promote, and an unknown meeting is `inaccessible`.
3. **Isolation.** The same Meetings decision promoted into another workspace is a separate decision. Its owner and
   B's principal cannot read across.
4. **No authority, no acceptance.** These are refused:
   - a viewer (`FORBIDDEN`);
   - an agent with write access (`person_required`);
   - B's principal over AppPort (`FORBIDDEN`);
   - an unauthenticated read (401).
5. **A person accepts.** Two simultaneous accepts give one winner (revision 2) and one `stale_revision`. A later
   reject at base revision 1 is refused as stale.

**Consumption by B**

6. **Rejection is distinct.** The other proposal is rejected. B reads it as `rejected`, refuses to rest an item on
   it, and Meetings still says "decided".
7. **B consumes.**
   - On AppBoundry, B refuses to rest an item on a proposal.
   - It creates "Email the design partners" with a basis of revision 2, accepted, current.
   - Collab Space records the consumer: `app:checklist`, `checklist@1.1.0`, `checklist.item`, revision 2.
8. **Ownership is unchanged.** These are all refused:
   - B reading Meetings;
   - B confirming in Meetings;
   - Collab Space confirming in Meetings;
   - B updating the decision.

**Change propagation**

9. **The source changes.** Ada confirms the decision in Meetings. `checksource` gives `changed`, and the Collab Space
   decision stays accepted at revision 2.
10. **Restart of all three.** The decision, origin, item and consumer record survive, and B's `checkBasis` is still
    current.
11. **Unavailable and refused.**
    - Meetings stopped gives `unavailable` (UND_ERR_SOCKET); restarted, it is back to `changed`.
    - Collab Space's principal disabled in Meetings gives `inaccessible` (FORBIDDEN); re-enabled, readable again.
    - The decision never changed.
12. **Supersession, then revocation.**
    - The decision is superseded: B's consumer record turns stale, and B's re-read gives `historical` (revision 3,
      superseded). Its item is unchanged.
    - B's grant is revoked: B's re-read is refused, and it keeps its last reading marked `inaccessible`.

**History and the browser**

13. **History.**
    - A viewer reads the superseded decision and its trail: promoted, accepted, consumer recorded by
      `agent:app:checklist`, source checked, superseded.
    - Export `/4` carries the origin and the consumer record.
    - B's own ledger (30 calls) shows initiator `ada`, provider `collab-space`, and the grant id.
14. **Browser.** In the same running system:
    - the owner promotes a third Meetings decision through the dialog with evidence;
    - re-reads Meetings ("Source unchanged");
    - sees the superseded decision with its consumer.

    The stack-ui gate passes over those screens.

## 7. What is implemented, contract only, and blocked

| | Status |
|---|---|
| Reference contract, promotion, person-only decisions, source checks, consumer records, export/import `/4` | Implemented, tested end to end with real applications |
| UI: promote dialog, origin panel (dashed: a reference, not an owned record), source re-read, consumers | Implemented, browser-tested in the cross-product e2e |
| `retired` source standing | Implemented; unit-tested only (the real Meetings cannot remove a decision) |
| Collab Space promoting from other products than Meetings | Contract only: `SOURCES` holds one entry; another source needs its own reader |
| Delegated (on-behalf-of) application access across deployments | Blocked: hosted AuthBoundry refuses on-behalf-of. The person is in B's ledger, not in Collab Space's. |
| Push notifications of change | Blocked: AppPort events are at-most-once; AppBoundry does not deliver webhooks. Pull only. |
| Application principal type | Blocked: AuthBoundry has none; applications are agent principals |
| Upgrading an existing checklist 1.0.0 instance to 1.1.0 | Not done; Slice 3 instances stay 1.0.0 |
| Scheduled source checks | Not done; checks are explicit calls |

## 8. Runtime notes and limitations
- **TLS for the integration.** FeltKit production refuses an integration URL that is not HTTPS or is a loopback
  address. `MEETINGS_URL` must be Meetings' real HTTPS endpoint. The e2e puts a TLS front with a CA made for the run
  on the machine's non-loopback address; the front is transport only.
- **Truncated messages.** FeltKit keeps only the first 200 characters of a refused response, so a source's error
  message may be cut. Collab Space marks it with "…"; the code is never cut.
- **Retired vs inaccessible.** Meetings answers NOT_FOUND both for "gone" and for "not yours", so `inaccessible`
  covers both.
- **Check volume.** Every source check is a history entry.

## 9. The same promotion when Collab Space runs as an AppBoundry artifact (Slice 5, ADR 019)

The reference format, the proposal lifecycle, person-only decisions, source checks and consumer records are the
same code (`feltkit/_promotion.ts`). Only how Meetings is read differs:

| | FeltKit host | AppBoundry host |
|---|---|---|
| Declared as | `app.integration("meetings")` (endpoint and credential in FeltKit custody) | three **optional** requirements: `appport.manifest@1`, `decisions.list@1`, `meetings.context@1` |
| Who decides where Meetings is | the deployment's integration configuration | the operator's bindings file (`--capabilities`); the artifact has no network and no URL |
| Credential | FeltKit integration credential | `credentialEnv` in the binding, held by the host |
| Recorded per call | `_feltkit_integration_calls` | `_appboundry_outbound` (before sending; grant id, initiator, state) |
| `origin.readAs` | principal and authorization decision reported by Meetings | `{principalId: "unreported", via: "capability", outboundId}` (P2) |
| Not configured | — | preview/promote refused `source_not_configured` (`NOT_CONFIGURED`); UI "Meetings: not configured here" |
| Bound but not granted | — | `host:features` → `not_granted`; never invoked |

Meetings still authorizes Collab Space's own principal on every read (registered by a Meetings administrator,
invited to the meetings it may read): a meeting it is not in answers `NOT_FOUND`, and disabling the agent in
Meetings makes the next check `inaccessible`, distinct from Meetings being down (`unavailable`). Verified in
`tests/e2e/artifact.e2e.mjs` against a real Meetings.

## 10. One contract on both runtimes, with the provider's provenance (Slice 6, ADR 020)

Since Slice 6 the FeltKit build and the AppBoundry artifact read Meetings the same way: through `ctx.capabilities`
(capabilities@1) and the operator's bindings document. The `MEETINGS_URL` integration is gone; see
docs/MIGRATION-SLICE-6.md.

**What a proposal records about the read.** `origin.readAs` comes from Meetings' answer, written by the runtime:
`via: "capability"`, `outboundId` (the runtime's ledger entry), `provider: { applicationId, requestId }`, and
`provenance`:

| `provenance` | Meaning | Shown as |
|---|---|---|
| `provider-reported` | Meetings' receipt, as received: `principalId`, `principalType`, `decisionId`, `authorizer`, `grantRef`, `decidedAt` | "collab-space", authorized by … (decision …) |
| `not-reported` | Meetings answered without a receipt | Unknown: the source reported no principal for the read |
| `receipt-unreadable` | The runtime's AppPort client cannot read receipts (`@appport/client` 1.2) | Unknown: this runtime could not read the source's receipt |
| (absent) | Recorded before Slice 6 | Legacy record, without provenance |

Nothing is inferred. `reference.access.readAs` is written only when Meetings named a principal, and legacy records are
never upgraded. A receipt covers that one read: the next read asks Meetings again.

**Receipt example** (from `docs/evidence/interop/journal.json`, FeltKit runtime):

```json
"readAs": { "provenance": "provider-reported", "decisionId": "dec_trace_01M9G4H74TRQ4V7NYHXXTR4JAM",
  "authorizer": "combined(feltkit-policy+observe,agent-changed,delegated-authority)", "principalId": "collab-space",
  "via": "capability", "provider": { "applicationId": "meetings", "requestId": "req_01M9G4H74QKGPGMN67QDEER419" },
  "outboundId": "out.af588ae82811a54f88e95f3041cecf1ac805153462f1fd5dfb2db438dbc202ca" }
```

Meetings (FeltKit 0.5.3) reports no `principalType`, `grantRef` or `decidedAt`, so none is recorded.

**Every outcome stays distinguishable** (`tests/e2e/interop.e2e.mjs`, identical on both runtimes):

| Situation | `details.reason` | `details.code` | standing |
|---|---|---|---|
| no binding | `source_not_configured` | `NOT_CONFIGURED` | unavailable |
| a binding to another application | `source_refused` | `PROVIDER_MISMATCH` | unavailable |
| a version Meetings does not publish | `source_not_configured` | `NOT_CONFIGURED` | unavailable |
| a provider answer that is not AppPort | `source_refused` | `MALFORMED_RESPONSE` | unavailable |
| a foreign AppPort protocol version | `source_refused` | `UNSUPPORTED_VERSION` | unavailable |
| Meetings down | `source_refused` | `UNAVAILABLE` | unavailable |
| Meetings disabled Collab Space's agent | `source_refused` | `FORBIDDEN` | inaccessible |
| the credential revoked in Meetings | `source_refused` | `UNAUTHORIZED` | inaccessible |
| a meeting Collab Space is not invited to | `source_refused` | `NOT_FOUND` | inaccessible |

**Audit.** The runtime's outbound ledger (`_feltkit_outbound` / `_appboundry_outbound`) holds one entry per read:

| Question | Field |
|---|---|
| calling app | `consumer` |
| initiating principal | `initiator` |
| provider | `provider` |
| capability | `capability` |
| grant | `grantId` |
| provider principal and decision | `attempts[].receipt` |
| result | `state` |
| time | `attempts[].startedAt` / `endedAt` |
| correlation | `attempts[].providerRequestId` |

It never holds the credential. Collab Space keeps no second audit record: the proposal's `readAs.outboundId` names
the ledger entry.
