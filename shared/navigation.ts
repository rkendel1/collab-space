/**
 * Collab Space's navigation, as it publishes it (AppPort/ui/1, GET /v1/ui) and as it hands a person back to
 * Workplace. Pure data and string building: the browser imports it (for the Workplace link), the edge component
 * serves it, and tests validate it with @appport/protocol's own validateUiContribution.
 *
 * What is published: the surfaces every member can open. No workspace, canvas or other resource is named here:
 * a publication is the same for everyone who asks, and resource names belong to the people who may see them.
 * A surface's route is a real route of this app (src/App.tsx), and every resource address the app has lives
 * under the `workspace` surface's route (/w/...), which is how a host can tell a Collab Space resource address
 * from any other path.
 */
import { paths } from "./model.js";

export const PRODUCT_ID = "collab-space";
/** package.json "version" (tests/navigation.test.ts keeps them equal). */
export const PRODUCT_VERSION = "0.1.0";

export const UI_CONTRIBUTION = {
  protocol: "AppPort/ui/1",
  product: { id: PRODUCT_ID, version: PRODUCT_VERSION },
  surfaces: [
    { id: "workspaces", title: "Workspaces", route: "/", capabilities: [] as string[] },
    // /w alone lists workspaces too; /w/<workspace>[/c|o|s|d|m/<rid>] are the addresses of resources.
    { id: "workspace", title: "Workspace", route: "/w", capabilities: [] as string[] },
  ],
  navigation: [{ id: "workspaces", label: "Workspaces", group: "Collab Space", order: 0, surface: "workspaces" }],
  composition: { requires: [] as string[] },
} as const;

/** What the person has on screen, as Collab Space names it. Always by rid, never by slug or title. */
export type Here =
  | { surface: "workspaces" }
  | { surface: "workspace"; type: "canvas"; workspaceRid: string; id: string }
  | { surface: "workspace"; type: "session" | "decision" | "commitment"; workspaceRid: string; id: string };

const ROUTE_FOR = {
  canvas: paths.canvas,
  session: paths.session,
  decision: paths.decision,
  commitment: paths.commitment,
} as const;

/**
 * The address of Workplace's return page for this product, carrying what is on screen. `workplaceOrigin` comes
 * from this deployment's configuration (WORKPLACE_ORIGIN), never from a request, so this link can only ever lead
 * to the Workplace the operator named. It carries ids and a path: no credential, no title.
 */
export function workplaceReturnUrl(workplaceOrigin: string, here: Here): string {
  const url = new URL(`/return/${PRODUCT_ID}`, workplaceOrigin);
  url.searchParams.set("surface", here.surface);
  if (here.surface === "workspace") {
    url.searchParams.set("type", here.type);
    url.searchParams.set("id", here.id);
    url.searchParams.set("route", ROUTE_FOR[here.type](here.workspaceRid, here.id));
  }
  return url.toString();
}

/** A configured Workplace origin: https, or http on a loopback name. Anything else is no Workplace at all. */
export function parseWorkplaceOrigin(value: string | undefined): string | null {
  if (!value || value.trim() === "" || value.trim() === "none") return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]" || url.hostname.endsWith(".localhost");
  if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) return url.origin;
  return null;
}
