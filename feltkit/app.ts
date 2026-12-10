/**
 * Collab Space: a portable, addressable collaborative workspace.
 *
 * FeltDB (through FeltKit) is the only authority for workspace state. The canvas in src/ is a projection
 * of these records; the discovery component (components/discovery.ts) is a read-only edge over the same
 * functions. Nothing here stores an origin, a hosting provider or a Boundry identity: resource identity is
 * the `rid` field, which survives export and import into any other deployment.
 */
import { feltkit, s } from "@feltdb/feltkit";
import { decisionOrigin } from "./_contracts.js";
import { COMMITMENT_STATUSES, DECISION_STATUSES, OBJECT_TYPES, REF_KINDS, REF_RELATIONS, SESSION_STATUSES, effectiveLevel, initialRevisions } from "../shared/model.js";

export const app = feltkit({
  name: "collab-space",
  description: "A portable collaborative workspace: addressable spaces, canvases and objects that people and independent agents can discover and use.",
  roles: {
    // People: create workspaces, edit where a workspace grants them write, share what they own, ask for access.
    member: ["workspaces.*"],
    // Agents are participants, never owners: they cannot create workspaces. What they may read or change in a
    // given workspace is decided by that workspace's grants (feltkit/_access.ts), checked on every call.
    agent: ["workspaces.read", "workspaces.write", "workspaces.request"],
    // Operators of a deployment (Studio in production). Grants no workspace content.
    admin: ["feltkit.operations.*"],
  },
  // Accounts: e-mail + password, stored (hashed) in this deployment's FeltDB. No external identity provider and
  // no Boundry account is required. A new account is a member.
  auth: { accounts: { roles: ["member"] } },
  dev: {
    users: [
      { id: "ada", name: "Ada Lovelace", roles: ["member", "admin"] },
      { id: "lin", name: "Lin Chen", roles: ["member"] },
    ],
  },
  // FeltKit's activity log (_feltkit_activity, in FeltDB): this app wants refused and failed calls only.
  // Successful writes are already recorded durably where they matter: the workspace history (`changes`) and
  // FeltKit's audit trail (one record per committed mutation). Recording each successful call as well adds a
  // durable activity record to every cursor send and heartbeat.
  // KNOWN LIMITATION (measured, ADR 010): FeltKit 0.6.3 declares this option but its runtime does not read it
  // (the mode is fixed: "all" in development, "writes" in production). Until it does, each cursor send still
  // writes one metadata entry (no coordinates) to the bounded activity log. tests/e2e/http.e2e.mjs measures it.
  activity: { record: "errors" },
  components: {
    // Public edge: /.well-known/collab-space, /w/<ref> (HTML or JSON by Accept), /v1/* (REST over the functions).
    // It holds no authority of its own: every content read is the caller's own call (their bearer token, or none).
    discovery: {
      entry: "components/discovery.ts",
      routes: ["/.well-known/collab-space", "/w/", "/v1/"],
      principal: { id: "component:discovery", roles: [] },
      network: "egress",
      description: "Discovery document, workspace URLs with content negotiation, and the versioned REST API.",
    },
  },
});

/** Who did something: the verified principal's id and type, and its display name when it has one. */
const actor = s.object({ id: s.string(), type: s.enum(["user", "agent", "service", "anonymous"]), displayName: s.optional(s.string()) });
const revs = s.object({ geometry: s.number(), layer: s.number(), canvas: s.number(), content: s.number() });

export const workspaces = app.collection(
  "workspaces",
  {
    rid: s.string(),
    slug: s.optional(s.string()),
    name: s.string({ minLength: 1, maxLength: 120 }),
    description: s.string({ maxLength: 2000 }),
    ownerId: s.string(),
    visibility: s.enum(["private", "public"]),
    config: s.object({ defaultCanvas: s.optional(s.string()) }),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
    /** Set when the workspace was restored from an export made elsewhere. */
    importedFrom: s.optional(s.object({ exportedAt: s.string(), originalOwner: s.string(), format: s.string() })),
  },
  { unique: [["rid"], { fields: ["slug"], sparse: true }], indexes: [{ fields: ["ownerId"] }] },
);

