/**
 * Cross-product promotion (Slice 4, ADR 018, docs/CROSS-PRODUCT.md).
 *
 * Work done in another product becomes a *proposal* here, never an accepted decision. Collab Space reads the source
 * itself, as its own principal in that product, through the product's published AppPort capabilities: what a caller
 * says about a source is never recorded as the source. Acceptance stays the workspace's explicit act
 * (decisions.accept), by a person with write access. The source keeps its record; this workspace keeps a reference
 * and the decision it made about it.
 *
 * Downstream products that depend on a decision say so here (`decision.consumer.record`): which of their own
 * resources, and which revision they read. They read the decision with their own access, and must check its
 * standing again before treating it as in force: no notification is sent (AppPort events are not durable).
 */
import { fail, s } from "@feltdb/feltkit";
import { SOURCES, SOURCE_IDS, decisionStanding, meetingsDecisionState, meetingsReference, observedDigest, sourceCheckOf, standingForError } from "../shared/crossproduct.js";
import { decisionOut } from "./_contracts.js";
import { app, decisionConsumers, decisions } from "./app.js";
import { actorOf, insertDoc, newRid, pick, record, requireWorkspace, strip } from "./_access.js";
import { checkSession, presentDecision } from "./decisions.js";
import { loadRecord } from "./_continuity.js";

const sourceId = s.enum(SOURCE_IDS as ["meetings"]);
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

type Read = { ok: true; output: any; decisionId?: string; principalId?: string } | { ok: false; code: string; message: string };

/** One read from a source over its AppPort, as this deployment's principal there. Never throws: a failure is a result. */
async function readSource(ctx: any, op: "manifest" | "decisions" | "context", capability: { name: string; version: number }, input: Record<string, unknown>): Promise<Read> {
  try {
    const res: any = await ctx.integrations.invoke(`meetings.${op}`, { protocol: "appport/1", type: "request", requestId: `cs-${globalThis.crypto.randomUUID()}`, capability, input });
    if (res?.ok) return { ok: true, output: res.output, decisionId: res.authorizationDecision?.decisionId, principalId: res.authorizationDecision?.principalId };
    return { ok: false, code: res?.error?.code ?? "UNKNOWN", message: res?.error?.message ?? "The source refused." };
  } catch (error: any) {
    // A 4xx answer from the source arrives as a failed integration call (UPSTREAM_REJECTED) whose message carries the
    // AppPort response it returned: the source's own error code is what counts. Anything else (no answer, a 5xx, an
    // unknown outcome) means the source is unavailable.
    // FeltKit keeps the first 200 characters of the body, so the message may be cut: marked with "…", never padded.
    const appport = /"error":\{"code":"([A-Z_]+)","message":"((?:[^"\\]|\\.)*)(")?/.exec(String(error?.message ?? ""));
    if (error?.code === "UPSTREAM_REJECTED" && appport) return { ok: false, code: appport[1]!, message: appport[2]!.replace(/\\(.)/g, "$1").slice(0, 300) + (appport[3] ? "" : "…") };
    return { ok: false, code: error?.code === "UPSTREAM_REJECTED" ? "UPSTREAM_REJECTED" : "UNAVAILABLE", message: String(error?.message ?? error).slice(0, 300) };
  }
}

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

/** The decision as the source lists it now, and everything needed to name it. */
type Failure = { code: string; message: string };
async function readMeetingsDecision(ctx: any, code: string, id: string): Promise<{ failure: Failure } | { failure: null; manifest: any; list: { principalId?: string; decisionId?: string }; decision: any }> {
  const caps = SOURCES.meetings.capabilities;
  const manifest = await readSource(ctx, "manifest", caps.manifest, {});
  if (!manifest.ok) return { failure: { code: manifest.code, message: manifest.message } };
  const list = await readSource(ctx, "decisions", caps.decisions, { code });
  if (!list.ok) return { failure: { code: list.code, message: list.message } };
  const decision = (list.output as any[]).find((d) => d.id === id) ?? null;
  return { failure: null, manifest: manifest.output, list, decision };
}

export const access = app.query({
  access: "workspaces.read",
  visibility: "internal",
  args: { ref: s.string(), needed: s.enum(["read", "write"]) },
  returns: s.object({ rid: s.string() }),
  handler: async (ctx, { ref, needed }) => ({ rid: (await requireWorkspace(ctx, ref, needed)).workspace.rid }),
});

