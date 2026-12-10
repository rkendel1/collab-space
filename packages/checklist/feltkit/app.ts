/**
 * Checklist: an independent package (Collab Space docs/PACKAGES.md). It owns its state (checklists and their
 * items) and knows nothing about workspaces, canvases or Collab Space. A host creates an instance through the
 * `checklist.instance.create` capability; that capability's argument schema is the instance configuration
 * contract a composing environment reads from the artifact's manifest.
 *
 * 1.1.0: an item may rest on a decision made elsewhere (its `basis`). The package requires two capabilities by AppPort
 * name, `decision.get@1` and `decision.consumer.record@1`, never a provider: the operator of the host binds them to
 * whichever application provides them, with a credential that application issued. The item stays the package's own;
 * the decision stays its provider's. The package keeps only a reference (provider, decision id, the revision and status
 * it read) and checks it again on request: a cached reading is never taken as current.
 */
import { feltkit, fail, s } from "@feltdb/feltkit";

export const app = feltkit({
  name: "checklist",
  version: "1.1.0",
  description: "Checklists with items that can be checked off. Each instance is one checklist, configured with a title and an optional item limit.",
  roles: { member: ["checklist.*"] },
  dev: { users: [{ id: "ada", name: "Ada Lovelace", roles: ["member"] }, { id: "lin", name: "Lin Chen", roles: ["member"] }] },
  requires: [
    { name: "decision.get", versions: "1", purpose: "read a decision an item rests on, with its status and revision" },
    { name: "decision.consumer.record", versions: "1", purpose: "tell the decision's provider which item depends on it and which revision it read" },
  ],
});

/** What an item's basis is, as last read: only `current` means the decision is accepted and in force now. */
const STANDINGS = ["current", "historical", "rejected", "proposed", "inaccessible", "unavailable"] as const;
const basis = s.object({
  /** The application that provides the decision, as the operator's binding names it. */
  provider: s.string(),
  decision: s.string(),
  /** The provider's container for it (a workspace), as the provider reported it. */
  within: s.optional(s.string()),
  /** The decision's title when it was last read: a label for people, never the decision itself. */
  label: s.string(),
  revision: s.number(),
  status: s.string(),
  standing: s.enum(STANDINGS),
  readAt: s.number(),
  /** Whether the provider accepted this item's consumer record (it may refuse; the item is unaffected). */
  reported: s.boolean(),
  error: s.optional(s.object({ code: s.string(), message: s.string() })),
});

export const checklists = app.collection(
  "checklists",
  { title: s.string({ minLength: 1, maxLength: 120 }), maxItems: s.number(), createdBy: s.string(), createdAt: s.number() },
);
export const items = app.collection(
  "items",
  { checklist: s.string(), text: s.string({ minLength: 1, maxLength: 500 }), done: s.boolean(), createdAt: s.number(), createdBy: s.optional(s.string()), basis: s.optional(basis) },
  { indexes: [{ fields: ["checklist"] }] },
);

const itemOut = s.object({ id: s.string(), text: s.string(), done: s.boolean(), createdBy: s.optional(s.string()), basis: s.optional(basis) });
const instanceOut = s.object({ instance: s.string(), title: s.string(), maxItems: s.number(), items: s.array(itemOut) });

function standingOf(status: string): (typeof STANDINGS)[number] {
  return status === "accepted" ? "current" : status === "superseded" ? "historical" : status === "rejected" ? "rejected" : "proposed";
}

/** Read the decision from its provider now. Returns what was read, or why nothing could be. Never throws for the provider's answer. */
async function readDecision(ctx: any, decision: string, key: string) {
  const provider = ((await ctx.capabilities.list()) as any[]).find((c) => c.name === "decision.get")?.provider?.applicationId ?? "unbound";
  const out: any = await ctx.capabilities.invoke("decision.get", { rid: decision }, { idempotencyKey: key });
  if (out.outcome === "succeeded") return { provider, ok: true as const, value: out.value };
  const error = out.outcome === "unknown" ? { code: "OUTCOME_UNKNOWN", message: out.reason } : out.error;
  const inaccessible = ["NOT_FOUND", "FORBIDDEN", "UNAUTHORIZED", "UNAUTHENTICATED", "NOT_GRANTED"].includes(error.code);
  return { provider, ok: false as const, standing: (inaccessible ? "inaccessible" : "unavailable") as "inaccessible" | "unavailable", error: { code: String(error.code), message: String(error.message).slice(0, 300) } };
}

/** Tell the provider which item depends on the decision and what revision was read. Its refusal does not undo the item. */
async function report(ctx: any, itemId: string, text: string, done: boolean, decision: string, revision: number, key: string): Promise<boolean> {
  const out: any = await ctx.capabilities.invoke("decision.consumer.record", {
    rid: decision,
    application: { id: "checklist", version: "1.1.0" },
    resource: { type: "checklist.item", id: itemId, label: text.slice(0, 200) },
    observedRevision: revision,
    processing: done ? "done" : "open",
  }, { idempotencyKey: key });
  return out.outcome === "succeeded";
}

async function load(ctx: any, instance: string) {
  const c = await ctx.db.get(checklists, instance).catch(() => null);
  if (!c) fail("NOT_FOUND", `No checklist ${instance}.`);
  const page = await ctx.db.query(items, { where: [{ field: "checklist", eq: instance }], orderBy: [{ field: "createdAt", direction: "asc" }], limit: 500 });
  return { instance, title: c.title, maxItems: c.maxItems, items: page.records.map((x: any) => ({ id: x.id, text: x.text, done: x.done, ...(x.createdBy ? { createdBy: x.createdBy } : {}), ...(x.basis ? { basis: x.basis } : {}) })) };
}

