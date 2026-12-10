/**
 * The infinite canvas: a projection of the canvas's objects (a live query over FeltDB records).
 * Local state is only the viewport and in-flight drafts while a pointer drags or resizes; the result is
 * written with objects:update, and the live query brings back the authoritative record.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as RPointerEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { api } from "../feltkit/_generated/api";
import { DEFAULT_SIZE, GEOMETRY, NOTE_COLORS, type ObjectType } from "../shared/model";

type Obj = { rid: string; type: ObjectType; x: number; y: number; w: number; h: number; z: number; content: Record<string, any>; updatedAt: number; createdBy: { id: string; type: string } };
type Draft = Partial<Pick<Obj, "x" | "y" | "w" | "h">>;
type View = { x: number; y: number; zoom: number };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; rid: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; last?: Draft }
  | { kind: "resize"; rid: string; sx: number; sy: number; ow: number; oh: number; last?: Draft };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function Canvas({ workspace, canvas, canWrite, focusObject, onError }: { workspace: { rid: string }; canvas: { rid: string; viewport: View; name: string }; canWrite: boolean; focusObject?: string; onError: (e: unknown) => void }) {
  const state = useQueryState(api.objects.onCanvas, { ref: workspace.rid, canvas: canvas.rid });
  const createObj = useMutation(api.objects.create);
  const updateObj = useMutation(api.objects.update);
  const removeObj = useMutation(api.objects.remove);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(canvas.viewport);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string | null>(focusObject ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ObjectType | null>(null);
  const gesture = useRef<Gesture | null>(null);

  const objects = useMemo(() => ((state.data ?? []) as Obj[]).map((o) => ({ ...o, ...drafts[o.rid] })), [state.data, drafts]);

  // Center an addressed object (/w/<ref>/o/<rid>) once it is loaded.
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!focusObject || focused.current || !state.data || !viewportRef.current) return;
    const o = (state.data as Obj[]).find((x) => x.rid === focusObject);
    if (!o) return;
    focused.current = true;
    const r = viewportRef.current.getBoundingClientRect();
    setView((v) => ({ ...v, x: r.width / 2 - (o.x + o.w / 2) * v.zoom, y: r.height / 2 - (o.y + o.h / 2) * v.zoom }));
    setSelected(o.rid);
  }, [focusObject, state.data]);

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

  // Drafts are dropped once the authoritative record reflects them.
  useEffect(() => {
    if (!state.data) return;
    setDrafts((d) => {
      let changed = false;
      const next = { ...d };
      for (const [rid, draft] of Object.entries(d)) {
        const o = (state.data as Obj[]).find((x) => x.rid === rid);
        if (!o || (Object.keys(draft) as (keyof Draft)[]).every((k) => o[k] === draft[k])) {
          delete next[rid];
          changed = true;
        }
      }
      return changed ? next : d;
    });
  }, [state.data]);

  const commit = async (rid: string, patch: Draft) => {
    try {
      await updateObj({ rid, ...patch });
    } catch (e) {
      setDrafts((d) => {
        const { [rid]: _, ...rest } = d;
        return rest;
      });
      onError(e);
    }
  };

  const remove = useCallback(
    async (rid: string) => {
      setSelected(null);
      try {
        await removeObj({ rid });
      } catch (e) {
        onError(e);
      }
    },
    [removeObj, onError],
  );

  // Keyboard: Delete/Backspace removes the selection, Escape clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement)?.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && selected && canWrite) {
        e.preventDefault();
        void remove(selected);
      } else if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, editing, canWrite, remove]);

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
      setSelected(rid);
      if (!canWrite || editing === rid) return;
      if (target.dataset.handle === "resize") gesture.current = { kind: "resize", rid, sx: e.clientX, sy: e.clientY, ow: o.w, oh: o.h };
      else gesture.current = { kind: "move", rid, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false };
    } else {
      setSelected(null);
      setEditing(null);
      gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    }
  };

  const onPointerMove = (e: RPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (g.kind === "pan") setView((v) => ({ ...v, x: g.vx + dx, y: g.vy + dy }));
    else if (g.kind === "move") {
      if (Math.abs(dx) + Math.abs(dy) > 2) g.moved = true;
      const last = { x: Math.round(g.ox + dx / view.zoom), y: Math.round(g.oy + dy / view.zoom) };
      g.last = last;
      setDrafts((d) => ({ ...d, [g.rid]: last }));
    } else {
      const last = { w: Math.round(clamp(g.ow + dx / view.zoom, GEOMETRY.minSize, GEOMETRY.maxSize)), h: Math.round(clamp(g.oh + dy / view.zoom, GEOMETRY.minSize, GEOMETRY.maxSize)) };
      g.last = last;
      setDrafts((d) => ({ ...d, [g.rid]: last }));
    }
  };

  // Pointer capture retargets click/dblclick to the viewport, so find the object under the pointer here.
  const onDoubleClick = (e: React.MouseEvent) => {
    if (!canWrite) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-rid]");
    const o = el && objects.find((x) => x.rid === el.dataset.rid);
    if (o && (o.type === "note" || o.type === "card")) {
      setSelected(o.rid);
      setEditing(o.rid);
    }
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.kind === "pan") return;
    // The gesture's own last geometry: pointermove state updates are batched, so a closure may be stale.
    const draft = g.last;
    if (g.kind === "move" && !g.moved) {
      setDrafts((d) => {
        const { [g.rid]: _, ...rest } = d;
        return rest;
      });
      return;
    }
    if (draft) void commit(g.rid, draft);
  };

  const add = async (type: ObjectType, content: Record<string, unknown>) => {
    const r = viewportRef.current!.getBoundingClientRect();
    const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const size = DEFAULT_SIZE[type];
    const { x, y } = freeSpot(objects, Math.round(c.x - size.w / 2), Math.round(c.y - size.h / 2), size.w, size.h);
    try {
      const o = await createObj({ ref: workspace.rid, canvas: canvas.rid, type, x, y, content });
      setSelected(o.rid);
      if (type === "note" || type === "card") setEditing(o.rid);
    } catch (e) {
      onError(e);
    }
  };

  const sel = objects.find((o) => o.rid === selected) ?? null;

  return (
    <div className="canvas-wrap">
      {canWrite && (
        <div className="toolbar" role="toolbar" aria-label="Add to canvas">
          <button onClick={() => add("note", { text: "", color: "yellow" })}>Note</button>
          <button onClick={() => add("card", { title: "", body: "" })}>Card</button>
          <button onClick={() => setDialog("link")}>Link</button>
          <button onClick={() => setDialog("image")}>Image</button>
          <button onClick={() => setDialog("app")} title="An application instance (runtime arrives in a later slice)">
            App
          </button>
        </div>
      )}
      <div className="zoom" aria-label="Zoom">
        <button onClick={() => zoomAt(1 / 1.2)} aria-label="Zoom out">
          −
        </button>
        <button onClick={() => setView((v) => ({ ...v, zoom: 1 }))} data-testid="zoom-level">
          {Math.round(view.zoom * 100)}%
        </button>
        <button onClick={() => zoomAt(1.2)} aria-label="Zoom in">
          +
        </button>
        <button onClick={() => fit(objects, viewportRef.current, setView)}>Fit</button>
      </div>
      {sel && canWrite && !editing && (
        <div className="selection-bar">
          {(sel.type === "note" || sel.type === "card") && (
            <>
              {NOTE_COLORS.map((c) => (
                <button key={c} className={`swatch ${c}`} aria-label={`Color ${c}`} onClick={() => updateObj({ rid: sel.rid, content: { ...sel.content, color: c } }).catch(onError)} />
              ))}
              <button onClick={() => setEditing(sel.rid)}>Edit</button>
            </>
          )}
          <button onClick={() => updateObj({ rid: sel.rid, z: Math.max(0, ...objects.map((o) => o.z)) + 1 }).catch(onError)}>Bring to front</button>
          <button className="danger" onClick={() => remove(sel.rid)}>
            Delete
          </button>
        </div>
      )}
      <div ref={viewportRef} className="viewport" data-testid="canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick} style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px` }}>
        <div className="layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {objects.map((o) => (
            <ObjectView key={o.rid} o={o} selected={o.rid === selected} editing={o.rid === editing} canWrite={canWrite} onSave={(content) => (setEditing(null), updateObj({ rid: o.rid, content }).catch(onError))} />
          ))}
        </div>
        {state.data && objects.length === 0 && <div className="empty muted">{canWrite ? "Empty canvas. Add a note, card or link from the toolbar." : "Nothing on this canvas yet."}</div>}
        {state.error && <div className="empty error-text">{state.error.message}</div>}
      </div>
      {dialog && <AddDialog type={dialog} onClose={() => setDialog(null)} onAdd={(content) => (setDialog(null), add(dialog, content))} />}
    </div>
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

function ObjectView({ o, selected, editing, canWrite, onSave }: { o: Obj; selected: boolean; editing: boolean; canWrite: boolean; onSave: (content: Record<string, unknown>) => void }) {
  const c = o.content;
  const color = c.color ?? (o.type === "note" ? "yellow" : undefined);
  return (
    <div className={`obj obj-${o.type} ${color ? `c-${color}` : ""} ${selected ? "selected" : ""}`} data-rid={o.rid} data-type={o.type} data-testid="object" style={{ left: o.x, top: o.y, width: o.w, height: o.h, zIndex: selected ? 1_000_000 : o.z }}>
      {o.type === "note" && (editing ? <NoteEditor text={c.text ?? ""} onSave={(text) => onSave({ ...c, text })} /> : <div className="note-text">{c.text || <span className="placeholder">{canWrite ? "Double-click to write" : ""}</span>}</div>)}
      {o.type === "card" &&
        (editing ? (
          <CardEditor title={c.title ?? ""} body={c.body ?? ""} onSave={(title, body) => onSave({ ...c, title, body })} />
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
      {o.type === "app" && (
        <div className="app">
          <div className="app-head">
            <span className="app-id">{c.appId}</span> <span className="muted">@{c.appVersion}</span>
            <span className={`app-status ${c.status}`}>{c.status}</span>
          </div>
          <div className="app-body muted">Application instance. Its runtime arrives in a later slice; this record is the real resource it will run from.</div>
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

function NoteEditor({ text, onSave }: { text: string; onSave: (text: string) => void }) {
  const [value, setValue] = useState(text);
  return <textarea className="editor" autoFocus value={value} maxLength={10_000} onChange={(e) => setValue(e.target.value)} onBlur={() => onSave(value)} onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLTextAreaElement).blur()} aria-label="Note text" />;
}

function CardEditor({ title, body, onSave }: { title: string; body: string; onSave: (title: string, body: string) => void }) {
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
      <input autoFocus value={t} maxLength={200} onChange={(e) => setT(e.target.value)} placeholder="Title" aria-label="Card title" />
      <textarea value={b} maxLength={10_000} onChange={(e) => setB(e.target.value)} placeholder="Details" aria-label="Card body" />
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
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (type === "link") onAdd({ url: a.trim(), title: b.trim() });
    else if (type === "image") onAdd({ src: a.trim(), alt: b.trim() });
    else onAdd({ appId: a.trim(), appVersion: b.trim() || "0.0.0" });
  };
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form className="card stack dialog" onSubmit={submit} onClick={(e) => e.stopPropagation()} aria-label={title}>
        <h2>{title}</h2>
        <input autoFocus value={a} onChange={(e) => setA(e.target.value)} placeholder={first} aria-label={first} required />
        <input value={b} onChange={(e) => setB(e.target.value)} placeholder={second} aria-label={second} />
        <div className="row">
          <button type="submit">Add</button>
          <button type="button" className="ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