/** Former slugs keep resolving (redirect to the canonical one). A slug once used is never reassigned to another workspace. */
export const slugAliases = app.collection(
  "slug_aliases",
  { slug: s.string(), workspaceRid: s.string(), createdAt: s.number() },
  { unique: [["slug"]], indexes: [{ fields: ["workspaceRid"] }] },
);

export const canvases = app.collection(
  "canvases",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    name: s.string({ minLength: 1, maxLength: 120 }),
    position: s.number(),
    coordinates: s.literal("infinite"),
    viewport: s.object({ x: s.number(), y: s.number(), zoom: s.number() }),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid"] }] },
);

export const objects = app.collection(
  "objects",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    canvasRid: s.string(),
    type: s.enum(OBJECT_TYPES),
    x: s.number(),
    y: s.number(),
    w: s.number(),
    h: s.number(),
    z: s.number(),
    content: s.record(s.unknown()),
    /** Starts at 1, +1 per committed change. Updates name the revision they are based on (ADR 008). */
    revision: s.number(),
    /** Per field group, the revision at which it last changed: decides which concurrent updates conflict. */
    revs,
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "rid"] }, { fields: ["canvasRid", "rid"] }] },
);

export const relationships = app.collection(
  "relationships",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    from: s.string(),
    to: s.string(),
    kind: s.string({ minLength: 1, maxLength: 64 }),
    createdAt: s.number(),
    createdBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "rid"] }] },
);

/** Explicit sharing. Ownership is workspaces.ownerId; public read is workspaces.visibility. */
export const grants = app.collection(
  "grants",
  {
    workspaceRid: s.string(),
    principalId: s.string(),
    role: s.enum(["viewer", "editor", "owner"]),
    grantedBy: s.string(),
    createdAt: s.number(),
    expiresAt: s.optional(s.number()),
    revokedAt: s.optional(s.number()),
    revokedBy: s.optional(s.string()),
    note: s.optional(s.string({ maxLength: 500 })),
    /** Slice 2: who the grant is for, as known when it was made, and how it came about. */
    principalType: s.optional(s.string()),
    displayName: s.optional(s.string()),
    via: s.optional(s.enum(["direct", "request", "invitation"])),
    invitationRid: s.optional(s.string()),
    /** Set when the role was changed after the grant was made. */
    changedAt: s.optional(s.number()),
    changedBy: s.optional(s.string()),
  },
  { indexes: [{ fields: ["workspaceRid"] }, { fields: ["principalId"] }] },
);

export const accessRequests = app.collection(
  "access_requests",
  {
    workspaceRid: s.string(),
    principalId: s.string(),
    principalType: s.string(),
    displayName: s.optional(s.string()),
    role: s.enum(["viewer", "editor"]),
    message: s.string({ maxLength: 1000 }),
    status: s.enum(["pending", "approved", "denied"]),
    createdAt: s.number(),
    decidedAt: s.optional(s.number()),
    decidedBy: s.optional(s.string()),
  },
  { indexes: [{ fields: ["workspaceRid"] }] },
);

/**
 * Append-only history: every change to a workspace, in commit order (seq), with who made it and the
 * record before and after. Provenance survives export.
 */
export const changes = app.collection(
  "changes",
  {
    workspaceRid: s.string(),
    seq: s.number(),
    op: s.string(),
    resource: s.object({ kind: s.string(), rid: s.string() }),
    /** resource.rid, indexed: one resource's history (object history). */
    subjectRid: s.optional(s.string()),
    actor,
    at: s.number(),
    /** For objects: the revision this change started from and the one it produced. */
    fromRevision: s.optional(s.number()),
    toRevision: s.optional(s.number()),
    /** The fields that changed. before/after hold only these (not a copy of the whole record). */
    fields: s.optional(s.array(s.string())),
    /** The request that made the change: the link to FeltKit's activity log and audit trail. */
    requestId: s.optional(s.string()),
    before: s.optional(s.unknown()),
    after: s.optional(s.unknown()),
  },
  { indexes: [{ fields: ["workspaceRid", "seq"] }, { fields: ["subjectRid", "seq"] }] },
);

/* ------------------------------------------------------------------ continuity (Slice 3, ADR 013–015) */