/** The configuration contract: { title, maxItems? }. */
export const createInstance = app.mutation({
  access: "checklist.write",
  args: { title: s.string({ minLength: 1, maxLength: 120 }), maxItems: s.optional(s.number({ minimum: 1, maximum: 500 })) },
  returns: s.object({ instance: s.string() }),
  capability: { name: "checklist.instance.create", description: "Create a checklist instance. Arguments are the instance configuration: title (required), maxItems (1-500, default 50)." },
  handler: async (ctx, args) => {
    const instance = await ctx.db.insert(checklists, { title: args.title, maxItems: args.maxItems ?? 50, createdBy: ctx.auth.principal?.id ?? "anonymous", createdAt: Date.now() });
    return { instance };
  },
});

export const get = app.query({
  access: "checklist.read",
  args: { instance: s.string() },
  returns: instanceOut,
  capability: { name: "checklist.instance.get", description: "A checklist instance with its items." },
  handler: async (ctx, { instance }) => load(ctx, instance),
});

export const addItem = app.mutation({
  access: "checklist.write",
  args: { instance: s.string(), text: s.string({ minLength: 1, maxLength: 500 }), basis: s.optional(s.object({ decision: s.string({ minLength: 1, maxLength: 64 }) })) },
  returns: instanceOut,
  capability: { name: "checklist.item.add", description: "Add an item to a checklist instance, optionally resting on a decision (basis.decision): the decision is read from its provider now and must be accepted and in force." },
  handler: async (ctx, { instance, text, basis: on }) => {
    const current = await load(ctx, instance);
    if (current.items.length >= current.maxItems) fail("FAILED_PRECONDITION", `This checklist holds at most ${current.maxItems} items.`);
    const now = Date.now();
    const by = ctx.auth.principal?.id;
    if (!on) {
      await ctx.db.insert(items, { checklist: instance, text, done: false, createdAt: now, ...(by ? { createdBy: by } : {}) });
      return load(ctx, instance);
    }
    const read = await readDecision(ctx, on.decision, `basis-read:${instance}:${on.decision}:${now}`);
    if (!read.ok) fail("FAILED_PRECONDITION", `The decision could not be read from ${read.provider}: ${read.error.code}: ${read.error.message}`, { reason: read.standing, code: read.error.code });
    const d = read.value;
    if (d.status !== "accepted") fail("FAILED_PRECONDITION", `The decision is ${d.status}, not accepted: an item rests only on a decision in force.`, { reason: "not_in_force", status: d.status });
    const id = await ctx.db.insert(items, {
      checklist: instance, text, done: false, createdAt: now, ...(by ? { createdBy: by } : {}),
      basis: { provider: read.provider, decision: d.rid, within: d.workspaceRid, label: String(d.title).slice(0, 200), revision: d.revision, status: d.status, standing: standingOf(d.status), readAt: now, reported: false },
    });
    const reported = await report(ctx, id, text, false, d.rid, d.revision, `basis-report:${id}:${d.revision}:${now}`);
    if (reported) await ctx.db.patch(items, id, { basis: { ...(await ctx.db.get(items, id)).basis, reported } });
    return load(ctx, instance);
  },
});

/**
 * Read an item's decision from its provider again and record what it is now: current, historical (superseded),
 * rejected, inaccessible (the provider refused this application) or unavailable (no answer). The item's own text and
 * state never change here; the decision is never changed by this package.
 */
export const checkBasis = app.mutation({
  access: "checklist.read",
  args: { instance: s.string(), item: s.string() },
  returns: itemOut,
  capability: { name: "checklist.item.checkbasis", description: "Read the decision an item rests on from its provider again, and record whether it is still current, historical (superseded), rejected, inaccessible or unavailable." },
  handler: async (ctx, { instance, item }) => {
    const x = await ctx.db.get(items, item).catch(() => null);
    if (!x || x.checklist !== instance) fail("NOT_FOUND", `No item ${item} in ${instance}.`);
    if (!x.basis) fail("FAILED_PRECONDITION", "This item rests on no decision.");
    const now = Date.now();
    const read = await readDecision(ctx, x.basis.decision, `basis-read:${item}:${now}`);
    let next;
    if (!read.ok) {
      next = { ...x.basis, standing: read.standing, readAt: now, error: read.error };
    } else {
      const d = read.value;
      const { error: _e, ...prev } = x.basis;
      next = { ...prev, label: String(d.title).slice(0, 200), revision: d.revision, status: d.status, standing: standingOf(d.status), readAt: now };
      next.reported = await report(ctx, item, x.text, x.done, d.rid, d.revision, `basis-report:${item}:${d.revision}:${now}`);
    }
    await ctx.db.patch(items, item, { basis: next });
    const after = await ctx.db.get(items, item);
    return { id: after.id, text: after.text, done: after.done, ...(after.createdBy ? { createdBy: after.createdBy } : {}), basis: after.basis };
  },
});

export const setDone = app.mutation({
  access: "checklist.write",
  args: { instance: s.string(), item: s.string(), done: s.boolean() },
  returns: instanceOut,
  capability: { name: "checklist.item.set", description: "Check or uncheck an item." },
  handler: async (ctx, { instance, item, done }) => {
    const x = await ctx.db.get(items, item).catch(() => null);
    if (!x || x.checklist !== instance) fail("NOT_FOUND", `No item ${item} in ${instance}.`);
    await ctx.db.patch(items, item, { done });
    return load(ctx, instance);
  },
});
