/**
 * Cross-product promotion: everything but the wire (Slice 4, ADR 018; split for Slice 5, ADR 019).
 *
 * Work done in another product becomes a *proposal* here, never an accepted decision. Collab Space reads the source
 * itself, as its own principal in that product, through the product's published AppPort capabilities: what a caller
 * says about a source is never recorded as the source. Acceptance stays the workspace's explicit act
 * (decisions.accept), by a person with write access. The source keeps its record; this workspace keeps a reference
 * and the decision it made about it.
 *
 * The source is reached through a `SourceReader`. Since Slice 6 there is one: feltkit/promotions.ts reads through
 * `ctx.capabilities` (capabilities@1) on both runtimes, with the operator's binding and grant (FeltKit:
 * FELTKIT_CAPABILITY_BINDINGS; AppBoundry: --capabilities). The reference, the proposal, the source check and the
 * consumer records are made here, once.
 */
import { fail, s } from "@feltdb/feltkit";
import { SOURCES, SOURCE_IDS, decisionStanding, meetingsReference, sourceCheckOf, standingForError, type SourceCheck, type SourceReceipt } from "../shared/crossproduct.js";
import { decisionOut } from "./_contracts.js";
import { app, decisionConsumers, decisions } from "./app.js";
import { actorOf, insertDoc, newRid, pick, record, requireWorkspace, strip } from "./_access.js";
import { checkSession, presentDecision } from "./decisions.js";
import { loadRecord } from "./_continuity.js";

/* ------------------------------------------------------------------ the wire, abstracted */

export type SourceOp = "manifest" | "decisions" | "context";
/**
 * One read of a source. Never thrown: a failure is a result. `receipt`: the source's authorization receipt as the
 * runtime handed it over (null: the source reported none; absent: the runtime cannot read receipts). `provider`: the
 * application the runtime verified and the request it sent. Both are the runtime's, never the caller's.
 */
export type Read = { ok: true; output: any; receipt?: SourceReceipt | null; provider?: { applicationId: string; requestId: string }; outboundId?: string } | { ok: false; code: string; message: string };
export type SourceReader = (op: SourceOp, capability: { name: string; version: number }, input: Record<string, unknown>) => Promise<Read>;
/** How the reader reached the source: recorded with the proposal. */
export type Via = "integration" | "capability";

/** The source is not configured on this installation (no binding, no grant): neither unavailable nor a refusal by the source. */
export const NOT_CONFIGURED = "NOT_CONFIGURED";

/* ------------------------------------------------------------------ contracts shared by both hosts */

export const sourceId = s.enum(SOURCE_IDS as ["meetings"]);
export const previewArgs = { ref: s.string(), source: sourceId, meeting: s.string({ minLength: 1, maxLength: 64 }) };
export const previewOut = s.object({
  application: s.object({ id: s.string(), version: s.string() }),
  meeting: s.object({ code: s.string(), title: s.string() }),
  decisions: s.array(s.object({ id: s.string(), text: s.string(), status: s.string(), madeBy: s.string(), at: s.number(), promoted: s.optional(s.string()) })),
  evidence: s.array(s.object({ kind: s.string(), id: s.string(), sha256: s.optional(s.string()), by: s.optional(s.string()), at: s.optional(s.number()), caption: s.optional(s.string()) })),
});
export const promoteArgs = {
  ref: s.string(),
  source: sourceId,
  meeting: s.string({ minLength: 1, maxLength: 64 }),
  decision: s.string({ minLength: 1, maxLength: 128 }),
  /** Evidence the source holds (Meetings observation ids) to cite with the proposal. */
  evidence: s.optional(s.array(s.string(), { maxItems: 20 })),
  session: s.optional(s.string()),
};
export const promoteOut = s.object({ created: s.boolean(), decision: decisionOut });
export const CAPABILITY = {
  preview: { name: "promotion.preview", description: "Read the decisions a meeting in Meetings holds, through Meetings' own AppPort, to choose one to promote into this workspace as a proposal. Needs write access here; Meetings decides what it shows." },
  promote: { name: "promotion.promote", description: "Promote a decision recorded in Meetings into this workspace as a proposed decision, with a reference to it, its source line and cited evidence. Collab Space reads it from Meetings itself; acceptance is a separate act by a person (decision.accept)." },
  checkSource: { name: "promotion.checksource", description: "Read a promoted decision's source again (Meetings, as this deployment's principal there) and record whether it is current, changed, retired, inaccessible or unavailable. Never changes the decision." },
} as const;

