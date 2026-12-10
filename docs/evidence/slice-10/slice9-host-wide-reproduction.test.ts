/**
 * Reproduction of S9-1 on the Slice 9 code (8817d41): one host-wide APPPORT_MCP_TOKEN / APPPORT_MCP_SCOPES and loopback
 * x-appport-scopes reach EVERY hosted application. Same fixture as Slice 10's trusted-network-application-scope test.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { runCli } from "appport";

const fixture = fileURLToPath(new URL("../../../examples/todos/", import.meta.url));
const workspace = fileURLToPath(new URL("../../../examples/documents/", import.meta.url));
const TOKEN = "host-wide-" + "z".repeat(30);
let todosCwd: string, notesCwd: string, launcherCwd: string, runtimeDir: string;
const out: string[] = [];
let restore: Array<() => void> = [];

beforeEach(async () => {
  todosCwd = await mkdtemp(join(workspace, ".r9-todos-"));
  notesCwd = await mkdtemp(join(workspace, ".r9-notes-"));
  launcherCwd = await mkdtemp(join(workspace, ".r9-launcher-"));
  runtimeDir = await mkdtemp(join(tmpdir(), "appport-r9-runtime-"));
  await cp(fixture, todosCwd, { recursive: true });
  await cp(fixture, notesCwd, { recursive: true });
  const notes = (await readFile(join(notesCwd, "src/application.ts"), "utf8"))
    .replaceAll("com.example.todos", "com.example.notes").replaceAll("Todos", "Notes")
    .replaceAll("todos.write", "notes.write").replaceAll("todos.read", "notes.read")
    .replaceAll('pattern: "/todos"', 'pattern: "/notes"').replaceAll('pattern: "/todos/:id/complete"', 'pattern: "/notes/:id/complete"').replaceAll('pattern: "/todos/:id"', 'pattern: "/notes/:id"');
  await writeFile(join(notesCwd, "src/application.ts"), notes, "utf8");
  process.env["APPPORT_RUNTIME_DIR"] = runtimeDir;
  process.env["APPPORT_MCP_TOKEN"] = TOKEN;
  process.env["APPPORT_MCP_SCOPES"] = "todos.read,todos.write,notes.read,notes.write";
  for (const stream of [process.stdout, process.stderr] as const) {
    const original = stream.write.bind(stream);
    stream.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof stream.write;
    restore.push(() => { stream.write = original; });
  }
});
afterEach(async () => {
  await runCli(["host", "stop", "todos"], launcherCwd).catch(() => 0);
  await runCli(["host", "stop", "notes"], launcherCwd).catch(() => 0);
  for (const undo of restore.splice(0)) undo();
  delete process.env["APPPORT_MCP_TOKEN"]; delete process.env["APPPORT_MCP_SCOPES"];
  for (const d of [todosCwd, notesCwd, launcherCwd, runtimeDir]) await rm(d, { recursive: true, force: true });
});

it("Slice 9: one token and loopback scopes reach every hosted application", async () => {
  for (const cwd of [todosCwd, notesCwd]) { expect(await runCli(["app", "build"], cwd)).toBe(0); expect(await runCli(["app", "package"], cwd)).toBe(0); }
  expect(await runCli(["host", "add", join(todosCwd, "todos.app")], launcherCwd)).toBe(0);
  expect(await runCli(["host", "add", join(notesCwd, "notes.app")], launcherCwd)).toBe(0);
  out.length = 0;
  expect(await runCli(["host", "start", "todos", "--port", "0"], launcherCwd)).toBe(0);
  const host = out.join("").match(/HTTP: (http:\/\/127\.0\.0\.1:\d+)/)![1];
  expect(await runCli(["host", "start", "notes"], launcherCwd)).toBe(0);
  const mcp = (selector: string) => fetch(`${host}/apps/${selector}/mcp`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  const todosMcp = await mcp("todos"); const notesMcp = await mcp("notes");
  const loopbackNotes = await fetch(`${host}/notes`, { method: "POST", headers: { "content-type": "application/json", "x-appport-scopes": "notes.write" }, body: JSON.stringify({ title: "no credential at all" }) });
  const result = { todosMcp: todosMcp.status, notesMcp: notesMcp.status, notesTools: ((await notesMcp.json()) as any).result?.tools?.length, loopbackNotesWrite: loopbackNotes.status };
  restore.forEach(undo => undo()); restore = [];
  console.log("SLICE9_REPRODUCTION " + JSON.stringify(result));
  // The defect: the same token lists notes' tools, and loopback with no credential writes to notes.
  expect(result).toMatchObject({ todosMcp: 200, notesMcp: 200, loopbackNotesWrite: 201 });
}, 180_000);
