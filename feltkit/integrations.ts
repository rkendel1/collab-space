/**
 * Slack and Jira. The deployment's operator configures them; the credentials stay in FeltKit and never reach a
 * browser. What the workspace may reach is an operator allowlist, so that signing in does not by itself give someone
 * the organization's Slack bot or Jira account.
 *
 *   FELTKIT_CREDENTIAL_SLACK        a Slack bot token (chat:write)
 *   COLLAB_SPACE_SLACK_CHANNELS     channels items may be posted to, comma separated (names or ids)
 *   JIRA_BASE_URL                   https://<site>.atlassian.net
 *   FELTKIT_CREDENTIAL_JIRA         base64 of "email:api-token" (or a token, with JIRA_AUTH_SCHEME=Bearer)
 *   COLLAB_SPACE_JIRA_PROJECTS      project keys that may be read and written, comma separated
 *   SLACK_API_URL                   only to point at a stand-in (default https://slack.com/api)
 *
 * FeltKit's runtime only: not part of the artifact.
 */
import { fail, s } from "@feltdb/feltkit";
import { isRid, paths, summarize, type ObjectType } from "../shared/model.js";
import { app, objects } from "./app.js";
import { requireWorkspace } from "./_access.js";

const list = (name: string) => (process.env[name] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const jiraBase = () => (process.env.JIRA_BASE_URL ?? "").trim().replace(/\/+$/, "");
const slackChannels = () => list("COLLAB_SPACE_SLACK_CHANNELS");
const jiraProjects = () => (jiraBase() ? list("COLLAB_SPACE_JIRA_PROJECTS").map((k) => k.toUpperCase()) : []);

export const slack = app.integration("slack", {
  description: "Post messages to Slack.",
  baseUrl: { env: "SLACK_API_URL", default: "https://slack.com/api" },
  credential: "credential-ref:slack",
  expose: false,
  operations: {
    post: { method: "POST", path: "/chat.postMessage", input: { channel: s.string(), text: s.string() }, output: s.record(s.unknown()), effect: "consequential", access: "integrations.use" },
  },
});

export const jira = app.integration("jira", {
  description: "Create and read Jira issues.",
  baseUrl: { env: "JIRA_BASE_URL", default: "http://jira.invalid" },
  credential: { ref: "credential-ref:jira", scheme: process.env.JIRA_AUTH_SCHEME || "Basic" },
  expose: false,
  operations: {
    create: { method: "POST", path: "/rest/api/3/issue", input: { fields: s.record(s.unknown()) }, output: s.record(s.unknown()), effect: "consequential", access: "integrations.use" },
    get: { method: "GET", path: "/rest/api/3/issue/{key}", input: { key: s.string() }, output: s.record(s.unknown()), effect: "observation", access: "integrations.use" },
  },
});

export const status = app.query({
  access: "public",
  args: {},
  returns: s.object({ slack: s.array(s.string()), jira: s.array(s.string()) }),
  description: "The Slack channels and Jira projects this installation may use.",
  handler: async (ctx) => (ctx.auth.principal ? { slack: slackChannels(), jira: jiraProjects() } : { slack: [], jira: [] }),
});

/** What the items say, read with the caller's write access: what leaves the workspace is chosen by someone who may edit it. */
export const items = app.query({
  access: "workspaces.write",
  args: { ref: s.string(), objects: s.array(s.string()) },
  returns: s.object({ workspace: s.string(), name: s.string(), items: s.array(s.object({ rid: s.string(), type: s.string(), summary: s.string(), path: s.string() })) }),
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const out = [];
    for (const rid of args.objects.slice(0, 50)) {
      const [o] = isRid("object", rid) ? await ctx.db.find(objects, { rid }, { limit: 1 }) : [];
      if (o && o.workspaceRid === w.rid) out.push({ rid, type: o.type, summary: summarize(o.type as ObjectType, o.content), path: paths.object(w.slug ?? w.rid, rid) });
    }
    return { workspace: w.rid, name: w.name, items: out };
  },
});