/* ------------------------------------------------------------------ reading Meetings */

/**
 * The evidence a meeting's record holds, as pointers into Meetings: observations (screen captures, by digest) and the
 * evidence linked to its action items (a pull request, a link, an agent session). Never the content itself.
 */
function sourceEvidenceOf(m: any): Array<{ kind: string; id: string; sha256?: string; by?: string; at?: number; caption?: string }> {
  const out: Array<{ kind: string; id: string; sha256?: string; by?: string; at?: number; caption?: string }> = [];
  for (const o of m.observations ?? []) out.push({ kind: "meetings.observation", id: o.id, sha256: o.sha256, by: o.capturedBy, ...(Date.parse(o.capturedAt) ? { at: Date.parse(o.capturedAt) } : {}), ...(o.caption ? { caption: o.caption } : {}) });
  for (const a of m.actionItems ?? []) {
    for (const e of a.evidence ?? []) out.push({ kind: `meetings.${e.kind}`, id: `${a.id}/${e.kind}/${e.ref}`, by: e.addedBy, at: e.at, caption: `${e.ref}${e.note ? ` — ${e.note}` : ""} (evidence for the action item "${a.text}")` });
  }
  return out;
}

type Failure = { code: string; message: string };
/** The decision as the source lists it now, and everything needed to name it. */
async function readMeetingsDecision(read: SourceReader, code: string, id: string): Promise<{ failure: Failure } | { failure: null; manifest: any; list: Extract<Read, { ok: true }>; decision: any }> {
  const caps = SOURCES.meetings.capabilities;
  const manifest = await read("manifest", caps.manifest, {});
  if (!manifest.ok) return { failure: { code: manifest.code, message: manifest.message } };
  const list = await read("decisions", caps.decisions, { code });
  if (!list.ok) return { failure: { code: list.code, message: list.message } };
  const decision = (list.output as any[]).find((d) => d.id === id) ?? null;
  return { failure: null, manifest: manifest.output, list, decision };
}

/** A source failure as this workspace reports it. Not configured here is said as such, never as the source's refusal. */
function refuse(code: string, message: string, extra: Record<string, unknown> = {}): never {
  if (code === NOT_CONFIGURED) fail("FAILED_PRECONDITION", `Meetings is not configured for this installation: ${message}`, { reason: "source_not_configured", standing: "unavailable", code, ...extra });
  fail("FAILED_PRECONDITION", `Meetings refused: ${code}: ${message}`, { reason: "source_refused", standing: standingForError(code), code, ...extra });
}

/** Source decision ids already promoted into this workspace (one proposal per source record). */
async function promotedIn(ctx: any, workspaceRid: string, application: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const d of await ctx.db.find(decisions, { workspaceRid })) if (d.origin?.reference.application.id === application) out[d.origin.reference.resource.id] = d.rid;
  return out;
}