/** What a source offers for promotion: its decisions in one meeting, read now as this deployment's principal there. */
export const preview = app.action({
  access: "workspaces.write",
  args: { ref: s.string(), source: sourceId, meeting: s.string({ minLength: 1, maxLength: 64 }) },
  returns: s.object({
    application: s.object({ id: s.string(), version: s.string() }),
    meeting: s.object({ code: s.string(), title: s.string() }),
    decisions: s.array(s.object({ id: s.string(), text: s.string(), status: s.string(), madeBy: s.string(), at: s.number(), promoted: s.optional(s.string()) })),
    evidence: s.array(s.object({ kind: s.string(), id: s.string(), sha256: s.optional(s.string()), by: s.optional(s.string()), at: s.optional(s.number()), caption: s.optional(s.string()) })),
  }),
  capability: { name: "promotion.preview", description: "Read the decisions a meeting in Meetings holds, through Meetings' own AppPort, to choose one to promote into this workspace as a proposal. Needs write access here; Meetings decides what it shows." },
  handler: async (ctx, { ref, source, meeting }) => {
    const { rid } = await ctx.runQuery({ name: "promotions:access" } as never, { ref, needed: "write" } as never) as any;
    const caps = SOURCES[source].capabilities;
    const manifest = await readSource(ctx, "manifest", caps.manifest, {});
    if (!manifest.ok) fail("FAILED_PRECONDITION", `Meetings did not answer: ${manifest.code}: ${manifest.message}`, { reason: "source_unavailable", standing: standingForError(manifest.code) });
    const context = await readSource(ctx, "context", caps.context, { code: meeting });
    if (!context.ok) fail("FAILED_PRECONDITION", `Meetings refused: ${context.code}: ${context.message}`, { reason: "source_refused", standing: standingForError(context.code), code: context.code });
    const promoted = await ctx.runQuery({ name: "promotions:promotedFrom" } as never, { workspaceRid: rid, application: manifest.output.application.id } as never) as Record<string, string>;
    const m = context.output.meeting;
    return {
      application: { id: manifest.output.application.id, version: manifest.output.application.version },
      meeting: { code: m.code, title: m.title },
      decisions: m.decisions.map((d: any) => ({ id: d.id, text: d.text, status: d.status, madeBy: d.madeBy, at: d.at, ...(promoted[d.id] ? { promoted: promoted[d.id] } : {}) })),
      evidence: sourceEvidenceOf(m).map((e) => ({ kind: e.kind, id: e.id, ...(e.sha256 ? { sha256: e.sha256 } : {}), ...(e.by ? { by: e.by } : {}), ...(e.at ? { at: e.at } : {}), ...(e.caption ? { caption: e.caption } : {}) })),
    };
  },
});

export const promotedFrom = app.query({
  access: "workspaces.read",
  visibility: "internal",
  args: { workspaceRid: s.string(), application: s.string() },
  returns: s.unknown(),
  handler: async (ctx, { workspaceRid, application }) => {
    const out: Record<string, string> = {};
    for (const d of await ctx.db.find(decisions, { workspaceRid })) if (d.origin?.reference.application.id === application) out[d.origin.reference.resource.id] = d.rid;
    return out;
  },
});

/**
 * Promote a decision from Meetings into this workspace as a proposal. Collab Space reads it from Meetings itself; the
 * caller names it, nothing more. The same source decision is promoted once per workspace (asking again returns the
 * existing proposal). Whatever Meetings says its status is, here it starts as proposed.
 */