/**
 * A reference from a continuity record to what supports it: an object (at the revision seen), a canvas,
 * another session, decision or commitment, or one history entry (seq). A pointer, never a copy: the referenced
 * content stays where it is, and its history stays readable if it is later changed or deleted.
 */
const evidenceRef = s.object({
  kind: s.enum(REF_KINDS),
  rid: s.string(),
  /** The referenced record's revision when the reference was made (objects, sessions, decisions, commitments). */
  revision: s.optional(s.number()),
  /** For kind "change": the history entry (seq) referenced; rid is then that change's resource. */
  seq: s.optional(s.number()),
  relation: s.enum(REF_RELATIONS),
  note: s.optional(s.string()),
  addedBy: actor,
  addedAt: s.number(),
});
/** A principal named on a record (assignee, owner, participant): checked to hold access when it was named. */
const principalRef = s.object({ id: s.string(), type: s.string(), displayName: s.optional(s.string()) });

/* ------------------------------------------------------------------ cross-product work (Slice 4, ADR 018) */

/**
 * Who depends on a decision outside this workspace: one row per (decision, consuming principal, resource in that
 * product). The principal is the verified caller; the application and the resource are that caller's statement about
 * its own work, kept as said. Recording it grants nothing: the consumer still needs read access to see the decision.
 */
export const decisionConsumers = app.collection(
  "decisionConsumers",
  {
    key: s.string(),
    workspaceRid: s.string(),
    decisionRid: s.string(),
    principal: actor,
    application: s.object({ id: s.string(), version: s.string() }),
    resource: s.object({ type: s.string(), id: s.string(), label: s.optional(s.string({ maxLength: 200 })) }),
    /** The decision revision and status the consumer last read. */
    observedRevision: s.number(),
    observedStatus: s.string(),
    /** What the consumer reports about its own work (e.g. "open", "done"). Its own words; never the decision's. */
    processing: s.optional(s.string({ maxLength: 64 })),
    firstAt: s.number(),
    lastAt: s.number(),
    reports: s.number(),
  },
  { unique: [["key"]], indexes: [{ fields: ["decisionRid"] }, { fields: ["workspaceRid"] }] },
);

/**
 * Meetings (rkendel1/meetings), read over its own AppPort as this deployment's principal there. The operator declares
 * the URL and holds the credential (FELTKIT_CREDENTIAL_MEETINGS: a Meetings agent session that a Meetings administrator
 * registered). Callers never give a URL, so promotion cannot be pointed at an arbitrary host. Nothing is exposed as a
 * capability of its own: only promotions.ts calls these, after checking the caller's access to the workspace.
 */
const appportRequest = {
  protocol: s.literal("appport/1"),
  type: s.literal("request"),
  requestId: s.string(),
  capability: s.object({ name: s.string(), version: s.integer() }),
};
/** An AppPort response envelope (appport/1 §9.2), as the source sends it. */
const appportResponse = s.object({
  protocol: s.optional(s.string()),
  type: s.optional(s.string()),
  requestId: s.optional(s.string()),
  traceId: s.optional(s.string()),
  ok: s.boolean(),
  output: s.optional(s.unknown()),
  error: s.optional(s.object({ code: s.string(), message: s.string(), details: s.optional(s.unknown()), retryable: s.optional(s.boolean()) })),
  authorizationDecision: s.optional(s.unknown()),
});
const read = (input: Record<string, any>) => ({
  method: "POST" as const,
  path: "/appport",
  input: { ...appportRequest, input: s.object(input) },
  output: appportResponse,
  effect: "observation" as const,
  readOnly: true as const,
  access: "workspaces.write",
  expose: false,
});
export const meetingsApp = app.integration("meetings", {
  description: "Meetings: read a meeting's decisions and records, as this deployment's own principal there.",
  baseUrl: { env: "MEETINGS_URL", development: "http://127.0.0.1:3310" },
  credential: "credential-ref:meetings",
  timeoutMs: 10_000,
  operations: {
    manifest: read({}),
    decisions: read({ code: s.string() }),
    context: read({ code: s.string() }),
  },
});

