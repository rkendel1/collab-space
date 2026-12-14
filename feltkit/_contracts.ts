/**
 * Output contracts of the published capabilities. AppPort validates every result against these, and an
 * object schema refuses fields it does not declare: what an agent receives is exactly what is documented.
 */
import { s, type Schema } from "@feltdb/feltkit";

/** The TypeScript type a contract describes. */
export type Out<S> = S extends Schema<infer T> ? T : never;
import { COMMITMENT_STATUSES, DECISION_STATUSES, OBJECT_TYPES, REF_KINDS, REF_RELATIONS, SESSION_STATUSES, SIDES } from "../shared/model.js";

export const actorOut = s.object({ id: s.string(), type: s.enum(["user", "agent", "service", "anonymous"]), displayName: s.optional(s.string()) });
export const revisionsOut = s.object({ geometry: s.number(), layer: s.number(), canvas: s.number(), content: s.number() });
const level = s.enum(["none", "read", "write", "admin"]);

export const workspaceOut = s.object({
  id: s.string(),
  rid: s.string(),
  slug: s.nullable(s.string()),
  name: s.string(),
  description: s.string(),
  visibility: s.enum(["private", "public"]),
  ownerId: s.string(),
  config: s.object({ defaultCanvas: s.optional(s.string()) }),
  createdAt: s.number(),
  createdBy: actorOut,
  updatedAt: s.number(),
  updatedBy: actorOut,
  importedFrom: s.nullable(s.object({ exportedAt: s.string(), originalOwner: s.string(), format: s.string() })),
  access: s.object({ level }),
  paths: s.object({ canonical: s.string(), permalink: s.string(), api: s.string() }),
  resolvedFromAlias: s.optional(s.boolean()),
});

export const canvasOut = s.object({
  id: s.string(),
  rid: s.string(),
  workspaceRid: s.string(),
  name: s.string(),
  position: s.number(),
  coordinates: s.literal("infinite"),
  viewport: s.object({ x: s.number(), y: s.number(), zoom: s.number() }),
  createdAt: s.number(),
  createdBy: actorOut,
  updatedAt: s.number(),
  path: s.string(),
});

export const objectOut = s.object({
  id: s.string(),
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
  createdAt: s.number(),
  createdBy: actorOut,
  updatedAt: s.number(),
  updatedBy: actorOut,
  /** The object's revision: pass it as baseRevision when you update or delete it (ADR 008). */
  revision: s.number(),
  /** Per field group (geometry, layer, canvas, content), the revision at which it last changed. */
  revisions: revisionsOut,
  summary: s.string(),
  path: s.string(),
});

/** method and path name the REST edge (/v1); they are absent where this host does not run it (an AppBoundry artifact). */
export const operationOut = s.object({ name: s.string(), method: s.optional(s.string()), path: s.optional(s.string()), needs: level, allowed: s.boolean(), capability: s.string(), function: s.string() });

export const capabilitiesOut = s.object({ workspace: s.string(), principal: s.nullable(s.object({ id: s.string(), type: s.string() })), level, operations: s.array(operationOut) });

export const changeOut = s.object({
  workspaceRid: s.string(),
  seq: s.number(),
  op: s.string(),
  resource: s.object({ kind: s.string(), rid: s.string() }),
  actor: actorOut,
  at: s.number(),
  fromRevision: s.optional(s.number()),
  toRevision: s.optional(s.number()),
  fields: s.optional(s.array(s.string())),
  requestId: s.optional(s.string()),
  before: s.optional(s.unknown()),
  after: s.optional(s.unknown()),
});

export const relationshipOut = s.object({
  id: s.string(),
  rid: s.string(),
  workspaceRid: s.string(),
  from: s.string(),
  to: s.string(),
  kind: s.string(),
  createdAt: s.number(),
  createdBy: actorOut,
  label: s.optional(s.string()),
  style: s.optional(s.record(s.unknown())),
  fromSide: s.optional(s.enum(SIDES)),
  toSide: s.optional(s.enum(SIDES)),
  updatedAt: s.optional(s.number()),
  updatedBy: s.optional(actorOut),
});

export const grantOut = s.object({
  grantId: s.string(),
  workspaceRid: s.string(),
  principalId: s.string(),
  role: s.enum(["viewer", "editor", "owner"]),
  grantedBy: s.string(),
  createdAt: s.number(),
  expiresAt: s.optional(s.number()),
  revokedAt: s.optional(s.number()),
  revokedBy: s.optional(s.string()),
  note: s.optional(s.string()),
  principalType: s.optional(s.string()),
  displayName: s.optional(s.string()),
  via: s.optional(s.enum(["direct", "request", "invitation"])),
  invitationRid: s.optional(s.string()),
  changedAt: s.optional(s.number()),
  changedBy: s.optional(s.string()),
});

