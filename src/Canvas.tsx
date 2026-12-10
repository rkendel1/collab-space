/**
 * The infinite canvas: a projection of the canvas's objects (a live query over FeltDB records).
 * Local state is the viewport and in-flight drafts while a pointer drags or resizes, or a text editor is open;
 * the result is written with objects:update naming the revision the edit started from (ADR 008), and the
 * live query brings back the authoritative record. A refused (stale) write never drops the user's edit: the
 * draft is kept and the conflict is shown with its choices (ADR 009).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { Alert, Button, Dialog, EmptyState, ErrorPanel, Form, StatusIndicator, TextField } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { DEFAULT_SIZE, GEOMETRY, NOTE_COLORS, participantPaint, type ObjectType } from "../shared/model";
import { PackageDialog } from "./PackageDialog";
import { mergeContent } from "../shared/merge";
import { useCursorSender, useRemoteCursors, type Activity, type PresenceState } from "./presence";
import { errorCode } from "./util";

type Actor = { id: string; type: string; displayName?: string };
type Obj = { rid: string; type: ObjectType; x: number; y: number; w: number; h: number; z: number; content: Record<string, any>; updatedAt: number; createdBy: Actor; updatedBy: Actor; revision: number; revisions: Record<string, number> };
type Draft = Partial<Pick<Obj, "x" | "y" | "w" | "h">>;
type View = { x: number; y: number; zoom: number };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; rid: string; base: number; sx: number; sy: number; ox: number; oy: number; moved: boolean; last?: Draft }
  | { kind: "resize"; rid: string; base: number; sx: number; sy: number; ow: number; oh: number; last?: Draft };
type Participant = { lease: string; principalId: string; type: string; displayName: string; color: string; connection: string; canvasRid: string | null; activity: string; objectRid: string | null };
/** A refused write the user decides about: what was tried, what is there now, and the ways forward. */
type Notice = { rid: string; text: string; actions: { label: string; run: () => void }[] };
/** A content edit that could not be saved as is: stale (someone else changed it), deleted, or refused. */
type ContentConflict = { rid: string; type: ObjectType; kind: "stale" | "deleted" | "failed"; base: Record<string, any>; mine: Record<string, any>; theirs?: Obj; by?: Actor; geometry: { x: number; y: number; w: number; h: number }; baseRevision: number; message?: string };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const who = (a?: Actor | null) => (a ? a.displayName || a.id : "Someone");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function staleOf(e: unknown): { current: Obj; conflictingFields: string[]; lastChangedBy: Actor } | null {
  const d = (e as { details?: any })?.details;
  return errorCode(e) === "CONFLICT" && d?.reason === "stale_revision" ? d : null;
}
function deletedOf(e: unknown): { deletedBy?: Actor } | null {
  const d = (e as { details?: any })?.details;
  return errorCode(e) === "NOT_FOUND" && (d?.reason === "deleted" || d?.reason === "not_found") ? d : null;
}
/** Two writes committed at the same instant: FeltDB refused one without writing (not a stale revision). Safe to send again. */
async function sendWithRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call();
    } catch (e) {
      if (i >= 3 || errorCode(e) !== "CONFLICT" || staleOf(e)) throw e;
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 70));
    }
  }
}

interface CanvasProps {
  workspace: { rid: string };
  canvas: { rid: string; viewport: View; name: string };
  canWrite: boolean;
  signedIn: boolean;
  /** Whether live presence and cursors run here (the host provides them, and the viewer is signed in). */
  presence: boolean;
  focusObject?: string;
  connection: string;
  participants: Participant[];
  onActivity: (s: PresenceState) => void;
  onError: (e: unknown) => void;
}

