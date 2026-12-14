/**
 * @mentions and notifications. Writing "@Name" in a comment tells that person; answering someone's comment tells them
 * too. Only people who have access to the workspace can be mentioned. The application sends the notification (nobody
 * holds notifications.send), and each person reads only their own inbox.
 *
 * FeltKit's runtime only: not part of the artifact.
 */
import { s } from "@feltdb/feltkit";
import { effectiveLevel } from "../shared/model.js";
import { mentioned } from "../shared/mentions.js";
import { app, changes, grants, objects } from "./app.js";
import { actorOf, requireWorkspace } from "./_access.js";
import { hostFeatures } from "./_host.js";

/** The people and agents with access to a workspace, with the name to show for each. */
async function membersOf(ctx: any, w: any): Promise<{ principalId: string; name: string }[]> {
  const active = (await ctx.db.find(grants, { workspaceRid: w.rid })).filter((g: any) => g.revokedAt === undefined && (g.expiresAt === undefined || g.expiresAt > Date.now()));
  const names = new Map<string, string>();
  // Names seen in the history, for grants made to a bare id.
  for (const c of await ctx.db.find(changes, { workspaceRid: w.rid }, { limit: 2000 })) if (c.actor.displayName) names.set(c.actor.id, c.actor.displayName);
  if (w.createdBy.displayName) names.set(w.createdBy.id, w.createdBy.displayName);
  for (const g of active) if (g.displayName) names.set(g.principalId, g.displayName);
  return [...new Set<string>([w.ownerId, ...active.map((g: any) => g.principalId)])].map((principalId) => ({ principalId, name: names.get(principalId) ?? principalId }));
}

async function canRead(ctx: any, w: any, principalId: string): Promise<boolean> {
  return effectiveLevel(w, await ctx.db.find(grants, { workspaceRid: w.rid, principalId }), principalId, Date.now()) !== "none";
}

hostFeatures.mentions = {
  onComment: async (ctx, w, comment, previousText) => {
    const text = String(comment.content.text ?? "");
    if (text === previousText) return;
    const me = actorOf(ctx);
    const members = text.includes("@") ? await membersOf(ctx, w) : [];
    const before = new Set(mentioned(previousText, members));
    const told = new Set<string>();
    const tell = async (recipient: string, type: "mention" | "reply", title: string) => {
      if (recipient === me.id || told.has(recipient) || !(await canRead(ctx, w, recipient))) return;
      told.add(recipient);
      ctx.afterCommit.notifications.send({ recipient, type, title, body: text.slice(0, 300), data: { workspace: w.rid, object: comment.content.parent ?? comment.rid } }, { as: "application" });
    };
    const who = me.displayName ?? me.id;
    for (const id of mentioned(text, members)) if (!before.has(id)) await tell(id, "mention", `${who} mentioned you in ${w.name}`);
    // A reply tells whoever started the thread, once, when it is first posted.
    if (!previousText && typeof comment.content.parent === "string") {
      const [parent] = await ctx.db.find(objects, { rid: comment.content.parent }, { limit: 1 });
      if (parent) await tell(parent.createdBy.id, "reply", `${who} replied to you in ${w.name}`);
    }
  },
};

export const members = app.query({
  access: "workspaces.write",
  args: { ref: s.string() },
  returns: s.array(s.object({ principalId: s.string(), name: s.string() })),
  description: "Who can be mentioned in a workspace.",
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "write");
    return membersOf(ctx, w);
  },
});

const item = s.object({ id: s.string(), type: s.string(), title: s.string(), body: s.string(), at: s.string(), read: s.boolean(), workspace: s.string(), object: s.string() });

export const inbox = app.query({
  access: "notifications.read",
  args: {},
  returns: s.object({ items: s.array(item), unread: s.number() }),
  capability: { name: "notification.list", description: "Your mentions and replies, newest first." },
  handler: async (ctx) => {
    const page = await ctx.services.notifications.page({ limit: 30 });
    const { count } = await ctx.services.notifications.unreadCount({ max: 99 });
    return {
      unread: count,
      items: page.items.map((n: any) => ({ id: n.id, type: n.type, title: n.title, body: n.body ?? "", at: n.createdAt, read: Boolean(n.readAt), workspace: String(n.data?.workspace ?? ""), object: String(n.data?.object ?? "") })),
    };
  },
});

export const markRead = app.mutation({
  access: "notifications.update",
  args: { id: s.optional(s.string()) },
  returns: s.object({ done: s.boolean() }),
  description: "Mark one of your notifications read, or all of them.",
  handler: async (ctx, { id }) => {
    if (id) await ctx.services.notifications.markRead(id);
    else await ctx.services.notifications.markAllRead();
    return { done: true };
  },
});
