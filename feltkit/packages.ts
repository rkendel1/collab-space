/**
 * Package instances (ADR 016, docs/PACKAGES.md). Introduce a package into a workspace from its artifact's
 * manifest (appboundry.app/1), optionally showing the instance on a canvas; configure it against the contract the
 * package declares; record where the package's own host runs it; remove it. The workspace keeps a reference and a
 * configuration, never the package's code, artifact or state.
 */
import { fail, s } from "@feltdb/feltkit";
import { DEFAULT_SIZE, geometryProblem, initialRevisions, revisionProblem, urnFor } from "../shared/model.js";
import { configProblem, readPackageManifest } from "../shared/packages.js";
import { packageInstanceOut, type Out } from "./_contracts.js";
import { app, canvases, objects, packageInstances } from "./app.js";
import { actorOf, insertDoc, newRid, record, requireWorkspace, strip } from "./_access.js";

export const NOT_HELD = [
  "the package's artifact and code (identified by package.artifactSha256; distributed and installed independently)",
  "the package's state (its collections, listed in package.owns, live in the host that runs it)",
  "credentials for the package's host",
];

async function shownOn(ctx: any, workspaceRid: string, rid: string) {
  const objs = await ctx.db.find(objects, { workspaceRid });
  return objs.filter((o: any) => o.type === "app" && o.content?.instance === rid).map((o: any) => ({ object: o.rid, canvas: o.canvasRid }));
}

async function present(ctx: any, x: any): Promise<Out<typeof packageInstanceOut>> {
  return { id: urnFor("instance", x.rid), ...(strip(x) as any), shownOn: await shownOn(ctx, x.workspaceRid, x.rid), notHeld: NOT_HELD };
}

async function load(ctx: any, ref: string, rid: string, needed: "read" | "write") {
  const { workspace: w } = await requireWorkspace(ctx, ref, needed);
  const [rec] = await ctx.db.find(packageInstances, { rid }, { limit: 1 });
  if (!rec || rec.workspaceRid !== w.rid) fail("NOT_FOUND", `No package instance ${rid} in this workspace.`, { reason: "not_found", rid });
  return { w, rec };
}

function checkBase(rec: any, base: number) {
  const problem = revisionProblem(rec.revision, base);
  if (!problem) return;
  if (problem.kind === "invalid") fail("INVALID_ARGUMENT", problem.problem);
  fail("CONFLICT", `This package instance changed after revision ${base}: it is at revision ${rec.revision}. Nothing was written.`, { reason: "stale_revision", rid: rec.rid, revision: rec.revision });
}

export const introduce = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    manifest: s.string({ maxLength: 512_000 }),
    config: s.optional(s.record(s.unknown())),
    title: s.optional(s.string({ maxLength: 120 })),
    canvas: s.optional(s.string()),
    x: s.optional(s.number()),
    y: s.optional(s.number()),
  },
  returns: packageInstanceOut,
  capability: {
    name: "package.introduce",
    description:
      "Introduce a package into the workspace from its artifact's manifest.json text (appboundry.app/1, built with feltkit build --target appboundry). The workspace records a reference to that exact artifact (id, version, SHA-256 of the manifest) and this instance's configuration, checked against the package's declared contract (the arguments of <id>.instance.create). Give canvas (and x, y) to also show it on a canvas. The workspace never holds the package's code or state.",
  },
  retry: { sequenceConflicts: 3 },
  handler: async (ctx, args) => {
    const { workspace: w } = await requireWorkspace(ctx, args.ref, "write");
    const read = readPackageManifest(args.manifest);
    if ("problem" in read) fail("INVALID_ARGUMENT", read.problem, { reason: "invalid_package" });
    const config = args.config ?? {};
    const problem = configProblem(read.config, config);
    if (problem) fail("INVALID_ARGUMENT", `Configuration: ${problem}`, { reason: "invalid_config" });
    const title = (args.title ?? "").trim() || (typeof config.title === "string" && config.title.trim()) || read.package.name;
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "instance");
    const rec = await insertDoc(ctx, packageInstances, { rid, workspaceRid: w.rid, title: title.slice(0, 120), package: read.package, configSchema: read.config, config, binding: null, revision: 1, createdAt: now, createdBy: by, updatedAt: now, updatedBy: by });
    await record(ctx, w.rid, "package.introduced", { kind: "instance", rid }, undefined, { package: `${read.package.id}@${read.package.version}`, artifactSha256: read.package.artifactSha256, config }, { toRevision: 1 });
    if (args.canvas !== undefined) {
      const [c] = await ctx.db.find(canvases, { rid: args.canvas }, { limit: 1 });
      if (!c || c.workspaceRid !== w.rid) fail("NOT_FOUND", `No canvas ${args.canvas} in this workspace.`);
      const geo = { x: args.x ?? 0, y: args.y ?? 0, ...DEFAULT_SIZE.app };
      const gp = geometryProblem(geo);
      if (gp) fail("INVALID_ARGUMENT", gp);
      const top = await ctx.db.query(objects, { where: [{ field: "canvasRid", eq: c.rid }], orderBy: [{ field: "z", direction: "desc" }], limit: 1 });
      const orid = await newRid(ctx, "object");
      const o = await insertDoc(ctx, objects, { rid: orid, workspaceRid: w.rid, canvasRid: c.rid, type: "app", ...geo, z: (top.records[0]?.z ?? 0) + 1, content: { instance: rid }, revision: 1, revs: initialRevisions(1), createdAt: now, createdBy: by, updatedAt: now, updatedBy: by });
      await record(ctx, w.rid, "object.created", { kind: "object", rid: orid }, undefined, o, { toRevision: 1 });
    }
    return present(ctx, rec);
  },
});

