/**
 * The workspace domain, independent of storage, hosting and the canvas component.
 *
 * Pure: imported by the FeltKit functions (the authority) and by the browser (for hints only).
 * Nothing here knows an origin, a database id, or a hosting provider.
 */

/** Resource identifier prefixes. A resource id (rid) is global, immutable and survives export/import. */
export const RID_PREFIX = { workspace: "ws_", canvas: "cv_", object: "ob_", relationship: "rl_", invitation: "iv_", session: "se_", decision: "dc_", commitment: "cm_", instance: "pi_" } as const;
export type ResourceKind = keyof typeof RID_PREFIX;

/** urn:collab-space:<kind>:<rid> — the hosting-independent name of a resource. */
export function urnFor(kind: ResourceKind, rid: string): string {
  return `urn:collab-space:${kind}:${rid}`;
}

export function isRid(kind: ResourceKind, value: string): boolean {
  return value.startsWith(RID_PREFIX[kind]) && /^[a-z]{2}_[A-Za-z0-9_-]{22}$/.test(value);
}

/** Slugs are lowercase words joined by hyphens. They never contain "_", so they never collide with a rid. */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
export function slugProblem(slug: string): string | null {
  if (!SLUG_PATTERN.test(slug)) return "A slug is 3–48 lowercase letters, digits and hyphens, starting and ending with a letter or digit.";
  if (slug.includes("--")) return "A slug cannot contain two hyphens in a row.";
  return null;
}
export function slugify(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-").slice(0, 48).replace(/-+$/, "");
  return base.length >= 3 ? base : "";
}

/* ------------------------------------------------------------------ URL paths (origin-free) */

/** Paths only. The origin is deployment configuration, applied at the edge; it is never stored. */
export const paths = {
  workspace: (ref: string) => `/w/${encodeURIComponent(ref)}`,
  canvas: (ref: string, canvasRid: string) => `/w/${encodeURIComponent(ref)}/c/${encodeURIComponent(canvasRid)}`,
  object: (ref: string, objectRid: string) => `/w/${encodeURIComponent(ref)}/o/${encodeURIComponent(objectRid)}`,
  api: (ref: string) => `/v1/workspaces/${encodeURIComponent(ref)}`,
  session: (ref: string, rid: string) => `/w/${encodeURIComponent(ref)}/s/${encodeURIComponent(rid)}`,
  decision: (ref: string, rid: string) => `/w/${encodeURIComponent(ref)}/d/${encodeURIComponent(rid)}`,
  commitment: (ref: string, rid: string) => `/w/${encodeURIComponent(ref)}/m/${encodeURIComponent(rid)}`,
};

/** Parses /w/<ref>[/c/<canvas>|/o/<object>|/s/<session>|/d/<decision>|/m/<commitment>] (optionally with ".json"). */
export function parseWorkspacePath(pathname: string): { ref: string; canvas?: string; object?: string; session?: string; decision?: string; commitment?: string; json: boolean } | null {
  const m = /^\/w\/([^/]+?)(?:\/(c|o|s|d|m)\/([^/]+?))?(\.json)?\/?$/.exec(pathname);
  if (!m) return null;
  const ref = decodeURIComponent(m[1]!);
  const out: { ref: string; canvas?: string; object?: string; session?: string; decision?: string; commitment?: string; json: boolean } = { ref, json: Boolean(m[4]) };
  const key = ({ c: "canvas", o: "object", s: "session", d: "decision", m: "commitment" } as const)[m[2] as "c"];
  if (key) out[key] = decodeURIComponent(m[3]!);
  return out;
}

/* ------------------------------------------------------------------ access */

export type Visibility = "private" | "public";
export type GrantRole = "viewer" | "editor" | "owner";
export type AccessLevel = "none" | "read" | "write" | "admin";
const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2, admin: 3 };
export const ROLE_LEVEL: Record<GrantRole, AccessLevel> = { viewer: "read", editor: "write", owner: "admin" };

export function atLeast(level: AccessLevel, needed: AccessLevel): boolean {
  return RANK[level] >= RANK[needed];
}

export interface GrantLike {
  principalId: string;
  role: GrantRole;
  expiresAt?: number;
  revokedAt?: number;
}

export function grantActive(grant: GrantLike, now: number): boolean {
  return grant.revokedAt === undefined && (grant.expiresAt === undefined || grant.expiresAt > now);
}

/**
 * The caller's effective level on a workspace. Ownership, then an active explicit grant, then public
 * visibility (read only). Knowing a URL grants nothing.
 */
