/**
 * Cross-product promotion on FeltKit's runtime: the source adapter (ADR 018, ADR 019).
 *
 * Everything about promotion but the wire is in feltkit/_promotion.ts, shared with the AppBoundry artifact. Here,
 * Meetings is reached through app.integration("meetings"): the URL and the credential are this deployment's
 * (MEETINGS_URL, FELTKIT_CREDENTIAL_MEETINGS). An action reads the source; an internal mutation writes what it read,
 * so no caller-supplied content is ever recorded as the source. The artifact cannot use this file (it has no
 * integrations and no internal functions): artifact/feltkit/promotions.ts reads through an operator's binding instead.
 */
import { s } from "@feltdb/feltkit";
import { decisionOut } from "./_contracts.js";
import { app } from "./app.js";
import { requireWorkspace } from "./_access.js";
import { CAPABILITY, checkOf, originOf as originOfDecision, previewArgs, previewIn, previewOf, previewOut, promoteArgs, promoteOut, proposalOf, recordCheck, writeProposal, type Read, type SourceReader } from "./_promotion.js";

export { consumers, recordConsumer } from "./_promotion.js";

/**
 * Meetings (rkendel1/meetings), read over its own AppPort as this deployment's principal there. The operator declares
 * the URL and holds the credential (FELTKIT_CREDENTIAL_MEETINGS: a Meetings agent session that a Meetings administrator
 * registered). Callers never give a URL, so promotion cannot be pointed at an arbitrary host. Nothing is exposed as a
 * capability of its own: only promotions.ts calls these, after checking the caller's access to the workspace.
 */
const appportRequest = {
  protocol: s.literal("appport/1"),
  type: s.literal("request"),
  requestId: s.string(),
  capability: s.object({ name: s.string(), version: s.integer() }),
};
/** An AppPort response envelope (appport/1 §9.2), as the source sends it. */
const appportResponse = s.object({
  protocol: s.optional(s.string()),
  type: s.optional(s.string()),
  requestId: s.optional(s.string()),
  traceId: s.optional(s.string()),
  ok: s.boolean(),
  output: s.optional(s.unknown()),
  error: s.optional(s.object({ code: s.string(), message: s.string(), details: s.optional(s.unknown()), retryable: s.optional(s.boolean()) })),
  authorizationDecision: s.optional(s.unknown()),
});
const read = (input: Record<string, any>) => ({
  method: "POST" as const,
  path: "/appport",
  input: { ...appportRequest, input: s.object(input) },
  output: appportResponse,
  effect: "observation" as const,
  readOnly: true as const,
  access: "workspaces.write",
  expose: false,
});
export const meetingsApp = app.integration("meetings", {
  description: "Meetings: read a meeting's decisions and records, as this deployment's own principal there.",
  baseUrl: { env: "MEETINGS_URL", development: "http://127.0.0.1:3310" },
  credential: "credential-ref:meetings",
  timeoutMs: 10_000,
  operations: {
    manifest: read({}),
    decisions: read({ code: s.string() }),
    context: read({ code: s.string() }),
  },
});

/** One read from Meetings over its AppPort, as this deployment's principal there. Never throws: a failure is a result. */
function integrationReader(ctx: any): SourceReader {
  return async (op, capability, input): Promise<Read> => {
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
  };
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
  args: previewArgs,
  returns: previewOut,
  capability: CAPABILITY.preview,
  handler: async (ctx, { ref, meeting }) => {
    const { rid } = await ctx.runQuery({ name: "promotions:access" } as never, { ref, needed: "write" } as never) as any;
    return previewOf(integrationReader(ctx), meeting, async (application) => ctx.runQuery({ name: "promotions:promotedFrom" } as never, { workspaceRid: rid, application } as never) as any);
  },
});

export const promotedFrom = app.query({
  access: "workspaces.read",
  visibility: "internal",
  args: { workspaceRid: s.string(), application: s.string() },
  returns: s.unknown(),
  handler: async (ctx, { workspaceRid, application }) => previewIn(ctx, workspaceRid)(application),
});

/**
 * Promote a decision from Meetings into this workspace as a proposal. Collab Space reads it from Meetings itself; the
 * caller names it, nothing more. The same source decision is promoted once per workspace (asking again returns the
 * existing proposal). Whatever Meetings says its status is, here it starts as proposed.
 */
export const promote = app.action({
  access: "workspaces.write",
  args: promoteArgs,
  returns: promoteOut,
  capability: CAPABILITY.promote,
  handler: async (ctx, args) => {
    await ctx.runQuery({ name: "promotions:access" } as never, { ref: args.ref, needed: "write" } as never);
    const proposal = await proposalOf(integrationReader(ctx), "integration", args);
    return ctx.runMutation({ name: "promotions:write" } as never, proposal as never) as any;
  },
});

/** Writes the proposal. Internal: only promote calls it, with what it read from the source itself. */
export const write = app.mutation({
  access: "workspaces.write",
  visibility: "internal",
  args: { ref: s.string(), session: s.optional(s.string()), title: s.string(), statement: s.string(), origin: s.unknown() },
  returns: promoteOut,
  retry: { sequenceConflicts: 5 },
  handler: async (ctx, args) => writeProposal(ctx, args as any),
});

/**
 * Read the promoted record from its source again and record what was found. It never changes the decision: a source
 * that changed, retired its record, refused or did not answer is reported, and the people here decide what to do.
 */
export const checkSource = app.action({
  access: "workspaces.read",
  args: { rid: s.string() },
  returns: decisionOut,
  capability: CAPABILITY.checkSource,
  handler: async (ctx, { rid }) => {
    const o: any = await ctx.runQuery({ name: "promotions:originOf" } as never, { rid } as never);
    const check = await checkOf(integrationReader(ctx), o);
    return ctx.runMutation({ name: "promotions:checked" } as never, { rid, check } as never) as any;
  },
});

export const originOf = app.query({
  access: "workspaces.read",
  visibility: "internal",
  args: { rid: s.string() },
  returns: s.unknown(),
  handler: async (ctx, { rid }) => originOfDecision(ctx, rid),
});

export const checked = app.mutation({
  access: "workspaces.read",
  visibility: "internal",
  args: { rid: s.string(), check: s.unknown() },
  returns: decisionOut,
  retry: { sequenceConflicts: 10 },
  handler: async (ctx, { rid, check }) => recordCheck(ctx, rid, check as any),
});