/** Slack reads <, > and & as markup. */
const escape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const shareToSlack = app.action({
  access: "workspaces.write",
  args: { ref: s.string(), channel: s.string(), objects: s.array(s.string()), note: s.optional(s.string({ maxLength: 1000 })), origin: s.string({ maxLength: 300 }) },
  returns: s.object({ posted: s.number() }),
  quota: { per: "principal", limit: 20, windowMs: 60_000 },
  description: "Post items of a workspace (with links back to them) to an allowed Slack channel.",
  handler: async (ctx, args) => {
    if (!slackChannels().includes(args.channel)) fail("FORBIDDEN", "That Slack channel is not allowed on this installation.");
    const found = (await ctx.runQuery({ name: "integrations:items" } as never, { ref: args.ref, objects: args.objects } as never)) as any;
    if (!found.items.length) fail("INVALID_ARGUMENT", "Choose at least one item of this workspace.");
    // Links go back to the address the sender is using; anything else is refused.
    if (!/^https?:\/\/[^\s<>|]+$/.test(args.origin)) fail("INVALID_ARGUMENT", "origin is the address of this application.");
    const who = ctx.auth.principal?.displayName ?? ctx.auth.principal?.id ?? "Someone";
    const lines = found.items.map((i: any) => `• <${args.origin}${i.path}|${escape((i.summary || i.type).replace(/\s+/g, " ").slice(0, 200)).replace(/\|/g, "/")}>`);
    const text = [`${escape(who)} shared from *${escape(found.name)}*${args.note ? `: ${escape(args.note)}` : ""}`, ...lines].join("\n");
    const answer = (await ctx.integrations.invoke("slack.post", { channel: args.channel, text })) as any;
    // Slack answers 200 with ok: false for its own refusals.
    if (answer?.ok !== true) fail("FAILED_PRECONDITION", `Slack refused the message: ${String(answer?.error ?? "unknown error").slice(0, 100)}.`);
    return { posted: found.items.length };
  },
});

const issueOut = s.object({ key: s.string(), url: s.string(), title: s.string(), status: s.string(), assignee: s.string() });

function project(keyOrProject: string): void {
  const p = keyOrProject.split("-")[0]!.toUpperCase();
  if (!jiraProjects().includes(p)) fail("FORBIDDEN", `The Jira project ${p} is not allowed on this installation.`);
}

async function readIssue(ctx: any, key: string) {
  const issue = (await ctx.integrations.invoke("jira.get", { key })) as any;
  return {
    key: String(issue.key ?? key),
    url: `${jiraBase()}/browse/${String(issue.key ?? key)}`,
    title: String(issue.fields?.summary ?? ""),
    status: String(issue.fields?.status?.name ?? ""),
    assignee: String(issue.fields?.assignee?.displayName ?? "Unassigned"),
  };
}

export const jiraIssue = app.action({
  access: "workspaces.write",
  args: { ref: s.string(), key: s.string({ maxLength: 40 }) },
  returns: issueOut,
  description: "Read one Jira issue of an allowed project.",
  handler: async (ctx, { ref, key }) => {
    await ctx.runQuery({ name: "integrations:items" } as never, { ref, objects: [] } as never);
    if (!/^[A-Za-z][A-Za-z0-9_]{0,19}-\d{1,10}$/.test(key)) fail("INVALID_ARGUMENT", "An issue key looks like ABC-123.");
    project(key);
    return readIssue(ctx, key.toUpperCase());
  },
});

export const jiraCreate = app.action({
  access: "workspaces.write",
  args: { ref: s.string(), object: s.string(), project: s.string({ maxLength: 20 }), issueType: s.optional(s.string({ maxLength: 40 })), origin: s.string({ maxLength: 300 }) },
  returns: issueOut,
  quota: { per: "principal", limit: 20, windowMs: 60_000 },
  description: "Create a Jira issue from a canvas item, linking back to it.",
  handler: async (ctx, args) => {
    const found = (await ctx.runQuery({ name: "integrations:items" } as never, { ref: args.ref, objects: [args.object] } as never)) as any;
    const item = found.items[0];
    if (!item) fail("NOT_FOUND", `No object ${args.object} in this workspace.`);
    project(args.project);
    const summary = (item.summary || "From Collab Space").replace(/\s+/g, " ").slice(0, 250);
    const body = `${item.summary}\n\nFrom Collab Space: ${args.origin}${item.path}`;
    const made = (await ctx.integrations.invoke("jira.create", {
      fields: {
        project: { key: args.project.toUpperCase() },
        issuetype: { name: args.issueType || "Task" },
        summary,
        description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: body }] }] },
      },
    })) as any;
    if (!made?.key) fail("FAILED_PRECONDITION", "Jira did not create the issue.");
    return { key: String(made.key), url: `${jiraBase()}/browse/${made.key}`, title: summary, status: "", assignee: "" };
  },
});