export function Canvas({ workspace, canvas, canWrite, signedIn, presence, focusObject, connection, participants, onActivity, onError }: CanvasProps) {
  const state = useQueryState(api.objects.onCanvas, { ref: workspace.rid, canvas: canvas.rid });
  const createObj = useMutation(api.objects.create);
  const updateObj = useMutation(api.objects.update);
  const removeObj = useMutation(api.objects.remove);
  // Package instances shown by app objects (ADR 016): the object holds only the instance id.
  const instancesQ = useQueryState(api.packages.list, { ref: workspace.rid });
  const instances = useMemo(() => Object.fromEntries((instancesQ.data?.items ?? []).map((x) => [x.rid, x])), [instancesQ.data]);
  const introducePkg = useMutation(api.packages.introduce);
  const [introducing, setIntroducing] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(canvas.viewport);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string | null>(focusObject ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ObjectType | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<ContentConflict | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** The revision and content an open editor started from, and its current (unsaved) value. */
  const editBase = useRef<{ rid: string; revision: number; content: Record<string, any>; value: Record<string, any> } | null>(null);
  /** Revisions this tab wrote: it has seen its own write even before the live query brings it back. */
  const ownRevision = useRef<Record<string, number>>({});

  const records = (state.data ?? []) as Obj[];
  const objects = useMemo(() => records.map((o) => ({ ...o, ...drafts[o.rid] })), [records, drafts]);
  const baseOf = (o: Obj) => Math.max(o.revision, ownRevision.current[o.rid] ?? 0);
  const wrote = (o: { rid: string; revision: number }) => {
    ownRevision.current[o.rid] = Math.max(ownRevision.current[o.rid] ?? 0, o.revision);
  };

  // Center an addressed object (/w/<ref>/o/<rid>) once it is loaded.
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!focusObject || focused.current || !state.data || !viewportRef.current) return;
    const o = records.find((x) => x.rid === focusObject);
    if (!o) return;
    focused.current = true;
    const r = viewportRef.current.getBoundingClientRect();
    setView((v) => ({ ...v, x: r.width / 2 - (o.x + o.w / 2) * v.zoom, y: r.height / 2 - (o.y + o.h / 2) * v.zoom }));
    setSelected(o.rid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusObject, state.data]);

  // Presence: tell the others what this tab is doing (canvas, activity, object). Throttling is the heartbeat's.
  const activity: Activity = editing ? "editing" : moving ? "moving" : selected ? "selecting" : "viewing";
  const activeObject = editing ?? moving ?? selected;
  useEffect(() => onActivity({ canvas: canvas.rid, activity, object: activeObject }), [canvas.rid, activity, activeObject, onActivity]);

  const sendCursor = useCursorSender(workspace.rid, connection, canvas.rid, presence);
  const live = new Set(participants.map((p) => p.connection));
  const cursors = useRemoteCursors(workspace.rid, connection, canvas.rid, presence).filter((c) => live.has(c.connection));
  // Who else is selecting, moving or editing what, on this canvas.
  const remoteOn = useMemo(() => {
    const m: Record<string, { name: string; color: string; activity: string }[]> = {};
    for (const p of participants) {
      if (p.connection === connection || p.canvasRid !== canvas.rid || !p.objectRid) continue;
      (m[p.objectRid] ??= []).push({ name: p.displayName, color: p.color, activity: p.activity });
    }
    return m;
  }, [participants, connection, canvas.rid]);

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const r = viewportRef.current!.getBoundingClientRect();
      return { x: (clientX - r.left - view.x) / view.zoom, y: (clientY - r.top - view.y) / view.zoom };
    },
    [view],
  );

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setView((v) => {
      const r = viewportRef.current?.getBoundingClientRect();
      const px = cx ?? (r ? r.width / 2 : 0);
      const py = cy ?? (r ? r.height / 2 : 0);
      const zoom = clamp(v.zoom * factor, 0.1, 4);
      const k = zoom / v.zoom;
      return { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });
  }, []);

  // Wheel: pan; with Ctrl/⌘ (and trackpad pinch), zoom around the pointer. Non-passive to prevent page zoom.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Drafts are dropped once the authoritative record reflects them. A draft held by an open conflict stays.
  useEffect(() => {
    if (!state.data) return;
    setDrafts((d) => {
      let changed = false;
      const next = { ...d };
      for (const [rid, draft] of Object.entries(d)) {
        if (notice?.rid === rid) continue;
        const o = records.find((x) => x.rid === rid);
        if (!o || (Object.keys(draft) as (keyof Draft)[]).every((k) => o[k] === draft[k])) {
          delete next[rid];
          changed = true;
        }
      }
      return changed ? next : d;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data, notice]);

  /** The last geometry and type seen for each object, to recreate a deleted one where it was. */
  const lastSeen = useRef<Record<string, Obj>>({});
  for (const o of records) lastSeen.current[o.rid] = o;

  // The object being edited was deleted (by someone else): keep the unsaved text and say so.
  useEffect(() => {
    const b = editBase.current;
    // Only an object this tab has seen and no longer sees: a note just created may not be in the live query yet.
    const last = lastSeen.current[b?.rid ?? ""];
    if (!editing || !state.data || !b || !last || records.some((o) => o.rid === editing)) return;
    setConflict({ rid: b.rid, type: (last?.type ?? "note") as ObjectType, kind: "deleted", base: b.content, mine: b.value, geometry: geometryOf(last), baseRevision: b.revision });
    editBase.current = null;
    setEditing(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data, editing]);

  const dropDraft = (rid: string) =>
    setDrafts((d) => {
      const { [rid]: _, ...rest } = d;
      return rest;
    });

  /** Geometry or layer: on a stale revision the draft stays on screen and the user chooses. */
  const commitGeometry = async (rid: string, patch: Draft | { z: number }, base: number, what = "moving it") => {
    try {
      wrote(await sendWithRetry(() => updateObj({ rid, ...patch, baseRevision: base })));
      setNotice((n) => (n?.rid === rid ? null : n));
    } catch (e) {
      const st = staleOf(e);
      if (st) {
        setNotice({
          rid,
          text: `${who(st.lastChangedBy)} changed this ${st.current.type} (${st.conflictingFields.join(", ")}) while you were ${what}. Your change is not saved yet.`,
          actions: [
            { label: "Apply my change", run: () => void commitGeometry(rid, patch, st.current.revision, what) },
            { label: "Keep theirs", run: () => (setNotice(null), dropDraft(rid)) },
          ],
        });
        return;
      }
      dropDraft(rid);
      const gone = deletedOf(e);
      if (gone) setNotice({ rid, text: `This object was deleted${gone.deletedBy ? ` by ${who(gone.deletedBy)}` : ""}.`, actions: [{ label: "OK", run: () => setNotice(null) }] });
      else onError(e);
    }
  };

  /** Content: on a stale revision, the edit is kept and the conflict dialog compares it with the current version. */
  const saveContent = async (o: { rid: string; type: ObjectType; geometry: ContentConflict["geometry"] }, base: Record<string, any>, mine: Record<string, any>, baseRevision: number) => {
    try {
      wrote(await sendWithRetry(() => updateObj({ rid: o.rid, content: mine, baseRevision })));
      setConflict(null);
    } catch (e) {
      const st = staleOf(e);
      const gone = !st && deletedOf(e);
      if (st) setConflict({ rid: o.rid, type: o.type, kind: "stale", base, mine, theirs: st.current, by: st.lastChangedBy, geometry: o.geometry, baseRevision });
      else if (gone) setConflict({ rid: o.rid, type: o.type, kind: "deleted", base, mine, by: gone.deletedBy, geometry: o.geometry, baseRevision });
      else setConflict({ rid: o.rid, type: o.type, kind: "failed", base, mine, geometry: o.geometry, baseRevision, message: (e as Error)?.message });
    }
  };

  const startEditing = (o: Obj) => {
    setSelected(o.rid);
    editBase.current = { rid: o.rid, revision: baseOf(o), content: o.content, value: o.content };
    setEditing(o.rid);
  };

  const finishEditing = (o: Obj, content: Record<string, any>) => {
    const b = editBase.current;
    editBase.current = null;
    setEditing(null);
    if (!b || b.rid !== o.rid || same(content, b.content)) return;
    void saveContent({ rid: o.rid, type: o.type, geometry: geometryOf(o) }, b.content, content, b.revision);
  };

  const remove = useCallback(
    async (rid: string) => {
      const o = records.find((x) => x.rid === rid);
      if (!o) return;
      setSelected(null);
      const attempt = async (base: number) => {
        try {
          await sendWithRetry(() => removeObj({ rid, baseRevision: base }));
          setNotice((n) => (n?.rid === rid ? null : n));
        } catch (e) {
          const st = staleOf(e);
          if (st)
            setNotice({
              rid,
              text: `${who(st.lastChangedBy)} changed this ${st.current.type} after you selected it. It was not deleted.`,
              actions: [
                { label: "Delete anyway", run: () => void attempt(st.current.revision) },
                { label: "Keep it", run: () => setNotice(null) },
              ],
            });
          else if (!deletedOf(e)) onError(e);
        }
      };
      await attempt(baseOf(o));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, removeObj, onError],
  );

  // Keyboard: Delete/Backspace removes the selection, Escape clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || conflict || (e.target as HTMLElement)?.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected && canWrite) {
        e.preventDefault();
        void remove(selected);
      } else if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, editing, conflict, canWrite, remove]);

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const objEl = target.closest<HTMLElement>("[data-rid]");
    if (target.closest("textarea, input, a, button, .no-drag")) return;
    // Leaving an editor saves it: blur first (its onBlur writes), before anything unmounts it.
    if (editing) (document.activeElement as HTMLElement | null)?.blur?.();
    viewportRef.current!.setPointerCapture(e.pointerId);
    if (objEl) {
      const rid = objEl.dataset.rid!;
      const o = objects.find((x) => x.rid === rid)!;
      const rec = records.find((x) => x.rid === rid)!;
      setSelected(rid);
      if (!canWrite || editing === rid || notice?.rid === rid) return;
      // The gesture is based on the revision on screen now.
      const base = baseOf(rec);
      if (target.dataset.handle === "resize") gesture.current = { kind: "resize", rid, base, sx: e.clientX, sy: e.clientY, ow: o.w, oh: o.h };
      else gesture.current = { kind: "move", rid, base, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false };
    } else {
      setSelected(null);
      setEditing(null);
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    }
  };

  const onPointerMove = (e: RPointerEvent) => {
    if (signedIn && viewportRef.current) {
      const p = toWorld(e.clientX, e.clientY);
      if (p.x >= GEOMETRY.min && p.x <= GEOMETRY.max && p.y >= GEOMETRY.min && p.y <= GEOMETRY.max) sendCursor(p.x, p.y);
    }
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (g.kind === "pan") setView((v) => ({ ...v, x: g.vx + dx, y: g.vy + dy }));
    else if (g.kind === "move") {
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 2) {
        g.moved = true;
        setMoving(g.rid);
      }
      const last = { x: Math.round(g.ox + dx / view.zoom), y: Math.round(g.oy + dy / view.zoom) };
      g.last = last;
      setDrafts((d) => ({ ...d, [g.rid]: last }));
    } else {
      if (moving !== g.rid) setMoving(g.rid);
      const last = { w: Math.round(clamp(g.ow + dx / view.zoom, GEOMETRY.minSize, GEOMETRY.maxSize)), h: Math.round(clamp(g.oh + dy / view.zoom, GEOMETRY.minSize, GEOMETRY.maxSize)) };
      g.last = last;
      setDrafts((d) => ({ ...d, [g.rid]: last }));
    }
  };

  // Pointer capture retargets click/dblclick to the viewport, so find the object under the pointer here.
  const onDoubleClick = (e: React.MouseEvent) => {
    if (!canWrite) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-rid]");
    const o = el && records.find((x) => x.rid === el.dataset.rid);
    if (o && (o.type === "note" || o.type === "card")) startEditing(o);
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    setMoving(null);
    if (!g || g.kind === "pan") return;
    // The gesture's own last geometry: pointermove state updates are batched, so a closure may be stale.
    const draft = g.last;
    if (g.kind === "move" && !g.moved) {
      dropDraft(g.rid);
      return;
    }
    if (draft) void commitGeometry(g.rid, draft, g.base, g.kind === "move" ? "moving it" : "resizing it");
  };

  const add = async (type: ObjectType, content: Record<string, unknown>) => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const size = DEFAULT_SIZE[type];
    const { x, y } = freeSpot(objects, Math.round(c.x - size.w / 2), Math.round(c.y - size.h / 2), size.w, size.h);
    try {
      const o = (await createObj({ ref: workspace.rid, canvas: canvas.rid, type, x, y, content })) as Obj;
      wrote(o);
      if (type === "note" || type === "card") startEditing(o);
      else setSelected(o.rid);
    } catch (e) {
      onError(e);
    }
  };

  const introduce = async (manifest: string, config: Record<string, unknown>) => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const size = DEFAULT_SIZE.app;
    const { x, y } = freeSpot(objects, Math.round(c.x - size.w / 2), Math.round(c.y - size.h / 2), size.w, size.h);
    setIntroducing(true);
    try {
      const pi = await introducePkg({ ref: workspace.rid, manifest, config, canvas: canvas.rid, x, y });
      setDialog(null);
      setSelected(pi.shownOn[0]?.object ?? null);
    } catch (e) {
      onError(e);
    } finally {
      setIntroducing(false);
    }
  };

  const recreate = async (c: ContentConflict) => {
    try {
      const o = (await createObj({ ref: workspace.rid, canvas: canvas.rid, type: c.type, ...c.geometry, content: c.mine })) as Obj;
      wrote(o);
      setConflict(null);
      setSelected(o.rid);
    } catch (e) {
      onError(e);
    }
  };

  const sel = objects.find((o) => o.rid === selected) ?? null;
  const selRec = records.find((o) => o.rid === selected) ?? null;
  const editingRec = records.find((o) => o.rid === editing) ?? null;
  // Someone else changed the content of what this tab is editing: say so now, not only at save time.
  const changedUnderEditor = editingRec && editBase.current && editingRec.revisions.content > editBase.current.revision ? editingRec.updatedBy : null;

  return (
    <div className="collab-space-canvas">
      {canWrite && (
        <div className="collab-space-canvas__tools" role="toolbar" aria-label="Add to canvas">
          <Button size="sm" label="Note" onClick={() => add("note", { text: "", color: "yellow" })} />
          <Button size="sm" label="Card" onClick={() => add("card", { title: "", body: "" })} />
          <Button size="sm" label="Link" onClick={() => setDialog("link")} />
          <Button size="sm" label="Image" onClick={() => setDialog("image")} />
          <Button size="sm" label="App" attrs={{ title: "Add a package from its artifact (an instance of an independently built application)" }} onClick={() => setDialog("app")} />
        </div>
      )}
      <div className="collab-space-canvas__zoom" role="group" aria-label="Zoom">
        <Button size="sm" variant="ghost" label="−" attrs={{ "aria-label": "Zoom out" }} onClick={() => zoomAt(1 / 1.2)} />
        <Button size="sm" variant="ghost" label={`${Math.round(view.zoom * 100)}%`} attrs={{ "data-testid": "zoom-level", title: "Reset zoom" }} onClick={() => setView((v) => ({ ...v, zoom: 1 }))} />
        <Button size="sm" variant="ghost" label="+" attrs={{ "aria-label": "Zoom in" }} onClick={() => zoomAt(1.2)} />
        <Button size="sm" variant="ghost" label="Fit" onClick={() => fit(objects, viewportRef.current, setView)} />
      </div>
      {sel && selRec && canWrite && !editing && !notice && (
        <div className="collab-space-canvas__selection" role="group" aria-label="Selected object">
          {(sel.type === "note" || sel.type === "card") && (
            <>
              {NOTE_COLORS.map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant="ghost"
                  label=""
                  className={`collab-space-swatch collab-space-swatch--${c}`}
                  attrs={{ "aria-label": `Color ${c}` }}
                  onClick={() => void saveContent({ rid: selRec.rid, type: selRec.type, geometry: geometryOf(selRec) }, selRec.content, { ...selRec.content, color: c }, baseOf(selRec))}
                />
              ))}
              <Button size="sm" label="Edit" onClick={() => startEditing(selRec)} />
            </>
          )}
          <Button size="sm" label="Bring to front" onClick={() => void commitGeometry(selRec.rid, { z: Math.max(0, ...records.map((o) => o.z)) + 1 }, baseOf(selRec), "bringing it to front")} />
          <Button size="sm" variant="danger" label="Delete" onClick={() => remove(selRec.rid)} />
        </div>
      )}
      {notice && (
        <Alert
          tone="attention"
          className="collab-space-canvas__notice"
          attrs={{ "data-testid": "conflict-notice" }}
          actions={notice.actions.map((a) => (
            <Button key={a.label} size="sm" variant={a.label.startsWith("Apply") || a.label.startsWith("Delete") ? "primary" : "secondary"} label={a.label} onClick={a.run} />
          ))}
        >
          {notice.text}
        </Alert>
      )}
      {changedUnderEditor && (
        <Alert tone="info" className="collab-space-canvas__notice" attrs={{ "data-testid": "edit-warning" }}>
          {who(changedUnderEditor)} changed this while you are editing. Your text is kept; you will compare both versions when you save.
        </Alert>
      )}
      <div ref={viewportRef} className="collab-space-viewport" data-testid="canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick} style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px` }}>
        <div className="collab-space-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {objects.map((o) => (
            <ObjectView
              key={o.rid}
              o={o}
              selected={o.rid === selected}
              editing={o.rid === editing}
              conflicted={notice?.rid === o.rid || conflict?.rid === o.rid}
              canWrite={canWrite}
              remote={remoteOn[o.rid] ?? []}
              instance={typeof o.content.instance === "string" ? (instances[o.content.instance] ?? null) : undefined}
              onChange={(content) => editBase.current?.rid === o.rid && (editBase.current.value = content)}
              onSave={(content) => finishEditing(records.find((r) => r.rid === o.rid) ?? o, content)}
            />
          ))}
        </div>
        {/* Other people's pointers: canvas coordinates placed through this tab's own pan and zoom. */}
        {cursors.map((c) => {
          const p = participants.find((x) => x.connection === c.connection);
          return (
            <div key={c.connection} className="collab-space-cursor" data-testid="remote-cursor" data-principal={c.principalId} style={{ transform: `translate(${view.x + c.x * view.zoom}px, ${view.y + c.y * view.zoom}px)`, color: p?.color ?? "var(--stack-color-text-muted)" }}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1 1 L1 13 L4.5 9.5 L7 15 L9 14 L6.5 8.5 L11.5 8.5 Z" fill="currentColor" stroke="white" strokeWidth="1" />
              </svg>
              <span className="collab-space-cursor__label" style={{ background: participantPaint(p?.color) }}>
                {c.displayName}
                {c.principalType === "agent" ? " · agent" : ""}
              </span>
            </div>
          );
        })}
        {state.data && objects.length === 0 && (
          <div className="collab-space-canvas__placeholder">
            <EmptyState title="Nothing on this canvas yet" body={canWrite ? "Add a note, card or link from the toolbar." : undefined} />
          </div>
        )}
        {state.error && (
          <div className="collab-space-canvas__placeholder">
            <ErrorPanel title="This canvas could not be loaded" message={state.error.message} />
          </div>
        )}
      </div>
      {dialog === "app" && <PackageDialog busy={introducing} onClose={() => setDialog(null)} onIntroduce={(manifest, config) => void introduce(manifest, config)} />}
      {dialog && dialog !== "app" && <AddDialog type={dialog} onClose={() => setDialog(null)} onAdd={(content) => (setDialog(null), add(dialog, content))} />}
      {conflict && (
        <ConflictDialog
          c={conflict}
          onUseTheirs={() => setConflict(null)}
          onSave={(content) => (conflict.theirs ? saveContent({ rid: conflict.rid, type: conflict.type, geometry: conflict.geometry }, conflict.theirs.content, content, conflict.theirs.revision) : undefined)}
          onRecreate={() => recreate(conflict)}
          onRetry={() => void saveContent({ rid: conflict.rid, type: conflict.type, geometry: conflict.geometry }, conflict.base, conflict.mine, conflict.baseRevision)}
        />
      )}
    </div>
  );
}

