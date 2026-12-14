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
import { SOURCES } from "../shared/crossproduct.js";

export type HostKind = "feltkit" | "appboundry";

export const hostFeatures: {
  host: HostKind | null;
  presence: { endIfNoAccess: (ctx: any, workspace: { rid: string; ownerId: string; visibility: string }, principalId: string) => Promise<number> } | null;
  edge: boolean;
  /** Uploaded files (feltkit/media.ts): refuses content naming a file that is not this workspace's. */
  media: { check: (ctx: any, workspaceRid: string, fileId: string) => Promise<void> } | null;
  /** Tells people they were mentioned or answered in a comment (feltkit/mentions.ts). */
  mentions: { onComment: (ctx: any, workspace: any, comment: any, previousText: string) => Promise<void> } | null;
} = { host: null, presence: null, edge: false, media: null, mentions: null };


/**
 * `host:features`: what this installation offers beyond the domain, for the UI and for agents, so that they show
 * "not available here" or "not configured here" instead of failing. Describes; never authorizes. A source's status,
 * the same on both runtimes (capabilities@1, `ctx.capabilities.list()`):
 *   available       bound and granted (whether the provider answers is known only per read)
 *   not_granted     a provider is bound, but no grant lets this application invoke it
 *   not_configured  no provider is bound for it on this installation, or this runtime serves no capabilities@1
 */
export const SOURCE_STATUSES = ["available", "not_granted", "not_configured"] as const;
export const featuresOut = s.object({
  host: s.enum(["feltkit", "appboundry"]),
  presence: s.boolean(),
  edge: s.boolean(),
  sources: s.array(s.object({ id: s.string(), via: s.enum(["integration", "capability"]), status: s.enum(SOURCE_STATUSES), detail: s.optional(s.string()) })),
});

/** Meetings as a source here, from what the runtime says this installation bound and granted. Discovery, never authority. */
export async function meetingsSource(ctx: any): Promise<{ id: string; via: "capability"; status: (typeof SOURCE_STATUSES)[number]; detail: string }> {
  const needed: string[] = Object.values(SOURCES.meetings.capabilities).map((c) => c.name);
  let listed: Array<{ name: string; status: string; provider?: { applicationId: string } }>;
  try {
    listed = await ctx.capabilities.list();
  } catch (error: any) {
    // FeltKit before capabilities@1 on its own runtime (0.6.3 and earlier) refuses with CONFIGURATION.
    return { id: "meetings", via: "capability", status: "not_configured", detail: `this runtime does not serve capabilities@1 (${String(error?.code ?? error?.message ?? error)}): upgrade FeltKit (docs/MIGRATION-SLICE-6.md)` };
  }
  const mine = listed.filter((r) => needed.includes(r.name));
  const status = mine.length === needed.length && mine.every((r) => r.status === "granted") ? "available" : mine.some((r) => r.status === "offered" || r.status === "granted") ? "not_granted" : "not_configured";
  const provider = mine.find((r) => r.provider)?.provider?.applicationId;
  return { id: "meetings", via: "capability", status, detail: `${needed.map((n) => `${n}: ${mine.find((r) => r.name === n)?.status ?? "not declared"}`).join(", ")}${provider ? ` (provider ${provider})` : ""}` };
}
