/**
 * Output contracts of the published capabilities. AppPort validates every result against these, and an
 * object schema refuses fields it does not declare: what an agent receives is exactly what is documented.
 */
import { s, type Schema } from "@feltdb/feltkit";

/** The TypeScript type a contract describes. */
export type Out<S> = S extends Schema<infer T> ? T : never;
import { OBJECT_TYPES } from "../shared/model.js";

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

export const operationOut = s.object({ name: s.string(), method: s.string(), path: s.string(), needs: level, allowed: s.boolean(), capability: s.string(), function: s.string() });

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

export const relationshipOut = s.object({ id: s.string(), rid: s.string(), workspaceRid: s.string(), from: s.string(), to: s.string(), kind: s.string(), createdAt: s.number(), createdBy: actorOut });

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
  history: s.array(record),
  notIncluded: s.array(s.string()),
});