const geometryOf = (o?: { x: number; y: number; w: number; h: number }) => (o ? { x: o.x, y: o.y, w: o.w, h: o.h } : { x: 0, y: 0, w: 220, h: 160 });

/**
 * A content edit that could not be saved as it was. Nothing is discarded unless the user says so.
 *  - stale:   someone saved a different version first. Compare; use theirs, keep mine, merge (text only, when
 *             the three-way merge is clean), or reconcile by hand. Whatever is chosen is saved on top of
 *             their revision, so it is checked again.
 *  - deleted: the object is gone. Copy the text, or put it back as a new object.
 *  - failed:  any other refusal (access, validation). Copy the text, or try again.
 */
function ConflictDialog({ c, onUseTheirs, onSave, onRecreate, onRetry }: { c: ContentConflict; onUseTheirs: () => void; onSave: (content: Record<string, any>) => void; onRecreate: () => void; onRetry: () => void }) {
  const fields = c.type === "card" ? (["title", "body"] as const) : (["text"] as const);
  const merged = c.theirs ? mergeContent(c.type, c.base, c.mine, c.theirs.content) : null;
  // "Keep my version": what I changed (relative to what I started from), on top of the saved version.
  const keepMine = c.theirs ? { ...c.theirs.content, ...Object.fromEntries(Object.entries(c.mine).filter(([k, v]) => !same(v, c.base[k]))) } : c.mine;
  const [manual, setManual] = useState<Record<string, any> | null>(null);
  const textOf = (content: Record<string, any>) => fields.map((f) => content[f] ?? "").join("\n\n");
  const copy = () => void navigator.clipboard?.writeText(textOf(c.mine)).catch(() => {});
  const thing = c.type === "card" ? "card" : "note";
  const pre = (f: string, value: unknown, diff: boolean) => (
    <pre key={f} className={diff ? "collab-space-compare__diff" : undefined}>
      {(value as string) || "—"}
    </pre>
  );
  const title =
    c.kind === "stale" && c.theirs ? `${who(c.by)} changed this ${thing} while you were editing` : c.kind === "deleted" ? `This ${thing} was deleted${c.by ? ` by ${who(c.by)}` : ""} while you were editing` : "Your change was not saved";
  const actions =
    c.kind === "stale" && c.theirs ? (
      manual ? (
        <>
          <Button variant="primary" label="Save reconciled version" onClick={() => onSave({ ...c.theirs!.content, ...manual })} />
          <Button variant="ghost" label="Back" onClick={() => setManual(null)} />
        </>
      ) : (
        <>
          <Button label="Use saved version" onClick={onUseTheirs} />
          <Button variant="primary" label="Keep my version" onClick={() => onSave(keepMine)} />
          {merged?.clean && <Button variant="primary" label="Use both combined" onClick={() => onSave(merged.content)} />}
          <Button label="Reconcile manually" onClick={() => setManual(Object.fromEntries(fields.map((f) => [f, merged?.clean ? (merged.content as any)[f] : c.mine[f]])))} />
        </>
      )
    ) : c.kind === "deleted" ? (
      <>
        <Button variant="primary" label={`Put it back as a new ${thing}`} onClick={onRecreate} />
        <Button label="Copy text" onClick={copy} />
        <Button variant="ghost" label="Discard my text" onClick={onUseTheirs} />
      </>
    ) : (
      <>
        <Button variant="primary" label="Try again" onClick={onRetry} />
        <Button label="Copy text" onClick={copy} />
        <Button variant="ghost" label="Discard" onClick={onUseTheirs} />
      </>
    );
  // No onClose: Esc does not dismiss it. Nothing is discarded unless one of the actions says so.
  return (
    <Dialog
      id="conflict-dialog"
      open
      role="alertdialog"
      title={title}
      className="collab-space-conflict"
      attrs={{ "data-testid": "conflict-dialog", "data-kind": c.kind }}
      description={
        c.kind === "stale" && c.theirs
          ? `Nothing was overwritten. Your version is kept here until you choose. Revision ${c.theirs.revision} is the one saved now.`
          : c.kind === "deleted"
            ? "Your text was not saved anywhere yet. It is here:"
            : c.message
      }
      actions={actions}
    >
      {c.kind === "stale" && c.theirs ? (
        <>
          {manual ? (
            <div className="collab-space-stack">
              {fields.map((f) => (
                <TextField key={f} id={`reconciled-${f}`} label={`Reconciled ${f}`} multiline rows={f === "title" ? 1 : 6} value={manual[f] ?? ""} onChange={(v) => setManual({ ...manual, [f]: v })} />
              ))}
            </div>
          ) : (
            <div className="collab-space-compare">
              <section data-testid="conflict-mine">
                <h3>Your version</h3>
                {fields.map((f) => pre(f, c.mine[f], !same(c.mine[f], c.theirs!.content[f])))}
              </section>
              <section data-testid="conflict-theirs">
                <h3>
                  Saved version <span className="collab-space-muted">by {who(c.by)}</span>
                </h3>
                {fields.map((f) => pre(f, c.theirs!.content[f], !same(c.mine[f], c.theirs!.content[f])))}
              </section>
              {merged?.clean && (
                <section data-testid="conflict-merged">
                  <h3>Both combined</h3>
                  {fields.map((f) => pre(f, (merged.content as any)[f], false))}
                </section>
              )}
            </div>
          )}
          {!merged?.clean && !manual && <p className="collab-space-muted">The two versions change the same lines, so they cannot be combined automatically.</p>}
        </>
      ) : (
        <div className="collab-space-compare">
          <section data-testid="conflict-mine">{fields.map((f) => pre(f, c.mine[f], false))}</section>
        </div>
      )}
    </Dialog>
  );
}

