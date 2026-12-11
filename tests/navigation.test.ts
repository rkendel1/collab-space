/**
 * The navigation publication (GET /v1/ui) and the link back to Workplace: the publication is a valid
 * AppPort/ui/1 contribution (checked by the protocol's own validator), names only real routes and no resource,
 * and every address the Workplace link carries is a real resource address under a published surface.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filterUiContribution, validateUiContribution } from "@appport/protocol";
import { createTestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { parseWorkspacePath, paths } from "../shared/model.js";
import { PRODUCT_VERSION, UI_CONTRIBUTION, parseWorkplaceOrigin, workplaceReturnUrl } from "../shared/navigation.js";

const RID = (p: string) => `${p}_${"A".repeat(22)}`;

test("the publication is a valid AppPort/ui/1 contribution, published unchanged to anyone", () => {
  const valid = validateUiContribution(UI_CONTRIBUTION);
  assert.equal(valid.product.id, "collab-space");
  assert.equal(valid.product.version, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  assert.equal(PRODUCT_VERSION, valid.product.version);
  // Nothing in it depends on a capability, so an anonymous caller (no capabilities) gets all of it.
  const anonymous = filterUiContribution(valid, []);
  assert.deepEqual(anonymous.surfaces.map((s) => s.id), ["workspaces", "workspace"]);
  assert.deepEqual(anonymous.navigation.map((n) => n.surface), ["workspaces"]);
});

test("every published route is a route the app resolves to a page, and none names a resource", () => {
  for (const surface of UI_CONTRIBUTION.surfaces) {
    // "/" and "/w" are the workspace list (src/App.tsx renders Home for any path that is not a workspace address).
    assert.equal(parseWorkspacePath(surface.route), null, surface.route);
    assert.doesNotMatch(surface.route, /[A-Za-z]{2}_[A-Za-z0-9_-]{22}/);
  }
  assert.doesNotMatch(JSON.stringify(UI_CONTRIBUTION), /_[A-Za-z0-9_-]{22}/);
});

test("the Workplace link carries a real resource address, under the published workspace surface, by rid", () => {
  const ws = RID("ws");
  for (const [type, rid, key] of [["canvas", RID("cv"), "canvas"], ["decision", RID("dc"), "decision"], ["session", RID("se"), "session"], ["commitment", RID("cm"), "commitment"]] as const) {
    const url = new URL(workplaceReturnUrl("https://workplace.example", { surface: "workspace", type, workspaceRid: ws, id: rid }));
    assert.equal(url.origin, "https://workplace.example");
    assert.equal(url.pathname, "/return/collab-space");
    assert.equal(url.searchParams.get("surface"), "workspace");
    assert.equal(url.searchParams.get("type"), type);
    assert.equal(url.searchParams.get("id"), rid);
    const route = url.searchParams.get("route")!;
    assert.ok(route.startsWith("/w/"), route);
    const parsed = parseWorkspacePath(route)!;
    assert.equal(parsed.ref, ws);
    assert.equal((parsed as Record<string, unknown>)[key], rid);
    assert.deepEqual([...url.searchParams.keys()].sort(), ["id", "route", "surface", "type"]);
  }
  const home = new URL(workplaceReturnUrl("https://workplace.example", { surface: "workspaces" }));
  assert.deepEqual([...home.searchParams.keys()], ["surface"]);
  assert.equal(paths.canvas(ws, RID("cv")), `/w/${ws}/c/${RID("cv")}`);
});

test("only a configured https (or loopback http) origin is a Workplace", () => {
  assert.equal(parseWorkplaceOrigin("https://workplace.example"), "https://workplace.example");
  assert.equal(parseWorkplaceOrigin("http://workplace.localhost:3100"), "http://workplace.localhost:3100");
  for (const bad of [undefined, "", "none", "http://workplace.example", "https://u:p@workplace.example", "https://workplace.example/path", "https://workplace.example/?next=x", "javascript:alert(1)", "workplace.example"]) {
    assert.equal(parseWorkplaceOrigin(bad), null, String(bad));
  }
});

test("navigation:workplace reports no Workplace unless the operator configured one", async () => {
  const t = await createTestApp();
  try {
    const expected = { origin: parseWorkplaceOrigin(process.env.WORKPLACE_ORIGIN) };
    assert.deepEqual(await t.as("lin").query(api.navigation.workplace, {}), expected);
    // Public configuration: the same answer without signing in, and nothing about the caller in it.
    assert.deepEqual(await t.query(api.navigation.workplace, {}), expected);
  } finally {
    await t.close();
  }
});