export const list = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: s.object({ items: s.array(packageInstanceOut) }),
  capability: { name: "package.list", description: "The package instances of a workspace: each one's package reference (id, version, artifact digest, capabilities, the state it owns), configuration, binding and the canvas objects that show it." },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "read");
    const recs = await ctx.db.find(packageInstances, { workspaceRid: w.rid }, { orderBy: [{ field: "createdAt", direction: "asc" }] });
    return { items: await Promise.all(recs.map((r: any) => present(ctx, r))) };
  },
});

export const get = app.query({
  access: "public",
  args: { ref: s.string(), rid: s.string() },
  returns: packageInstanceOut,
  capability: { name: "package.get", description: "One package instance of a workspace." },
  handler: async (ctx, { ref, rid }) => present(ctx, (await load(ctx, ref, rid, "read")).rec),
});

export const configure = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), rid: s.string(), revision: s.number(), config: s.record(s.unknown()), title: s.optional(s.string({ minLength: 1, maxLength: 120 })) },
  returns: packageInstanceOut,
  capability: { name: "package.configure", description: "Replace a package instance's configuration (checked against the package's declared contract) and optionally its title. Give the revision you read; a stale one is refused." },
  handler: async (ctx, args) => {
    const { w, rec } = await load(ctx, args.ref, args.rid, "write");
    checkBase(rec, args.revision);
    const problem = configProblem(rec.configSchema, args.config);
    if (problem) fail("INVALID_ARGUMENT", `Configuration: ${problem}`, { reason: "invalid_config" });
    const after = await ctx.db.patch(packageInstances, rec.id, { config: args.config, ...(args.title ? { title: args.title } : {}), revision: rec.revision + 1, updatedAt: Date.now(), updatedBy: actorOf(ctx) });
    await record(ctx, w.rid, "package.configured", { kind: "instance", rid: rec.rid }, { config: rec.config, title: rec.title }, { config: after.config, title: after.title }, { fromRevision: rec.revision, toRevision: after.revision });
    return present(ctx, after);
  },
});

export const bind = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), rid: s.string(), revision: s.number(), endpoint: s.string({ maxLength: 500 }), instanceRef: s.string({ minLength: 1, maxLength: 200 }) },
  returns: packageInstanceOut,
  capability: { name: "package.bind", description: "Record where the package's own host runs this instance: its AppPort endpoint (http(s) URL) and the instance id the package returned from <id>.instance.create. The workspace records the reference only; it does not call the host or hold its credentials." },
  handler: async (ctx, args) => {
    const { w, rec } = await load(ctx, args.ref, args.rid, "write");
    checkBase(rec, args.revision);
    let url: URL | null = null;
    try {
      url = new URL(args.endpoint);
    } catch {
      /* refused below */
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) fail("INVALID_ARGUMENT", "endpoint is an http(s) URL without credentials.");
    const binding = { endpoint: url.toString(), instanceRef: args.instanceRef, boundAt: Date.now(), boundBy: actorOf(ctx) };
    const after = await ctx.db.patch(packageInstances, rec.id, { binding, revision: rec.revision + 1, updatedAt: binding.boundAt, updatedBy: binding.boundBy });
    await record(ctx, w.rid, "package.bound", { kind: "instance", rid: rec.rid }, { binding: rec.binding }, { binding }, { fromRevision: rec.revision, toRevision: after.revision });
    return present(ctx, after);
  },
});

export const remove = app.mutation({
  access: "workspaces.write",
  args: { ref: s.string(), rid: s.string() },
  returns: s.object({ removed: s.string() }),
  capability: { name: "package.remove", description: "Remove a package instance from the workspace (its reference and configuration). Refused while a canvas object shows it. The package, its artifact and its host's state are not touched: the workspace never owned them." },
  handler: async (ctx, { ref, rid }) => {
    const { w, rec } = await load(ctx, ref, rid, "write");
    const shown = await shownOn(ctx, w.rid, rid);
    if (shown.length) fail("FAILED_PRECONDITION", `This instance is shown by ${shown.length} canvas object(s); remove ${shown.length === 1 ? "it" : "them"} first.`, { reason: "instance_shown", objects: shown.map((x: any) => x.object) });
    await ctx.db.delete(packageInstances, rec.id);
    await record(ctx, w.rid, "package.removed", { kind: "instance", rid }, strip(rec), undefined, { fromRevision: rec.revision });
    return { removed: rid };
  },
});
