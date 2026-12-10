/**
 * Package composition (ADR 016, docs/PACKAGES.md). A package is an independently built application artifact in
 * the existing AppBoundry format (appboundry.app/1, produced by `feltkit build --target appboundry`). A workspace
 * never holds a package, its code or its state: it holds a *reference* to one exact artifact (id, version and the
 * SHA-256 of its manifest.json, which is AppBoundry's artifact id) and the configuration of one *instance*.
 *
 * Pure and deterministic: the same code checks a manifest in the browser (before submitting) and in the server.
 */
import { sha256Hex } from "./sha256.js";

export const PACKAGE_FORMAT = "appboundry.app/1";
/** The capability whose argument schema is a package's instance configuration contract (see configContract). */
export const INSTANCE_CREATE_SUFFIX = ".instance.create";
export const MANIFEST_MAX_BYTES = 512_000;

export type ConfigSchema = { type: "object"; properties: Record<string, Record<string, unknown>>; required: string[] };

/** What a workspace records about a package: identity and declarations, read from the artifact's manifest. */
export interface PackageRef {
  format: typeof PACKAGE_FORMAT;
  id: string;
  version: string;
  name: string;
  description: string | null;
  /** SHA-256 of manifest.json as given: AppBoundry's artifactId. It names one exact build. */
  artifactSha256: string;
  moduleSha256: string;
  /** AppPort capabilities the package publishes (name@version). */
  capabilities: string[];
  /** Capabilities of other applications it requires (dependencies), by AppPort name and version range. */
  requires: string[];
  /** The collections the package owns (its state lives in its own host, never in the workspace). */
  owns: string[];
  /** Host permissions it declares. */
  permissions: { network: string; filesystem: string; services: string[] };
  /** The capability that creates an instance from a configuration, when the package declares one. */
  instanceCapability: string | null;
}

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SUPPORTED_KEYWORDS = new Set(["type", "minLength", "maxLength", "minimum", "maximum", "enum", "description"]);

/**
 * The instance configuration contract: the argument schema of the package's `<id>.instance.create` capability.
 * appboundry.app/1 has no configuration-schema field of its own (a gap recorded in docs/PACKAGES.md), so the
 * contract is read from a declaration the format already has: what a host must pass to create an instance.
 * Only flat objects of strings, numbers, integers and booleans are accepted; anything else is refused by name.
 */
export function configContract(args: unknown): { schema: ConfigSchema } | { problem: string } {
  const a = args as { type?: unknown; properties?: unknown; required?: unknown } | null;
  if (!a || a.type !== "object" || !a.properties || typeof a.properties !== "object") return { problem: "The instance capability's arguments are not an object schema." };
  const properties: ConfigSchema["properties"] = {};
  for (const [name, raw] of Object.entries(a.properties as Record<string, unknown>)) {
    const p = raw as Record<string, unknown>;
    if (!p || typeof p !== "object") return { problem: `Configuration field ${name} has no schema.` };
    if (!["string", "number", "integer", "boolean"].includes(p.type as string)) return { problem: `Configuration field ${name} is of type ${JSON.stringify(p.type)}; only string, number, integer and boolean fields are supported.` };
    const extra = Object.keys(p).filter((k) => !SUPPORTED_KEYWORDS.has(k));
    if (extra.length) return { problem: `Configuration field ${name} uses ${extra.join(", ")}, which this workspace cannot check.` };
    properties[name] = { ...p };
  }
  const required = Array.isArray(a.required) ? a.required.filter((x): x is string => typeof x === "string") : [];
  return { schema: { type: "object", properties, required } };
}