/** What a source offers for promotion: its decisions in one meeting. `promoted` reads which are already here. */
export async function previewOf(read: SourceReader, meeting: string, promoted: (application: string) => Promise<Record<string, string>>) {
  const caps = SOURCES.meetings.capabilities;
  const manifest = await read("manifest", caps.manifest, {});
  if (!manifest.ok) {
    if (manifest.code === NOT_CONFIGURED) refuse(manifest.code, manifest.message);
    fail("FAILED_PRECONDITION", `Meetings did not answer: ${manifest.code}: ${manifest.message}`, { reason: "source_unavailable", standing: standingForError(manifest.code), code: manifest.code });
  }
  const context = await read("context", caps.context, { code: meeting });
  if (!context.ok) refuse(context.code, context.message);
  const done = await promoted(manifest.output.application.id);
  const m = context.output.meeting;
  return {
    application: { id: manifest.output.application.id, version: manifest.output.application.version },
    meeting: { code: m.code, title: m.title },
    decisions: m.decisions.map((d: any) => ({ id: d.id, text: d.text, status: d.status, madeBy: d.madeBy, at: d.at, ...(done[d.id] ? { promoted: done[d.id] } : {}) })),
    evidence: sourceEvidenceOf(m).map((e) => ({ kind: e.kind, id: e.id, ...(e.sha256 ? { sha256: e.sha256 } : {}), ...(e.by ? { by: e.by } : {}), ...(e.at ? { at: e.at } : {}), ...(e.caption ? { caption: e.caption } : {}) })),
  };
}
export const previewIn = (ctx: any, workspaceRid: string) => (application: string) => promotedIn(ctx, workspaceRid, application);

/** A proposal, made from what Collab Space read from the source itself. The caller names the source record, nothing more. */
export type Proposal = { ref: string; session?: string; title: string; statement: string; origin: Record<string, unknown> };
export async function proposalOf(read: SourceReader, via: Via, args: { ref: string; meeting: string; decision: string; evidence?: string[]; session?: string }): Promise<Proposal> {
  const got = await readMeetingsDecision(read, args.meeting, args.decision);
  if (got.failure) refuse(got.failure.code, got.failure.message);
  if (!got.decision) fail("NOT_FOUND", `Meetings lists no decision ${args.decision} in meeting ${args.meeting} for this deployment.`, { reason: "source_not_listed" });
  const context = await read("context", SOURCES.meetings.capabilities.context, { code: args.meeting });
  const m = context.ok ? context.output.meeting : null;
  const line = m?.decisions.find((d: any) => d.id === args.decision)?.origin;
  const offered = m ? sourceEvidenceOf(m) : [];
  const evidence = [];
  for (const id of args.evidence ?? []) {
    const e = offered.find((x) => x.id === id);
    if (!e) fail("INVALID_ARGUMENT", `Meetings shows no evidence ${id} in this meeting.`, { reason: "evidence_not_in_source" });
    const { caption: _c, ...kept } = e;
    evidence.push(kept);
  }
  const readAs = readAsOf(got.list, via);
  return {
    ref: args.ref,
    ...(args.session ? { session: args.session } : {}),
    title: got.decision.text.slice(0, 200),
    statement: got.decision.text,
    origin: {
      source: "meetings",
      reference: meetingsReference(got.manifest, args.meeting, got.decision, readAs.principalId as string | undefined),
      sourceStatus: got.decision.status ?? "unknown",
      ...(line ? { sourceLine: { seq: line.seq, kind: line.kind, author: line.authorName, at: line.at } } : {}),
      evidence,
      readAs,
    },
  };
}

/**
 * What the source said about the read that justified a proposal (the decisions.list read): its receipt as the runtime
 * received it. A principal is recorded only when the source reported one; nothing is filled in.
 */
export function readAsOf(read: Extract<Read, { ok: true }>, via: Via): Record<string, unknown> {
  const r = read.receipt;
  const common = { via, ...(read.provider ? { provider: read.provider } : {}), ...(read.outboundId ? { outboundId: read.outboundId } : {}) };
  if (r === undefined) return { provenance: "receipt-unreadable", ...common };
  if (r === null) return { provenance: "not-reported", ...common };
  return {
    provenance: r.principalId ? "provider-reported" : "not-reported",
    decisionId: r.decisionId,
    authorizer: r.authorizer,
    ...(r.principalId ? { principalId: r.principalId } : {}),
    ...(r.principalType ? { principalType: r.principalType } : {}),
    ...(r.grantRef ? { grantRef: r.grantRef } : {}),
    ...(r.decidedAt ? { decidedAt: r.decidedAt } : {}),
    ...(r.synthesized ? { synthesized: true } : {}),
    ...common,
  };
}

