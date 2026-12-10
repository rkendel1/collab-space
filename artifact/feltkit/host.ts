/**
 * The AppBoundry artifact's host module (ADR 019): this build runs as an `appboundry.app/1` artifact. No presence
 * (no lease or channel interface), no discovery/REST edge (AppBoundry 1.16 runs no components). Sources are read
 * through capabilities@1; what this installation's operator bound and granted is the host's to say
 * (`ctx.capabilities.list()`, read-only, never authority).
 */
import { app } from "../../feltkit/app.js";
import { featuresOut, hostFeatures, meetingsSource } from "../../feltkit/_host.js";

hostFeatures.host = "appboundry";
hostFeatures.edge = false;

export const features = app.query({
  access: "public",
  args: {},
  returns: featuresOut,
  capability: { name: "host.features", description: "What this installation offers beyond workspaces: presence, the discovery/REST edge, and which source products promotion can read here. Describes; grants nothing." },
  handler: async (ctx: any) => ({
    host: "appboundry" as const,
    presence: false,
    edge: false,
    sources: [await meetingsSource(ctx)],
  }),
});