export const promote = app.action({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    source: sourceId,
    meeting: s.string({ minLength: 1, maxLength: 64 }),
    decision: s.string({ minLength: 1, maxLength: 128 }),
    /** Evidence the source holds (Meetings observation ids) to cite with the proposal. */
    evidence: s.optional(s.array(s.string(), { maxItems: 20 })),
    session: s.optional(s.string()),
  },
  returns: s.object({ created: s.boolean(), decision: decisionOut }),
  capability: { name: "promotion.promote", description: "Promote a decision recorded in Meetings into this workspace as a proposed decision, with a reference to it, its source line and cited evidence. Collab Space reads it from Meetings itself; acceptance is a separate act by a person (decision.accept)." },
  handler: async (ctx, args) => {
    await ctx.runQuery({ name: "promotions:access" } as never, { ref: args.ref, needed: "write" } as never);
    const read = await readMeetingsDecision(ctx, args.meeting, args.decision);
    if (read.failure) fail("FAILED_PRECONDITION", `Meetings refused: ${read.failure.code}: ${read.failure.message}`, { reason: "source_refused", standing: standingForError(read.failure.code), code: read.failure.code });
    if (!read.decision) fail("NOT_FOUND", `Meetings lists no decision ${args.decision} in meeting ${args.meeting} for this deployment.`, { reason: "source_not_listed" });
    const context = await readSource(ctx, "context", SOURCES.meetings.capabilities.context, { code: args.meeting });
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
    const readAs = read.list.principalId ?? "unknown";
    const reference = meetingsReference(read.manifest, args.meeting, read.decision, readAs);
    return ctx.runMutation({ name: "promotions:write" } as never, {
      ref: args.ref,
      ...(args.session ? { session: args.session } : {}),
      title: read.decision.text.slice(0, 200),
      statement: read.decision.text,
      origin: {
        source: "meetings",
        reference,
        sourceStatus: read.decision.status ?? "unknown",
        ...(line ? { sourceLine: { seq: line.seq, kind: line.kind, author: line.authorName, at: line.at } } : {}),
        evidence,
        readAs: { principalId: readAs, ...(read.list.decisionId ? { decisionId: read.list.decisionId } : {}) },
      },
    } as never) as any;
  },
});

/** Writes the proposal. Internal: only promote calls it, with what it read from the source itself. */
export const write = app.mutation({
  access: "workspaces.write",
  visibility: "internal",
  args: { ref: s.string(), session: s.optional(s.string()), title: s.string(), statement: s.string(), origin: s.unknown() },
  returns: s.object({ created: s.boolean(), decision: decisionOut }),
  retry: { sequenceConflicts: 5 },
  handler: async (ctx, args) => {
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
  },
});

/**
 * Read the promoted record from its source again and record what was found. It never changes the decision: a source
 * that changed, retired its record, refused or did not answer is reported, and the people here decide what to do.
 */
export const checkSource = app.action({
  access: "workspaces.read",
  args: { rid: s.string() },
  returns: decisionOut,
  capability: { name: "promotion.checksource", description: "Read a promoted decision's source again (Meetings, as this deployment's principal there) and record whether it is current, changed, retired, inaccessible or unavailable. Never changes the decision." },
  handler: async (ctx, { rid }) => {
    const o: any = await ctx.runQuery({ name: "promotions:originOf" } as never, { rid } as never);
    const code = o.reference.resource.within;
    const read = await readMeetingsDecision(ctx, code, o.reference.resource.id);
    const check = sourceCheckOf(read.failure ? { failure: read.failure } : { failure: null, decision: read.decision }, o.reference.revision.observed);
    return ctx.runMutation({ name: "promotions:checked" } as never, { rid, check } as never) as any;
  },
});

export const originOf = app.query({
  access: "workspaces.read",
  visibility: "internal",
  args: { rid: s.string() },
  returns: s.unknown(),
  handler: async (ctx, { rid }) => {
    const { rec } = await loadRecord(ctx, "decision", rid, "read");
    if (!rec.origin) fail("FAILED_PRECONDITION", "This decision was not promoted from another product.", { reason: "no_origin" });
    return rec.origin;
  },
});

export const checked = app.mutation({
  access: "workspaces.read",
  visibility: "internal",
  args: { rid: s.string(), check: s.unknown() },
  returns: decisionOut,
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, check }) => {
    const { rec, workspace: w, ref } = await loadRecord(ctx, "decision", rid, "read");
    if (!ctx.auth.principal) fail("UNAUTHORIZED", "Sign in to check a source.");
    const lastCheck = { ...(check as any), at: Date.now(), by: actorOf(ctx) };
    // A check is an observation about the source, not a change to the decision: its revision does not move.
    const after = await ctx.db.patch(decisions, rec.id, { origin: { ...rec.origin, lastCheck } });
    await record(ctx, w.rid, "decision.source.checked", { kind: "decision", rid }, rec.origin.lastCheck ? { standing: rec.origin.lastCheck.standing } : undefined, { standing: lastCheck.standing, ...(lastCheck.sourceStatus ? { sourceStatus: lastCheck.sourceStatus } : {}), ...(lastCheck.error ? { error: lastCheck.error.code } : {}) });
    return presentDecision(after, ref);
  },
});

/* ------------------------------------------------------------------ consumers */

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
