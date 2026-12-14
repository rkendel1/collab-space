/**
 * Writes from the canvas, and undo/redo over them. Every write is an ordinary mutation naming the revision it
 * is based on (ADR 008). Undo names the revision this tab's own step produced, so it is refused, never applied
 * over, when someone else changed the same thing since.
 */
import { useCallback, useRef, useState } from "react";
import { useMutation } from "@feltdb/feltkit/react";
import { api } from "../../feltkit/_generated/api";
import { errorCode } from "../util";
import type { LinkSpec, Obj, Rel, Spec } from "./types";

export function staleOf(e: unknown): { current: Obj; conflictingFields: string[]; lastChangedBy: Obj["updatedBy"] } | null {
  const d = (e as { details?: any })?.details;
  return errorCode(e) === "CONFLICT" && d?.reason === "stale_revision" ? d : null;
}

/** Two writes committed at the same instant: FeltDB refused one without writing (not a stale revision). Safe to send again. */
export async function sendWithRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      if (i >= 3 || errorCode(e) !== "CONFLICT" || staleOf(e)) throw e;
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 70));
    }
  }
}

export type Patch = Partial<Pick<Obj, "x" | "y" | "w" | "h" | "z" | "content">>;
type Snapshot = Spec & { rid: string };
export type Step =
  | { kind: "patch"; rid: string; before: Patch; after: Patch }
  | { kind: "created" | "deleted"; objects: Snapshot[]; rels: Rel[] }
  | { kind: "relPatch"; rid: string; before: Partial<Rel>; after: Partial<Rel> };

export const snapshot = (o: Obj): Snapshot => ({ rid: o.rid, type: o.type, x: o.x, y: o.y, w: o.w, h: o.h, z: o.z, content: o.content });

const relArgs = (r: Partial<Rel>) => ({
  ...(r.label !== undefined ? { label: r.label } : {}),
  ...(r.style ? { style: r.style as Record<string, unknown> } : {}),
  ...(r.fromSide ? { fromSide: r.fromSide } : {}),
  ...(r.toSide ? { toSide: r.toSide } : {}),
});

