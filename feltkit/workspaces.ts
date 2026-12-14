/**
 * Workspaces: identity, metadata, discovery description, capabilities, history, export and import.
 *
 * Reads are `access: "public"` at the FeltKit layer so that a public workspace can be read anonymously;
 * every one of them then calls requireWorkspace(), which decides from FeltDB records whether this caller
 * may read this workspace. Writes need FeltKit's `workspaces.write` (or `.create`) permission *and* the
 * workspace's own grant.
 */
import { fail, s } from "@feltdb/feltkit";
import { API_VERSION, DISCOVERY_PROTOCOL, EXPORT_FORMAT, EXPORT_FORMATS_ACCEPTED, atLeast, initialRevisions, paths, slugProblem, slugify, urnFor, type AccessLevel } from "../shared/model.js";
import { type Out, capabilitiesOut, changeOut, exportOut, workspaceOut } from "./_contracts.js";
import { hostFeatures } from "./_host.js";
import { app, canvases, changes, commitments, decisionConsumers, decisions, grants, objects, packageInstances, relationships, sessions, slugAliases, workspaces } from "./app.js";
import { actorOf, clampLimit, findWorkspace, levelOn, newRid, presentChange, record, requireWorkspace, strip, type WorkspaceDoc, insertDoc } from "./_access.js";

/** The published shape of a workspace: identity, addresses (paths only; the edge adds the origin), and the caller's level. */
export function present(w: Omit<WorkspaceDoc, "id" | "__version">, level: AccessLevel): Out<typeof workspaceOut> {
  const ref = w.slug ?? w.rid;
  return {
    id: urnFor("workspace", w.rid),
    rid: w.rid,
    slug: w.slug ?? null,
    name: w.name,
    description: w.description,
    visibility: w.visibility,
    ownerId: w.ownerId,
    config: w.config,
    createdAt: w.createdAt,
    createdBy: w.createdBy,
    updatedAt: w.updatedAt,
    updatedBy: w.updatedBy,
    importedFrom: w.importedFrom ?? null,
    access: { level },
    paths: { canonical: paths.workspace(ref), permalink: paths.workspace(w.rid), api: paths.api(w.rid) },
  };
}

