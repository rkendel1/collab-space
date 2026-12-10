/**
 * What the host running this build provides beyond the domain (ADR 019). Collab Space has one domain implementation
 * that runs on two hosts: FeltKit's runtime (`feltkit dev|start`) and AppBoundry (an `appboundry.app/1` artifact
 * built from artifact/). A few features exist on only one of them. The domain modules never name a host's API for
 * those features: the modules that exist on only one host register them here when they load, and the domain asks.
 *
 *   presence     FeltKit presence leases and the cursor channel (feltkit/presence.ts). Absent in the artifact: an
 *                AppBoundry host has no lease or channel interface.
 *   edge         the discovery/REST component (components/discovery.ts: /.well-known/collab-space, /w/, /v1/).
 *                FeltKit runs it; AppBoundry 1.16 runs no components (a companion host would), so the artifact does
 *                not declare it.
 *   host         which host this build is for: set by feltkit/host.ts (FeltKit) or artifact/feltkit/host.ts.
 *
 * Registration happens when a module is evaluated, before any call is served, the same way in Node and in the
 * artifact's guest. Nothing here is state: it describes the build.
 */
import { s } from "@feltdb/feltkit";

export type HostKind = "feltkit" | "appboundry";

export const hostFeatures: {
  host: HostKind | null;
  presence: { endIfNoAccess: (ctx: any, workspace: { rid: string; ownerId: string; visibility: string }, principalId: string) => Promise<number> } | null;
  edge: boolean;
} = { host: null, presence: null, edge: false };


/**
 * `host:features`: what this installation offers beyond the domain, for the UI and for agents, so that they show
 * "not available here" or "not configured here" instead of failing. Describes; never authorizes. A source's status:
 *   available       the host can reach it (FeltKit: the integration is declared; AppBoundry: bound and granted)
 *   not_granted     AppBoundry: a provider is bound, but no grant lets this application invoke it
 *   not_configured  AppBoundry: no provider is bound for it on this installation
 */
export const SOURCE_STATUSES = ["available", "not_granted", "not_configured"] as const;
export const featuresOut = s.object({
  host: s.enum(["feltkit", "appboundry"]),
  presence: s.boolean(),
  edge: s.boolean(),
  sources: s.array(s.object({ id: s.string(), via: s.enum(["integration", "capability"]), status: s.enum(SOURCE_STATUSES), detail: s.optional(s.string()) })),
});
