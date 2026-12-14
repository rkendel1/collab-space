/**
 * The public edge of a Collab Space deployment. A FeltKit runtime component (feltkit/app.ts → components).
 *
 *   GET /.well-known/collab-space      the deployment's discovery document (protocol, endpoints, auth)
 *   GET /w/<ref>[/c/<rid>|/o/<rid>]    a workspace address: HTML for browsers, JSON for agents
 *                                      (Accept: application/json, ?format=json, or a ".json" suffix)
 *   GET /v1/ui                         the AppPort/ui/1 navigation publication (shared/navigation.ts), public
 *   /v1/...                            the versioned REST API over the application's functions
 *
 * Authority: none of its own. Every read of workspace data is made *as the caller*: the request's
 * `Authorization: Bearer …` is forwarded to FeltKit's own function endpoint (`/api/query|mutation/…`),
 * which verifies the token (a forged one is 401, never anonymous) and runs the function, whose access
 * rules decide. Without a token the call is anonymous and sees only public workspaces. Cookies are not
 * forwarded: browsers use the app itself; this edge is for agents and other programs.
 *
 * Origins: the deployment's public origin is configuration (COLLAB_PUBLIC_ORIGIN, else FELTKIT_PUBLIC_URL,
 * else the request's Host). Records never hold an origin. Former origins listed in COLLAB_ORIGIN_ALIASES
 * are redirected (308) to the same path on the current origin, so links survive a domain change.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { defineComponent } from "@feltdb/feltkit";
import { filterUiContribution, validateUiContribution, UI_DISCOVERY_PATH } from "@appport/protocol";
import { UI_CONTRIBUTION } from "../shared/navigation.js";
import { API_VERSION, DISCOVERY_PROTOCOL, EXPORT_FORMAT, OBJECT_TYPES, parseWorkspacePath } from "../shared/model.js";

const MAX_BODY = 1024 * 1024;

export interface EdgeConfig {
  origin: string | null;
  aliases: string[];
}

export function edgeConfig(env: Record<string, string | undefined> = process.env): EdgeConfig {
  const clean = (o: string) => o.trim().replace(/\/+$/, "");
  const origin = env.COLLAB_PUBLIC_ORIGIN || env.FELTKIT_PUBLIC_URL || "";
  const aliases = (env.COLLAB_ORIGIN_ALIASES ?? "").split(",").map(clean).filter(Boolean);
  return { origin: origin ? clean(origin) : null, aliases };
}

function requestOrigin(request: IncomingMessage): string {
  const proto = (request.socket as { encrypted?: boolean }).encrypted ? "https" : "http";
  return `${proto}://${request.headers.host ?? "localhost"}`;
}

export function discoveryDocument(origin: string) {
  return {
    protocol: DISCOVERY_PROTOCOL,
    apiVersion: API_VERSION,
    service: "collab-space",
    description: "Portable collaborative workspaces: canvases of typed objects (notes, cards, shapes, text, frames, tables, drawings, links, images, comments, application instances) joined by connectors, addressable by URL, readable and writable by people and independent agents under explicit grants.",
    origin,
    resolve: {
      workspaceUrl: `${origin}/w/{ref}`,
      note: "{ref} is a workspace rid (ws_…), its slug, or a former slug (redirected). GET it with Accept: application/json for its description. /w/{ref}/c/{canvasRid}, /w/{ref}/o/{objectRid}, /w/{ref}/s/{sessionRid}, /w/{ref}/d/{decisionRid} and /w/{ref}/m/{commitmentRid} address a canvas, an object, a session, a decision and a commitment.",
      identity: "urn:collab-space:workspace:{rid} names a workspace independently of any origin. The rid is kept when a workspace is exported and imported elsewhere.",
    },
    authentication: {
      schemes: ["bearer"],
      header: "Authorization: Bearer <token>",
      obtain: [
        "People: sign in to the application at the origin (accounts are local to this deployment).",
        "Agents: an operator issues an agent session (`feltkit session create --type agent --id <id> --role agent`), or an API key.",
      ],
      note: "A URL is never a credential. Public workspaces are readable without a token; anything else needs a token *and* a grant from the workspace's owner.",
      requestAccess: `POST ${origin}/v1/workspaces/{ref}/access-requests {"role":"viewer|editor","message":"…"} (authenticated)`,
    },
    interfaces: {
      rest: { base: `${origin}/v1`, version: API_VERSION, docs: `${origin}/v1/` },
      functions: { query: `${origin}/api/query/{module}:{function}`, mutation: `${origin}/api/mutation/{module}:{function}`, body: '{"args":{…}}' },
      appport: { discovery: `${origin}/.well-known/appport`, manifest: `${origin}/appport/manifest`, endpoint: `${origin}/appport` },
      mcp: { endpoint: `${origin}/mcp`, note: "Needs a bearer token." },
    },
    objectTypes: OBJECT_TYPES,
    continuity: {
      note: "To pick up a workspace: GET /v1/workspaces/{ref}/continuity (sessions, accepted and proposed decisions, outstanding commitments, the current checkpoint seq), later ?since=<seq> for what changed after it. Needs read access; proposing decisions and recording commitments need write access, and accepting a decision is always a separate explicit call.",
      continuity: `${origin}/v1/workspaces/{ref}/continuity`,
      myWork: `${origin}/v1/workspaces/{ref}/my-work`,
    },
    exportFormat: EXPORT_FORMAT,
  };
}

/** The REST surface, described once: used for /v1 (the index) and for routing. */
const REST = [
  { method: "GET", path: "/v1/workspaces/{ref}", kind: "query", fn: "workspaces:get" },
  { method: "GET", path: "/v1/workspaces/{ref}/capabilities", kind: "query", fn: "workspaces:capabilities" },
  { method: "GET", path: "/v1/workspaces/{ref}/canvases", kind: "query", fn: "canvases:list" },
  { method: "GET", path: "/v1/workspaces/{ref}/objects", kind: "query", fn: "objects:list", query: ["canvas", "type", "cursor", "limit"] },
  { method: "GET", path: "/v1/workspaces/{ref}/objects/{rid}", kind: "query", fn: "objects:get" },
  { method: "GET", path: "/v1/workspaces/{ref}/objects/{rid}/history", kind: "query", fn: "objects:history", query: ["after", "limit"] },
  { method: "GET", path: "/v1/workspaces/{ref}/applications", kind: "query", fn: "objects:list", query: ["cursor", "limit"], fixed: { type: "app" } },
  { method: "GET", path: "/v1/workspaces/{ref}/relationships", kind: "query", fn: "relationships:list" },
  { method: "POST", path: "/v1/workspaces/{ref}/relationships", kind: "mutation", fn: "relationships:create", body: ["from", "to", "kind", "label", "style", "fromSide", "toSide"] },
  { method: "PATCH", path: "/v1/workspaces/{ref}/relationships/{rid}", kind: "mutation", fn: "relationships:update", body: ["from", "to", "kind", "label", "style", "fromSide", "toSide"], args: { rid: "rid" } },
  { method: "DELETE", path: "/v1/workspaces/{ref}/relationships/{rid}", kind: "mutation", fn: "relationships:remove", args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/history", kind: "query", fn: "workspaces:history", query: ["after", "limit"] },
  { method: "GET", path: "/v1/workspaces/{ref}/export", kind: "query", fn: "workspaces:exportWorkspace" },
  { method: "POST", path: "/v1/workspaces/{ref}/access-requests", kind: "mutation", fn: "sharing:requestAccess", body: ["role", "message"] },
  { method: "POST", path: "/v1/workspaces/{ref}/objects", kind: "mutation", fn: "objects:create", body: ["canvas", "type", "x", "y", "w", "h", "content"] },
  // baseRevision: in the body, or as If-Match: "<revision>" (the ETag a GET of the object returns).
  { method: "PATCH", path: "/v1/workspaces/{ref}/objects/{rid}", kind: "mutation", fn: "objects:update", body: ["x", "y", "w", "h", "z", "canvas", "content", "baseRevision"] },
  { method: "DELETE", path: "/v1/workspaces/{ref}/objects/{rid}", kind: "mutation", fn: "objects:remove", query: ["baseRevision"] },
  // Presence (ADR 010): join, renew, leave, list; cursor positions are sent, never stored.
  { method: "GET", path: "/v1/workspaces/{ref}/presence", kind: "query", fn: "presence:list" },
  { method: "POST", path: "/v1/workspaces/{ref}/presence", kind: "mutation", fn: "presence:join", body: ["connection", "client", "canvas", "activity", "object"] },
  { method: "PUT", path: "/v1/workspaces/{ref}/presence/{lease}", kind: "mutation", fn: "presence:heartbeat", body: ["canvas", "activity", "object"], args: { lease: "lease" } },
  { method: "DELETE", path: "/v1/workspaces/{ref}/presence/{lease}", kind: "mutation", fn: "presence:leave", args: { lease: "lease" } },
  { method: "POST", path: "/v1/workspaces/{ref}/cursor", kind: "mutation", fn: "presence:cursor", body: ["connection", "canvas", "x", "y"] },
  // Participants and invitations (ADR 011). Owner access, except accepting.
  { method: "GET", path: "/v1/workspaces/{ref}/participants", kind: "query", fn: "sharing:participants" },
  { method: "GET", path: "/v1/workspaces/{ref}/invitations", kind: "query", fn: "sharing:invitationList" },
  { method: "POST", path: "/v1/workspaces/{ref}/invitations", kind: "mutation", fn: "sharing:invite", body: ["role", "ttlMs", "intendedFor", "note"] },
  { method: "DELETE", path: "/v1/workspaces/{ref}/invitations/{invitation}", kind: "mutation", fn: "sharing:revokeInvitation", args: { ref: "ref", invitation: "invitation" } },
  // Continuity (Slice 3)
  { method: "GET", path: "/v1/workspaces/{ref}/continuity", kind: "query", fn: "continuity:view", query: ["since", "limit"] },
  { method: "GET", path: "/v1/workspaces/{ref}/my-work", kind: "query", fn: "continuity:mine", query: ["since"] },
  { method: "PUT", path: "/v1/workspaces/{ref}/checkpoint", kind: "mutation", fn: "continuity:checkpoint", body: ["seq"] },
  { method: "GET", path: "/v1/workspaces/{ref}/assignees", kind: "query", fn: "continuity:assignees" },
  { method: "GET", path: "/v1/workspaces/{ref}/sessions", kind: "query", fn: "sessions:list", query: ["status", "cursor", "limit"] },
  { method: "POST", path: "/v1/workspaces/{ref}/sessions", kind: "mutation", fn: "sessions:create", body: ["title", "description", "scheduledStart", "scheduledEnd", "canvases", "participants", "refs"] },
  { method: "GET", path: "/v1/workspaces/{ref}/sessions/{rid}", kind: "query", fn: "sessions:get", args: { rid: "rid" } },
  { method: "PATCH", path: "/v1/workspaces/{ref}/sessions/{rid}", kind: "mutation", fn: "sessions:update", body: ["title", "description", "scheduledStart", "scheduledEnd", "canvases", "participants", "refs", "baseRevision"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/sessions/{rid}/start", kind: "mutation", fn: "sessions:start", body: ["baseRevision"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/sessions/{rid}/complete", kind: "mutation", fn: "sessions:complete", body: ["baseRevision"], args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/sessions/{rid}/history", kind: "query", fn: "sessions:history", query: ["after", "limit"], args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/decisions", kind: "query", fn: "decisions:list", query: ["status", "session", "cursor", "limit"] },
  { method: "POST", path: "/v1/workspaces/{ref}/decisions", kind: "mutation", fn: "decisions:propose", body: ["title", "statement", "session", "owner", "refs"] },
  { method: "GET", path: "/v1/workspaces/{ref}/decisions/{rid}", kind: "query", fn: "decisions:get", args: { rid: "rid" } },
  { method: "PATCH", path: "/v1/workspaces/{ref}/decisions/{rid}", kind: "mutation", fn: "decisions:update", body: ["title", "statement", "session", "owner", "refs", "baseRevision"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/decisions/{rid}/accept", kind: "mutation", fn: "decisions:accept", body: ["baseRevision", "note"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/decisions/{rid}/reject", kind: "mutation", fn: "decisions:reject", body: ["baseRevision", "note"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/decisions/{rid}/supersede", kind: "mutation", fn: "decisions:supersede", body: ["baseRevision", "by"], args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/decisions/{rid}/history", kind: "query", fn: "sessions:history", query: ["after", "limit"], args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/commitments", kind: "query", fn: "commitments:list", query: ["status", "outstanding", "assignee", "session", "cursor", "limit"] },
  { method: "POST", path: "/v1/workspaces/{ref}/commitments", kind: "mutation", fn: "commitments:create", body: ["title", "description", "session", "assignee", "dueDate", "refs"] },
  { method: "GET", path: "/v1/workspaces/{ref}/commitments/{rid}", kind: "query", fn: "commitments:get", args: { rid: "rid" } },
  { method: "PATCH", path: "/v1/workspaces/{ref}/commitments/{rid}", kind: "mutation", fn: "commitments:update", body: ["title", "description", "dueDate", "session", "refs", "baseRevision"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/commitments/{rid}/status", kind: "mutation", fn: "commitments:setStatus", body: ["status", "note", "baseRevision"], args: { rid: "rid" } },
  { method: "POST", path: "/v1/workspaces/{ref}/commitments/{rid}/assign", kind: "mutation", fn: "commitments:assign", body: ["assignee", "baseRevision"], args: { rid: "rid" } },
  { method: "GET", path: "/v1/workspaces/{ref}/commitments/{rid}/history", kind: "query", fn: "sessions:history", query: ["after", "limit"], args: { rid: "rid" } },
  // Package instances (ADR 016): the workspace's references to independently built packages, with their configuration.
  { method: "GET", path: "/v1/workspaces/{ref}/packages", kind: "query", fn: "packages:list" },
  { method: "POST", path: "/v1/workspaces/{ref}/packages", kind: "mutation", fn: "packages:introduce", body: ["manifest", "config", "title", "canvas", "x", "y"] },
  { method: "GET", path: "/v1/workspaces/{ref}/packages/{rid}", kind: "query", fn: "packages:get", args: { ref: "ref", rid: "rid" } },
  { method: "PATCH", path: "/v1/workspaces/{ref}/packages/{rid}", kind: "mutation", fn: "packages:configure", body: ["config", "title", "revision"], args: { ref: "ref", rid: "rid" } },
  { method: "PUT", path: "/v1/workspaces/{ref}/packages/{rid}/binding", kind: "mutation", fn: "packages:bind", body: ["endpoint", "instanceRef", "revision"], args: { ref: "ref", rid: "rid" } },
  { method: "DELETE", path: "/v1/workspaces/{ref}/packages/{rid}", kind: "mutation", fn: "packages:remove", args: { ref: "ref", rid: "rid" } },
  { method: "GET", path: "/v1/my/commitments", kind: "query", fn: "continuity:assignedToMe", query: ["limit"], args: {} },
  { method: "POST", path: "/v1/invitations/accept", kind: "mutation", fn: "sharing:acceptInvitation", body: ["token"], args: {} },
] as const;

type Route = (typeof REST)[number];

function match(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
  for (const route of REST) {
    if (route.method !== method) continue;
    const names: string[] = [];
    const re = new RegExp("^" + route.path.replace(/\{(\w+)\}/g, (_, n) => (names.push(n), "([^/]+)")) + "/?$");
    const m = re.exec(pathname);
    if (m) return { route, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) };
  }
  return null;
}

/** Calls one of the application's functions *as the caller* through FeltKit's own HTTP endpoint. */
async function callAsCaller(request: IncomingMessage, kind: "query" | "mutation", fn: string, args: Record<string, unknown>): Promise<{ status: number; body: any }> {
  const port = request.socket.localPort;
  const host = (request.socket.localAddress ?? "").includes(":") && !(request.socket.localAddress ?? "").startsWith("::ffff:") ? "[::1]" : "127.0.0.1";
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  const auth = request.headers.authorization;
  if (auth) headers.authorization = auth;
  const response = await fetch(`http://${host}:${port}/api/${kind}/${fn}`, { method: "POST", headers, body: JSON.stringify({ args }) });
  const text = await response.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = { ok: false, error: { code: "INTERNAL", message: "Unexpected response from the application." } };
  }
  return { status: response.status, body };
}

/** FeltDB's "a record you read changed before commit": nothing written, retryable (not a revision conflict). */
function isCommitRace(body: any): boolean {
  const e = body?.error;
  return e?.code === "CONFLICT" && !e.details?.reason && e.details?.feltdbCode === "PRECONDITION_FAILED";
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body, null, 2);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Accept, Authorization", ...headers });
  response.end(text);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Object.assign(new Error("The body is a JSON object."), { status: 400 });
  return value;
}

function wantsJson(request: IncomingMessage, url: URL, suffix: boolean): boolean {
  if (suffix || url.searchParams.get("format") === "json") return true;
  const accept = String(request.headers.accept ?? "");
  if (!accept) return true; // a program that states no preference gets data, not an HTML shell
  const json = accept.indexOf("application/json");
  const html = accept.indexOf("text/html");
  return json !== -1 && (html === -1 || json < html);
}

/** Validated once, at load: an invalid publication is a bug that stops the edge, never a document served. */
const UI_DOCUMENT = filterUiContribution(validateUiContribution(UI_CONTRIBUTION), []);

export default defineComponent((ctx) => {
  const config = edgeConfig();
  ctx.log.info(`discovery edge: origin ${config.origin ?? "(from each request's Host)"}${config.aliases.length ? `, aliases ${config.aliases.join(", ")}` : ""}`);
  const originFor = (request: IncomingMessage) => config.origin ?? requestOrigin(request);

  async function handleWorkspaceUrl(request: IncomingMessage, response: ServerResponse, url: URL) {
    const parsed = parseWorkspacePath(url.pathname);
    if (!parsed) return send(response, 404, { error: { code: "NOT_FOUND", message: "Workspace addresses are /w/<ref>, optionally followed by /c/<canvasRid>, /o/<objectRid>, /s/<sessionRid>, /d/<decisionRid> or /m/<commitmentRid>." } });
    const origin = originFor(request);
    const described = await callAsCaller(request, "query", "workspaces:describe", { ref: parsed.ref });
    if (!described.body?.ok) return send(response, described.status, described.body);
    const d = described.body.value;
    const json = wantsJson(request, url, parsed.json);
    if (d.status === "not_found") {
      if (json) return send(response, 404, { protocol: DISCOVERY_PROTOCOL, status: "not_found", ref: parsed.ref, discovery: `${origin}/.well-known/collab-space` });
      return serveApp(request, response, null, origin);
    }
    // A former slug: redirect to the canonical address (same sub-path).
    if (d.identity.resolvedFromAlias) {
      const rest = url.pathname.slice(`/w/${encodeURIComponent(parsed.ref)}`.length);
      response.writeHead(308, { location: `${origin}${d.identity.canonicalPath}${rest}${url.search}`, "cache-control": "no-store" });
      return response.end();
    }
    const identity = { ...d.identity, canonicalUrl: origin + d.identity.canonicalPath, permalink: origin + d.identity.permalinkPath };
    if (!json) return serveApp(request, response, `${origin}${d.identity.permalinkPath}.json`, origin);
    const access = { ...d.access, request: { ...d.access.request, url: origin + d.access.request.path } };
    if (d.status === "access_required") {
      return send(response, request.headers.authorization ? 403 : 401, { protocol: DISCOVERY_PROTOCOL, status: "access_required", identity, access, discovery: `${origin}/.well-known/collab-space` }, request.headers.authorization ? {} : { "www-authenticate": 'Bearer realm="collab-space"' });
    }
    const body: Record<string, unknown> = {
      protocol: d.protocol,
      apiVersion: d.apiVersion,
      status: "ok",
      identity,
      resource: d.resource,
      access,
      operations: d.operations.map((op: any) => ({ ...op, url: origin + op.path })),
      discovery: `${origin}/.well-known/collab-space`,
    };
    // A canvas or object address: say what it names (the content itself is behind the API).
    if (parsed.canvas) body.target = { kind: "canvas", id: `urn:collab-space:canvas:${parsed.canvas}`, objects: `${origin}/v1/workspaces/${d.identity.rid}/objects?canvas=${encodeURIComponent(parsed.canvas)}` };
    for (const [key, kind, plural] of [["session", "session", "sessions"], ["decision", "decision", "decisions"], ["commitment", "commitment", "commitments"]] as const) {
      const rid = parsed[key];
      if (rid) body.target = { kind, id: `urn:collab-space:${kind}:${rid}`, url: `${origin}/v1/workspaces/${d.identity.rid}/${plural}/${encodeURIComponent(rid)}` };
    }
    if (parsed.object) body.target = { kind: "object", id: `urn:collab-space:object:${parsed.object}`, url: `${origin}/v1/workspaces/${d.identity.rid}/objects/${encodeURIComponent(parsed.object)}` };
    return send(response, 200, body, { link: `<${identity.canonicalUrl}>; rel="canonical"` });
  }

  /** The browser application at a workspace address: the app's own index.html, with machine-readable links added. */
  async function serveApp(request: IncomingMessage, response: ServerResponse, alternate: string | null, origin: string) {
    const port = request.socket.localPort;
    const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } });
    let html = await page.text();
    const links = [`<link rel="describedby" type="application/json" href="${origin}/.well-known/collab-space">`];
    if (alternate) links.push(`<link rel="alternate" type="application/json" href="${alternate}">`);
    html = html.replace("</head>", `    ${links.join("\n    ")}\n  </head>`);
    const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", vary: "Accept" };
    const linkHeader = [`<${origin}/.well-known/collab-space>; rel="describedby"; type="application/json"`];
    if (alternate) linkHeader.push(`<${alternate}>; rel="alternate"; type="application/json"`);
    headers.link = linkHeader.join(", ");
    response.writeHead(page.ok ? 200 : page.status, headers);
    response.end(html);
  }

  async function handleRest(request: IncomingMessage, response: ServerResponse, url: URL) {
    const origin = originFor(request);
    const method = request.method ?? "GET";
    if (url.pathname === "/v1" || url.pathname === "/v1/") {
      return send(response, 200, { apiVersion: API_VERSION, discovery: `${origin}/.well-known/collab-space`, routes: REST.map((r) => ({ method: r.method, path: r.path, function: r.fn, ...("query" in r ? { query: r.query } : {}), ...("body" in r ? { body: r.body } : {}) })), errors: '{"ok":false,"error":{"code","message","details"}} with the HTTP status of the code' });
    }
    const found = match(method, url.pathname);
    if (!found) return send(response, 404, { ok: false, error: { code: "NOT_FOUND", message: `No ${method} ${url.pathname}. See ${origin}/v1.` } });
    const { route, params } = found;
    const args: Record<string, unknown> = {};
    // Path parameters → function arguments: declared per route, or by default {ref} (and {rid} for objects).
    if ("args" in route) for (const [arg, param] of Object.entries(route.args as Record<string, string>)) args[arg] = params[param];
    else if (route.fn.startsWith("objects:") && params.rid) args.rid = params.rid;
    else args.ref = params.ref;
    if (route.fn === "objects:create") args.ref = params.ref;
    if ("query" in route) {
      for (const q of route.query) {
        const v = url.searchParams.get(q);
        if (v === null) continue;
        args[q] = q === "limit" || q === "after" || q === "since" || q === "baseRevision" ? Number(v) : q === "outstanding" ? v === "true" : v;
      }
    }
    if ("fixed" in route) Object.assign(args, route.fixed);
    if ("body" in route) {
      let body: Record<string, unknown>;
      try {
        body = await readJson(request);
      } catch (error: any) {
        return send(response, error.status ?? 400, { ok: false, error: { code: "INVALID_ARGUMENT", message: error.message } });
      }
      for (const k of route.body) if (body[k] !== undefined) args[k] = body[k];
    }
    const ifMatch = /^(?:W\/)?"?(\d+)"?$/.exec(String(request.headers["if-match"] ?? "").trim());
    if (ifMatch && args.baseRevision === undefined && (route.fn === "objects:update" || route.fn === "objects:remove" || /^(sessions|decisions|commitments):(update|start|complete|accept|reject|supersede|setStatus|assign)$/.test(route.fn))) args.baseRevision = Number(ifMatch[1]);
    let result = await callAsCaller(request, route.kind, route.fn, args);
    // A commit-time race (someone committed between this call's read and its commit) is a CONFLICT that wrote
    // nothing and is safe to retry. Running it again gives the real answer: applied (the other change touched
    // other fields), or stale_revision with the current object. Bounded; the revision check itself never retries.
    for (let attempt = 0; attempt < 3 && route.kind === "mutation" && isCommitRace(result.body); attempt++) result = await callAsCaller(request, route.kind, route.fn, args);
    if (!result.body?.ok) return send(response, result.status, result.body);
    const value = result.body.value;
    const etag = /^(objects|sessions|decisions|commitments):/.test(route.fn) && typeof value?.revision === "number" && typeof value?.rid === "string" ? { etag: `"${value.revision}"` } : {};
    return send(response, method === "POST" ? 201 : 200, { ok: true, value }, etag);
  }

  return {
    async request(request, response) {
      try {
        const url = new URL(request.url ?? "/", "http://edge");
        const host = String(request.headers.host ?? "");
        // A former origin: move the client to the same address on the current origin.
        if (config.origin && config.aliases.some((a) => a.replace(/^https?:\/\//, "") === host)) {
          response.writeHead(308, { location: `${config.origin}${url.pathname}${url.search}`, "cache-control": "no-store" });
          return response.end();
        }
        if (url.pathname === "/.well-known/collab-space") {
          if ((request.method ?? "GET") !== "GET") return send(response, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "GET only." } });
          return send(response, 200, discoveryDocument(originFor(request)), { "cache-control": "public, max-age=300" });
        }
        if (url.pathname.startsWith("/w/")) return await handleWorkspaceUrl(request, response, url);
        if (url.pathname === UI_DISCOVERY_PATH) {
          if ((request.method ?? "GET") !== "GET") return send(response, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "GET only." } });
          // The same document for every caller: the surfaces any member can open, no resource and no caller
          // detail. Filtering by the caller's capabilities is the protocol's (none is required by these surfaces).
          return send(response, 200, UI_DOCUMENT, { "cache-control": "no-store" });
        }
        return await handleRest(request, response, url);
      } catch (error) {
        ctx.log.error(`discovery edge: ${(error as Error).stack ?? error}`);
        if (!response.headersSent) send(response, 500, { ok: false, error: { code: "INTERNAL", message: "The edge could not complete the request." } });
        else response.end();
      }
    },
    health: () => ({ state: "ready" }),
  };
});