async function uniqueSlug(ctx: any, base: string): Promise<string | undefined> {
  if (!base) return undefined;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 44)}-${i + 1}`;
    const [taken] = await ctx.db.find(workspaces, { slug: candidate }, { limit: 1 });
    const [aliased] = taken ? [true] : await ctx.db.find(slugAliases, { slug: candidate }, { limit: 1 });
    if (!taken && !aliased) return candidate;
  }
  return undefined;
}

export const create = app.mutation({
  access: "workspaces.create",
  args: {
    name: s.string({ minLength: 1, maxLength: 120 }),
    description: s.optional(s.string({ maxLength: 2000 })),
    slug: s.optional(s.string()),
    visibility: s.optional(s.enum(["private", "public"])),
  },
  returns: workspaceOut,
  capability: { name: "workspace.create", description: "Create a workspace (with one canvas) owned by the caller." },
  handler: async (ctx, args) => {
    const owner = ctx.auth.requirePrincipal();
    if (owner.type !== "user") fail("FORBIDDEN", "Workspaces are owned by people. Agents participate in workspaces they are granted.");
    let slug: string | undefined;
    if (args.slug !== undefined) {
      const problem = slugProblem(args.slug);
      if (problem) fail("INVALID_ARGUMENT", problem);
      slug = (await uniqueSlug(ctx, args.slug)) === args.slug ? args.slug : fail("CONFLICT", `The slug "${args.slug}" is taken.`);
    } else slug = await uniqueSlug(ctx, slugify(args.name));
    const now = Date.now();
    const by = actorOf(ctx);
    const rid = await newRid(ctx, "workspace");
    const canvasRid = await newRid(ctx, "canvas");
    const w = await insertDoc(ctx, workspaces, {
      rid,
      ...(slug ? { slug } : {}),
      name: args.name.trim(),
      description: args.description ?? "",
      ownerId: owner.id,
      visibility: args.visibility ?? "private",
      config: { defaultCanvas: canvasRid },
      createdAt: now,
      createdBy: by,
      updatedAt: now,
      updatedBy: by,
    });
    const c = await insertDoc(ctx, canvases, { rid: canvasRid, workspaceRid: rid, name: "Main", position: 0, coordinates: "infinite" as const, viewport: { x: 0, y: 0, zoom: 1 }, createdAt: now, createdBy: by, updatedAt: now });
    await record(ctx, rid, "workspace.created", { kind: "workspace", rid }, undefined, w);
    await record(ctx, rid, "canvas.created", { kind: "canvas", rid: canvasRid }, undefined, c);
    return present(w, "admin");
  },
});

/** Workspaces the caller owns or holds an active grant on (for the home screen). */
export const mine = app.query({
  access: "workspaces.read",
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    const owned = await ctx.db.find(workspaces, { ownerId: me.id });
    const now = Date.now();
    const myGrants = (await ctx.db.find(grants, { principalId: me.id })).filter((g) => g.revokedAt === undefined && (g.expiresAt === undefined || g.expiresAt > now));
    const shared: WorkspaceDoc[] = [];
    for (const g of myGrants) {
      if (owned.some((w) => w.rid === g.workspaceRid) || shared.some((w) => w.rid === g.workspaceRid)) continue;
      const [w] = await ctx.db.find(workspaces, { rid: g.workspaceRid }, { limit: 1 });
      if (w) shared.push(w);
    }
    const all = await Promise.all([...owned, ...shared].map(async (w) => present(w, await levelOn(ctx, w))));
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

export const get = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: workspaceOut,
  capability: { name: "workspace.get", description: "A workspace's identity, metadata, addresses and the caller's access level. ref is its rid, slug or a former slug." },
  handler: async (ctx, { ref }) => {
    const { workspace, level, viaAlias } = await requireWorkspace(ctx, ref, "read");
    return { ...present(workspace, level), resolvedFromAlias: viaAlias };
  },
});

export const update = app.mutation({
  access: "workspaces.write",
  args: {
    ref: s.string(),
    name: s.optional(s.string({ minLength: 1, maxLength: 120 })),
    description: s.optional(s.string({ maxLength: 2000 })),
    slug: s.optional(s.nullable(s.string())),
    visibility: s.optional(s.enum(["private", "public"])),
  },
  returns: workspaceOut,
  capability: { name: "workspace.update", description: "Rename or describe a workspace (write access); change its slug or visibility (owner)." },
  handler: async (ctx, args) => {
    const adminChange = args.slug !== undefined || args.visibility !== undefined;
    const { workspace: w } = await requireWorkspace(ctx, args.ref, adminChange ? "admin" : "write");
    const patch: Record<string, unknown> = { updatedAt: Date.now(), updatedBy: actorOf(ctx) };
    if (args.name !== undefined) patch.name = args.name.trim();
    if (args.description !== undefined) patch.description = args.description;
    if (args.visibility !== undefined) patch.visibility = args.visibility;
    if (args.slug !== undefined && args.slug !== (w.slug ?? null)) {
      if (args.slug !== null) {
        const problem = slugProblem(args.slug);
        if (problem) fail("INVALID_ARGUMENT", problem);
        const [taken] = await ctx.db.find(workspaces, { slug: args.slug }, { limit: 1 });
        const [alias] = await ctx.db.find(slugAliases, { slug: args.slug }, { limit: 1 });
        if (taken || (alias && alias.workspaceRid !== w.rid)) fail("CONFLICT", `The slug "${args.slug}" is taken.`);
        if (alias) await ctx.db.delete(slugAliases, alias.id); // reclaiming one of its own former slugs
        patch.slug = args.slug;
      }
      // The old slug keeps resolving to this workspace, and is never given to another one.
      if (w.slug) await ctx.db.insert(slugAliases, { slug: w.slug, workspaceRid: w.rid, createdAt: Date.now() });
    }
    let next: WorkspaceDoc;
    if (args.slug === null && w.slug) {
      const { slug: _drop, ...rest } = w;
      next = await ctx.db.replace(workspaces, w.id, { ...strip(rest), ...patch } as any);
    } else next = await ctx.db.patch(workspaces, w.id, patch);
    await record(ctx, w.rid, "workspace.updated", { kind: "workspace", rid: w.rid }, w, next);
    return present(next, await levelOn(ctx, next));
  },
});

/**
 * The discovery description of one workspace, for the edge (/w/<ref> as JSON). Never throws for access:
 * it says what the caller may know. Describes the interface; does not reproduce contents.
 */
export const describe = app.query({
  access: "public",
  args: { ref: s.string() },
  handler: async (ctx, { ref }) => {
    const found = await findWorkspace(ctx, ref);
    if (!found) return { status: "not_found" as const, ref };
    const w = found.workspace;
    const level = await levelOn(ctx, w);
    const access = {
      level,
      visibility: atLeast(level, "read") ? w.visibility : undefined,
      authentication: { schemes: ["bearer"], note: "Send Authorization: Bearer <FeltKit session token or API key>. A URL is never a credential." },
      request: { ...(hostFeatures.edge ? { method: "POST", path: `${paths.api(w.rid)}/access-requests` } : {}), body: { role: "viewer | editor", message: "string" }, capability: "workspace.requestaccess", requires: "an authenticated principal" },
    };
    // A slug is derived from the workspace's name: only those who may read it are given it (an outsider holding the
    // id, or a former slug, is told the permalink).
    const identity = { id: urnFor("workspace", w.rid), rid: w.rid, canonicalPath: paths.workspace(atLeast(level, "read") ? (w.slug ?? w.rid) : w.rid), permalinkPath: paths.workspace(w.rid), resolvedFromAlias: found.viaAlias };
    if (!atLeast(level, "read")) return { status: "access_required" as const, protocol: DISCOVERY_PROTOCOL, identity, access };
    const canvasCount = await ctx.db.count(canvases, { workspaceRid: w.rid });
    const objectCount = await ctx.db.count(objects, { workspaceRid: w.rid });
    return {
      status: "ok" as const,
      protocol: DISCOVERY_PROTOCOL,
      apiVersion: API_VERSION,
      identity,
      resource: { type: "workspace", name: w.name, description: w.description, ownerId: w.ownerId, createdAt: w.createdAt, updatedAt: w.updatedAt, counts: { canvases: canvasCount, objects: objectCount } },
      access,
      operations: operationsFor(w.rid, level),
    };
  },
});

/**
 * Every operation on a workspace: its function (/api, AppPort capability) and, where this host runs the REST edge, its
 * /v1 route. Presence operations only where this host has presence (feltkit/_host.ts).
 */
function operationsFor(rid: string, level: AccessLevel) {
  const base = paths.api(rid);
  const op = (name: string, method: string, path: string, needs: AccessLevel, capability: string, fn: string) => ({ name, ...(hostFeatures.edge ? { method, path } : {}), needs, allowed: atLeast(level, needs), capability, function: fn });
  return operationList(op, base).filter((o) => hostFeatures.presence || !o.function.startsWith("presence:"));
}

function operationList<T extends { function: string }>(op: (name: string, method: string, path: string, needs: AccessLevel, capability: string, fn: string) => T, base: string): T[] {
  return [
    op("workspace.get", "GET", base, "read", "workspace.get", "workspaces:get"),
    op("canvases.list", "GET", `${base}/canvases`, "read", "canvas.list", "canvases:list"),
    op("objects.list", "GET", `${base}/objects?canvas={canvasRid}&cursor={cursor}&limit={limit}`, "read", "object.list", "objects:list"),
    op("objects.get", "GET", `${base}/objects/{objectRid}`, "read", "object.get", "objects:get"),
    op("applications.list", "GET", `${base}/applications`, "read", "object.list", "objects:list"),
    op("relationships.list", "GET", `${base}/relationships`, "read", "relationship.list", "relationships:list"),
    op("relationships.create", "POST", `${base}/relationships`, "write", "relationship.create", "relationships:create"),
    op("relationships.update", "PATCH", `${base}/relationships/{relationshipRid}`, "write", "relationship.update", "relationships:update"),
    op("relationships.delete", "DELETE", `${base}/relationships/{relationshipRid}`, "write", "relationship.delete", "relationships:remove"),
    op("history.list", "GET", `${base}/history?after={seq}&limit={limit}`, "read", "workspace.history", "workspaces:history"),
    op("capabilities.get", "GET", `${base}/capabilities`, "none", "workspace.capabilities", "workspaces:capabilities"),
    op("objects.create", "POST", `${base}/objects`, "write", "object.create", "objects:create"),
    op("objects.update", "PATCH", `${base}/objects/{objectRid}`, "write", "object.update", "objects:update"),
    op("objects.delete", "DELETE", `${base}/objects/{objectRid}`, "write", "object.delete", "objects:remove"),
    op("access.request", "POST", `${base}/access-requests`, "none", "workspace.requestaccess", "sharing:requestAccess"),
    op("export", "GET", `${base}/export`, "admin", "workspace.export", "workspaces:exportWorkspace"),
    op("objects.history", "GET", `${base}/objects/{objectRid}/history`, "read", "object.history", "objects:history"),
    op("presence.list", "GET", `${base}/presence`, "read", "presence.list", "presence:list"),
    op("presence.join", "POST", `${base}/presence`, "read", "presence.join", "presence:join"),
    op("presence.heartbeat", "PUT", `${base}/presence/{lease}`, "read", "presence.heartbeat", "presence:heartbeat"),
    op("presence.leave", "DELETE", `${base}/presence/{lease}`, "read", "presence.leave", "presence:leave"),
    op("participants.list", "GET", `${base}/participants`, "admin", "workspace.participants", "sharing:participants"),
    op("invitations.list", "GET", `${base}/invitations`, "admin", "workspace.invitations", "sharing:invitationList"),
    op("invitations.create", "POST", `${base}/invitations`, "admin", "workspace.invite", "sharing:invite"),
    op("invitations.revoke", "DELETE", `${base}/invitations/{invitationRid}`, "admin", "workspace.revokeinvitation", "sharing:revokeInvitation"),
    // Continuity (Slice 3): sessions, decisions, commitments, and the views built from them.
    op("continuity.get", "GET", `${base}/continuity?since={seq}&limit={limit}`, "read", "workspace.continuity", "continuity:view"),
    op("mywork.get", "GET", `${base}/my-work?since={seq}`, "read", "workspace.mywork", "continuity:mine"),
    op("checkpoint.set", "PUT", `${base}/checkpoint`, "read", "workspace.checkpoint", "continuity:checkpoint"),
    op("assignees.list", "GET", `${base}/assignees`, "write", "workspace.assignees", "continuity:assignees"),
    op("sessions.list", "GET", `${base}/sessions?status={status}&cursor={cursor}&limit={limit}`, "read", "session.list", "sessions:list"),
    op("sessions.get", "GET", `${base}/sessions/{sessionRid}`, "read", "session.get", "sessions:get"),
    op("sessions.create", "POST", `${base}/sessions`, "write", "session.create", "sessions:create"),
    op("sessions.update", "PATCH", `${base}/sessions/{sessionRid}`, "write", "session.update", "sessions:update"),
    op("sessions.start", "POST", `${base}/sessions/{sessionRid}/start`, "write", "session.start", "sessions:start"),
    op("sessions.complete", "POST", `${base}/sessions/{sessionRid}/complete`, "write", "session.complete", "sessions:complete"),
    op("decisions.list", "GET", `${base}/decisions?status={status}&session={sessionRid}&cursor={cursor}&limit={limit}`, "read", "decision.list", "decisions:list"),
    op("decisions.get", "GET", `${base}/decisions/{decisionRid}`, "read", "decision.get", "decisions:get"),
    op("decisions.propose", "POST", `${base}/decisions`, "write", "decision.propose", "decisions:propose"),
    op("decisions.update", "PATCH", `${base}/decisions/{decisionRid}`, "write", "decision.update", "decisions:update"),
    op("decisions.accept", "POST", `${base}/decisions/{decisionRid}/accept`, "write", "decision.accept", "decisions:accept"),
    op("decisions.reject", "POST", `${base}/decisions/{decisionRid}/reject`, "write", "decision.reject", "decisions:reject"),
    op("decisions.supersede", "POST", `${base}/decisions/{decisionRid}/supersede`, "write", "decision.supersede", "decisions:supersede"),
    op("commitments.list", "GET", `${base}/commitments?status={status}&outstanding={bool}&assignee={principalId}&session={sessionRid}&cursor={cursor}&limit={limit}`, "read", "commitment.list", "commitments:list"),
    op("commitments.get", "GET", `${base}/commitments/{commitmentRid}`, "read", "commitment.get", "commitments:get"),
    op("commitments.create", "POST", `${base}/commitments`, "write", "commitment.create", "commitments:create"),
    op("commitments.update", "PATCH", `${base}/commitments/{commitmentRid}`, "write", "commitment.update", "commitments:update"),
    op("commitments.status", "POST", `${base}/commitments/{commitmentRid}/status`, "write", "commitment.status", "commitments:setStatus"),
    op("commitments.assign", "POST", `${base}/commitments/{commitmentRid}/assign`, "write", "commitment.assign", "commitments:assign"),
    op("records.history", "GET", `${base}/{sessions|decisions|commitments}/{rid}/history?after={seq}`, "read", "record.history", "sessions:history"),
  ];
}

export const capabilities = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: capabilitiesOut,
  capability: { name: "workspace.capabilities", description: "What the caller may do in a workspace: its access level and each operation, allowed or not." },
  handler: async (ctx, { ref }) => {
    const found = await findWorkspace(ctx, ref);
    if (!found) fail("NOT_FOUND", `No workspace is addressed by "${ref}".`);
    const level = await levelOn(ctx, found.workspace);
    return { workspace: urnFor("workspace", found.workspace.rid), principal: ctx.auth.principal ? { id: ctx.auth.principal.id, type: ctx.auth.principal.type } : null, level, operations: operationsFor(found.workspace.rid, level) };
  },
});

export const history = app.query({
  access: "public",
  args: { ref: s.string(), after: s.optional(s.number()), limit: s.optional(s.number()) },
  returns: s.object({ items: s.array(changeOut), next: s.nullable(s.number()) }),
  capability: { name: "workspace.history", description: "The workspace's changes in commit order (seq), with actor and before/after. Page with after = the last seq seen." },
  handler: async (ctx, args) => {
    const { workspace } = await requireWorkspace(ctx, args.ref, "read");
    const limit = clampLimit(args.limit, 100, 500);
    const page = await ctx.db.query(changes, {
      where: [{ field: "workspaceRid", eq: workspace.rid }, ...(args.after !== undefined ? [{ field: "seq", gt: args.after }] : [])],
      orderBy: [{ field: "seq", direction: "asc" }],
      limit,
    });
    const items = page.records.map(presentChange);
    return { items, next: items.length === limit ? items[items.length - 1]!.seq : null };
  },
});

/* ------------------------------------------------------------------ portability */

export const exportWorkspace = app.query({
  access: "public",
  args: { ref: s.string() },
  returns: exportOut,
  capability: { name: "workspace.export", description: `The whole workspace as one portable document (${EXPORT_FORMAT}): identity, canvases, objects, relationships, sessions, decisions (with their origin when promoted from another product), commitments, package instances, decision consumers, slug aliases and history. Owner only.` },
  handler: async (ctx, { ref }) => {
    const { workspace: w } = await requireWorkspace(ctx, ref, "admin");
    const all = async (collection: any) => (await ctx.db.find(collection, { workspaceRid: w.rid })).map((r: any) => strip(r));
    const history = (await ctx.db.find(changes, { workspaceRid: w.rid }, { orderBy: [{ field: "seq", direction: "asc" }] })).map((r) => strip(r));
    return {
      format: EXPORT_FORMAT,
      exportedAt: new Date().toISOString(),
      identity: { id: urnFor("workspace", w.rid), rid: w.rid, slug: w.slug ?? null, aliases: (await ctx.db.find(slugAliases, { workspaceRid: w.rid })).map((a) => a.slug) },
      workspace: strip(w),
      canvases: await all(canvases),
      objects: await all(objects),
      relationships: await all(relationships),
      sessions: await all(sessions),
      decisions: await all(decisions),
      commitments: await all(commitments),
      packageInstances: await all(packageInstances),
      decisionConsumers: await all(decisionConsumers),
      history,
      notIncluded: [
        "grants and access requests (principals are local to a deployment)",
        "FeltKit sessions and accounts",
        "personal checkpoints",
        "presence and cursors (ephemeral; FeltKit hosts only)",
        "package artifacts and package state (a package instance is exported as its package reference and configuration only)",
        "other products' resources (a promoted decision is exported with its reference to the source, never the source record)",
      ],
    };
  },
});

/**
 * Restores an export into this deployment, keeping every resource id. The importer becomes the owner;
 * the original owner is kept as provenance. Refused if any of the ids already exist here.
 */
export const importWorkspace = app.mutation({
  access: "workspaces.create",
  args: { document: s.record(s.unknown()), keepSlug: s.optional(s.boolean()) },
  returns: workspaceOut,
  capability: { name: "workspace.import", description: `Restore a ${EXPORT_FORMATS_ACCEPTED.join(" or ")} export, preserving resource ids. The caller becomes the owner.` },
  handler: async (ctx, { document, keepSlug }) => {
    const me = ctx.auth.requirePrincipal();
    if (me.type !== "user") fail("FORBIDDEN", "Workspaces are owned by people.");
    const doc = document as any;
    if (!(EXPORT_FORMATS_ACCEPTED as readonly string[]).includes(doc.format)) fail("INVALID_ARGUMENT", `Not a ${EXPORT_FORMATS_ACCEPTED.join(" or ")} document.`);
    const src = doc.workspace;
    if (!src || typeof src.rid !== "string" || src.rid !== doc.identity?.rid) fail("INVALID_ARGUMENT", "The document's identity and workspace disagree.");
    if ((await findWorkspace(ctx, src.rid)) !== null) fail("CONFLICT", `Workspace ${src.rid} already exists in this deployment.`);
    const list = (v: unknown) => (Array.isArray(v) ? v : []);
    for (const c of list(doc.canvases)) if (c.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A canvas belongs to another workspace.");
    for (const o of list(doc.objects)) if (o.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "An object belongs to another workspace.");
    for (const x of [...list(doc.sessions), ...list(doc.decisions), ...list(doc.commitments)]) if (x.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A session, decision or commitment belongs to another workspace.");
    for (const x of list(doc.packageInstances)) if (x.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A package instance belongs to another workspace.");
    for (const x of list(doc.decisionConsumers)) if (x.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A decision consumer belongs to another workspace.");
    // Relationships and history restore this workspace's own records only: an export never carries another
    // workspace's, so one that does is not an export of this workspace (it would write into that one).
    for (const x of list(doc.relationships)) if (x.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A relationship belongs to another workspace.");
    for (const h of list(doc.history)) if (h.workspaceRid !== src.rid) fail("INVALID_ARGUMENT", "A history entry belongs to another workspace.");
    // A consumer is recorded against one of this workspace's decisions, carried in the same document.
    const decisionRids = new Set(list(doc.decisions).map((d: any) => d.rid));
    for (const x of list(doc.decisionConsumers)) if (!decisionRids.has(x.decisionRid)) fail("INVALID_ARGUMENT", "A decision consumer names a decision this document does not carry.");
    let slug: string | undefined;
    if (keepSlug !== false && typeof src.slug === "string") slug = (await uniqueSlug(ctx, src.slug)) === src.slug ? src.slug : undefined;
    const now = Date.now();
    const by = actorOf(ctx);
    const { slug: _s, importedFrom: _i, ownerId, ...fields } = src;
    const w = await insertDoc(ctx, workspaces, { ...fields, ...(slug ? { slug } : {}), ownerId: me.id, updatedAt: now, updatedBy: by, importedFrom: { exportedAt: String(doc.exportedAt), originalOwner: String(ownerId), format: String(doc.format) } });
    for (const alias of list(doc.identity.aliases)) {
      if (typeof alias === "string" && (await uniqueSlug(ctx, alias)) === alias) await ctx.db.insert(slugAliases, { slug: alias, workspaceRid: src.rid, createdAt: now });
    }
    for (const c of list(doc.canvases)) await ctx.db.insert(canvases, c);
    // Exports made before revisions existed (Slice 1) start at revision 1.
    for (const o of list(doc.objects)) await ctx.db.insert(objects, typeof o.revision === "number" ? o : { ...o, revision: 1, revs: initialRevisions(1) });
    for (const r of list(doc.relationships)) await ctx.db.insert(relationships, r);
    // Continuity records keep their rids, statuses, revisions, references and attribution. Named principals
    // (assignees, owners, participants) are kept as recorded: they may not exist in this deployment until granted.
    for (const x of list(doc.sessions)) await ctx.db.insert(sessions, x);
    for (const x of list(doc.decisions)) await ctx.db.insert(decisions, x);
    for (const x of list(doc.commitments)) await ctx.db.insert(commitments, x);
    // Package instances keep their package reference (artifact digest) and configuration; the package itself is
    // installed wherever this deployment runs it, and the binding names the host it was bound to when exported.
    for (const x of list(doc.packageInstances)) await ctx.db.insert(packageInstances, x);
    // Slice 4: promoted decisions keep their origin (a reference to the source, never the source record), and the
    // products that said they depend on a decision stay listed, with the revision each last read.
    for (const x of list(doc.decisionConsumers)) await ctx.db.insert(decisionConsumers, x);
    // History is carried over in its original order; new seq numbers continue after it.
    for (const h of list(doc.history)) await ctx.db.insert(changes, { ...h, subjectRid: h.resource?.rid, seq: await ctx.db.sequence(`changes:${src.rid}`) });
    await record(ctx, src.rid, "workspace.imported", { kind: "workspace", rid: src.rid }, undefined, { from: doc.exportedAt, originalOwner: ownerId });
    return present(w, "admin");
  },
});
