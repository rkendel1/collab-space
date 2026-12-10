/**
 * The FeltKit runtime's host module (ADR 019): this build runs on FeltKit (`feltkit dev|start|test`). Registers what
 * FeltKit provides beyond the domain (the discovery/REST edge; presence registers itself in presence.ts) and answers
 * `host:features`. The artifact has its own host module (artifact/feltkit/host.ts) under the same function name.
 */
import { app } from "./app.js";
import { featuresOut, hostFeatures, meetingsSource } from "./_host.js";

hostFeatures.host = "feltkit";
hostFeatures.edge = true;

export const features = app.query({
  access: "public",
  args: {},
  returns: featuresOut,
  capability: { name: "host.features", description: "What this installation offers beyond workspaces: presence, the discovery/REST edge, and which source products promotion can read here. Describes; grants nothing." },
  handler: async (ctx: any) => ({
    host: "feltkit" as const,
    presence: hostFeatures.presence !== null,
    edge: hostFeatures.edge,
    sources: [await meetingsSource(ctx)],
  }),
});