/** The nearest spot to the right of (x, y) where a w×h object overlaps nothing (24px gutter). */
function freeSpot(objects: Obj[], x: number, y: number, w: number, h: number) {
  const gap = 24;
  const hits = (px: number) => objects.find((o) => px < o.x + o.w + gap && px + w + gap > o.x && y < o.y + o.h + gap && y + h + gap > o.y);
  let px = x;
  for (let i = 0; i < 200; i++) {
    const hit = hits(px);
    if (!hit) break;
    px = hit.x + hit.w + gap;
  }
  return { x: px, y };
}

function fit(objects: Obj[], el: HTMLDivElement | null, setView: (v: View) => void) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!objects.length) return setView({ x: r.width / 2, y: r.height / 2, zoom: 1 });
  const minX = Math.min(...objects.map((o) => o.x));
  const minY = Math.min(...objects.map((o) => o.y));
  const maxX = Math.max(...objects.map((o) => o.x + o.w));
  const maxY = Math.max(...objects.map((o) => o.y + o.h));
  const zoom = clamp(Math.min((r.width - 80) / (maxX - minX), (r.height - 80) / (maxY - minY)), 0.1, 2);
  setView({ zoom, x: r.width / 2 - ((minX + maxX) / 2) * zoom, y: r.height / 2 - ((minY + maxY) / 2) * zoom });
}