export const invitationOut = s.object({
  rid: s.string(),
  workspaceRid: s.string(),
  role: s.enum(["viewer", "editor"]),
  intendedFor: s.optional(s.string()),
  note: s.optional(s.string()),
  status: s.enum(["pending", "accepted", "revoked"]),
  /** status, with a pending invitation past its expiry shown as "expired". */
  state: s.enum(["pending", "accepted", "revoked", "expired"]),
  createdAt: s.number(),
  createdBy: actorOut,
  expiresAt: s.number(),
  acceptedAt: s.optional(s.number()),
  acceptedBy: s.optional(actorOut),
  grantId: s.optional(s.string()),
  revokedAt: s.optional(s.number()),
  revokedBy: s.optional(s.string()),
});

const record = s.record(s.unknown());
export const exportOut = s.object({
  format: s.string(),
  exportedAt: s.string(),
  identity: s.object({ id: s.string(), rid: s.string(), slug: s.nullable(s.string()), aliases: s.array(s.string()) }),
  workspace: record,
  canvases: s.array(record),
  objects: s.array(record),
  relationships: s.array(record),
  sessions: s.array(record),
  decisions: s.array(record),
  commitments: s.array(record),
  packageInstances: s.array(record),
  decisionConsumers: s.optional(s.array(record)),
  history: s.array(record),
  notIncluded: s.array(s.string()),
});

/* ------------------------------------------------------------------ continuity (Slice 3) */

export const principalRefOut = s.object({ id: s.string(), type: s.string(), displayName: s.optional(s.string()) });

/** An evidence reference as published. state/currentRevision/deleted* are given when one record is read. */
export const refOut = s.object({
  kind: s.enum(REF_KINDS),
  rid: s.string(),
  revision: s.optional(s.number()),
  seq: s.optional(s.number()),
  relation: s.enum(REF_RELATIONS),
  note: s.optional(s.string()),
  addedBy: actorOut,
  addedAt: s.number(),
  id: s.string(),
  path: s.nullable(s.string()),
  state: s.optional(s.enum(["current", "changed", "deleted", "missing"])),
  currentRevision: s.optional(s.number()),
  deletedAt: s.optional(s.number()),
  deletedBy: s.optional(actorOut),
});

/** A reference given by a caller: what it points at and how it relates. Attribution and revision are set by the server. */
export const refIn = s.object({
  kind: s.enum(REF_KINDS),
  rid: s.string({ minLength: 1, maxLength: 64 }),
  seq: s.optional(s.number()),
  relation: s.optional(s.enum(REF_RELATIONS)),
  note: s.optional(s.string({ maxLength: 500 })),
});

/* ------------------------------------------------------------------ cross-product (Slice 4, ADR 018) */

/** collab-space.resource-ref/1 (shared/crossproduct.ts): a resource owned by another product, named, not copied. */
export const resourceRef = s.object({
  format: s.literal("collab-space.resource-ref/1"),
  application: s.object({ id: s.string(), version: s.string() }),
  resource: s.object({ type: s.string(), id: s.string(), within: s.optional(s.string()) }),
  capability: s.object({ name: s.string(), version: s.number() }),
  revision: s.object({ native: s.nullable(s.string()), observed: s.string() }),
  owner: s.object({ id: s.nullable(s.string()), name: s.string(), kind: s.string() }),
  sourceCreatedAt: s.number(),
  access: s.object({ decidedBy: s.string(), readAs: s.optional(s.string()), requirement: s.string() }),
});
/** Evidence the source holds for what it produced: where to look in that product. Never its content. */
const sourceEvidence = s.object({
  kind: s.string(),
  id: s.string(),
  sha256: s.optional(s.string()),
  by: s.optional(s.string()),
  at: s.optional(s.number()),
});
const sourceCheck = s.object({
  at: s.number(),
  by: actorOut,
  standing: s.enum(["current", "changed", "retired", "inaccessible", "unavailable"]),
  /** The digest read this time (absent when nothing could be read). */
  observed: s.optional(s.string()),
  /** The source's own status for the record, as read this time. */
  sourceStatus: s.optional(s.string()),
  error: s.optional(s.object({ code: s.string(), message: s.string() })),
});
export const decisionOrigin = s.object({
  source: s.string(),
  reference: resourceRef,
  /** The source's own status for the record when it was promoted (Meetings: proposed or decided). Never Collab Space's. */
  sourceStatus: s.string(),
  /** The line in the source the record came from, when the source keeps one (its sequence number there). */
  sourceLine: s.optional(s.object({ seq: s.number(), kind: s.string(), author: s.string(), at: s.number() })),
  evidence: s.array(sourceEvidence),
  /** The person or agent in this workspace who promoted it. */
  promotedBy: actorOut,
  promotedAt: s.number(),
  /**
   * How Collab Space read the source, and what the source said about it. `provenance`:
   *   provider-reported   the source's authorization receipt for the read (AppPort §9.2.1): its decision, authorizer
   *                       and, when it reported one, the principal it authorized (`principalId`, `principalType`)
   *   not-reported        the source answered without a receipt, or without a principal in it
   *   receipt-unreadable  the runtime's AppPort client reads no receipts (before @appport/client 1.3)
   *   absent              a record from before Slice 6: `principalId` is what was recorded then ("unreported" when
   *                       nothing was), with no receipt behind it
   * `provider` is the application the runtime verified and the request id it sent; `outboundId` the runtime's record of
   * the call (provider, grant, attempts). Nothing here is supplied by the caller or inferred. ADR 020.
   */
  readAs: s.object({
    provenance: s.optional(s.enum(["provider-reported", "not-reported", "receipt-unreadable"])),
    principalId: s.optional(s.string()),
    principalType: s.optional(s.string()),
    decisionId: s.optional(s.string()),
    authorizer: s.optional(s.string()),
    grantRef: s.optional(s.string()),
    decidedAt: s.optional(s.string()),
    synthesized: s.optional(s.boolean()),
    provider: s.optional(s.object({ applicationId: s.string(), requestId: s.string() })),
    via: s.optional(s.enum(["integration", "capability"])),
    outboundId: s.optional(s.string()),
  }),
  lastCheck: s.optional(sourceCheck),
});