export function effectiveLevel(
  workspace: { ownerId: string; visibility: Visibility },
  grants: readonly GrantLike[],
  principalId: string | null,
  now: number,
): AccessLevel {
  let level: AccessLevel = workspace.visibility === "public" ? "read" : "none";
  if (!principalId) return level;
  if (workspace.ownerId === principalId) return "admin";
  for (const g of grants) {
    if (g.principalId !== principalId || !grantActive(g, now)) continue;
    const l = ROLE_LEVEL[g.role];
    if (RANK[l] > RANK[level]) level = l;
  }
  return level;
}

/* ------------------------------------------------------------------ objects */

export const OBJECT_TYPES = ["note", "link", "image", "card", "app"] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

export const APP_STATUSES = ["placeholder", "stopped", "starting", "running", "failed"] as const;

/** Geometry limits: an infinite plane, bounded to keep numbers finite and sane. */
export const GEOMETRY = { min: -1_000_000, max: 1_000_000, minSize: 24, maxSize: 20_000 };

export const DEFAULT_SIZE: Record<ObjectType, { w: number; h: number }> = {
  note: { w: 220, h: 160 },
  link: { w: 280, h: 96 },
  image: { w: 320, h: 220 },
  card: { w: 260, h: 180 },
  app: { w: 420, h: 300 },
};

export const NOTE_COLORS = ["yellow", "blue", "green", "pink", "purple", "gray"] as const;

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function str(value: unknown, max: number, required: boolean): string | null | undefined {
  if (value === undefined || value === null) return required ? null : undefined;
  if (typeof value !== "string" || value.length > max) return null;
  return value;
}

/**
 * Validates and normalizes typed content. Returns { content } or { problem }. The stored content is
 * exactly what this returns: unknown keys are dropped, so every stored object has a documented shape.
 */
export function normalizeContent(type: ObjectType, raw: unknown): { content: Record<string, unknown> } | { problem: string } {
  const c = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const color = c.color === undefined ? undefined : (NOTE_COLORS as readonly string[]).includes(c.color as string) ? (c.color as string) : null;
  if (color === null) return { problem: `color is one of ${NOTE_COLORS.join(", ")}.` };
  switch (type) {
    case "note": {
      const text = str(c.text, 10_000, false);
      if (text === null) return { problem: "A note's text is a string of at most 10000 characters." };
      return { content: { text: text ?? "", ...(color ? { color } : {}) } };
    }
    case "card": {
      const title = str(c.title, 200, false);
      const body = str(c.body, 10_000, false);
      if (title === null || body === null) return { problem: "A card has a title (≤ 200) and a body (≤ 10000)." };
      return { content: { title: title ?? "", body: body ?? "", ...(color ? { color } : {}) } };
    }
    case "link": {
      if (!isHttpUrl(c.url)) return { problem: "A link's url is an http(s) URL." };
      const title = str(c.title, 200, false);
      if (title === null) return { problem: "A link's title is at most 200 characters." };
      return { content: { url: c.url, title: title ?? "" } };
    }
    case "image": {
      if (!isHttpUrl(c.src)) return { problem: "An image reference's src is an http(s) URL. (Uploads arrive in a later slice.)" };
      const alt = str(c.alt, 500, false);
      if (alt === null) return { problem: "An image's alt text is at most 500 characters." };
      return { content: { src: c.src, alt: alt ?? "" } };
    }
    case "app": {
      // A package instance on the canvas (ADR 016): the canvas object only *shows* the workspace's instance
      // record (pi_…), which holds the package reference and configuration. The object is a projection: removing
      // it leaves the instance, and the instance never owns the package.
      if (c.instance !== undefined) {
        if (typeof c.instance !== "string" || !isRid("instance", c.instance)) return { problem: "instance is a package instance id (pi_…)." };
        const extra = Object.keys(c).filter((k) => k !== "instance");
        if (extra.length) return { problem: `An object showing a package instance holds only the instance id; ${extra.join(", ")} belong to the instance.` };
        return { content: { instance: c.instance } };
      }
      // Earlier form (ADR 003, kept so existing objects and exports stay valid): an unverified description with
      // no package artifact behind it. status is "placeholder" unless a runtime reports otherwise.
      const appId = str(c.appId, 200, true);
      const appVersion = str(c.appVersion, 64, false);
      if (!appId) return { problem: "An application instance names its appId." };
      if (appVersion === null) return { problem: "appVersion is a string of at most 64 characters." };
      if (c.manifest !== undefined && c.manifest !== null && !isHttpUrl(c.manifest) && !(typeof c.manifest === "string" && c.manifest.startsWith("/"))) return { problem: "manifest is an http(s) URL or a path." };
      const config = c.config === undefined ? {} : c.config;
      if (!config || typeof config !== "object" || Array.isArray(config) || JSON.stringify(config).length > 20_000) return { problem: "config is an object (at most 20 KB as JSON)." };
      const stateRef = str(c.stateRef, 500, false);
      if (stateRef === null) return { problem: "stateRef is a string reference." };
      const caps = c.capabilities === undefined ? [] : c.capabilities;
      if (!Array.isArray(caps) || caps.length > 64 || caps.some((x) => typeof x !== "string" || !/^[a-z][a-z0-9]*(\.[a-z0-9*]+)+$/.test(x))) return { problem: "capabilities is a list of capability names (namespace.operation)." };
      const status = c.status === undefined ? "placeholder" : c.status;
      if (!(APP_STATUSES as readonly string[]).includes(status as string)) return { problem: `status is one of ${APP_STATUSES.join(", ")}.` };
      return { content: { appId, appVersion: appVersion ?? "0.0.0", manifest: (c.manifest as string | undefined) ?? null, config, stateRef: stateRef ?? null, capabilities: caps, status } };
    }
  }
}

export interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function geometryProblem(g: Partial<Geometry>): string | null {
  for (const k of ["x", "y"] as const) {
    const v = g[k];
    if (v !== undefined && (!Number.isFinite(v) || v < GEOMETRY.min || v > GEOMETRY.max)) return `${k} is a finite number within ±${GEOMETRY.max}.`;
  }
  for (const k of ["w", "h"] as const) {
    const v = g[k];
    if (v !== undefined && (!Number.isFinite(v) || v < GEOMETRY.minSize || v > GEOMETRY.maxSize)) return `${k} is between ${GEOMETRY.minSize} and ${GEOMETRY.maxSize}.`;
  }
  return null;
}

/** Text an agent (or a search) can read without knowing the type's shape. */
export function summarize(type: ObjectType, content: Record<string, unknown>): string {
  switch (type) {
    case "note":
      return String(content.text ?? "").slice(0, 280);
    case "card":
      return [content.title, content.body].filter(Boolean).join(" — ").slice(0, 280);
    case "link":
      return `${content.title || content.url}`;
    case "image":
      return `${content.alt || "image"} (${content.src})`;
    case "app":
      return `application ${content.appId}@${content.appVersion} (${content.status})`;
  }
}

/* ------------------------------------------------------------------ export format */

/** Version 2 adds sessions, decisions and commitments (Slice 3). Imports accept both. */
export const EXPORT_FORMAT = "collab-space.workspace/4";
export const EXPORT_FORMATS_ACCEPTED = ["collab-space.workspace/1", "collab-space.workspace/2", "collab-space.workspace/3", "collab-space.workspace/4"] as const;
export const DISCOVERY_PROTOCOL = "collab-space.discovery/1";
export const API_VERSION = "v1";

// ── Revisions and conflicts (Slice 2, ADR 008) ───────────────────────────────────────────────────────
//
// Every object has `revision`, which starts at 1 and goes up by one on each committed change. It also has
// `revs`: for each field group, the revision at which that group last changed. An update names the
// revision it is based on. It is stale only if a group it changes moved on after that base, so a move
// and a text edit made from the same base both commit. Two moves, or two text edits, do not.

export const FIELD_GROUPS = { geometry: ["x", "y", "w", "h"], layer: ["z"], canvas: ["canvasRid"], content: ["content"] } as const;
export type FieldGroup = keyof typeof FIELD_GROUPS;
export const GROUP_NAMES = Object.keys(FIELD_GROUPS) as FieldGroup[];
export type Revisions = Record<FieldGroup, number>;

export function initialRevisions(revision = 1): Revisions {
  return { geometry: revision, layer: revision, canvas: revision, content: revision };
}

export function groupOf(field: string): FieldGroup | null {
  for (const g of GROUP_NAMES) if ((FIELD_GROUPS[g] as readonly string[]).includes(field)) return g;
  return null;
}

/** Equality for stored values (numbers, strings, plain JSON objects); key order does not matter. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameValue((a as any)[k], (b as any)[k]));
}

/**
 * Decides an update: which fields really change (a value equal to the stored one is no change), and
 * which of their groups changed after `base`. Pure, so the decision is tested apart from storage. The
 * mutation runs it inside its transaction, where FeltDB fences the read (ADR 008).
 */
export function decideUpdate(
  current: Record<string, unknown> & { revision: number; revs: Revisions },
  requested: Record<string, unknown>,
  base: number,
): { kind: "invalid"; problem: string } | { kind: "noop" } | { kind: "stale"; groups: FieldGroup[] } | { kind: "apply"; fields: string[]; groups: FieldGroup[]; revision: number; revs: Revisions } {
  if (!Number.isInteger(base) || base < 1) return { kind: "invalid", problem: "baseRevision is a positive integer: the revision you read." };
  if (base > current.revision) return { kind: "invalid", problem: `baseRevision ${base} is ahead of the object (revision ${current.revision}).` };
  const fields = Object.keys(requested).filter((f) => requested[f] !== undefined && !sameValue(requested[f], current[f]));
  if (!fields.length) return { kind: "noop" };
  const groups = [...new Set(fields.map((f) => groupOf(f)).filter((g): g is FieldGroup => g !== null))];
  const stale = groups.filter((g) => (current.revs[g] ?? current.revision) > base);
  if (stale.length) return { kind: "stale", groups: stale };
  const revision = current.revision + 1;
  const revs = { ...current.revs };
  for (const g of groups) revs[g] = revision;
  return { kind: "apply", fields, groups, revision, revs };
}

