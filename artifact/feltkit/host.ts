/**
 * The AppBoundry artifact's host module (ADR 019): this build runs as an `appboundry.app/1` artifact. No presence
 * (no lease or channel interface), no discovery/REST edge (AppBoundry 1.16 runs no components). Sources are read
 * through capabilities@1; what this installation's operator bound and granted is the host's to say
 * (`ctx.capabilities.list()`, read-only, never authority).
 */
import { SOURCES } from "../../shared/crossproduct.js";
import { app } from "../../feltkit/app.js";
import { featuresOut, hostFeatures, SOURCE_STATUSES } from "../../feltkit/_host.js";

hostFeatures.host = "appboundry";
hostFeatures.edge = false;

export const features = app.query({
  access: "public",
  args: {},
  returns: featuresOut,
  capability: { name: "host.features", description: "What this installation offers beyond workspaces: presence, the discovery/REST edge, and which source products promotion can read here. Describes; grants nothing." },
  handler: async (ctx: any) => {
    const listed: Array<{ name: string; status: string; provider?: { applicationId: string } }> = await ctx.capabilities.list();
    const needed: string[] = Object.values(SOURCES.meetings.capabilities).map((c) => c.name);
    const mine = listed.filter((r) => needed.includes(r.name));
    const status: (typeof SOURCE_STATUSES)[number] = mine.length === needed.length && mine.every((r) => r.status === "granted") ? "available" : mine.some((r) => r.status === "offered" || r.status === "granted") ? "not_granted" : "not_configured";
    const provider = mine.find((r) => r.provider)?.provider?.applicationId;
    return {
      host: "appboundry" as const,
      presence: false,
      edge: false,
      sources: [{ id: "meetings", via: "capability" as const, status, detail: `${needed.map((n) => `${n}: ${mine.find((r) => r.name === n)?.status ?? "not declared"}`).join(", ")}${provider ? ` (provider ${provider})` : ""}` }],
    };
  },
});