const continuityBase = {
  id: s.string(),
  rid: s.string(),
  workspaceRid: s.string(),
  revision: s.number(),
  createdAt: s.number(),
  createdBy: actorOut,
  updatedAt: s.number(),
  updatedBy: actorOut,
  refs: s.array(refOut),
  path: s.string(),
};

export const sessionOut = s.object({
  ...continuityBase,
  title: s.string(),
  description: s.string(),
  status: s.enum(SESSION_STATUSES),
  scheduledStart: s.optional(s.number()),
  scheduledEnd: s.optional(s.number()),
  startedAt: s.optional(s.number()),
  startedBy: s.optional(actorOut),
  endedAt: s.optional(s.number()),
  endedBy: s.optional(actorOut),
  canvasRids: s.array(s.string()),
  participants: s.array(principalRefOut),
});

export const decisionOut = s.object({
  ...continuityBase,
  sessionRid: s.optional(s.string()),
  title: s.string(),
  statement: s.string(),
  status: s.enum(DECISION_STATUSES),
  owner: s.optional(principalRefOut),
  decidedAt: s.optional(s.number()),
  decidedBy: s.optional(actorOut),
  decisionNote: s.optional(s.string()),
  supersedes: s.optional(s.string()),
  supersededBy: s.optional(s.string()),
  supersededAt: s.optional(s.number()),
  /** Slice 4: promoted from another product: the reference, the source's own status, cited evidence, the last check. */
  origin: s.optional(decisionOrigin),
  /** proposed, current (accepted and in force), historical (accepted, since superseded) or rejected. */
  standing: s.enum(["proposed", "current", "historical", "rejected"]),
});

export const commitmentOut = s.object({
  ...continuityBase,
  sessionRid: s.optional(s.string()),
  title: s.string(),
  description: s.string(),
  status: s.enum(COMMITMENT_STATUSES),
  assignee: s.optional(principalRefOut),
  dueDate: s.optional(s.string()),
  statusChangedAt: s.number(),
  statusChangedBy: actorOut,
  statusNote: s.optional(s.string()),
});

export const pageOf = <S extends Schema<any>>(item: S) => s.object({ items: s.array(item), cursor: s.nullable(s.string()) });

export const packageInstanceOut = s.object({
  id: s.string(),
  rid: s.string(),
  workspaceRid: s.string(),
  title: s.string(),
  package: s.object({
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
  }),
  configSchema: s.object({ type: s.literal("object"), properties: s.record(s.record(s.unknown())), required: s.array(s.string()) }),
  config: s.record(s.unknown()),
  binding: s.nullable(s.object({ endpoint: s.string(), instanceRef: s.string(), boundAt: s.number(), boundBy: actorOut })),
  /** Canvas objects that show this instance (projections; removing one leaves the instance). */
  shownOn: s.array(s.object({ object: s.string(), canvas: s.string() })),
  revision: s.number(),
  createdAt: s.number(),
  createdBy: actorOut,
  updatedAt: s.number(),
  updatedBy: actorOut,
  /** What the workspace does not hold, stated on every read. */
  notHeld: s.array(s.string()),
});
