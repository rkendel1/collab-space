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

export const OBJECT_TYPES = ["note", "link", "image", "card", "app", "shape", "text", "frame", "draw", "stamp", "table", "embed", "comment", "file"] as const;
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
  shape: { w: 180, h: 120 },
  text: { w: 260, h: 48 },
  frame: { w: 800, h: 500 },
  draw: { w: 200, h: 120 },
  stamp: { w: 56, h: 56 },
  table: { w: 420, h: 160 },
  embed: { w: 640, h: 420 },
  comment: { w: 40, h: 40 },
  file: { w: 280, h: 72 },
};

export const NOTE_COLORS = ["yellow", "blue", "green", "pink", "purple", "gray", "red", "orange", "white", "black"] as const;

export const SHAPE_KINDS = [
  "rectangle", "rounded", "ellipse", "triangle", "right-triangle", "diamond", "parallelogram", "trapezoid", "pentagon", "hexagon", "octagon",
  "star", "cross", "arrow-right", "arrow-left", "arrow-double", "chevron", "callout", "cloud", "cylinder", "document", "terminator",
  "predefined-process", "manual-input", "delay", "brace-left", "brace-right",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];
export const TEXT_SIZES = ["s", "m", "l", "xl"] as const;
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export const DRAW_MAX_POINTS = 2000;

/* ------------------------------------------------------------------ connectors (styled relationships) */

export const CONNECTOR_LINES = ["straight", "elbow", "curved"] as const;
export const CONNECTOR_CAPS = ["none", "arrow", "dot", "diamond"] as const;
export const SIDES = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof SIDES)[number];
export interface ConnectorStyle {
  line?: (typeof CONNECTOR_LINES)[number];
  start?: (typeof CONNECTOR_CAPS)[number];
  end?: (typeof CONNECTOR_CAPS)[number];
  dashed?: boolean;
  color?: (typeof NOTE_COLORS)[number];
  width?: number;
}

/** Validates how a relationship is drawn. Unknown keys are dropped, like object content. */
export function normalizeConnectorStyle(raw: unknown): { style: ConnectorStyle } | { problem: string } {
  const c = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const style: Record<string, unknown> = {};
  const choices: [string, readonly string[]][] = [["line", CONNECTOR_LINES], ["start", CONNECTOR_CAPS], ["end", CONNECTOR_CAPS], ["color", NOTE_COLORS]];
  for (const [key, allowed] of choices) {
    if (c[key] === undefined) continue;
    if (!allowed.includes(c[key] as string)) return { problem: `style.${key} is one of ${allowed.join(", ")}.` };
    style[key] = c[key];
  }
  if (c.dashed !== undefined) {
    if (typeof c.dashed !== "boolean") return { problem: "style.dashed is true or false." };
    style.dashed = c.dashed;
  }
  if (c.width !== undefined) {
    if (typeof c.width !== "number" || !(c.width >= 1 && c.width <= 12)) return { problem: "style.width is between 1 and 12." };
    style.width = c.width;
  }
  return { style: style as ConnectorStyle };
}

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
  const result = normalizeTyped(type, raw);
  // An object showing a package instance holds only the instance id: nothing is added to it.
  if ("problem" in result || result.content.instance !== undefined) return result;
  const common = normalizeCommon((raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>);
  return "problem" in common ? common : { content: { ...result.content, ...common.content } };
}

/** A link from an item to somewhere else: a web address, or a resource path of this application (/w/…). */
export function isItemLink(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  return (value.startsWith("/w/") && !/[\s\\]/.test(value)) || isHttpUrl(value);
}

/** Fields any item may carry: a link, its group, a lock and a rotation. Absent means none. */
function normalizeCommon(c: Record<string, unknown>): { content: Record<string, unknown> } | { problem: string } {
  const out: Record<string, unknown> = {};
  if (c.link !== undefined && c.link !== null && c.link !== "") {
    if (!isItemLink(c.link)) return { problem: "link is an http(s) URL or a workspace path (/w/…)." };
    out.link = c.link;
  }
  if (c.group !== undefined && c.group !== null && c.group !== "") {
    if (typeof c.group !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(c.group)) return { problem: "group is a short identifier (letters, digits, _ and -)." };
    out.group = c.group;
  }
  if (c.locked !== undefined && typeof c.locked !== "boolean") return { problem: "locked is true or false." };
  if (c.locked) out.locked = true;
  if (c.rotation !== undefined) {
    if (typeof c.rotation !== "number" || !Number.isFinite(c.rotation)) return { problem: "rotation is a number of degrees." };
    const r = ((c.rotation % 360) + 360) % 360;
    if (r) out.rotation = r;
  }
  return { content: out };
}

/** What an item records about an uploaded file. The bytes are the host's (feltkit/media.ts). */
function uploadOf(c: Record<string, unknown>): Record<string, unknown> | null {
  const file = str(c.file, 200, true);
  const name = str(c.name, 255, true);
  const contentType = str(c.contentType, 127, false);
  if (!file || !name || contentType === null || typeof c.size !== "number" || !(c.size >= 0)) return null;
  return { file, name, contentType: contentType ?? "application/octet-stream", size: c.size };
}

/** An optional value from a fixed list: undefined when absent, null when it is not on the list. */
function oneOf(value: unknown, allowed: readonly string[]): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

