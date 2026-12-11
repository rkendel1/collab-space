# Boundry Workplace — Part 0: repository and product reality audit

Status: **inspection only. Nothing in this document is implemented by the Workplace.** It records what the five
products and the shared platform actually do today, verified in code, and proposes the first slice.

Date: 2026-12-11. Method: every repository below was cloned at the head listed in §1 and read. Claims cite
`repo:path:line`. "Implemented" means code exists **and** a test in the repository exercises it; no product test
suite was run for this inspection, so test-backed claims rest on the test's existence, not on a run here. Where a
claim depends on runtime behaviour that was not read (installed package defaults, production proxies), it is
marked **Unverified**.

Classification used throughout:

| Class | Meaning |
|---|---|
| Implemented | Exists and is exercised by a test in the repository |
| Partial | Exists but has material gaps |
| Designed | Described in docs, not implemented |
| Missing | No implementation found |
| Blocked | Depends on an absent upstream contract |
| Unverified | Implementation exists but behaviour is not proven |

---

## 1. Repository and branch inventory (remote heads, 2026-12-11)

| Product / role | Repository | Default branch | Head | Package | Notes |
|---|---|---|---|---|---|
| Collab Space | `rkendel1/collab-space` | `claude/quirky-lamport-2ctzu2` | `da70d88` | `collab-space` | Slice 10 merged (PR #11) |
| Meetings | `rkendel1/meetings` | `claude/gallant-cannon-k8j6e9` | `b24ec4a` | `meetings` 0.1.0 | |
| Workspace | `rkendel1/multiplayer` | `main` | `12b6fb5` | `multiplayer` 0.1.0 | **The Workspace product** (see below) |
| (stale copy) | `rkendel1/workspace` | `claude/happy-allen-vldje7` | `bdf0898` | — | Contains an older checked-in copy of Multiplayer plus FeltKit audit docs |
| Org EVE | `rkendel1/org-agent` | `main` | `c54b848` | `org-eve` 0.1.0 | |
| Personal OS | `rkendel1/personalOS` | `main` | `5aae3b4` | `personalos` 0.1.0 ("Anywhere Aide") | |
| Framework | `rkendel1/feltkit` | `main` | `27290bd` | `@feltdb/feltkit` | Slice 9/10 branch **not merged** |
| Protocol | `rkendel1/appport` | `main` | `bd0f6ed` | `@appport/*` | |
| Services | `rkendel1/appport-services` | `main` | `c967d27` | `@appport/services` 0.24.0 | |
| Host | `rkendel1/appboundry` | `main` | `a77d805` | `appboundry` | Slice 9/10 branch **not merged** |
| Authority | `rkendel1/authboundry` | `main` | `17aca87` | `@authboundry/*` | Slice 10 merged |
| Data | `rkendel1/flow_db` | `main` | `0e9fa0c` | `@feltdb/core` | |
| Design system | `rkendel1/stack-ui` | `main` | `04837d3` | `@stack-ui/*` 0.12.0 | |

**Which repository is Workspace.** `rkendel1/multiplayer` ("real-time workspace for people and AI agents") is the
product. `rkendel1/workspace/multiplayer/` is a plain-file copy, not a submodule (no `.gitmodules`; blobs at mode
100644): same package name and version, but it pins `@feltdb/feltkit` 0.3.18 against 0.5.4, and `diff -rq` finds
nothing in the copy that the product lacks while the product has `Deploy.tsx`, `Foundry.tsx`, `fleet/`,
`deployer/`, `agent/`, `personalos.ts` and more. This document uses "Workspace" for Multiplayer.

**The platform is moving.** Other sessions are resolving stack issues concurrently (appport, appport-services and
flow_db `main` moved during this inspection). Versions below are as pinned at the heads above.

### Pinned platform versions per product

| Product | `@feltdb/feltkit` | `@stack-ui/*` | AppPort (resolved) | Other |
|---|---|---|---|---|
| Collab Space | 0.6.3 | 0.11.0 | client 1.2.0, protocol 1.8.0, transport-http 1.1.11 | e2e verified against client 1.3.0 / transport-http 1.2.0 tarballs |
| Meetings | 0.5.3 | none | protocol 1.8.0, services 0.22.0 | |
| Workspace | 0.5.4 | none | via `@appport/eve` 1.1.2 | `@authboundry/local` 0.1.1, `@feltdb/core` >=0.25 <0.26 |
| Org EVE | 0.6.1 | 0.11.0 (verified by hash) | `@appport/eve` 2.0.0, services 0.20.0 | `@authboundry/local` 0.1.1 |
| Personal OS | 0.6.0 | 0.11.0 | client 1.2.0, services 0.20.0 | Node >=26; `@authboundry/local` 0.1.1 |

All five are **FeltKit applications**, each its own deployment with its own FeltDB data and its own accounts.
Four different FeltKit versions (0.5.3 → 0.6.3) are in use; none has the unreleased Slice 6–10 fixes.

---

## 2. Product capability matrix

Rows are what the Workplace needs from each product. Evidence for each cell is in §2.1–2.5.

| Need | Collab Space | Meetings | Workspace | Org EVE | Personal OS |
|---|---|---|---|---|---|
| Stable deep link to a resource | Implemented (`/w/<ref>/…`) | Partial (`/m/<code>`; code is the secret) | **Missing** (no channel/thread URL) | Implemented (History API routes) | Partial (hash routes) |
| Embeddable in a host page | Unverified → effectively no (§4) | same | same | same | same |
| Machine-readable resource reference | Implemented (`collab-space.resource-ref/1`) | Partial (evidence refs on action items only) | Missing | Partial (`WorkRef`, free strings) | Missing |
| "Needs my attention" for the caller | Implemented (`my-work`, `/v1/my/commitments`) | Partial (`inbox.list`, `actions.list {mine}`) | Implemented (`inbox:list`, unread per channel) | Partial (`eve:attention`, FeltKit query only) | Implemented (`briefing.today`) |
| Decisions with explicit human acceptance | Implemented (human-only accept) | Implemented (`decisions.confirm` people-only) | Partial (extracted plan items, no lifecycle) | n/a (approvals instead) | Missing |
| Commitments / action items with owner | Implemented | Implemented (action items) | Missing | n/a | Partial (tasks; no commitment concept) |
| Approvals with evidence | n/a | n/a | n/a | Implemented (invocations, evidence API) | Implemented (action log, outbox approval) |
| Push events a third party can consume | Missing (poll `history?after=`) | Missing (poll) | Partial (signed `message.posted` webhook) | Missing outbound (inbound only, delivery blocked) | Partial (signed webhooks, no owner field) |
| Presence | Implemented (per workspace) | Implemented (per meeting, WebRTC) | Implemented (per workspace) | — | — |
| Continuation / resume | Implemented (checkpoint, `continuity:view`) | Implemented (`meetings.context`) | Partial (in-session `sessionStorage`) | Implemented (EVE sessions) | Implemented (`continuity:of`) |
| Uses `@stack-ui` Shell | Yes (0.11.0) | **No** | **No** | Yes (0.11.0) | Yes (0.11.0) |
| Mobile layout tested | No (1440×900 only) | No | Yes (e2e phone checks) | No (1280×900) | Yes (390×844) |
| Works without an LLM | Yes | Yes | Yes (regex extractor) | Core yes; EVE needs a model | Yes (summarize fails honestly) |

### 2.1 Collab Space (`collab-space` @ `da70d88`)

- **Entry and links — Implemented.** stack-ui `Shell` and routes `/`, `/invite`, `/w/...` (`src/App.tsx:83-121`).
  Stable links `/w/<ref>[/c|/o|/s|/d|/m/<rid>]` (`shared/model.ts:36-47`), served as HTML or JSON depending on
  `Accept`, with 308 redirects from old slugs (`components/discovery.ts:217-275`). Tested in
  `tests/e2e/http.e2e.mjs:306`.
- **Resource references — Implemented.**
  - Shapes: `urn:collab-space:<kind>:<rid>` (`discovery.ts:52`) and `collab-space.resource-ref/1`
    (`feltkit/_contracts.ts:183-194`).
  - Each read is authorized by the source's receipt (`decisionOrigin.readAs`, `_contracts.ts:212-250`).
  - A reference names a resource and never copies it.
  - Only Meetings is wired as a source (`feltkit/_promotion.ts:41`).
  - Tested in `tests/crossproduct.test.ts:60-122` and `e2e/crossproduct.e2e.mjs`.
- **Attention — Implemented.**
  - `GET /v1/workspaces/{ref}/my-work` (`continuity:mine`, capability `workspace.mywork`).
  - `GET /v1/my/commitments` (`commitment.assignedtome`), across workspaces, at `feltkit/continuity.ts:100-214`.
  - Both need the caller's own bearer token. There is no cross-workspace "decisions awaiting me".
  - Tested in `tests/continuity.test.ts:327-353`.
- **Decisions — Implemented.** Accept, reject and supersede are refused (`person_required`) unless the principal
  type is `user` (`feltkit/decisions.ts:20-27,140-160`).
- **Events — Partial.** An append-only `changes` history exists. Third parties poll
  `history?after=` and `continuity?since=`. There is no webhook or SSE, and the FeltKit activity option is
  ignored (`app.ts:49-52`).
- **Packaging.**
  - Two targets: the FeltKit runtime, and the AppBoundry artifact (`scripts/build-artifact.mjs`).
  - The `/.well-known/collab-space`, `/w/` and `/v1/` edge is FeltKit-runtime only (ADR 019). On AppBoundry, only
    AppPort capabilities are available.

### 2.2 Meetings (`meetings` @ `b24ec4a`)

- **Entry and links — Partial.** Routes `/`, `/settings`, `/m/<abc-defg-hij>` and `/m/<code>/recap[/<n>]`
  (`src/util.ts:22-35`). A meeting is addressed by a 12-character code that is also its access secret
  (`feltkit/_meeting.ts:68-74`). **A Workplace that stores a meeting reference therefore stores a secret.** This
  must be designed around (§9 B5).
- **Decisions — Implemented.**
  - `source` is one of person/agent/scribe/model; `status` is proposed/decided/superseded (`_records.ts:53-73`).
  - Agent decisions start as proposed, and `decisions.confirm` is people-only (`decisions.ts:51-66`). Tested in
    `tests/eve-participant.test.ts:92`.
  - Nothing ever writes `superseded`: Designed only.
- **Action items — Implemented.** Status open/done/cancelled, an assignee, a due date, and evidence refs
  (`_records.ts:28-49`). `actions.list {mine:true}` (`actions.ts:74`).
- **Attention — Partial.**
  - `inbox.list` covers invited, assigned, due and recap-ready, through `ctx.services.notifications`
    (`feltkit/inbox.ts:7-17`). Only `actionitem.assigned` is tested (`records.test.ts:80`).
  - `meetings.list` returns hosted and invited meetings with `scheduledFor`, but does not filter to upcoming.
  - There is no cross-meeting "proposed decisions awaiting me".
- **Programmatic start — Partial.**
  - `meetings:create {title, access, invited[], agents, scheduledFor}` must be called by a person
    (`meetings.ts:40-50`).
  - It has no capability declaration, so it can't be reached over MCP or AppPort.
  - It has no field for a linked resource or conversation.
- **Continuity — Implemented.** `meetings.context` returns this meeting and the previous one, open items and
  completed items (`continuity.ts:82-131`).
- **Other gaps:**
  - Guests: Missing.
  - One deployment serves one organization (`app.ts:91`).
  - No `@stack-ui`.
  - No third-party events.

### 2.3 Workspace / Multiplayer (`multiplayer` @ `12b6fb5`)

- **Entry and links — Missing deep links.**
  - The app has no router; `App.tsx:15-50` picks the screen.
  - The only hash views are `#board` and `#deployments`.
  - The selected channel lives in `sessionStorage` (`Workspace.tsx:28-32`).
  - No URL opens a channel, a thread or a message.
- **Identity — Implemented.**
  - FeltKit accounts with password or magic link; a workspace is a FeltKit tenant.
  - A `participants` table holds `{principalId, kind: human|agent, agentType}` (`app.ts:169-182`).
  - Delegation goes through AuthBoundry (`policies.ts`). Tested in `tests/security.test.ts`.
- **Attention — Implemented.**
  - `inbox:list` returns mention notifications through AppPort Services Notifications.
  - `channels:list` gives unread and mention counts per channel, capped at 99 (`channels.ts:10-44`).
  - Tested in `tests/functional.test.ts:21-40`.
  - Unread counts come from the session's tenant, so a reader has to switch tenant for each workspace.
- **Events — Partial.** A signed `message.posted` webhook fires after commit, and carries message text only for
  public channels (`messages.ts:118-121`). The endpoint is registered by an operator.
- **Decisions and tasks — Partial.** `sharedObjects` of kind `project_plan` hold tasks and decisions extracted by
  a deterministic regex extractor (`_compose.ts`). There is no lifecycle and no acceptance.
- **Cross-product — Partial.**
  - `@personalos` sends a request to Personal OS (`personalos.ts`), and `@eve` starts objectives.
  - Nothing references Meetings, Collab Space or Org EVE, and there is no external resource reference.
- **Packaging.**
  - `feltkit build --target appboundry` is refused because `app.agent` is present (`tests/helpers.ts:17`).
  - No `@stack-ui`.

### 2.4 Org EVE (`org-agent` @ `c54b848`)

- **Entry and links — Implemented.** 19 console areas with History API routes, including
  `/governance/approvals/:id`, `/activity/runs/:id` and `/activity/work/:id` (`src/nav.ts:28-49`). Tested in
  `tests/control-plane-nav.test.ts:18`.
- **Identity — Implemented.**
  - FeltKit accounts (password, GitHub, OIDC); an organization is a FeltKit tenant.
  - Roles: owner/admin/finance/member/guest/eve/app/api/models (`app.ts:118-130`).
  - One EVE per organization.
- **Capability contract — Implemented** (`eve-capabilities/1`).
  - Each product serves `/.well-known/eve-capabilities.json`, EVE dispatches over HTTP, and each call is confirmed
    with `eve.invocations.verify` (`feltkit/apps.ts:927-960`). Tested in `capabilities.test.ts:173,380`.
  - Concrete integrations are fixtures and scenario apps only.
  - Meetings and Multiplayer exist only as unapplied patches (`fixtures/*.patch`).
  - Nothing references Collab Space or Personal OS.
- **Approvals and evidence — Implemented.**
  - Approvers are owner/admin, or finance for finance data, and never the requester (`policy.ts:138,183`).
  - Approvals expire and can be withdrawn.
  - `invocations` records hold the grant, the decision, an input digest and status, including
    `unknown`/`conflict` (`app.ts:268-325`).
  - Evidence is served at `GET /v1/runs/{id}/evidence`.
  - Tested in `tests/bl5-approvals.test.ts`, `api.test.ts:189` and `bl6-reconciliation.test.ts`.
- **Delegation — Blocked on FeltKit.**
  - `apps:authorize` issues a work grant with `agentSessions:true`, but FeltKit 0.6.1 ignores that option and EVE's
    calls are refused at the bridge with `GRANT_NOT_FOR_SESSION` (`feltkit/apps.ts:431`;
    `docs/CAPABILITY-CONTRACT.md:191-197`).
  - The tests get around this with a hand-written session record.
- **Events — Blocked.**
  - Delivering an inbound event into a session needs `deliverToSession`, which 0.6.1 doesn't have
    (`docs/UPSTREAM-FELTKIT-STATUS-2026-12-09.md:95-102`).
  - That API exists on the unmerged FeltKit branch `claude/agent-deliver-to-session`.
  - There is no outbound feed.
- **Attention — Partial.**
  - `eve:attention` and `policy:approvalList` are FeltKit queries for members and are not on the `/v1` API.
  - No query answers "delegated work blocked".
- **Data separation — Implemented.**
  - Sessions are owner-only.
  - Personal and organization connection domains are separated (`feltkit/_context.ts:26-96`), and memory excludes
    other people's personal memory (`memory.test.ts:69-98`).

### 2.5 Personal OS (`personalos` @ `5aae3b4`)

- **Entry and links — Partial.** Hash routes `#/<tab>/<conversationId>` (`src/App.tsx:13-31`). Other surfaces: a
  Chrome MV3 side panel, and an iOS share extension that has not been accepted on a device.
- **Identity — Implemented.**
  - Multi-user, with `owner` on every record and `ops.me` scoping every handler (`feltkit/_ops.ts:44`).
  - External identities are linked through Resolver (`ref://identity/personalos/*`).
  - Tested in `tests/assistant.test.ts:198`.
- **Attention — Implemented.**
  - `briefing.today` covers focus, overdue, due today, upcoming, projects and attention (`feltkit/briefing.ts`).
  - It is reachable over FeltKit `/appport` by an agent the person delegated to, through per-capability
    AuthBoundry grants (`feltkit/_authority.ts`). Tested in `tests/agent-delegation-real.test.ts:74`.
- **Tasks and projects — Implemented locally.** **There is no commitments concept**, and a task can't reference
  anything outside the app (`app.ts:150-187`).
- **Calendar — Partial.**
  - Real Google Calendar integration on the person's own OAuth (`app.ts:419-446`).
  - Writes go through an approval outbox.
  - `expose: false` keeps it off `/appport`.
- **Separation — Implemented** on the personal side.
  - Outside agents act only under per-person grants.
  - Private data is withheld from shared surfaces (`tests/interactions.test.ts:415,434`).
  - One person can't reach another's data (`tests/continuity.test.ts:184`).
- **Consumption — Missing.** Personal OS can't consume commitments from other products today.

---

## 3. Existing contracts the Workplace must reuse

| Contract | Owner | State | What it gives the Workplace |
|---|---|---|---|
| **`AppPort/ui/1`** | `appport:packages/protocol/src/ui.ts` | Implemented in protocol and server (`Server.uiDiscovery`, `packages/server/src/server.ts:133`); used by `@appport/services` (`src/runtime/ui.ts`) | Products publish surfaces and navigation; `GET /v1/ui` returns them **filtered by the caller's capabilities**; "a UI contribution never grants a capability" (`appport:docs/composable-ui.md`). **This is the navigation contract the Workplace should compose.** No product of the five publishes one; FeltKit apps serve `/v1/ui` only for the services console (`feltkit:packages/sdk/src/server/management.ts:8`). |
| AppPort 1.0 capabilities, receipts, events | `appport:spec/appport-1.0.md` | Implemented | Capability calls with authorization receipts (§9.2.1). Events are at-most-once (§11.1). |
| AppPort Services Notifications | `@appport/services` | Implemented; used by Meetings, Workspace, Personal OS via `ctx.services.notifications` | One shape of per-principal inbox across three products — but each deployment has its own store, read with that product's credential. |
| `collab-space.resource-ref/1` | Collab Space | Implemented | Cross-product pointer that never copies and is authorized by the source on read. The only resource-reference contract in the five products; AppPort has none (issue P3). |
| `eve-capabilities/1` | Org EVE | Implemented (contract); integrations Partial | How a product offers capabilities to EVE under an administrator grant. |
| AuthBoundry delegation and grants | AuthBoundry | Implemented | Per-person, per-capability, revocable delegation (Personal OS uses it; Workspace uses it for `channels.manage`). |
| AuthBoundry browser relying-application adapter | `authboundry:docs/browser-relying-application-adapter.md`, `@authboundry/core/server` | Implemented in AuthBoundry; **not used by FeltKit** | A central sign-in that hands each registered application its own host-only session. The shape a shared Workplace sign-in needs — not available to FeltKit apps today. |
| FeltKit OIDC sign-in | `feltkit:packages/sdk/src/app.ts:389` | Implemented | Each FeltKit app can accept an external OIDC provider. AuthBoundry is not an OIDC provider (no discovery document or `id_token` issuance found). |
| stack-ui product shell | `stack-ui:docs/product-shell.md`; `@stack-ui/react` 0.12.0 | Implemented | `Shell` layout, product navigation, a **product switcher that links out with "no state, token or identity passed"**, narrow-menu mode. "No cross-product search exists." |

---

## 4. UI and navigation assessment

**Can a product surface be embedded in a Workplace page?** Not as a supported contract.

1. **FeltKit doesn't block framing of app pages.** It serves the frontend with `serveStatic`
   (`feltkit:packages/sdk/src/server/index.ts:121-135,1206`) and no `frame-ancestors` or `X-Frame-Options`. It
   denies framing only for its dashboard, operator pages and broker (`index.ts:160,1193`; `broker/server.ts:146`).
   Global headers are `nosniff` and `Cross-Origin-Opener-Policy: same-origin`.
2. **But the session cookie is `SameSite=Lax`** (`feltkit:packages/sdk/src/server/session-http.ts:5`). A product
   framed by a page on another site loads signed out. Only a page on the same site, meaning the same registrable
   domain, would send it.
3. **No product declares that it may be framed**, and none uses a `postMessage` or embed contract.
4. **The missing `frame-ancestors` is also a clickjacking exposure today.** It belongs in the issue list for
   FeltKit, not in a Workplace workaround.

**What is real today is top-level navigation** to each product's own URL, the stack-ui "product switcher"
convention. The Workplace must label these as transitions to another product, because the destination keeps its own
session and chrome.

**Deep links available now:**
- Collab Space: `/w/<ref>/…`.
- Meetings: `/m/<code>` (carries the secret).
- Org EVE: console routes.
- Personal OS: `#/today`, `#/tasks`, `#/chat/<id>`.
- **Workspace: none.**

**Design systems.** Three products use stack-ui 0.11.0; Meetings and Workspace use their own CSS. stack-ui 0.12.0
is released.

---

## 5. Identity and authorization boundaries

| Product | Who signs in | Session | Cross-product authority today |
|---|---|---|---|
| Collab Space | Local email/password accounts per deployment | FeltKit browser session; bearer for `/v1` | Reads Meetings under its own receipt-checked binding |
| Meetings | Local email/password | FeltKit | Calls `eve.meetings.*` on Org EVE |
| Workspace | Password / magic link; workspace = tenant | FeltKit `__Host-` cookie | `@personalos` request; AuthBoundry delegation |
| Org EVE | Password / GitHub / OIDC; org = tenant | FeltKit | Work grants (Blocked on FeltKit `agentSessions`) |
| Personal OS | FeltKit accounts; Resolver identity links | FeltKit, 7 days | Per-person AuthBoundry grants to outside agents |

**There is no shared sign-in.**
- The five deployments each hold their own accounts.
- The same human has five unrelated principals unless they are linked. Personal OS has Resolver links; the others
  have no linking.
- No mechanism maps one browser session onto the other products. AuthBoundry's relying-application adapter is the
  right shape for it, but FeltKit doesn't use it.

**Consequence for every later slice:**
- The Workplace can't read any product's data for "the current user" without either the user's own session in
  that product (cross-origin, no CORS) or a delegated grant to a Workplace principal.
- A delegated grant needs the person to be identifiable in that product, which needs linking.
- This is the first blocker (§9 B1).

**Rules that already hold and must stay true:**
- Decisions in Collab Space and Meetings can't be accepted by agents.
- Org EVE approvals can't be self-approved.
- Personal OS data is per-owner.
- A Collab Space reference is authorized by its source on every read.

---

## 6. Cross-product integration map (what is wired today)

```
Meetings ──decisions, meetings.context──▶ Collab Space      (Implemented; receipt-checked)
Meetings ──eve.meetings.join/leave/notify──▶ Org EVE         (Implemented in Meetings)
Meetings ──orgapps link──▶ Workspace                         (URL link only)
Workspace ──@personalos request, signed webhooks──▶ Personal OS (Implemented, tested)
Workspace ──@eve objectives──▶ (Multiplayer's own EVE)       (Implemented)
Meetings, Workspace ──▶ Org EVE eve-capabilities             (Designed: unapplied patches)
Collab Space ◀──▶ Personal OS, Org EVE, Workspace            (Missing)
Personal OS ◀── commitments from any product                 (Missing)
```

---

## 7. Reuse / build / gap analysis

| Workplace requirement | Owner | Existing API / contract | Compose directly? | Integration needed | Upstream contract missing? | Stay product-specific? |
|---|---|---|---|---|---|---|
| Unified sign-in | AuthBoundry + FeltKit | Browser relying-application adapter; FeltKit OIDC | **No** | FeltKit apps sign in through AuthBoundry, or a shared OIDC provider | **Yes, B1** | Sessions stay per product |
| Navigation tree | Each product | `AppPort/ui/1` + stack-ui Shell | Yes, once products publish | Each product publishes a `ui/1` contribution; FeltKit serves app `/v1/ui` | FeltKit app-level `/v1/ui` (small) | Product nav stays in products |
| Open a resource in its product | Each product | Deep links (§4) | Yes, except Workspace | Workspace needs channel/thread URLs | Workspace routing | — |
| Embed a product surface | Each product + FeltKit | None | **No** | Explicit `frame-ancestors` opt-in plus a same-site deployment, or stay with link-out | Yes (embed contract) | — |
| Cross-product reference | Collab Space today | `collab-space.resource-ref/1` | Yes | Adopt as-is; ask AppPort to own it (issue P3) | Moving to AppPort is upstream | Resolution stays with the owner |
| My attention | Each product | Collab `my-work`/commitments; Meetings and Workspace `inbox`; Personal OS `briefing.today`; EVE `eve:attention` | Only with the person's credential per product | Delegated read grants per product (Personal OS model) | B1, plus EVE attention on `/v1` | Each item links back to its owner |
| Push activity | Each product | Webhooks (Workspace, Personal OS); polling elsewhere | Partial | Use the webhooks that exist; poll the rest; label staleness | Collab, Meetings, EVE have no outbound events | — |
| Decisions and acceptance | Collab Space, Meetings | `decision.*`, `decisions.confirm` | Yes (in-product) | Link out to accept; never accept in the shell | — | Yes, product-owned |
| Commitments in Personal OS | Collab Space, Meetings | `/v1/my/commitments`, `actions.list {mine}` | Read-only via the person's grant | Personal OS consumes them by reference | Personal OS has no external refs | Ownership stays with the source |
| Start a meeting from a conversation | Meetings | `meetings:create` (person only, no capability, no linked resource) | **No** | Meetings: a `meetings.create` capability and a linked-resource field | Yes (Meetings) | — |
| Delegate to EVE | Org EVE | `eve-capabilities/1`, work grants | **Blocked** | Products serve manifests; FeltKit `agentSessions` | Yes (FeltKit unreleased) | EVE policy stays in EVE |
| Agent help, summaries | Personal OS, EVE | Personal agent, EVE sessions | Partial | Answers cite resource refs | — | Optional; never the source of truth |
| Shared look | stack-ui | Shell 0.12.0 | Yes | Meetings and Workspace adopt stack-ui | — | Product surfaces keep their own content |

**Nothing in this table requires a new resource model, identity model, grant system, decision ledger, event bus
or package format.** The Workplace's own state is limited to preferences, layout, and per-person continuation
records holding references, never product data.

---

## 8. Architecture recommendations

1. **The Workplace is a sixth, independent FeltKit application in its own repository.**
   - It is not part of Collab Space. This inspection lives in Collab Space only because no Workplace repository
     exists yet.
   - It owns preferences, layout, continuation state (references to product URLs and `resource-ref/1` values) and
     its own `AppPort/ui/1` contribution.
   - It owns no decisions, conversations, meetings, artifacts, identity or authority.
2. **Navigation is `AppPort/ui/1`, rendered with stack-ui `Shell`.** Each product publishes its surfaces, and the
   Workplace merges the trees, filtered per caller by each product's `/v1/ui`. The Workplace hard-codes no product
   menu beyond each product's entry URL as a fallback.
3. **Transitions are top-level navigation** to the product's deep link. A non-secret `return` parameter names a
   Workplace continuation record.
   - No token, cookie value or principal id is ever in a URL.
   - The destination authenticates the person itself.
   - The Workplace labels each transition "opens <Product>".
4. **Sign-in is solved upstream before any cross-product read.** The recommended route reuses AuthBoundry: FeltKit
   apps adopt the browser relying-application adapter, so every product, the Workplace included, signs in through
   the same authority and gets its own host-only session.
   - The alternative is a shared OIDC provider configured in each FeltKit app. That adds an identity provider the
     stack doesn't have.
   - **This needs an owner decision** (§10).
5. **Cross-product reads use the Personal OS model.** The person grants the Workplace principal specific read
   capabilities in each product through AuthBoundry delegation. Each grant is revocable and shown per product.
   There is no "all products" access and no caller-supplied principal ids.
6. **References use `collab-space.resource-ref/1`** until AppPort owns a resource-reference contract. Meetings
   references must never store the meeting code (B5).
7. **Attention is a live projection.**
   - It is computed from the products' own endpoints and webhooks and stored only as references with a fetched-at
     time.
   - Each item shows its source product, resource, actor, time, actionable flag and current authorization.
   - Delivery limits are stated in the UI: polling, and at-most-once events.
8. **Embedding is deferred.** It needs an explicit product opt-in (`frame-ancestors`) and a same-site deployment.
   Link-out is honest and works today.

---

## 9. Known blockers and risks

| # | Blocker / risk | Owner | Effect |
|---|---|---|---|
| B1 | No shared sign-in across FeltKit products; AuthBoundry's browser adapter isn't used by FeltKit; AuthBoundry isn't an OIDC provider | FeltKit + AuthBoundry | Blocks every cross-product read for "the current user" |
| B2 | Products expose no CORS and use per-product credentials | Products / FeltKit | A browser shell can't fetch product data directly; reads go server-side under delegation |
| B3 | No embed contract; app pages have no `frame-ancestors` (clickjacking exposure); session cookie `SameSite=Lax` | FeltKit | No in-page composition; link-out only |
| B4 | Org EVE delegation and event delivery blocked on FeltKit 0.6.1 (`agentSessions`, `deliverToSession`) | FeltKit | The "delegate to EVE" step can't run on released FeltKit |
| B5 | A Meetings code is its access secret | Meetings | The Workplace must not store or log codes; a non-secret meeting id is needed |
| B6 | No outbound events from Collab Space, Meetings or Org EVE; AppPort events are at-most-once | Products / AppPort | Attention is poll-based and possibly stale; it must say so |
| B7 | Workspace has no deep links | Workspace | Can't return to a conversation |
| B8 | `meetings.create` has no capability or linked resource | Meetings | Can't start a meeting from a conversation with context |
| B9 | Personal OS has no external references and no commitments | Personal OS | Can't surface other products' commitments |
| B10 | Version skew (FeltKit 0.5.3–0.6.3; stack-ui 0.11 vs 0.12) and unreleased platform fixes; the stack is changing concurrently | All | Integration tests must pin versions; rebase often |
| B11 | Meetings serves one organization per deployment; Workspace can't build an AppBoundry artifact | Meetings, Workspace | Limits the deployment shapes the Workplace can assume |

---

## 10. Proposed slice sequence (adjusted to the findings)

The prompt's order puts the shell first and identity implicitly later. The evidence says identity (B1) gates
slices 3–8. It is upstream work, so it runs as a parallel track that starts now.

| Slice | User-visible outcome | Depends on |
|---|---|---|
| **1. Shell, navigation, continuation** | A person opens Boundry Workplace, sees the products they use and moves to any of them with a labelled transition. The Workplace remembers where they were in each productive state and offers "continue", restoring the destination after a refresh or sign-out. | Nothing upstream |
| 1b. (parallel) Shared sign-in | Product decision, then FeltKit adopts the AuthBoundry browser adapter | Owner decision |
| 2. `AppPort/ui/1` from products | Each product publishes its navigation; the Workplace renders the merged tree | FeltKit app `/v1/ui` (small); per-product contributions |
| 3. Work Context (references only) | A context record links a Collab project, a Workspace conversation, a meeting and the people involved, by reference | Slice 1; Workspace deep links (B7); safe meeting ids (B5) |
| 4. Delegated reads and attention | Home shows authorized items from each product, with provenance and freshness | B1 |
| 5. Decisions and commitments continuity | Meeting decisions and commitments shown in Collab and Personal OS by reference; acceptance stays in the owning product | B1, B9 |
| 6. Meeting from conversation | Start a meeting carrying references | B8 |
| 7. Org EVE delegation | Ask EVE to act under its policy; execution evidence shown | B4 |
| 8. Agent participation | Agent answers cite references; no unscoped access | 4–7 |
| 9. Production and independent-deployment proof | Each product still runs alone; the Workplace is removable | All |

### First implementation slice: Slice 1

Scope: a new FeltKit app, `boundry-workplace`.
- **Shell:** the stack-ui 0.12.0 `Shell` with navigation for Home, Focus, Collaborate, Conversations, Meetings,
  Agents and Personal, plus a command palette over those entries and the person's continuation records.
- **Product registry:** configuration only. It holds each product's entry URL and optional `AppPort/ui/1`
  endpoint, never credentials.
- **Transitions:** each one opens the product URL at the top level, labelled as external, and records a
  continuation record before leaving. The record holds the productive state, the product, the destination URL and
  the time.
- **Continue:** "Continue where you left off" for each productive state, restored after a refresh.
- **Accounts and storage:** the Workplace's own sign-in (FeltKit accounts) until 1b lands. Records are owned by the
  person and never shared.

Acceptance, defined before implementation:
1. The Workplace loads, and an unauthenticated visitor sees only sign-in.
2. Navigation reaches every configured product through a labelled transition. A browser test checks that the
   transition URL contains no token, cookie value or principal id.
3. A continuation record survives refresh, sign-out and sign-in, and server restart.
4. One person can't read another person's continuation records (two-account test).
5. Removing a product from the registry hides it, leaves its records unresolvable without error, and changes
   nothing in the product.
6. Layout is checked at 1440, 768 and 390 px with axe and keyboard checks, using the stack-ui conformance script.
7. Clean-clone install, typecheck, test and build pass.

What Slice 1 will **not** claim: a shared sign-in, product data on Home, embedded surfaces, Work Context, or any
agent action.

### Decisions needed from the owner before Slice 1 starts

1. **Where the Workplace lives.** Recommended: a new private repository `rkendel1/boundry-workplace`. A
   repository is created only when asked.
2. **The sign-in route for 1b.** Recommended: FeltKit adopts the AuthBoundry browser relying-application adapter,
   which reuses the stack's authority. The alternative is a shared OIDC provider.
