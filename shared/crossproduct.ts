/**
 * Cross-product work (Slice 4, ADR 018, docs/CROSS-PRODUCT.md). Pure functions shared by the server and the browser.
 *
 * Three identities never stand in for one another:
 *   - application: which product exposes a resource (AppPort manifest application.id and version);
 *   - resource: which record in that product (its own id, read through its own capability);
 *   - workspace: where the reference and the collaborative decision about it live (Collab Space rids).
 *
 * A reference names a resource; it is not a copy of it and it is not a grant to it.
 */
import { sha256Hex } from "./sha256.js";

export const RESOURCE_REF_FORMAT = "collab-space.resource-ref/1";

/** Source applications this deployment may read from: each is an operator-declared integration, never a URL from a caller. */
export const SOURCES = {
  meetings: {
    name: "Meetings",
    resourceType: "meetings.decision",
    /** The capabilities Collab Space reads through, by AppPort name and version. */
    capabilities: { manifest: { name: "appport.manifest", version: 1 }, decisions: { name: "decisions.list", version: 1 }, context: { name: "meetings.context", version: 1 } },
  },
} as const;
export type SourceId = keyof typeof SOURCES;
export const SOURCE_IDS = Object.keys(SOURCES) as SourceId[];

/**
 * What a check of a source found. `current`: the record reads as it did when promoted. `changed`: it reads differently
 * (its digest moved). `retired`: the source is readable but no longer lists the record. `inaccessible`: the source
 * refused us (it may not say whether the record is gone or hidden). `unavailable`: no answer.
 */
export const SOURCE_STANDINGS = ["current", "changed", "retired", "inaccessible", "unavailable"] as const;
export type SourceStanding = (typeof SOURCE_STANDINGS)[number];

/**
 * A decision's standing for whoever depends on it. Only `current` may be treated as in force.
 * `historical`: it was accepted and has since been superseded (still readable).
 */
export const DECISION_STANDINGS = ["proposed", "current", "historical", "rejected"] as const;
export type DecisionStanding = (typeof DECISION_STANDINGS)[number];

export function decisionStanding(status: string): DecisionStanding {
  if (status === "accepted") return "current";
  if (status === "superseded") return "historical";
  if (status === "rejected") return "rejected";
  return "proposed";
}