/** Writes the proposal (once per source record per workspace: asking again returns the existing one). Whatever the source says its status is, here it starts as proposed. */
export async function writeProposal(ctx: any, args: Proposal) {
  const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
  const ref = w.slug ?? w.rid;
  const o = args.origin as any;
  const existing = (await ctx.db.find(decisions, { workspaceRid: w.rid })).find(
    (d: any) => d.origin && d.origin.reference.application.id === o.reference.application.id && d.origin.reference.resource.type === o.reference.resource.type && d.origin.reference.resource.id === o.reference.resource.id,
  );
  if (existing) return { created: false, decision: presentDecision(existing, ref) };
  const now = Date.now();
  const by = actorOf(ctx);
  const rid = await newRid(ctx, "decision");
  const doc = await insertDoc(ctx, decisions, {
    rid,
    workspaceRid: w.rid,
    ...(args.session ? { sessionRid: await checkSession(ctx, w.rid, args.session) } : {}),
    title: args.title.trim() || "Promoted decision",
    statement: args.statement,
    status: "proposed" as const,
    refs: [],
    origin: { ...o, promotedBy: by, promotedAt: now },
    revision: 1,
    createdAt: now,
    createdBy: by,
    updatedAt: now,
    updatedBy: by,
  });
  await record(ctx, w.rid, "decision.promoted", { kind: "decision", rid }, undefined, pick(doc, ["title", "statement", "status", "origin"]), { toRevision: 1 });
  return { created: true, decision: presentDecision(doc, ref) };
}

/** The origin of a promoted decision the caller can read. */
export async function originOf(ctx: any, rid: string): Promise<any> {
  const { rec } = await loadRecord(ctx, "decision", rid, "read");
  if (!rec.origin) fail("FAILED_PRECONDITION", "This decision was not promoted from another product.", { reason: "no_origin" });
  return rec.origin;
}

/** Read the promoted record from its source again. Never changes the decision. */
export async function checkOf(read: SourceReader, origin: any): Promise<SourceCheck> {
  const got = await readMeetingsDecision(read, origin.reference.resource.within, origin.reference.resource.id);
  return sourceCheckOf(got.failure ? { failure: got.failure } : { failure: null, decision: got.decision }, origin.reference.revision.observed);
}

/** Records what a check found: an observation about the source, not a change to the decision (its revision does not move). */
export async function recordCheck(ctx: any, rid: string, check: SourceCheck) {
  const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", rid, "read");
  if (!ctx.auth.principal) fail("UNAUTHORIZED", "Sign in to check a source.");
  const lastCheck = { ...(check as any), at: Date.now(), by: actorOf(ctx) };
  const after = await ctx.db.patch(decisions, rec.id, { origin: { ...rec.origin, lastCheck } });
  await record(ctx, w.rid, "decision.source.checked", { kind: "decision", rid }, rec.origin.lastCheck ? { standing: rec.origin.lastCheck.standing } : undefined, { standing: lastCheck.standing, ...(lastCheck.sourceStatus ? { sourceStatus: lastCheck.sourceStatus } : {}), ...(lastCheck.error ? { error: lastCheck.error.code } : {}) });
  return presentDecision(after, ref);
}

/* ------------------------------------------------------------------ consumers (the same functions on both hosts) */

const consumerOut = s.object({
  principal: s.object({ id: s.string(), type: s.string(), displayName: s.optional(s.string()) }),
  application: s.object({ id: s.string(), version: s.string() }),
  resource: s.object({ type: s.string(), id: s.string(), label: s.optional(s.string()) }),
  observedRevision: s.number(),
  observedStatus: s.string(),
  processing: s.optional(s.string()),
  firstAt: s.number(),
  lastAt: s.number(),
  reports: s.number(),
  /** Whether what the consumer last read is still what the decision is now. */
  stale: s.boolean(),
});