/** Checks a configuration against a contract. Unknown fields are refused: the workspace stores only declared config. */
export function configProblem(schema: ConfigSchema, config: unknown): string | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) return "The configuration is an object.";
  const c = config as Record<string, unknown>;
  for (const name of schema.required) if (c[name] === undefined || c[name] === null || c[name] === "") return `${name} is required.`;
  for (const [name, value] of Object.entries(c)) {
    const p = schema.properties[name];
    if (!p) return `${name} is not a configuration field of this package.`;
    if (value === undefined) continue;
    switch (p.type) {
      case "string":
        if (typeof value !== "string") return `${name} is text.`;
        if (typeof p.minLength === "number" && value.length < p.minLength) return `${name} is at least ${p.minLength} characters.`;
        if (typeof p.maxLength === "number" && value.length > p.maxLength) return `${name} is at most ${p.maxLength} characters.`;
        break;
      case "number":
      case "integer":
        if (typeof value !== "number" || !Number.isFinite(value) || (p.type === "integer" && !Number.isInteger(value))) return `${name} is a${p.type === "integer" ? "n integer" : " number"}.`;
        if (typeof p.minimum === "number" && value < p.minimum) return `${name} is at least ${p.minimum}.`;
        if (typeof p.maximum === "number" && value > p.maximum) return `${name} is at most ${p.maximum}.`;
        break;
      case "boolean":
        if (typeof value !== "boolean") return `${name} is true or false.`;
        break;
    }
    if (Array.isArray(p.enum) && !p.enum.includes(value)) return `${name} is one of ${p.enum.map(String).join(", ")}.`;
  }
  return null;
}

/**
 * Reads a package artifact's manifest.json (its exact text: the digest is of the bytes as built) and returns
 * the package reference and configuration contract. Refuses anything that is not appboundry.app/1.
 */
export function readPackageManifest(text: string): { package: PackageRef; config: ConfigSchema } | { problem: string } {
  if (typeof text !== "string" || !text.trim()) return { problem: "Give the package artifact's manifest.json." };
  if (text.length > MANIFEST_MAX_BYTES) return { problem: `A manifest is at most ${MANIFEST_MAX_BYTES} bytes.` };
  let m: any;
  try {
    m = JSON.parse(text);
  } catch {
    return { problem: "manifest.json is not JSON." };
  }
  if (!m || typeof m !== "object") return { problem: "manifest.json is not an object." };
  if (m.format !== PACKAGE_FORMAT) return { problem: `Not a package artifact: the manifest's format is ${JSON.stringify(m.format ?? null)}, expected ${PACKAGE_FORMAT} (build one with feltkit build --target appboundry).` };
  const app = m.application ?? {};
  if (typeof app.id !== "string" || !ID.test(app.id)) return { problem: "The manifest names no valid application id." };
  if (typeof app.version !== "string" || !VERSION.test(app.version)) return { problem: "The manifest names no explicit version (major.minor.patch)." };
  if (typeof m.module?.sha256 !== "string" || !HEX64.test(m.module.sha256)) return { problem: "The manifest names no module digest." };
  const functions: any[] = Array.isArray(m.functions) ? m.functions : [];
  const capabilities = functions.filter((f) => typeof f?.capability?.name === "string").map((f) => `${f.capability.name}@${f.capability.version ?? 1}`);
  const instance = functions.find((f) => f?.capability?.name === `${app.id}${INSTANCE_CREATE_SUFFIX}`);
  let config: ConfigSchema = { type: "object", properties: {}, required: [] };
  if (instance) {
    const contract = configContract(instance.args);
    if ("problem" in contract) return contract;
    config = contract.schema;
  }
  const perms = m.permissions ?? {};
  return {
    config,
    package: {
      format: PACKAGE_FORMAT,
      id: app.id,
      version: app.version,
      name: typeof app.name === "string" ? app.name.slice(0, 120) : app.id,
      description: typeof app.description === "string" ? app.description.slice(0, 1000) : null,
      artifactSha256: sha256Hex(text),
      moduleSha256: m.module.sha256,
      capabilities: capabilities.slice(0, 200),
      requires: (Array.isArray(m.requires) ? m.requires : []).map((r: any) => `${r?.name}@${r?.versions ?? "?"}`).slice(0, 100),
      owns: (Array.isArray(m.collections) ? m.collections : []).map((c: any) => String(c?.name)).slice(0, 100),
      permissions: { network: String(perms.network ?? "unknown"), filesystem: String(perms.filesystem ?? "unknown"), services: Array.isArray(perms.services) ? perms.services.map(String) : [] },
      instanceCapability: instance ? `${app.id}${INSTANCE_CREATE_SUFFIX}` : null,
    },
  };
}