export const sessions = app.collection(
  "sessions",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    title: s.string(),
    description: s.string(),
    status: s.enum(SESSION_STATUSES),
    scheduledStart: s.optional(s.number()),
    scheduledEnd: s.optional(s.number()),
    startedAt: s.optional(s.number()),
    startedBy: s.optional(actor),
    endedAt: s.optional(s.number()),
    endedBy: s.optional(actor),
    canvasRids: s.array(s.string()),
    participants: s.array(principalRef),
    refs: s.array(evidenceRef),
    revision: s.number(),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "createdAt"] }] },
);

export const decisions = app.collection(
  "decisions",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    sessionRid: s.optional(s.string()),
    title: s.string(),
    statement: s.string(),
    status: s.enum(DECISION_STATUSES),
    owner: s.optional(principalRef),
    refs: s.array(evidenceRef),
    /** Who accepted or rejected it, when, and why (the explicit act that made it so). */
    decidedAt: s.optional(s.number()),
    decidedBy: s.optional(actor),
    decisionNote: s.optional(s.string()),
    supersedes: s.optional(s.string()),
    supersededBy: s.optional(s.string()),
    supersededAt: s.optional(s.number()),
    /** Slice 4: when the proposal was promoted from another product, where it came from (a reference, never a copy). */
    origin: s.optional(decisionOrigin),
    revision: s.number(),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "createdAt"] }, { fields: ["sessionRid"] }] },
);

export const commitments = app.collection(
  "commitments",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    sessionRid: s.optional(s.string()),
    title: s.string(),
    description: s.string(),
    status: s.enum(COMMITMENT_STATUSES),
    assignee: s.optional(principalRef),
    /** assignee.id, indexed: "assigned to me" across workspaces. */
    assigneeId: s.optional(s.string()),
    dueDate: s.optional(s.string()),
    refs: s.array(evidenceRef),
    statusChangedAt: s.number(),
    statusChangedBy: actor,
    statusNote: s.optional(s.string()),
    revision: s.number(),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "createdAt"] }, { fields: ["sessionRid"] }, { fields: ["assigneeId"] }] },
);

/**
 * A principal's own "seen up to" mark in a workspace: the history seq they last marked as seen. Personal
 * state, set only by its principal; not workspace content (not in the history, not exported).
 */
export const checkpoints = app.collection(
  "checkpoints",
  { workspaceRid: s.string(), principalId: s.string(), seq: s.number(), at: s.number() },
  { unique: [["workspaceRid", "principalId"]] },
);

/**
 * Slice 2: objects written before revisions existed start at revision 1; history records get subjectRid
 * (their resource's rid) so one resource's history can be read by index. No other field is changed.
 */
app.migration("slice-2: object revisions and history subjects", async (m) => {
  await m.update(objects, (o) => (typeof o.revision === "number" ? undefined : { ...o, revision: 1, revs: initialRevisions(1) }));
  await m.update(changes, (c) => (typeof c.subjectRid === "string" ? undefined : { ...c, subjectRid: (c.resource as { rid: string }).rid }));
});

/**
 * Invitations (Slice 2, ADR 011): a link that lets whoever holds it, or only the principal it names, accept a
 * grant once. Only a SHA-256 hash of the token is stored; the token itself is shown once, to its creator.
 * Accepting creates an ordinary grant; the invitation is never itself an authorization.
 */
export const invitations = app.collection(
  "invitations",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    tokenHash: s.string(),
    role: s.enum(["viewer", "editor"]),
    /** When set, only this principal may accept. */
    intendedFor: s.optional(s.string()),
    note: s.optional(s.string({ maxLength: 500 })),
    status: s.enum(["pending", "accepted", "revoked"]),
    createdAt: s.number(),
    createdBy: actor,
    expiresAt: s.number(),
    acceptedAt: s.optional(s.number()),
    acceptedBy: s.optional(actor),
    grantId: s.optional(s.string()),
    revokedAt: s.optional(s.number()),
    revokedBy: s.optional(s.string()),
  },
  { unique: [["rid"], ["tokenHash"]], indexes: [{ fields: ["workspaceRid"] }] },
);