// ── Participants (Slice 2) ───────────────────────────────────────────────────────────────────────────

/** Distinguishable participant colours (cursor, avatar, selection), chosen by principal id: stable everywhere. */
export const PARTICIPANT_COLORS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#d6409f", "#12a594", "#ab6400"] as const;
export function colorFor(principalId: string): string {
  let h = 2166136261;
  for (let i = 0; i < principalId.length; i++) h = Math.imul(h ^ principalId.charCodeAt(i), 16777619);
  return PARTICIPANT_COLORS[(h >>> 0) % PARTICIPANT_COLORS.length]!;
}
/** The browser paints a participant colour through the product token of the same value
 *  (--collab-space-participant-N in src/styles.css), never as a literal; the API keeps the value. */
export function participantPaint(color: string | null | undefined): string {
  const i = PARTICIPANT_COLORS.indexOf(color as (typeof PARTICIPANT_COLORS)[number]);
  return i < 0 ? "var(--stack-color-text-muted)" : `var(--collab-space-participant-${i})`;
}

/** Invitations: what an invitation may grant, and for how long at most. */
export const INVITATION_ROLES = ["viewer", "editor"] as const;
export const INVITATION_MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const INVITATION_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ── Continuity: sessions, decisions, commitments (Slice 3, ADR 013–015) ─────────────────────────────
//
// Explicit records with explicit lifecycles. Nothing here infers a decision or an owner: every state change
// is a call by an authorized principal, recorded with its actor in the workspace history.

export const SESSION_STATUSES = ["planned", "active", "completed"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const DECISION_STATUSES = ["proposed", "accepted", "rejected", "superseded"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];
export const COMMITMENT_STATUSES = ["open", "in_progress", "blocked", "completed", "cancelled"] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];
/** Commitments still to be done. */
export const OUTSTANDING: readonly CommitmentStatus[] = ["open", "in_progress", "blocked"];

/** What an evidence reference may point at, and how it relates to the record holding it. */
export const REF_KINDS = ["object", "canvas", "session", "decision", "commitment", "change"] as const;
export type RefKind = (typeof REF_KINDS)[number];
export const REF_RELATIONS = ["supports", "source", "related"] as const;
export type RefRelation = (typeof REF_RELATIONS)[number];
export const MAX_REFS = 50;

/** Session lifecycle: planned → active → completed. Returns a problem, or null when allowed. */
export function sessionTransition(from: SessionStatus, to: SessionStatus): string | null {
  if (from === "planned" && to === "active") return null;
  if (from === "active" && to === "completed") return null;
  return `A ${from} session cannot become ${to} (planned → active → completed).`;
}

/** Decision lifecycle: proposed → accepted | rejected; accepted → superseded (by another accepted decision). */
export function decisionTransition(from: DecisionStatus, to: DecisionStatus): string | null {
  if (from === "proposed" && (to === "accepted" || to === "rejected")) return null;
  if (from === "accepted" && to === "superseded") return null;
  return `A ${from} decision cannot become ${to}.`;
}

/** Commitment status: any change among open, in_progress, blocked, completed, cancelled; a finished one only reopens. */
export function commitmentTransition(from: CommitmentStatus, to: CommitmentStatus): string | null {
  if (from === to) return `The commitment is already ${to}.`;
  if ((from === "completed" || from === "cancelled") && to !== "open") return `A ${from} commitment can only be reopened (status "open").`;
  return null;
}

/** A due date is a calendar date, YYYY-MM-DD (no time zone is implied). */
export function dueDateProblem(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "dueDate is a calendar date, YYYY-MM-DD.";
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? `${value} is not a calendar date.` : null;
}

/**
 * Whole-record revision check for continuity records (one revision per record, no field groups: they are
 * small forms edited deliberately, not dragged). base must be the current revision.
 */
export function revisionProblem(current: number, base: number): { kind: "invalid"; problem: string } | { kind: "stale" } | null {
  if (!Number.isInteger(base) || base < 1) return { kind: "invalid", problem: "baseRevision is a positive integer: the revision you read." };
  if (base > current) return { kind: "invalid", problem: `baseRevision ${base} is ahead of the record (revision ${current}).` };
  return base < current ? { kind: "stale" } : null;
}
