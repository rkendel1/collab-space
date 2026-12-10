/**
 * Cross-product promotion on AppBoundry: the source adapter (ADR 019). The only backend module of the artifact that
 * is not the FeltKit project's own file: everything about promotion but the wire is feltkit/_promotion.ts, shared.
 *
 * Meetings is reached through capabilities@1 (`ctx.capabilities.invoke`): the artifact declares what it requires
 * (feltkit/app.ts `requires`), and the operator binds each requirement to a provider and grants it (appboundry run
 * --capabilities). The artifact never holds an endpoint or a credential; the host records every call in its outbound
 * ledger before sending, and Meetings authorizes the binding's credential itself.
 *
 * An artifact has no internal functions (every manifest function is callable), so a read and the write it justifies
 * happen in **one mutation** (capabilities.invoke is allowed in a mutation): nothing a caller supplies is recorded as
 * the source. The actions keep the public contract of the FeltKit build (same names, kinds, arguments, results and
 * AppPort capabilities), so the UI and agents use one interface on both hosts.
 */
import { s } from "@feltdb/feltkit";
import { decisionOut } from "../../feltkit/_contracts.js";
import { app } from "../../feltkit/app.js";
import { requireWorkspace } from "../../feltkit/_access.js";
import { CAPABILITY, NOT_CONFIGURED, checkOf, originOf, previewArgs, previewIn, previewOf, previewOut, promoteArgs, promoteOut, proposalOf, recordCheck, writeProposal, type Read, type SourceReader } from "../../feltkit/_promotion.js";

export { consumers, recordConsumer } from "../../feltkit/_promotion.js";

/** Host refusals that mean "this installation has no usable binding", as opposed to a refusal by the source. */
const UNCONFIGURED = new Set(["CAPABILITY_UNAVAILABLE", "NOT_GRANTED", "NOT_DECLARED"]);

/**
 * One read from Meetings through the operator's binding. Never throws: a failure is a result. The idempotency key is
 * fresh per read: a read is an observation, and replaying an earlier answer would hide a change at the source.
 */
function capabilityReader(ctx: any): SourceReader {
  return async (_op, capability, input): Promise<Read> => {
    const key = `cs.${capability.name}.${await ctx.crypto.token(16)}`;
    const r = await ctx.capabilities.invoke(capability.name, input, { idempotencyKey: key });
    if (r.outcome === "succeeded") return { ok: true, output: r.value, outboundId: r.outboundId };
    if (r.outcome === "refused") {
      if (UNCONFIGURED.has(r.error?.code)) return { ok: false, code: NOT_CONFIGURED, message: `${r.error.code}: ${r.error.message}` };
      return { ok: false, code: r.error?.code ?? "REFUSED", message: r.error?.message ?? "The host refused the call." };
    }
    // failed: the provider answered with an error (its own code), or provably never received the request (UNAVAILABLE).
    if (r.outcome === "failed") return { ok: false, code: r.error?.code ?? "UNAVAILABLE", message: String(r.error?.message ?? "The source refused.").slice(0, 300) };
    // unknown: sent, no answer. For a read, that is "unavailable"; nothing is assumed about what the source holds.
    return { ok: false, code: "UNAVAILABLE", message: String(r.reason ?? "No answer from the source.").slice(0, 300) };
  };
}

/* The work: one mutation each, reading the source and writing what it read, in the same transaction. */

export const readSource = app.mutation({
  access: "workspaces.write",
  args: previewArgs,
  returns: previewOut,
  description: "promotion.preview's work in the artifact: reads Meetings through the operator's binding. Writes nothing of Collab Space's (the host records the call).",
  handler: async (ctx, { ref, meeting }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "write");
    return previewOf(capabilityReader(ctx), meeting, previewIn(ctx, w.rid));
  },
});

export const promoteFromSource = app.mutation({
  access: "workspaces.write",
  args: promoteArgs,
  returns: promoteOut,
  description: "promotion.promote's work in the artifact: reads the Meetings decision through the operator's binding and writes the proposal in one transaction.",
  handler: async (ctx, args) => {
    await requireWorkspace(ctx, args.ref, "write");
    return writeProposal(ctx, await proposalOf(capabilityReader(ctx), "capability", args));
  },
});

export const checkSourceNow = app.mutation({
  access: "workspaces.read",
  args: { rid: s.string() },
  returns: decisionOut,
  description: "promotion.checksource's work in the artifact: reads the source again through the operator's binding and records what it found. Never changes the decision.",
  handler: async (ctx, { rid }) => recordCheck(ctx, rid, await checkOf(capabilityReader(ctx), await originOf(ctx, rid))),
});

/* The public contract, as on FeltKit. */

export const preview = app.action({
  access: "workspaces.write",
  args: previewArgs,
  returns: previewOut,
  capability: CAPABILITY.preview,
  handler: async (ctx, args) => ctx.runMutation({ name: "promotions:readSource" } as never, args as never) as any,
});

export const promote = app.action({
  access: "workspaces.write",
  args: promoteArgs,
  returns: promoteOut,
  capability: CAPABILITY.promote,
  handler: async (ctx, args) => ctx.runMutation({ name: "promotions:promoteFromSource" } as never, args as never) as any,
});

export const checkSource = app.action({
  access: "workspaces.read",
  args: { rid: s.string() },
  returns: decisionOut,
  capability: CAPABILITY.checkSource,
  handler: async (ctx, args) => ctx.runMutation({ name: "promotions:checkSourceNow" } as never, args as never) as any,
});
