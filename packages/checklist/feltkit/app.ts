/**
 * Checklist: an independent package (Collab Space docs/PACKAGES.md). It owns its state (checklists and their
 * items) and knows nothing about workspaces, canvases or Collab Space. A host creates an instance through the
 * `checklist.instance.create` capability; that capability's argument schema is the instance configuration
 * contract a composing environment reads from the artifact's manifest.
 */
import { feltkit, fail, s } from "@feltdb/feltkit";

export const app = feltkit({
  name: "checklist",
  version: "1.0.0",
  description: "Checklists with items that can be checked off. Each instance is one checklist, configured with a title and an optional item limit.",
  roles: { member: ["checklist.*"] },
  dev: { users: [{ id: "ada", name: "Ada Lovelace", roles: ["member"] }, { id: "lin", name: "Lin Chen", roles: ["member"] }] },
});

export const checklists = app.collection(
  "checklists",
  { title: s.string({ minLength: 1, maxLength: 120 }), maxItems: s.number(), createdBy: s.string(), createdAt: s.number() },
);
export const items = app.collection(
  "items",
  { checklist: s.string(), text: s.string({ minLength: 1, maxLength: 500 }), done: s.boolean(), createdAt: s.number() },
  { indexes: [{ fields: ["checklist"] }] },
);

const instanceOut = s.object({ instance: s.string(), title: s.string(), maxItems: s.number(), items: s.array(s.object({ id: s.string(), text: s.string(), done: s.boolean() })) });

async function load(ctx: any, instance: string) {
  const c = await ctx.db.get(checklists, instance).catch(() => null);
  if (!c) fail("NOT_FOUND", `No checklist ${instance}.`);
  const page = await ctx.db.query(items, { where: [{ field: "checklist", eq: instance }], orderBy: [{ field: "createdAt", direction: "asc" }], limit: 500 });
  return { instance, title: c.title, maxItems: c.maxItems, items: page.records.map((x: any) => ({ id: x.id, text: x.text, done: x.done })) };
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
  args: { instance: s.string(), text: s.string({ minLength: 1, maxLength: 500 }) },
  returns: instanceOut,
  capability: { name: "checklist.item.add", description: "Add an item to a checklist instance." },
  handler: async (ctx, { instance, text }) => {
    const current = await load(ctx, instance);
    if (current.items.length >= current.maxItems) fail("FAILED_PRECONDITION", `This checklist holds at most ${current.maxItems} items.`);
    await ctx.db.insert(items, { checklist: instance, text, done: false, createdAt: Date.now() });
    return load(ctx, instance);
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