export function useBoard(workspaceRid: string, canvasRid: string, onError: (e: unknown) => void) {
  const createObj = useMutation(api.objects.create);
  const updateObj = useMutation(api.objects.update);
  const removeObj = useMutation(api.objects.remove);
  const createRel = useMutation(api.relationships.create);
  const updateRel = useMutation(api.relationships.update);
  const removeRel = useMutation(api.relationships.remove);

  /** Revisions this tab wrote: it has seen its own write even before the live query brings it back. */
  const ownRevision = useRef<Record<string, number>>({});
  const wrote = useCallback((o: { rid: string; revision: number }) => {
    ownRevision.current[o.rid] = Math.max(ownRevision.current[o.rid] ?? 0, o.revision);
  }, []);
  const baseOf = useCallback((o: { rid: string; revision: number }) => Math.max(o.revision, ownRevision.current[o.rid] ?? 0), []);

  /** Ids change when a deleted item is put back: history entries are read through this. */
  const alias = useRef<Record<string, string>>({});
  const now = (rid: string): string => (alias.current[rid] ? now(alias.current[rid]!) : rid);

  const undoStack = useRef<Step[][]>([]);
  const redoStack = useRef<Step[][]>([]);
  const [depth, setDepth] = useState({ undo: 0, redo: 0 });
  const sync = () => setDepth({ undo: undoStack.current.length, redo: redoStack.current.length });
  /** Writes not yet remembered: undo waits for them, so it never skips over the step just made. */
  const inflight = useRef<Promise<unknown>>(Promise.resolve());
  const track = useCallback(<T,>(work: Promise<T>): Promise<T> => {
    inflight.current = Promise.allSettled([inflight.current, work]);
    return work;
  }, []);

  const remember = useCallback((steps: Step[]) => {
    if (!steps.length) return;
    undoStack.current.push(steps);
    if (undoStack.current.length > 100) undoStack.current.shift();
    redoStack.current = [];
    sync();
  }, []);

  const update = useCallback(
    async (rid: string, patch: Patch, base: number) => {
      const o = (await sendWithRetry(() => updateObj({ rid, ...patch, baseRevision: base }))) as Obj;
      wrote(o);
      return o;
    },
    [updateObj, wrote],
  );

  /** Creates items, then the connectors between them. Returns the items in order. Not remembered: see `create`. */
  const put = async (specs: (Spec & { rid?: string })[], links: (LinkSpec & { rid?: string })[]) => {
    const keys: Record<string, string> = {};
    const made: Obj[] = [];
    for (const spec of specs) {
      const content = typeof spec.content.parent === "string" ? { ...spec.content, parent: keys[spec.content.parent] ?? now(spec.content.parent) } : spec.content;
      let o = (await createObj({ ref: workspaceRid, canvas: canvasRid, type: spec.type, x: spec.x, y: spec.y, w: spec.w, h: spec.h, content })) as Obj;
      wrote(o);
      if (spec.z !== undefined && spec.z !== o.z) o = await update(o.rid, { z: spec.z }, o.revision);
      if (spec.key) keys[spec.key] = o.rid;
      if (spec.rid) {
        keys[spec.rid] = o.rid;
        alias.current[spec.rid] = o.rid;
      }
      made.push(o);
    }
    const rels: Rel[] = [];
    for (const l of links) {
      const r = (await createRel({ ref: workspaceRid, from: keys[l.from] ?? now(l.from), to: keys[l.to] ?? now(l.to), kind: l.kind ?? "connects", ...relArgs(l) })) as unknown as Rel & { from: string; to: string };
      if (l.rid) alias.current[l.rid] = r.rid;
      // The API names the ends by URN; the canvas works in rids.
      rels.push({ ...r, from: r.from.split(":").pop()!, to: r.to.split(":").pop()! });
    }
    return { objects: made, rels };
  };

  const create = async (specs: Spec[], links: LinkSpec[] = []) => {
    const made = await put(specs, links);
    remember([{ kind: "created", objects: made.objects.map(snapshot), rels: made.rels }]);
    return made.objects;
  };

  const drop = async (objects: Snapshot[], rels: Rel[]) => {
    for (const r of rels) {
      try {
        await sendWithRetry(() => removeRel({ rid: now(r.rid) }));
      } catch (e) {
        if (errorCode(e) !== "NOT_FOUND") throw e;
      }
    }
    for (const o of objects) {
      const rid = now(o.rid);
      await sendWithRetry(() => removeObj({ rid, baseRevision: ownRevision.current[rid] ?? 1 }));
    }
  };

  const runStep = async (step: Step, direction: "undo" | "redo") => {
    const back = direction === "undo";
    if (step.kind === "patch") {
      const rid = now(step.rid);
      await update(rid, back ? step.before : step.after, ownRevision.current[rid] ?? 1);
    } else if (step.kind === "relPatch") {
      const value = back ? step.before : step.after;
      await sendWithRetry(() => updateRel({ rid: now(step.rid), ...(value.from ? { from: now(value.from) } : {}), ...(value.to ? { to: now(value.to) } : {}), ...relArgs(value), ...(value.label === undefined ? {} : { label: value.label }), style: (value.style ?? {}) as Record<string, unknown> }));
    } else if ((step.kind === "created") === back) await drop(step.objects, step.rels);
    else await put(step.objects, step.rels);
  };

  const running = useRef(false);
  const travel = async (direction: "undo" | "redo") => {
    if (running.current) return;
    running.current = true;
    await inflight.current;
    const [from, to] = direction === "undo" ? [undoStack.current, redoStack.current] : [redoStack.current, undoStack.current];
    const steps = from.pop();
    if (!steps) return;
    try {
      for (const step of direction === "undo" ? [...steps].reverse() : steps) await runStep(step, direction);
      to.push(steps);
    } catch (e) {
      if (staleOf(e)) onError(new Error(`Someone else changed this since, so it was not ${direction === "undo" ? "undone" : "redone"}.`));
      else onError(e);
    } finally {
      running.current = false;
      sync();
    }
  };

  return {
    create: (specs: Spec[], links: LinkSpec[] = []) => track(create(specs, links)),
    track,
    update,
    wrote,
    baseOf,
    remember,
    ownRevision,
    removeObject: (rid: string, base: number) => sendWithRetry(() => removeObj({ rid, baseRevision: base })),
    updateConnector: (rel: Rel, patch: Partial<Rel>) => track((async () => {
      await sendWithRetry(() => updateRel({ rid: rel.rid, ...(patch.from ? { from: patch.from } : {}), ...(patch.to ? { to: patch.to } : {}), ...relArgs(patch), ...(patch.label === undefined ? {} : { label: patch.label }) }));
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (rel as any)[k] ?? (k === "label" ? "" : k === "style" ? {} : undefined)]));
      remember([{ kind: "relPatch", rid: rel.rid, before, after: patch }]);
    })()),
    removeConnector: (rel: Rel) => track((async () => {
      await sendWithRetry(() => removeRel({ rid: rel.rid }));
      remember([{ kind: "deleted", objects: [], rels: [rel] }]);
    })()),
    undo: () => travel("undo"),
    redo: () => travel("redo"),
    depth,
  };
}