type Remote = { name: string; color: string; activity: string };

type Instance = { rid: string; title: string; package: { id: string; version: string; artifactSha256: string; capabilities: string[]; owns: string[] }; config: Record<string, unknown>; binding: { endpoint: string; instanceRef: string } | null };

function ObjectView({ o, selected, editing, conflicted, canWrite, remote, instance, onChange, onSave }: { o: Obj; selected: boolean; editing: boolean; conflicted: boolean; canWrite: boolean; remote: Remote[]; instance?: Instance | null; onChange: (content: Record<string, unknown>) => void; onSave: (content: Record<string, unknown>) => void }) {
  const c = o.content;
  const color = c.color ?? (o.type === "note" ? "yellow" : undefined);
  const first = remote[0];
  return (
    <div
      className={`obj obj-${o.type} ${color ? `c-${color}` : ""} ${selected ? "selected" : ""} ${conflicted ? "conflicted" : ""} ${first ? "remote-active" : ""}`}
      data-rid={o.rid}
      data-type={o.type}
      data-revision={o.revision}
      data-testid="object"
      style={{ left: o.x, top: o.y, width: o.w, height: o.h, zIndex: selected ? 1_000_000 : o.z, ...(first ? { outlineColor: participantPaint(first.color) } : {}) }}
    >
      {first && (
        <div className="remote-tag" data-testid="remote-indicator" style={{ background: participantPaint(first.color) }}>
          {first.name} {first.activity === "editing" ? "is editing" : first.activity === "moving" ? "is moving" : "selected"}
          {remote.length > 1 ? ` +${remote.length - 1}` : ""}
        </div>
      )}
      {o.type === "note" && (editing ? <NoteEditor text={c.text ?? ""} onChange={(text) => onChange({ ...c, text })} onSave={(text) => onSave({ ...c, text })} /> : <div className="note-text">{c.text || <span className="placeholder">{canWrite ? "Double-click to write" : ""}</span>}</div>)}
      {o.type === "card" &&
        (editing ? (
          <CardEditor title={c.title ?? ""} body={c.body ?? ""} onChange={(title, body) => onChange({ ...c, title, body })} onSave={(title, body) => onSave({ ...c, title, body })} />
        ) : (
          <>
            <div className="card-title">{c.title || <span className="placeholder">Untitled</span>}</div>
            <div className="card-body">{c.body}</div>
          </>
        ))}
      {o.type === "link" && (
        <div className="link">
          <div className="link-title">{c.title || hostOf(c.url)}</div>
          <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="link-url">
            {c.url}
          </a>
        </div>
      )}
      {o.type === "image" && <img className="image" src={c.src} alt={c.alt ?? ""} draggable={false} referrerPolicy="no-referrer" />}
      {o.type === "app" && instance !== undefined && (
        <div className="app" data-testid="package-instance" data-instance={String(c.instance)}>
          {instance ? (
            <>
              <div className="app-head">
                <span className="app-title">{instance.title}</span>
                <StatusIndicator label={instance.binding ? "Bound to its host" : "Not bound to a host"} attrs={{ "data-testid": "package-binding" }} />
              </div>
              <div className="app-id" data-testid="package-ref">
                {instance.package.id}@{instance.package.version} <span className="muted" title={instance.package.artifactSha256}>sha256 {instance.package.artifactSha256.slice(0, 12)}…</span>
              </div>
              <dl className="app-config">
                {Object.entries(instance.config).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{String(v)}</dd>
                  </div>
                ))}
              </dl>
              <div className="app-caps muted">The package owns its data ({instance.package.owns.join(", ") || "none"}); this workspace holds the reference and configuration.</div>
            </>
          ) : (
            <div className="app-body muted">This object shows package instance {String(c.instance)}, which is not in this workspace any more.</div>
          )}
        </div>
      )}
      {o.type === "app" && instance === undefined && (
        <div className="app">
          <div className="app-head">
            <span className="app-id">{c.appId}</span> <span className="muted">@{c.appVersion}</span>
            <StatusIndicator label={String(c.status)} />
          </div>
          <div className="app-body muted">An unverified application description (no package artifact behind it). Add a package from its artifact to place a real instance.</div>
          {Array.isArray(c.capabilities) && c.capabilities.length > 0 && <div className="app-caps">Capabilities: {c.capabilities.join(", ")}</div>}
        </div>
      )}
      {selected && canWrite && !editing && <div className="handle" data-handle="resize" aria-label="Resize" data-testid="resize" />}
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function NoteEditor({ text, onChange, onSave }: { text: string; onChange: (text: string) => void; onSave: (text: string) => void }) {
  const [value, setValue] = useState(text);
  return <textarea className="editor" autoFocus value={value} maxLength={10_000} onChange={(e) => (setValue(e.target.value), onChange(e.target.value))} onBlur={() => onSave(value)} onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLTextAreaElement).blur()} aria-label="Note text" />;
}