/**
 * Presence (Slice 2, ADR 010): who is in a workspace now, as FeltKit leases. One lease per browser tab or
 * agent connection (key: workspace + connection), held by the verified principal, bound to its session,
 * ending when not renewed within ttlMs, when its session ends, or when the holder's access is revoked.
 * Ended leases are deleted (history: false): presence is never workspace content.
 */
export const PRESENCE_TTL_MS = 30_000;
export const presence = app.presence(
  "presence",
  {
    workspaceRid: s.string(),
    connection: s.string({ minLength: 8, maxLength: 64 }),
    displayName: s.string({ maxLength: 120 }),
    client: s.enum(["browser", "agent", "api"]),
    canvasRid: s.optional(s.string()),
    activity: s.enum(["viewing", "selecting", "editing", "moving", "idle"]),
    objectRid: s.optional(s.string()),
    /** Server time of the last non-idle report. */
    activeAt: s.number(),
  },
  { ttlMs: PRESENCE_TTL_MS, history: false, indexes: [{ fields: ["workspaceRid"] }] },
);

/**
 * Live cursors (ADR 010): transient messages scoped to one workspace, never written to FeltDB. Receiving one
 * needs read access to that workspace, checked when subscribing and again before every delivery, so a
 * revoked participant receives nothing more. The sender's identity is set by the server, never the client.
 */
export const cursors = app.channel("workspace.cursor", {
  message: s.object({
    connection: s.string(),
    principalId: s.string(),
    principalType: s.string(),
    displayName: s.string(),
    canvasRid: s.string(),
    x: s.number(),
    y: s.number(),
  }),
  access: { send: "workspaces.read", receive: "workspaces.read" },
  authorize: { receive: async ({ principal, scope, db }) => (principal ? canRead(db, principal.id, scope) : false) },
  maxBytes: 1024,
  // A browser sends at most ~12 per second; this bounds a misbehaving sender, per principal.
  quota: { per: "principal", limit: 2400, windowMs: 60_000 },
  description: "Cursor positions in a workspace, in canvas coordinates.",
});

async function canRead(db: any, principalId: string, workspaceRid: string): Promise<boolean> {
  const [w] = await db.find(workspaces, { rid: workspaceRid }, { limit: 1 });
  if (!w) return false;
  const mine = await db.find(grants, { workspaceRid, principalId });
  return effectiveLevel(w, mine, principalId, Date.now()) !== "none";
}

/**
 * Package instances (ADR 016, docs/PACKAGES.md): this workspace's use of an independently built package. The record
 * holds a reference to one exact package artifact (appboundry.app/1: id, version, SHA-256 of its manifest) and this
 * instance's configuration, checked against the contract the package declares. It never holds the package's code,
 * artifact or state: those belong to the package and the host that runs it (`binding` says where, once known).
 * A canvas `app` object only shows an instance; the instance's identity is its own rid, not the object's.
 */
const packageRef = s.object({
  format: s.literal("appboundry.app/1"),
  id: s.string(),
  version: s.string(),
  name: s.string(),
  description: s.nullable(s.string()),
  artifactSha256: s.string(),
  moduleSha256: s.string(),
  capabilities: s.array(s.string()),
  requires: s.array(s.string()),
  owns: s.array(s.string()),
  permissions: s.object({ network: s.string(), filesystem: s.string(), services: s.array(s.string()) }),
  instanceCapability: s.nullable(s.string()),
});
export const configSchemaShape = s.object({ type: s.literal("object"), properties: s.record(s.record(s.unknown())), required: s.array(s.string()) });
export const packageRefShape = packageRef;

export const packageInstances = app.collection(
  "packageInstances",
  {
    rid: s.string(),
    workspaceRid: s.string(),
    title: s.string({ minLength: 1, maxLength: 120 }),
    package: packageRef,
    configSchema: configSchemaShape,
    config: s.record(s.unknown()),
    /** Where the package's own host runs this instance, and its id there. Null until someone binds it. */
    binding: s.nullable(s.object({ endpoint: s.string(), instanceRef: s.string(), boundAt: s.number(), boundBy: actor })),
    revision: s.number(),
    createdAt: s.number(),
    createdBy: actor,
    updatedAt: s.number(),
    updatedBy: actor,
  },
  { unique: [["rid"]], indexes: [{ fields: ["workspaceRid", "createdAt"] }] },
);