/** JSON with object keys sorted at every depth: the same record always gives the same text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
}

/** The digest of a record as read from its source: how a change is detected when the source has no revision number. */
export function observedDigest(record: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(record))}`;
}

/** An AppPort error code from a source, as a standing. Transport failures and unknown outcomes are `unavailable`. */
export function standingForError(code: string | undefined): "inaccessible" | "unavailable" {
  return code === "NOT_FOUND" || code === "FORBIDDEN" || code === "UNAUTHORIZED" || code === "UNAUTHENTICATED" ? "inaccessible" : "unavailable";
}

export interface ResourceRef {
  format: typeof RESOURCE_REF_FORMAT;
  /** Which product exposes the resource, as its own AppPort manifest says. */
  application: { id: string; version: string };
  /** Which record, in that product's own terms. `within` is the product's container (a meeting code) when it has one. */
  resource: { type: string; id: string; within?: string };
  /** The interface it was read through. */
  capability: { name: string; version: number };
  /** `native`: the product's own revision when it publishes one (Meetings does not); `observed`: the digest of what was read. */
  revision: { native: string | null; observed: string };
  /** Who owns it in the source: its author there, as the source names them. */
  owner: { id: string | null; name: string; kind: string };
  /** When the source says it was created. */
  sourceCreatedAt: number;
  /**
   * Who may read it: the source decides. `readAs` is the principal the source reported it authorized for the read
   * (its receipt), absent when the source reported none; records before Slice 6 may hold "unreported".
   */
  access: { decidedBy: string; readAs?: string; requirement: string };
}

/**
 * The provider's authorization receipt for a read (AppPort §9.2.1), as the runtime handed it over. It is the source's
 * statement about one request, not a signed proof and not a standing permission.
 */
export interface SourceReceipt { decisionId: string; authorizer: string; principalId?: string; principalType?: string; grantRef?: string; decidedAt?: string; synthesized?: true }

/** How a promoted decision's `readAs` is known: the three states the UI, the API and the evidence distinguish. */
export type ReadProvenance =
  | { state: "known"; principalId: string; principalType?: string; decisionId: string; authorizer: string; grantRef?: string; synthesized?: true }
  | { state: "unknown"; why: string }
  | { state: "legacy"; recorded: string };

/**
 * The provenance of a stored `origin.readAs`. `provenance: "provider-reported"` with a principal is known; any other
 * record written since Slice 6 is unknown (the source reported no principal, or the runtime could not read a
 * receipt); a record without `provenance` predates receipts and says only what was recorded then. Nothing is inferred.
 */
export function readProvenance(readAs: any): ReadProvenance {
  if (!readAs || typeof readAs !== "object") return { state: "unknown", why: "no record of how the source was read" };
  if (readAs.provenance === undefined) return { state: "legacy", recorded: typeof readAs.principalId === "string" ? readAs.principalId : "nothing" };
  if (readAs.provenance === "provider-reported" && typeof readAs.principalId === "string" && typeof readAs.decisionId === "string") {
    return { state: "known", principalId: readAs.principalId, ...(readAs.principalType ? { principalType: readAs.principalType } : {}), decisionId: readAs.decisionId, authorizer: readAs.authorizer ?? "unknown", ...(readAs.grantRef ? { grantRef: readAs.grantRef } : {}), ...(readAs.synthesized ? { synthesized: true as const } : {}) };
  }
  return { state: "unknown", why: readAs.provenance === "receipt-unreadable" ? "this runtime could not read the source's receipt" : "the source reported no principal for the read" };
}

/** The subset of a Meetings decision (decisions.list@1) that identifies its content and standing there. */
export function meetingsDecisionState(d: any): Record<string, unknown> {
  return { id: d.id, text: d.text, status: d.status ?? null, source: d.source, madeById: d.madeById, decidedById: d.decidedById ?? null, decidedAt: d.decidedAt ?? null, supersededBy: d.supersededBy ?? null };
}

/** A Meetings decision as a resource reference, from the manifest and the record Collab Space read itself. */
export function meetingsReference(manifest: { application: { id: string; version: string } }, code: string, d: any, readAs?: string): ResourceRef {
  const src = SOURCES.meetings;
  return {
    format: RESOURCE_REF_FORMAT,
    application: { id: manifest.application.id, version: manifest.application.version },
    resource: { type: src.resourceType, id: d.id, within: code },
    capability: { ...src.capabilities.decisions },
    revision: { native: null, observed: observedDigest(meetingsDecisionState(d)) },
    owner: { id: d.madeById ?? null, name: d.madeByName ?? "unknown", kind: d.source ?? "unknown" },
    sourceCreatedAt: d.createdAt,
    access: { decidedBy: manifest.application.id, ...(readAs ? { readAs } : {}), requirement: "a participant of the meeting (its host, an invitee or an attendee), checked by Meetings on every read" },
  };
}

/** Same application and resource: the identity of a reference, whatever workspace holds it. */
export function sameResource(a: Pick<ResourceRef, "application" | "resource">, b: Pick<ResourceRef, "application" | "resource">): boolean {
  return a.application.id === b.application.id && a.resource.type === b.resource.type && a.resource.id === b.resource.id;
}

/** A consumer's view of a decision it depends on, after reading it now. */
export function consumerStanding(observedRevision: number, now: { status: string; revision: number }): { standing: DecisionStanding; revisionChanged: boolean } {
  return { standing: decisionStanding(now.status), revisionChanged: now.revision !== observedRevision };
}

/** What one re-read of a source says, against the revision observed at promotion. Pure: the action supplies the read. */
export interface SourceCheck {
  standing: SourceStanding;
  observed?: string;
  sourceStatus?: string;
  error?: { code: string; message: string };
}
export function sourceCheckOf(read: { failure: { code: string; message: string } | null; decision?: any }, promotedDigest: string): SourceCheck {
  if (read.failure) return { standing: standingForError(read.failure.code), error: { code: read.failure.code, message: read.failure.message } };
  // The source answered and no longer lists the resource: retired there (Meetings cannot tell retired from hidden).
  if (!read.decision) return { standing: "retired" };
  const observed = observedDigest(meetingsDecisionState(read.decision));
  return { standing: observed === promotedDigest ? "current" : "changed", observed, sourceStatus: read.decision.status };
}
