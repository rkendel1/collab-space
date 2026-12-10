/**
 * The FeltKit runtime's host module (ADR 019): this build runs on FeltKit (`feltkit dev|start|test`). Registers what
 * FeltKit provides beyond the domain (the discovery/REST edge; presence registers itself in presence.ts) and answers
 * `host:features`. The artifact has its own host module (artifact/feltkit/host.ts) under the same function name.
 */
import { app } from "./app.js";
import { featuresOut, hostFeatures } from "./_host.js";

hostFeatures.host = "feltkit";
hostFeatures.edge = true;

export const features = app.query({
  access: "public",
  args: {},
  returns: featuresOut,
  capability: { name: "host.features", description: "What this installation offers beyond workspaces: presence, the discovery/REST edge, and which source products promotion can read here. Describes; grants nothing." },
  handler: async () => ({
    host: "feltkit" as const,
    presence: hostFeatures.presence !== null,
    edge: hostFeatures.edge,
    // FeltKit reaches Meetings through this deployment's integration (MEETINGS_URL, FELTKIT_CREDENTIAL_MEETINGS):
    // declared in code, so it is available here; whether Meetings answers is known only per read.
    sources: [{ id: "meetings", via: "integration" as const, status: "available" as const, detail: "app.integration(\"meetings\")" }],
  }),
});