const defined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function normalizeTyped(type: ObjectType, raw: unknown): { content: Record<string, unknown> } | { problem: string } {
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
      const alt = str(c.alt, 500, false);
      if (alt === null) return { problem: "An image's alt text is at most 500 characters." };
      // An uploaded picture names its file; otherwise the picture is at an address.
      if (c.file !== undefined) {
        const upload = uploadOf(c);
        return upload ? { content: { ...upload, alt: alt ?? "" } } : { problem: "An uploaded image has a file id, name, contentType and size." };
      }
      if (!isHttpUrl(c.src)) return { problem: "An image's src is an http(s) URL, or it names an uploaded file." };
      return { content: { src: c.src, alt: alt ?? "" } };
    }
    case "file": {
      const upload = uploadOf(c);
      return upload ? { content: upload } : { problem: "A file item has a file id, name, contentType and size." };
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
    case "shape": {
      const shape = oneOf(c.shape ?? "rectangle", SHAPE_KINDS);
      if (!shape) return { problem: `shape is one of ${SHAPE_KINDS.join(", ")}.` };
      const text = str(c.text, 10_000, false);
      if (text === null) return { problem: "A shape's text is a string of at most 10000 characters." };
      const stroke = oneOf(c.stroke, NOTE_COLORS);
      const size = oneOf(c.size, TEXT_SIZES);
      const align = oneOf(c.align, TEXT_ALIGNS);
      if (stroke === null || size === null || align === null) return { problem: "A shape's stroke, size or align is not a known value." };
      if (c.dashed !== undefined && typeof c.dashed !== "boolean") return { problem: "dashed is true or false." };
      return { content: defined({ shape, text: text ?? "", color, stroke, size, align, dashed: c.dashed || undefined }) };
    }
    case "text": {
      const text = str(c.text, 10_000, false);
      const size = oneOf(c.size, TEXT_SIZES);
      const align = oneOf(c.align, TEXT_ALIGNS);
      if (text === null || size === null || align === null) return { problem: "A text item has text (≤ 10000 characters) and an optional size and align." };
      return { content: defined({ text: text ?? "", color, size, align }) };
    }
    case "frame": {
      const title = str(c.title, 200, false);
      if (title === null) return { problem: "A frame's title is at most 200 characters." };
      return { content: defined({ title: title ?? "", color }) };
    }
    case "table": {
      // One line per row, cells separated by "|": plain text, so concurrent edits merge like a note's (ADR 009).
      const text = str(c.text, 20_000, false);
      if (text === null) return { problem: "A table's text is at most 20000 characters: one row per line, cells separated by |." };
      return { content: defined({ text: text ?? "", color }) };
    }
    case "draw": {
      const points = c.points;
      const unit = (n: unknown) => typeof n === "number" && n >= 0 && n <= 1;
      if (!Array.isArray(points) || points.length < 2 || points.length > DRAW_MAX_POINTS || points.some((p) => !Array.isArray(p) || p.length !== 2 || !unit(p[0]) || !unit(p[1])))
        return { problem: `points is 2–${DRAW_MAX_POINTS} [x, y] pairs, each between 0 and 1 (fractions of the object's box).` };
      const width = c.width === undefined ? 3 : c.width;
      if (typeof width !== "number" || !(width >= 1 && width <= 40)) return { problem: "A stroke's width is between 1 and 40." };
      const head = oneOf(c.head, ["arrow"]);
      if (head === null) return { problem: 'head is "arrow" when given.' };
      return { content: defined({ points, width, color, head, highlight: c.highlight === true || undefined }) };
    }
    case "stamp": {
      const emoji = str(c.emoji, 16, true);
      if (!emoji) return { problem: "A stamp has an emoji (at most 16 characters)." };
      return { content: { emoji } };
    }
    case "embed": {
      if (!isHttpUrl(c.url)) return { problem: "An embedded app's url is an http(s) URL." };
      const title = str(c.title, 200, false);
      if (title === null) return { problem: "A title is at most 200 characters." };
      return { content: { url: c.url, title: title ?? "" } };
    }
    case "comment": {
      const text = str(c.text, 4_000, false);
      if (text === null) return { problem: "A comment is at most 4000 characters." };
      if (c.parent !== undefined && !(typeof c.parent === "string" && isRid("object", c.parent))) return { problem: "parent is the comment (ob_…) this one replies to." };
      return { content: defined({ text: text ?? "", parent: c.parent, resolved: c.resolved === true || undefined }) };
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
      return `${content.alt || "image"} (${content.src ?? content.name})`;
    case "file":
      return `file ${content.name}`;
    case "app":
      return `application ${content.appId}@${content.appVersion} (${content.status})`;
    case "shape":
      return `${content.shape}${content.text ? `: ${content.text}` : ""}`.slice(0, 280);
    case "text":
    case "table":
      return String(content.text ?? "").slice(0, 280);
    case "frame":
      return `frame ${content.title || "(untitled)"}`;
    case "draw":
      return content.head ? "arrow" : "drawing";
    case "stamp":
      return `stamp ${content.emoji}`;
    case "embed":
      return `${content.title || content.url}`;
    case "comment":
      return `comment: ${String(content.text ?? "")}`.slice(0, 280);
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