function presentConsumer(c: any, now: { status: string; revision: number }) {
  const { key: _k, workspaceRid: _w, decisionRid: _d, ...rest } = strip(c) as any;
  return { ...rest, stale: c.observedRevision !== now.revision || c.observedStatus !== now.status };
}

/**
 * A product says one of its own resources depends on this decision, and which revision it read. The caller must be
 * able to read the decision; recording grants nothing more. Its application and resource are its own statement.
 */
export const recordConsumer = app.mutation({
  access: "workspaces.read",
  args: {
    rid: s.string(),
    application: s.object({ id: s.string({ minLength: 1, maxLength: 120 }), version: s.string({ minLength: 1, maxLength: 40 }) }),
    resource: s.object({ type: s.string({ minLength: 1, maxLength: 120 }), id: s.string({ minLength: 1, maxLength: 200 }), label: s.optional(s.string({ maxLength: 200 })) }),
    observedRevision: s.number(),
    processing: s.optional(s.string({ maxLength: 64 })),
  },
  returns: s.object({ consumer: consumerOut, decision: s.object({ rid: s.string(), status: s.string(), revision: s.number(), standing: s.string() }) }),
  capability: { name: "decision.consumer.record", description: "Say that a resource in your own product depends on this decision, and which revision of it you read (observedRevision). Needs read access to the decision; grants nothing. The answer gives the decision's status and revision now: compare before treating it as in force." },
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, args) => {
    const { rec, workspace: w } = await loadRecord(ctx, "decision", args.rid, "read");
    const p = ctx.auth.principal;
    if (!p) fail("UNAUTHORIZED", "A consumer is an authenticated principal.");
    if (!Number.isInteger(args.observedRevision) || args.observedRevision < 1 || args.observedRevision > rec.revision) fail("INVALID_ARGUMENT", `observedRevision must be a revision this decision has had (1–${rec.revision}).`);
    const key = [rec.rid, p.id, args.resource.type, args.resource.id].join("|");
    const now = Date.now();
    const [old] = await ctx.db.find(decisionConsumers, { key }, { limit: 1 });
    // The status the consumer saw at that revision: the current one if it read the current revision.
    const observedStatus = args.observedRevision === rec.revision ? rec.status : (old?.observedRevision === args.observedRevision ? old.observedStatus : "unknown");
    const fields = { principal: actorOf(ctx), application: args.application, resource: args.resource, observedRevision: args.observedRevision, observedStatus, ...(args.processing ? { processing: args.processing } : {}), lastAt: now };
    let doc;
    if (old) doc = await ctx.db.patch(decisionConsumers, old.id, { ...fields, reports: old.reports + 1 });
    else doc = await insertDoc(ctx, decisionConsumers, { key, workspaceRid: w.rid, decisionRid: rec.rid, ...fields, firstAt: now, reports: 1 });
    if (!old || old.observedRevision !== args.observedRevision || old.processing !== args.processing) {
      await record(ctx, w.rid, "decision.consumer.recorded", { kind: "decision", rid: rec.rid }, old ? pick(old, ["observedRevision", "processing"]) : undefined, { application: args.application, resource: args.resource, observedRevision: args.observedRevision, ...(args.processing ? { processing: args.processing } : {}) });
    }
    return { consumer: presentConsumer(doc, rec), decision: { rid: rec.rid, status: rec.status, revision: rec.revision, standing: decisionStanding(rec.status) } };
  },
});

export const consumers = app.query({
  access: "public",
  args: { rid: s.string() },
  returns: s.array(consumerOut),
  capability: { name: "decision.consumers", description: "The products that said they depend on this decision: each consuming principal, its application and resource (as it stated them), the revision it last read, and whether that is stale now." },
  handler: async (ctx, { rid }) => {
    const { rec } = await loadRecord(ctx, "decision", rid, "read");
    return (await ctx.db.find(decisionConsumers, { decisionRid: rec.rid })).sort((a: any, b: any) => a.firstAt - b.firstAt).map((c: any) => presentConsumer(c, rec));
  },
});