function CardEditor({ title, body, onChange, onSave }: { title: string; body: string; onChange: (title: string, body: string) => void; onSave: (title: string, body: string) => void }) {
  const [t, setT] = useState(title);
  const [b, setB] = useState(body);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className="card-editor"
      onBlur={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node)) onSave(t, b);
      }}
    >
      <input autoFocus value={t} maxLength={200} onChange={(e) => (setT(e.target.value), onChange(e.target.value, b))} placeholder="Title" aria-label="Card title" />
      <textarea value={b} maxLength={10_000} onChange={(e) => (setB(e.target.value), onChange(t, e.target.value))} placeholder="Details" aria-label="Card body" />
    </div>
  );
}

function AddDialog({ type, onClose, onAdd }: { type: ObjectType; onClose: () => void; onAdd: (content: Record<string, unknown>) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const labels: Record<string, [string, string, string]> = {
    link: ["Add a link", "URL (https://…)", "Title (optional)"],
    image: ["Add an image reference", "Image URL (https://…)", "Description (alt text)"],
    app: ["Add an application instance", "Application id (e.g. feltkit.tasks)", "Version (e.g. 1.0.0)"],
  };
  const [title, first, second] = labels[type]!;
  const submit = () => {
    if (!a.trim()) return;
    if (type === "link") onAdd({ url: a.trim(), title: b.trim() });
    else if (type === "image") onAdd({ src: a.trim(), alt: b.trim() });
    else onAdd({ appId: a.trim(), appVersion: b.trim() || "0.0.0" });
  };
  return (
    <Dialog id={`add-${type}`} open title={title} onClose={onClose}>
      <Form label={title} submitLabel="Add" onSubmit={submit} actions={<Button variant="ghost" label="Cancel" onClick={onClose} />}>
        <TextField id={`add-${type}-first`} label={first} value={a} onChange={setA} required />
        <TextField id={`add-${type}-second`} label={second} value={b} onChange={setB} />
      </Form>
    </Dialog>
  );
}
