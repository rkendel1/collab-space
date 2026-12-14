/**
 * The infinite canvas: a projection of the canvas's objects and connectors (live queries over FeltDB records).
 * Local state is the viewport, the selection, the tool, and in-flight drafts while a pointer drags or resizes,
 * or a text editor is open; the result is written with objects:update naming the revision the edit started
 * from (ADR 008), and the live query brings back the authoritative record. A refused (stale) write never drops
 * the user's edit: the draft is kept and the conflict is shown with its choices (ADR 009).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useMutation, useQueryState } from "@feltdb/feltkit/react";
import { Alert, Button, EmptyState, ErrorPanel } from "@stack-ui/react";
import { api } from "../feltkit/_generated/api";
import { DEFAULT_SIZE, GEOMETRY, participantPaint, paths, summarize, type ObjectType, type ShapeKind, type Side } from "../shared/model";
import { ConflictDialog, same, type ContentConflict } from "./canvas/ConflictDialog";
import { Connectors } from "./canvas/Connectors";
import { AddDialog, AppDialog, LinkDialog, droppedFile } from "./canvas/dialogs";
import { download } from "./canvas/exporting";
import { align, anchor, bounds, boxFrom, center, contains, intersects, nearestSide, route, type Alignment } from "./canvas/geometry";
import { ConnectorInspector, EDITABLE, Inspector } from "./canvas/Inspector";
import { ObjectView } from "./canvas/ObjectView";
import { CommentThread, Minimap, Search } from "./canvas/Panels";
import { Toolbar, type Pen, type Tool } from "./canvas/Toolbar";
import type { Template } from "./canvas/templates";
import { AssistDialog, type Group } from "./collab/Assist";
import { ConnectDialog, type Issue } from "./collab/Connect";
import { Facilitation, useVote } from "./collab/Facilitation";
import { useFileLinks, useUpload } from "./collab/uploads";
import { isReply, who, type Actor, type Box, type LinkSpec, type Obj, type Point, type Rel, type Spec, type View } from "./canvas/types";
import { snapshot, staleOf, useBoard, type Patch, type Step } from "./canvas/useBoard";
import { useCursorSender, useRemoteCursors, type Activity, type PresenceState } from "./presence";
import { absolute, errorCode, navigate } from "./util";

type Draft = Partial<Pick<Obj, "x" | "y" | "w" | "h">>;
type Moving = { rid: string; base: number; ox: number; oy: number };
type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "marquee"; from: Point; keep: string[] }
  | { kind: "move"; sx: number; sy: number; items: Moving[]; moved: boolean; last?: Record<string, Draft> }
  | { kind: "resize"; rid: string; base: number; sx: number; sy: number; ow: number; oh: number; turn: number; last?: Draft }
  | { kind: "connect"; from: string; side?: Side; sx: number; sy: number }
  | { kind: "draw"; points: Point[] };
type Participant = { lease: string; principalId: string; type: string; displayName: string; color: string; connection: string; canvasRid: string | null; activity: string; objectRid: string | null };
/** A refused write the user decides about: what was tried, what is there now, and the ways forward. */
type Notice = { rid: string; text: string; actions: { label: string; run: () => void }[] };
type Dialogs = { kind: "link" | "image" } | { kind: "app"; manifest?: string } | { kind: "assist" } | { kind: "connect" } | { kind: "item-link"; rid: string } | null;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const GRID = 24;
const CLIPBOARD = "collab-space:items:";
const geometryOf = (o?: Box) => (o ? { x: o.x, y: o.y, w: o.w, h: o.h } : { x: 0, y: 0, w: 220, h: 160 });
const typing = (e: Event) => Boolean((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]"));

function deletedOf(e: unknown): { deletedBy?: Actor } | null {
  const d = (e as { details?: any })?.details;
  return errorCode(e) === "NOT_FOUND" && (d?.reason === "deleted" || d?.reason === "not_found") ? d : null;
}

interface CanvasProps {
  workspace: { rid: string; slug?: string | null };
  canvas: { rid: string; viewport: View; name: string };
  canvases: { rid: string; name: string }[];
  canWrite: boolean;
  signedIn: boolean;
  /** Whether live presence and cursors run here (the host provides them, and the viewer is signed in). */
  presence: boolean;
  focusObject?: string;
  /** Uploads, AI, Slack and Jira, timer, votes and mentions: offered by FeltKit's runtime only. */
  extras: boolean;
  connection: string;
  participants: Participant[];
  onActivity: (s: PresenceState) => void;
  onError: (e: unknown) => void;
}

export function Canvas({ workspace, canvas, canvases, canWrite, signedIn, presence, focusObject, extras, connection, participants, onActivity, onError }: CanvasProps) {
  const ref = workspace.slug ?? workspace.rid;
  const state = useQueryState(api.objects.onCanvas, { ref: workspace.rid, canvas: canvas.rid });
  const relState = useQueryState(api.relationships.onCanvas, { ref: workspace.rid, canvas: canvas.rid });
  const createObj = useMutation(api.objects.create);
  // Package instances shown by app objects (ADR 016): the object holds only the instance id.
  const instancesQ = useQueryState(api.packages.list, { ref: workspace.rid });
  const instances = useMemo(() => Object.fromEntries((instancesQ.data?.items ?? []).map((x) => [x.rid, x])), [instancesQ.data]);
  const introducePkg = useMutation(api.packages.introduce);
  const [introducing, setIntroducing] = useState(false);
  const board = useBoard(workspace.rid, canvas.rid, onError);
  const { baseOf, wrote } = board;

  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(canvas.viewport);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selection, setSelection] = useState<string[]>(focusObject ? [focusObject] : []);
  const [selectedRel, setSelectedRel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<ContentConflict | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [pen, setPen] = useState<Pen>({ color: "black", width: 4 });
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ d: string } | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [snap, setSnap] = useState(false);
  const [finding, setFinding] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [presenting, setPresenting] = useState<number | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** The revision and content an open editor started from, and its current (unsaved) value. */
  const editBase = useRef<{ rid: string; revision: number; content: Record<string, any>; value: Record<string, any> } | null>(null);
  /** Geometry drafts that have been saved, and at which revision. */
  const saved = useRef<Record<string, { revision: number; patch: Draft }>>({});
  /** Objects as this tab last wrote them, until the live query catches up. */
  const written = useRef<Record<string, Obj>>({});

  const records = (state.data ?? []) as Obj[];
  const fileLinks = useFileLinks(workspace.rid, records, extras && signedIn);
  const upload = useUpload(workspace.rid);
  const picker = useRef<HTMLInputElement>(null);
  const vote = useVote(workspace.rid, canvas.rid, extras, onError);
  const [starting, setStarting] = useState<"timer" | "vote" | null>(null);
  const people = useQueryState(api.mentions.members, extras && canWrite ? { ref: workspace.rid } : "skip");
  const objects = useMemo(() => records.map((o) => ({ ...o, ...drafts[o.rid] })), [records, drafts]);
  const shown = useMemo(() => objects.filter((o) => !isReply(o)), [objects]);
  const rels = (relState.data ?? []) as Rel[];
  const boxes = useMemo(() => new Map(shown.map((o) => [o.rid, o])), [shown]);
  const selected = selection[0] ?? null;
  const latest = (rid: string): Obj | undefined => {
    const r = records.find((o) => o.rid === rid);
    const w = written.current[rid];
    return w && (!r || w.revision > r.revision) ? w : r;
  };
  /** A group moves and is selected together. */
  const withGroups = (rids: string[]) => {
    const groups = new Set(rids.map((rid) => latest(rid)?.content.group).filter(Boolean));
    return [...new Set([...rids, ...records.filter((o) => groups.has(o.content.group)).map((o) => o.rid)])];
  };

  const fitBox = useCallback((box: Box, maxZoom = 2) => {
    const el = viewportRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const zoom = clamp(Math.min((r.width - 80) / box.w, (r.height - 80) / box.h), 0.1, maxZoom);
    setView({ zoom, x: r.width / 2 - (box.x + box.w / 2) * zoom, y: r.height / 2 - (box.y + box.h / 2) * zoom });
  }, []);
  const centerOn = useCallback((p: Point) => {
    const r = viewportRef.current!.getBoundingClientRect();
    setView((v) => ({ ...v, x: r.width / 2 - p.x * v.zoom, y: r.height / 2 - p.y * v.zoom }));
  }, []);

  // Center an addressed object (/w/<ref>/o/<rid>) once it is loaded.
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusObject || focused.current === focusObject || !state.data || !viewportRef.current) return;
    const o = records.find((x) => x.rid === focusObject);
    if (!o) return;
    focused.current = focusObject;
    centerOn(center(o));
    setSelection([o.rid]);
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
  const middle = () => {
    const r = viewportRef.current!.getBoundingClientRect();
    return toWorld(r.left + r.width / 2, r.top + r.height / 2);
  };
  const snapped = (n: number) => (snap ? Math.round(n / GRID) * GRID : Math.round(n));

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
        // Gone, echoed back, or already overtaken: the record may move on (an undo) before the echo is seen.
        const done = saved.current[rid];
        const overtaken = done && o && o.revision >= done.revision && (Object.keys(draft) as (keyof Draft)[]).every((k) => done.patch[k] === draft[k]);
        if (!o || overtaken || (Object.keys(draft) as (keyof Draft)[]).every((k) => o[k] === draft[k])) {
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
  const commitGeometry = async (rid: string, patch: Draft | { z: number }, base: number, what = "moving it"): Promise<Step | null> => {
    const o = latest(rid);
    const before = o ? (Object.fromEntries(Object.keys(patch).map((k) => [k, (o as any)[k]])) as Patch) : null;
    try {
      written.current[rid] = await board.update(rid, patch, base);
      saved.current[rid] = { revision: written.current[rid]!.revision, patch: patch as Draft };
      setNotice((n) => (n?.rid === rid ? null : n));
      return before ? { kind: "patch", rid, before, after: patch } : null;
    } catch (e) {
      const st = staleOf(e);
      if (st) {
        setNotice({
          rid,
          text: `${who(st.lastChangedBy)} changed this ${st.current.type} (${st.conflictingFields.join(", ")}) while you were ${what}. Your change is not saved yet.`,
          actions: [
            { label: "Apply my change", run: () => void commitGeometry(rid, patch, st.current.revision, what).then((s) => s && board.remember([s])) },
            { label: "Keep theirs", run: () => (setNotice(null), dropDraft(rid)) },
          ],
        });
        return null;
      }
      dropDraft(rid);
      const gone = deletedOf(e);
      if (gone) setNotice({ rid, text: `This object was deleted${gone.deletedBy ? ` by ${who(gone.deletedBy)}` : ""}.`, actions: [{ label: "OK", run: () => setNotice(null) }] });
      else onError(e);
      return null;
    }
  };
  /** Several geometry writes are one step of undo. */
  const commitAll = (changes: { rid: string; patch: Draft | { z: number }; base: number }[], what?: string) =>
    board.track(
      Promise.all(changes.map((c) => commitGeometry(c.rid, c.patch, c.base, what))).then((steps) => board.remember(steps.filter((s): s is Step => s !== null))),
    );

  /** Content: on a stale revision, the edit is kept and the conflict dialog compares it with the current version. */
  const saveContent = (o: { rid: string; type: ObjectType; geometry: ContentConflict["geometry"] }, base: Record<string, any>, mine: Record<string, any>, baseRevision: number) => board.track(writeContent(o, base, mine, baseRevision));
  const writeContent = async (o: { rid: string; type: ObjectType; geometry: ContentConflict["geometry"] }, base: Record<string, any>, mine: Record<string, any>, baseRevision: number) => {
    try {
      written.current[o.rid] = await board.update(o.rid, { content: mine }, baseRevision);
      board.remember([{ kind: "patch", rid: o.rid, before: { content: base }, after: { content: mine } }]);
      setConflict(null);
    } catch (e) {
      const st = staleOf(e);
      const gone = !st && deletedOf(e);
      if (st) setConflict({ rid: o.rid, type: o.type, kind: "stale", base, mine, theirs: st.current, by: st.lastChangedBy, geometry: o.geometry, baseRevision });
      else if (gone) setConflict({ rid: o.rid, type: o.type, kind: "deleted", base, mine, by: gone.deletedBy, geometry: o.geometry, baseRevision });
      else setConflict({ rid: o.rid, type: o.type, kind: "failed", base, mine, geometry: o.geometry, baseRevision, message: (e as Error)?.message });
    }
  };

  /**
   * Changes properties (colour, shape, link, lock…) of items. Writes run one after another, each on the
   * latest state, so quick clicks do not conflict with each other. Someone else's change to other properties
   * is kept: the patch is applied again on top of theirs.
   */
  const styling = useRef<Promise<unknown>>(Promise.resolve());
  const patchContent = (rids: string[], patch: Record<string, unknown>) => {
    const run = async () => {
      const steps: Step[] = [];
      for (const rid of rids) {
        const o = latest(rid);
        if (!o || (o.content.instance && !("z" in patch))) continue;
        try {
          const content = { ...o.content, ...patch };
          try {
            written.current[rid] = await board.update(rid, { content }, baseOf(o));
          } catch (e) {
            const st = staleOf(e);
            if (!st) throw e;
            written.current[rid] = await board.update(rid, { content: { ...st.current.content, ...patch } }, st.current.revision);
          }
          steps.push({ kind: "patch", rid, before: { content: o.content }, after: { content: written.current[rid]!.content } });
        } catch (e) {
          onError(e);
        }
      }
      board.remember(steps);
    };
    styling.current = board.track(styling.current.then(run));
  };

  const select = (rids: string[]) => {
    setSelection(rids);
    setSelectedRel(null);
  };

  const startEditing = (o: Obj) => {
    select([o.rid]);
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

  /** Deletes items (with their replies and connectors). A stale one is not deleted: the user is asked. */
  const remove = (rids: string[]) => board.track(removeItems(rids));
  const removeItems = async (rids: string[]) => {
    const targets = rids.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o) && !o!.content.locked);
    if (!targets.length) return;
    select([]);
    const replies = records.filter((o) => targets.some((t) => t.rid === o.content.parent));
    const gone: Obj[] = [];
    const attempt = async (o: Obj, base: number) => {
      try {
        await board.removeObject(o.rid, base);
        gone.push(o);
        setNotice((n) => (n?.rid === o.rid ? null : n));
      } catch (e) {
        const st = staleOf(e);
        if (st)
          setNotice({
            rid: o.rid,
            text: `${who(st.lastChangedBy)} changed this ${st.current.type} after you selected it. It was not deleted.`,
            actions: [
              { label: "Delete anyway", run: () => void attempt(st.current, st.current.revision) },
              { label: "Keep it", run: () => setNotice(null) },
            ],
          });
        else if (!deletedOf(e)) onError(e);
      }
    };
    const touching = rels.filter((r) => targets.some((t) => r.from === t.rid || r.to === t.rid));
    for (const o of [...replies, ...targets]) await attempt(o, baseOf(o));
    const ids = new Set(gone.map((o) => o.rid));
    // Replies are put back after the comment they answer.
    const restore = [...gone].sort((a, b) => Number(isReply(a)) - Number(isReply(b))).map(snapshot);
    if (gone.length) board.remember([{ kind: "deleted", objects: restore, rels: touching.filter((r) => ids.has(r.from) || ids.has(r.to)) }]);
  };

  const create = async (specs: Spec[], links: LinkSpec[] = []) => {
    try {
      const made = await board.create(specs, links);
      for (const o of made) written.current[o.rid] = o;
      return made;
    } catch (e) {
      onError(e);
      return [];
    }
  };

  /** Puts one new item in the middle of the view and, when it has text to write, opens it. */
  const add = async (type: ObjectType, content: Record<string, unknown>, size = DEFAULT_SIZE[type], at?: Point) => {
    const c = at ?? middle();
    let spot = { x: Math.round(c.x - size.w / 2), y: Math.round(c.y - size.h / 2) };
    // Frames hold other items and stamps mark them: both may overlap.
    if (!at && type !== "frame" && type !== "stamp") spot = freeSpot(shown.filter((o) => o.type !== "frame"), spot.x, spot.y, size.w, size.h);
    const [o] = await create([{ type, ...spot, ...size, content }]);
    if (!o) return;
    if (type === "note" || type === "card" || type === "text") startEditing(o);
    else select([o.rid]);
  };

  const addKind = (kind: "note" | "text" | "frame" | "card" | "table" | "comment") => {
    if (kind === "note") void add("note", { text: "", color: "yellow" });
    else if (kind === "text") void add("text", { text: "" });
    else if (kind === "card") void add("card", { title: "", body: "" });
    else if (kind === "table") void add("table", { text: "Column A | Column B | Column C\n | | \n | | " });
    else if (kind === "frame") void add("frame", { title: `Frame ${shown.filter((o) => o.type === "frame").length + 1}` });
    else {
      const c = middle();
      const size = DEFAULT_SIZE.comment;
      // Not a step of undo: a comment exists once something is posted in it.
      void createObj({ ref: workspace.rid, canvas: canvas.rid, type: "comment", ...freeSpot(shown, Math.round(c.x), Math.round(c.y), size.w, size.h), content: { text: "" } })
        .then((o) => (wrote(o), (written.current[o.rid] = o as unknown as Obj), select([o.rid])))
        .catch(onError);
    }
  };

  const useTemplate = async (template: Template) => {
    const { items, links = [] } = template.build();
    const extent = bounds(items);
    const c = middle();
    // Below what is already there, so a template never lands on top of work.
    const below = shown.length ? bounds(shown) : null;
    const dx = Math.round(below ? below.x - extent.x : c.x - extent.x - extent.w / 2);
    const dy = Math.round(below ? below.y + below.h + 80 - extent.y : c.y - extent.y - extent.h / 2);
    const made = await create(items.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })), links);
    if (made.length) fitBox({ x: extent.x + dx, y: extent.y + dy, w: extent.w, h: extent.h }, 1);
  };

  const connect = async (from: string, to: string, fromSide?: Side, toSide?: Side) => {
    try {
      const made = await board.create([], [{ from, to, fromSide, toSide, style: { line: "curved", end: "arrow" } }]);
      return made;
    } catch (e) {
      onError(e);
    }
  };

  /** The selected items (and the connectors between them) as something that can be created again. */
  const clip = (rids: string[]) => {
    const items = rids.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o) && o!.type !== "comment" && !o!.content.instance);
    const ids = new Set(items.map((o) => o.rid));
    return {
      items: items.map((o) => ({ key: o.rid, type: o.type, x: o.x, y: o.y, w: o.w, h: o.h, content: o.content })),
      links: rels.filter((r) => ids.has(r.from) && ids.has(r.to)).map(({ rid: _, ...r }) => r),
    };
  };
  const paste = async (data: ReturnType<typeof clip>, at?: Point) => {
    if (!data.items.length) return;
    const extent = bounds(data.items);
    const dx = at ? Math.round(at.x - extent.x - extent.w / 2) : GRID;
    const dy = at ? Math.round(at.y - extent.y - extent.h / 2) : GRID;
    const groups = new Map<string, string>();
    const specs = data.items.map((s) => {
      const content = { ...s.content };
      if (typeof content.group === "string") {
        if (!groups.has(content.group)) groups.set(content.group, newGroup());
        content.group = groups.get(content.group)!;
      }
      delete content.locked;
      return { ...s, x: s.x + dx, y: s.y + dy, content };
    });
    const made = await create(specs, data.links);
    if (made.length) select(made.map((o) => o.rid));
  };
  /** Text from the clipboard or a drop: our own items, a web address, or a note. */
  const pasteText = (text: string, at: Point) => {
    const value = text.trim();
    if (!value) return;
    if (value.startsWith(CLIPBOARD)) {
      try {
        const data = JSON.parse(value.slice(CLIPBOARD.length));
        if (Array.isArray(data.items)) void paste({ items: data.items, links: Array.isArray(data.links) ? data.links : [] }, at);
      } catch (e) {
        onError(e);
      }
    } else if (/^https?:\/\/\S+$/i.test(value)) {
      if (/\.(png|jpe?g|gif|webp|svg|avif)(\?\S*)?$/i.test(value)) void add("image", { src: value, alt: "" }, DEFAULT_SIZE.image, at);
      else void add("link", { url: value, title: "" }, DEFAULT_SIZE.link, at);
    } else void add("note", { text: value.slice(0, 10_000), color: "yellow" }, DEFAULT_SIZE.note, at);
  };

  /** Uploads files and places them side by side from a point. */
  const addFiles = async (files: File[], at: Point) => {
    let x = at.x;
    const made: string[] = [];
    for (const file of files.slice(0, 20)) {
      try {
        const u = await upload(file);
        const [o] = await create([{ type: u.type, x: Math.round(x - (made.length ? 0 : u.size.w / 2)), y: Math.round(at.y - u.size.h / 2), ...u.size, content: u.content }]);
        if (o) (made.push(o.rid), (x = o.x + o.w + GRID));
      } catch (e) {
        onError(e);
      }
    }
    if (made.length) select(made);
  };

  /** Where new material goes: under what is already there. */
  const below = (): Point => {
    const c = middle();
    const extent = shown.length ? bounds(shown) : null;
    return extent ? { x: Math.round(extent.x), y: Math.round(extent.y + extent.h + 80) } : { x: Math.round(c.x), y: Math.round(c.y) };
  };
  const addSuggestions = async (notes: string[]) => {
    const at = below();
    const size = DEFAULT_SIZE.note;
    const made = await create(notes.map((text, i) => ({ type: "note" as const, x: at.x + (i % 5) * (size.w + GRID), y: at.y + Math.floor(i / 5) * (size.h + GRID), ...size, content: { text, color: "purple" } })));
    if (made.length) (select(made.map((o) => o.rid)), fitBox(bounds(made), 1));
  };
  const addSummary = async (text: string) => {
    const at = below();
    const [o] = await create([{ type: "text", ...at, w: 480, h: Math.min(600, 80 + Math.ceil(text.length / 50) * 24), content: { text } }]);
    if (o) (select([o.rid]), fitBox(o, 1));
  };
  /** One frame per theme, its items moved into it in a column. */
  const arrangeGroups = async (groups: Group[]) => {
    const at = below();
    const moves: { rid: string; patch: Draft; base: number }[] = [];
    let x = at.x;
    const framed = groups.map((g) => {
      const items = g.objects.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o) && !o!.content.locked);
      const width = Math.max(DEFAULT_SIZE.note.w, ...items.map((o) => o.w)) + GRID * 2;
      let y = at.y + GRID * 2;
      for (const o of items) {
        moves.push({ rid: o.rid, patch: { x: x + GRID, y }, base: baseOf(o) });
        y += o.h + GRID;
      }
      const frame = { type: "frame" as const, x, y: at.y, w: width, h: y - at.y, content: { title: g.title } };
      x += width + GRID * 2;
      return frame;
    });
    await create(framed);
    setDrafts((d) => ({ ...d, ...Object.fromEntries(moves.map((m) => [m.rid, m.patch])) }));
    await commitAll(moves, "grouping them");
    fitBox({ x: at.x, y: at.y, w: x - at.x, h: Math.max(...framed.map((f) => f.h)) }, 1);
  };
  const importIssue = async (issue: Issue) => {
    const size = DEFAULT_SIZE.card;
    const c = middle();
    const spot = freeSpot(shown.filter((o) => o.type !== "frame"), Math.round(c.x - size.w / 2), Math.round(c.y - size.h / 2), size.w, size.h);
    const [o] = await create([{ type: "card", ...spot, ...size, content: { title: `${issue.key} ${issue.title}`.slice(0, 200), body: `${issue.status} · ${issue.assignee}`, link: issue.url } }]);
    if (o) select([o.rid]);
  };

  const group = (on: boolean) => patchContent(selection, { group: on ? newGroup() : undefined });
  const restack = (front: boolean) => {
    const zs = records.map((o) => o.z);
    const base = front ? Math.max(0, ...zs) : Math.min(0, ...zs) - selection.length - 1;
    const items = selection.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o)).sort((a, b) => a.z - b.z);
    void commitAll(items.map((o, i) => ({ rid: o.rid, patch: { z: base + i + 1 }, base: baseOf(o) })), front ? "bringing it to front" : "sending it back");
  };
  const arrange = (how: Alignment) => {
    const items = selection.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o) && !o!.content.locked);
    const changes = align(items, how).map((p) => ({ rid: p.rid, patch: { x: p.x, y: p.y }, base: baseOf(items.find((o) => o.rid === p.rid)!) }));
    setDrafts((d) => ({ ...d, ...Object.fromEntries(changes.map((c) => [c.rid, c.patch])) }));
    void commitAll(changes, "arranging it");
  };

  // Arrow keys move the selection; a run of presses is written once.
  const nudge = useRef<{ timer?: ReturnType<typeof setTimeout>; settle?: () => void; items: Moving[]; dx: number; dy: number }>({ items: [], dx: 0, dy: 0 });
  const nudgeBy = (dx: number, dy: number) => {
    const n = nudge.current;
    if (!n.timer) {
      n.items = selection.map((rid) => latest(rid)).filter((o): o is Obj => Boolean(o) && !o!.content.locked).map((o) => ({ rid: o.rid, base: baseOf(o), ox: o.x, oy: o.y }));
      n.dx = n.dy = 0;
    }
    clearTimeout(n.timer);
    n.dx += dx;
    n.dy += dy;
    const positions = n.items.map((i) => ({ rid: i.rid, base: i.base, patch: { x: i.ox + n.dx, y: i.oy + n.dy } }));
    setDrafts((d) => ({ ...d, ...Object.fromEntries(positions.map((p) => [p.rid, p.patch])) }));
    n.settle ??= (() => {
      let done!: () => void;
      void board.track(new Promise<void>((resolve) => (done = resolve)));
      return done;
    })();
    n.timer = setTimeout(() => {
      n.timer = undefined;
      const settle = n.settle!;
      n.settle = undefined;
      void commitAll(positions).then(settle);
    }, 300);
  };

  const frames = useMemo(() => shown.filter((o) => o.type === "frame").sort((a, b) => a.x - b.x || a.y - b.y), [shown]);
  const present = (index: number) => {
    const frame = frames[clamp(index, 0, frames.length - 1)];
    if (!frame) return setPresenting(null);
    setPresenting(clamp(index, 0, frames.length - 1));
    select([]);
    fitBox(frame, 4);
  };

  // Keyboard and clipboard. Bound once, calling this render's handlers: a listener swapped during a render in
  // the middle of an event (another listener set state first) would miss that event.
  const handlers = useRef<{ key: (e: KeyboardEvent) => void; copy: (e: ClipboardEvent) => void; paste: (e: ClipboardEvent) => void } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handlers.current?.key(e);
    const onCopy = (e: ClipboardEvent) => handlers.current?.copy(e);
    const onPaste = (e: ClipboardEvent) => handlers.current?.paste(e);
    window.addEventListener("keydown", onKey);
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
  {
    const busy = () => Boolean(editing || conflict || dialog);
    const onKey = (e: KeyboardEvent) => {
      if (busy() || typing(e)) return;
      const key = e.key.toLowerCase();
      const command = e.metaKey || e.ctrlKey;
      const act = (run: () => void) => (e.preventDefault(), run());
      if (presenting !== null) {
        if (key === "arrowright" || key === " ") act(() => present(presenting + 1));
        else if (key === "arrowleft") act(() => present(presenting - 1));
        else if (key === "escape") act(() => setPresenting(null));
        return;
      }
      if (key === "escape") {
        setTool("select");
        setLinkFrom(null);
        select([]);
      } else if (!canWrite) return;
      else if (command && key === "z") act(() => void (e.shiftKey ? board.redo() : board.undo()));
      else if (command && key === "y") act(() => void board.redo());
      else if (command && key === "a") act(() => select(shown.map((o) => o.rid)));
      else if (command && key === "d") act(() => void paste(clip(selection)));
      else if (command && key === "g") act(() => group(!e.shiftKey));
      else if (command || e.altKey) return;
      else if (key === "delete" || key === "backspace") {
        const rel = rels.find((r) => r.rid === selectedRel);
        if (rel) act(() => (setSelectedRel(null), void board.removeConnector(rel).catch(onError)));
        else if (selection.length) act(() => void remove(selection));
      } else if (key.startsWith("arrow") && selection.length) {
        const step = e.shiftKey ? 10 : 1;
        act(() => nudgeBy(key === "arrowleft" ? -step : key === "arrowright" ? step : 0, key === "arrowup" ? -step : key === "arrowdown" ? step : 0));
      } else if (key === "enter" && selection.length === 1) {
        const o = latest(selection[0]!);
        if (o && EDITABLE.has(o.type) && !o.content.locked) act(() => startEditing(o));
      } else if (key === "v") setTool("select");
      else if (key === "l") setTool("connect");
      else if (key === "p") setTool("pen");
      else if (key === "n") act(() => addKind("note"));
      else if (key === "t") act(() => addKind("text"));
      else if (key === "f") act(() => addKind("frame"));
      else if (key === "c") act(() => addKind("comment"));
      else if (key === "s") act(() => void add("shape", { shape: "rectangle" }));
    };
    const onCopy = (e: ClipboardEvent) => {
      if (busy() || typing(e) || !selection.length || !document.getSelection()?.isCollapsed) return;
      const data = clip(selection);
      if (!data.items.length) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", CLIPBOARD + JSON.stringify(data));
      if (e.type === "cut" && canWrite) void remove(selection);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (!canWrite || busy() || typing(e)) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length && extras) return void (e.preventDefault(), void addFiles(files, middle()));
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      e.preventDefault();
      pasteText(text, middle());
    };
    handlers.current = { key: onKey, copy: onCopy, paste: onPaste };
  }

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const target = e.target as Element;
    if (target.closest("textarea, input, select, a, button, .no-drag")) return;
    // Leaving an editor saves it: blur first (its onBlur writes), before anything unmounts it.
    if (editing) (document.activeElement as HTMLElement | null)?.blur?.();
    const at = toWorld(e.clientX, e.clientY);
    const pan = () => (gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
    viewportRef.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || presenting !== null) return void pan();
    if (canWrite && tool !== "select" && tool !== "connect") {
      gesture.current = { kind: "draw", points: [at] };
      return;
    }
    const rid = target.closest<HTMLElement>("[data-rid]")?.dataset.rid;
    const o = rid ? objects.find((x) => x.rid === rid) : undefined;
    if (!o) {
      const rel = target.closest<SVGElement>("[data-rel]")?.getAttribute("data-rel");
      if (rel) return void (select([]), setSelectedRel(rel));
      setLinkFrom(null);
      if (e.shiftKey) {
        gesture.current = { kind: "marquee", from: at, keep: selection };
        return;
      }
      select([]);
      setEditing(null);
      return void pan();
    }
    const side = (target as HTMLElement).dataset?.anchor as Side | undefined;
    if (canWrite && side) {
      gesture.current = { kind: "connect", from: o.rid, side, sx: e.clientX, sy: e.clientY };
      return;
    }
    if (canWrite && tool === "connect") {
      if (linkFrom && linkFrom !== o.rid) {
        void connect(linkFrom, o.rid);
        setLinkFrom(null);
      } else {
        setLinkFrom(o.rid);
        gesture.current = { kind: "connect", from: o.rid, sx: e.clientX, sy: e.clientY };
      }
      return void select([o.rid]);
    }
    let next = selection.includes(o.rid) ? selection : withGroups([o.rid]);
    if (e.shiftKey) next = selection.includes(o.rid) ? selection.filter((x) => x !== o.rid) : [...selection, ...withGroups([o.rid])];
    select(next);
    if (!canWrite || editing === o.rid || notice?.rid === o.rid || o.content.locked || !next.includes(o.rid)) return;
    if ((target as HTMLElement).dataset?.handle === "resize") {
      // The gesture is based on the revision on screen now.
      gesture.current = { kind: "resize", rid: o.rid, base: baseOf(records.find((x) => x.rid === o.rid)!), sx: e.clientX, sy: e.clientY, ow: o.w, oh: o.h, turn: (Number(o.content.rotation ?? 0) * Math.PI) / 180 };
      return;
    }
    // A frame carries what is inside it.
    const picked = new Set(next);
    for (const frame of shown.filter((f) => picked.has(f.rid) && f.type === "frame")) for (const inner of shown) if (inner.type !== "frame" && contains(frame, center(inner))) picked.add(inner.rid);
    const items = objects.filter((x) => picked.has(x.rid) && !x.content.locked).map((x) => ({ rid: x.rid, base: baseOf(records.find((r) => r.rid === x.rid)!), ox: x.x, oy: x.y }));
    // The item under the pointer leads: snapping and presence follow it.
    items.sort((a) => (a.rid === o.rid ? -1 : 0));
    gesture.current = { kind: "move", sx: e.clientX, sy: e.clientY, items, moved: false };
  };

  const onPointerMove = (e: RPointerEvent) => {
    if (signedIn && viewportRef.current) {
      const p = toWorld(e.clientX, e.clientY);
      if (p.x >= GEOMETRY.min && p.x <= GEOMETRY.max && p.y >= GEOMETRY.min && p.y <= GEOMETRY.max) sendCursor(p.x, p.y);
    }
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "draw") {
      const p = toWorld(e.clientX, e.clientY);
      const last = g.points[g.points.length - 1]!;
      if (tool === "line" || tool === "arrow") g.points = [g.points[0]!, p];
      else if (Math.hypot(p.x - last.x, p.y - last.y) * view.zoom < 2) return;
      else g.points.push(p);
      setPreview({ d: g.points.map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`).join(" ") });
      return;
    }
    if (g.kind === "marquee") {
      const box = boxFrom(g.from, toWorld(e.clientX, e.clientY));
      setMarquee(box);
      // A frame is picked only when the area covers it, so selecting inside one selects its contents.
      const hit = shown.filter((o) => (o.type === "frame" ? contains(box, o) && contains(box, { x: o.x + o.w, y: o.y + o.h }) : intersects(box, o))).map((o) => o.rid);
      select(withGroups([...new Set([...g.keep, ...hit])]));
      return;
    }
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (g.kind === "connect") {
      const from = boxes.get(g.from);
      if (!from || Math.abs(dx) + Math.abs(dy) < 4) return;
      const p = toWorld(e.clientX, e.clientY);
      const start = g.side ? anchor(from, g.side) : center(from);
      setPreview({ d: `M${start.x} ${start.y} L${p.x} ${p.y}` });
    } else if (g.kind === "pan") setView((v) => ({ ...v, x: g.vx + dx, y: g.vy + dy }));
    else if (g.kind === "move") {
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 2) {
        g.moved = true;
        setMoving(g.items[0]!.rid);
      }
      if (!g.moved) return;
      const lead = g.items[0]!;
      const shiftX = snapped(lead.ox + dx / view.zoom) - lead.ox;
      const shiftY = snapped(lead.oy + dy / view.zoom) - lead.oy;
      const last = Object.fromEntries(g.items.map((i) => [i.rid, { x: Math.round(i.ox + shiftX), y: Math.round(i.oy + shiftY) }]));
      g.last = last;
      setDrafts((d) => ({ ...d, ...last }));
    } else {
      if (moving !== g.rid) setMoving(g.rid);
      // Measured along the item's own axes when it is rotated.
      const along = dx * Math.cos(g.turn) + dy * Math.sin(g.turn);
      const across = dy * Math.cos(g.turn) - dx * Math.sin(g.turn);
      const last = { w: clamp(snapped(g.ow + along / view.zoom), GEOMETRY.minSize, GEOMETRY.maxSize), h: clamp(snapped(g.oh + across / view.zoom), GEOMETRY.minSize, GEOMETRY.maxSize) };
      g.last = last;
      setDrafts((d) => ({ ...d, [g.rid]: last }));
    }
  };

  const finishDrawing = (points: Point[]) => {
    const straight = tool === "line" || tool === "arrow";
    if (points.length < 2) return;
    // At most as many points as an item stores.
    const every = Math.ceil(points.length / 1500);
    const kept = points.filter((_, i) => i % every === 0 || i === points.length - 1);
    const xs = kept.map((p) => p.x);
    const ys = kept.map((p) => p.y);
    const w = Math.max(GEOMETRY.minSize, Math.max(...xs) - Math.min(...xs));
    const h = Math.max(GEOMETRY.minSize, Math.max(...ys) - Math.min(...ys));
    const x = (Math.min(...xs) + Math.max(...xs) - w) / 2;
    const y = (Math.min(...ys) + Math.max(...ys) - h) / 2;
    const unit = (n: number) => Math.round(clamp(n, 0, 1) * 10_000) / 10_000;
    const highlight = tool === "highlighter";
    const content = { points: kept.map((p) => [unit((p.x - x) / w), unit((p.y - y) / h)]), color: highlight && pen.color === "black" ? "yellow" : pen.color, width: highlight ? Math.max(16, pen.width) : pen.width, ...(tool === "arrow" ? { head: "arrow" } : {}), ...(highlight ? { highlight } : {}) };
    void create([{ type: "draw", x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), content }]).then(() => straight && setTool("select"));
  };

  const onPointerUp = (e: RPointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    setMoving(null);
    setPreview(null);
    setMarquee(null);
    if (!g || g.kind === "pan" || g.kind === "marquee") return;
    if (g.kind === "draw") return void finishDrawing(g.points);
    if (g.kind === "connect") {
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-rid]")?.dataset.rid;
      const p = toWorld(e.clientX, e.clientY);
      // A frame's body is not an element of its own: dropping inside one is dropping on empty canvas.
      if (under && under !== g.from) {
        setLinkFrom(null);
        void connect(g.from, under, g.side, g.side ? nearestSide(boxes.get(under)!, p) : undefined);
      } else if (!under && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 40) {
        // Dropped on empty canvas: a new item of the same kind, already connected.
        const source = latest(g.from);
        if (!source) return;
        setLinkFrom(null);
        const like = source.type === "shape" || source.type === "note" ? source : null;
        const type = like?.type ?? "note";
        const size = like ? { w: like.w, h: like.h } : DEFAULT_SIZE.note;
        const content = like ? { ...like.content, text: "", group: undefined, link: undefined, locked: undefined } : { text: "", color: "yellow" };
        void create([{ key: "new", type, x: Math.round(p.x - size.w / 2), y: Math.round(p.y - size.h / 2), ...size, content }], [{ from: g.from, to: "new", fromSide: g.side, style: { line: "curved", end: "arrow" } }]).then(([o]) => o && startEditing(o));
      }
      return;
    }
    if (g.kind === "resize") {
      // The gesture's own last geometry: pointermove state updates are batched, so a closure may be stale.
      if (g.last) void commitAll([{ rid: g.rid, patch: g.last, base: g.base }], "resizing it");
      return;
    }
    if (!g.moved || !g.last) return;
    void commitAll(g.items.map((i) => ({ rid: i.rid, patch: g.last![i.rid]!, base: i.base })), "moving it");
  };

  // Pointer capture retargets click/dblclick to the viewport, so find the object under the pointer here.
  const onDoubleClick = (e: React.MouseEvent) => {
    if (!canWrite || tool !== "select" || presenting !== null) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const el = under?.closest<HTMLElement>("[data-rid]");
    const o = el && records.find((x) => x.rid === el.dataset.rid);
    if (o) {
      if (EDITABLE.has(o.type) && !o.content.locked) startEditing(o);
    } else if (!under?.closest("[data-rel], a, button")) void add("note", { text: "", color: "yellow" }, DEFAULT_SIZE.note, toWorld(e.clientX, e.clientY));
  };

  const introduce = async (manifest: string, config: Record<string, unknown>) => {
    const c = middle();
    const size = DEFAULT_SIZE.app;
    const { x, y } = freeSpot(shown, Math.round(c.x - size.w / 2), Math.round(c.y - size.h / 2), size.w, size.h);
    setIntroducing(true);
    try {
      const pi = await introducePkg({ ref: workspace.rid, manifest, config, canvas: canvas.rid, x, y });
      setDialog(null);
      select(pi.shownOn[0]?.object ? [pi.shownOn[0].object] : []);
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
      select([o.rid]);
    } catch (e) {
      onError(e);
    }
  };

  const follow = (link: string) => {
    if (link.startsWith("/w/")) navigate(link);
    else window.open(link, "_blank", "noopener,noreferrer");
  };

  const selectedItems = selection.map((rid) => objects.find((o) => o.rid === rid)).filter((o): o is Obj => Boolean(o));
  const comment = selectedItems.length === 1 && selectedItems[0]!.type === "comment" ? selectedItems[0]! : null;
  const connector = rels.find((r) => r.rid === selectedRel) ?? null;
  const editingRec = records.find((o) => o.rid === editing) ?? null;
  // Someone else changed the content of what this tab is editing: say so now, not only at save time.
  const changedUnderEditor = editingRec && editBase.current && editingRec.revisions.content > editBase.current.revision ? editingRec.updatedBy : null;
  const closeComment = () => {
    // A comment nothing was written in is not kept.
    const o = comment && latest(comment.rid);
    if (o && !o.content.text && canWrite) void board.removeObject(o.rid, baseOf(o)).catch(onError);
    select([]);
  };
  const summaryOf = (o: Obj) => (o.content.instance ? (instances[o.content.instance]?.title ?? "application") : summarize(o.type, o.content));
  const linking = dialog?.kind === "item-link" ? latest(dialog.rid) : null;
  const size = viewportRef.current?.getBoundingClientRect();

  return (
    <div className={`collab-space-canvas collab-space-tool--${tool}`}>
      {canWrite && presenting === null && (
        <Toolbar
          tool={tool}
          pen={pen}
          onTool={(t) => (setTool(t), setLinkFrom(null), t !== "select" && select([]))}
          onPen={setPen}
          onAdd={addKind}
          onShape={(shape: ShapeKind) => void add("shape", { shape, color: "blue" })}
          onStamp={(emoji) => void add("stamp", { emoji })}
          onDialog={(kind) => setDialog({ kind })}
          onTemplate={(t) => void useTemplate(t)}
          extras={
            extras
              ? [
                  { label: "Upload", title: "Upload images and files", run: () => picker.current?.click() },
                  { label: "AI", title: "Suggest, summarize and group with AI", run: () => setDialog({ kind: "assist" }) },
                  { label: "Integrations", title: "Slack and Jira", run: () => setDialog({ kind: "connect" }) },
                  { label: "Timer", title: "Shared countdown timer", run: () => setStarting((v) => (v === "timer" ? null : "timer")) },
                  { label: "Voting", title: "Dot voting", run: () => setStarting((v) => (v === "vote" ? null : "vote")) },
                ]
              : []
          }
        />
      )}
      {extras && (
        <>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            data-testid="file-picker"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void addFiles(files, middle());
            }}
          />
          <Facilitation workspaceRid={workspace.rid} canvasRid={canvas.rid} canWrite={canWrite} round={vote.round} onVote={vote.run} onError={onError} menu={starting} onMenu={setStarting} />
        </>
      )}
      {dialog?.kind === "assist" && (
        <AssistDialog workspaceRid={workspace.rid} canvasRid={canvas.rid} selection={selection} onNotes={(n) => void addSuggestions(n)} onSummary={(t) => void addSummary(t)} onGroups={(g) => void arrangeGroups(g)} onClose={() => setDialog(null)} onError={onError} />
      )}
      {dialog?.kind === "connect" && (
        <ConnectDialog
          workspaceRid={workspace.rid}
          selected={selectedItems}
          onFiled={(rid, issue) => patchContent([rid], { link: issue.url })}
          onImport={(issue) => void importIssue(issue)}
          onRefresh={(rid, issue) => latest(rid)?.type === "card" && patchContent([rid], { title: `${issue.key} ${issue.title}`.slice(0, 200), body: `${issue.status} · ${issue.assignee}` })}
          onClose={() => setDialog(null)}
          onError={onError}
        />
      )}
      <div className="collab-space-canvas__zoom" role="group" aria-label="Zoom">
        <Button size="sm" variant="ghost" label="−" attrs={{ "aria-label": "Zoom out" }} onClick={() => zoomAt(1 / 1.2)} />
        <Button size="sm" variant="ghost" label={`${Math.round(view.zoom * 100)}%`} attrs={{ "data-testid": "zoom-level", title: "Reset zoom" }} onClick={() => setView((v) => ({ ...v, zoom: 1 }))} />
        <Button size="sm" variant="ghost" label="+" attrs={{ "aria-label": "Zoom in" }} onClick={() => zoomAt(1.2)} />
        <Button size="sm" variant="ghost" label="Fit" onClick={() => (shown.length ? fitBox(bounds(shown)) : centerOn({ x: 0, y: 0 }))} />
      </div>
      <div className="collab-space-canvas__view" role="group" aria-label="View">
        {presenting === null ? (
          <>
            {canWrite && (
              <>
                <Button size="sm" variant="ghost" label="Undo" disabled={!board.depth.undo} attrs={{ title: "Undo (⌘Z)" }} onClick={() => void board.undo()} />
                <Button size="sm" variant="ghost" label="Redo" disabled={!board.depth.redo} attrs={{ title: "Redo (⇧⌘Z)" }} onClick={() => void board.redo()} />
                <Button size="sm" variant={snap ? "secondary" : "ghost"} label="Snap" attrs={{ "aria-pressed": snap ? "true" : "false", title: "Snap to the grid" }} onClick={() => setSnap((v) => !v)} />
              </>
            )}
            <Button size="sm" variant="ghost" label="Find" onClick={() => setFinding((v) => !v)} />
            <Button size="sm" variant={showMap ? "secondary" : "ghost"} label="Map" attrs={{ "aria-pressed": showMap ? "true" : "false" }} onClick={() => setShowMap((v) => !v)} />
            <Button size="sm" variant="ghost" label="Present" disabled={!frames.length} attrs={{ title: frames.length ? "Step through the frames" : "Add a frame first" }} onClick={() => present(0)} />
            <Button size="sm" variant="ghost" label="Export" attrs={{ "aria-expanded": exporting ? "true" : "false" }} onClick={() => setExporting((v) => !v)} />
            {exporting &&
              (["png", "svg"] as const).map((kind) => (
                <Button key={kind} size="sm" label={kind.toUpperCase()} onClick={() => (setExporting(false), void download(kind, canvas.name, shown, rels).catch(onError))} />
              ))}
          </>
        ) : (
          <>
            <Button size="sm" label="Previous" disabled={presenting === 0} onClick={() => present(presenting - 1)} />
            <span className="collab-space-muted">
              {presenting + 1} / {frames.length}
            </span>
            <Button size="sm" label="Next" disabled={presenting >= frames.length - 1} onClick={() => present(presenting + 1)} />
            <Button size="sm" variant="ghost" label="Stop presenting" onClick={() => setPresenting(null)} />
          </>
        )}
      </div>
      {showMap && size && <Minimap objects={shown} view={view} size={{ w: size.width, h: size.height }} onGo={centerOn} />}
      {finding && <Search objects={shown} summary={summaryOf} onGo={(o) => (select([o.rid]), centerOn(center(o)))} onClose={() => setFinding(false)} />}
      {comment && !finding && (
        <CommentThread
          key={comment.rid}
          root={comment}
          replies={records.filter((o) => o.content.parent === comment.rid).sort((a, b) => a.createdAt - b.createdAt)}
          canWrite={canWrite}
          people={(people.data ?? []).map((p: { name: string }) => p.name)}
          onSave={(text) => patchContent([comment.rid], { text })}
          onReply={(text) => void create([{ type: "comment", x: comment.x, y: comment.y, w: comment.w, h: comment.h, content: { text, parent: comment.rid } }])}
          onResolve={() => patchContent([comment.rid], { resolved: !comment.content.resolved })}
          onDelete={() => void remove([comment.rid])}
          onClose={closeComment}
        />
      )}
      {selectedItems.length > 0 && !comment && canWrite && !editing && !notice && presenting === null && (
        <Inspector
          low={Boolean(size) && Math.min(...selectedItems.map((o) => view.y + o.y * view.zoom)) < 190}
          items={selectedItems}
          onStyle={(patch) => patchContent(selection, patch)}
          onEdit={() => startEditing(latest(selected!)!)}
          onLink={() => setDialog({ kind: "item-link", rid: selected! })}
          onCopyAddress={() => void navigator.clipboard?.writeText(absolute(paths.object(ref, selected!))).catch(onError)}
          onDuplicate={() => void paste(clip(selection))}
          onFront={() => restack(true)}
          onBack={() => restack(false)}
          onLock={(locked) => patchContent(selection, { locked: locked || undefined })}
          onGroup={group}
          onAlign={arrange}
          onDelete={() => void remove(selection)}
        />
      )}
      {connector && canWrite && !notice && (
        <ConnectorInspector
          key={connector.rid}
          rel={connector}
          onChange={(patch) => void board.updateConnector(connector, patch).catch(onError)}
          onReverse={() => void board.updateConnector(connector, { from: connector.to, to: connector.from, ...(connector.fromSide && connector.toSide ? { fromSide: connector.toSide, toSide: connector.fromSide } : {}) }).catch(onError)}
          onDelete={() => (setSelectedRel(null), void board.removeConnector(connector).catch(onError))}
        />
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
      <div
        ref={viewportRef}
        className="collab-space-viewport"
        data-testid="canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
        onDragOver={(e) => canWrite && e.preventDefault()}
        onDrop={(e) => {
          if (!canWrite) return;
          e.preventDefault();
          const file = droppedFile(e);
          if (file) void file.text().then((manifest) => setDialog({ kind: "app", manifest }));
          else if (extras && e.dataTransfer.files.length) void addFiles([...e.dataTransfer.files], toWorld(e.clientX, e.clientY));
          else pasteText(e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain"), toWorld(e.clientX, e.clientY));
        }}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${GRID * view.zoom}px ${GRID * view.zoom}px` }}
      >
        <div className="collab-space-layer" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {shown.map((o) => (
            <ObjectView
              key={o.rid}
              o={o}
              selected={selection.includes(o.rid) || linkFrom === o.rid}
              primary={selection.length === 1 && selected === o.rid && tool === "select"}
              editing={o.rid === editing}
              conflicted={notice?.rid === o.rid || conflict?.rid === o.rid}
              canWrite={canWrite}
              remote={remoteOn[o.rid] ?? []}
              replies={o.type === "comment" ? records.filter((r) => r.content.parent === o.rid).length : 0}
              instance={typeof o.content.instance === "string" ? (instances[o.content.instance] ?? null) : undefined}
              onChange={(content) => editBase.current?.rid === o.rid && (editBase.current.value = content)}
              onSave={(content) => finishEditing(records.find((r) => r.rid === o.rid) ?? o, content)}
              onFollow={follow}
              fileUrl={typeof o.content.file === "string" ? fileLinks[o.content.file] : undefined}
              vote={
                vote.round && signedIn && o.type !== "frame" && o.type !== "comment"
                  ? { mine: vote.round.mine[o.rid] ?? 0, total: vote.round.totals ? (vote.round.totals[o.rid] ?? 0) : null, left: vote.round.votesPerPerson - vote.round.used, cast: (delta) => vote.cast(o.rid, delta) }
                  : undefined
              }
            />
          ))}
          <Connectors rels={rels} boxes={boxes} selected={selectedRel} preview={tool === "select" || tool === "connect" ? preview : null} />
          {preview && tool !== "select" && tool !== "connect" && (
            <svg className="collab-space-connectors" width="1" height="1">
              <path d={preview.d} fill="none" stroke={`var(--collab-space-ink-${pen.color})`} strokeWidth={pen.width} strokeLinecap="round" />
            </svg>
          )}
          {marquee && <div className="collab-space-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        </div>
        {/* Other people's pointers: canvas coordinates placed through this tab's own pan and zoom. */}
        {cursors.map((c) => {
          const p = participants.find((x) => x.connection === c.connection);
          return (
            <div key={c.connection} className="collab-space-cursor" data-testid="remote-cursor" data-principal={c.principalId} style={{ transform: `translate(${view.x + c.x * view.zoom}px, ${view.y + c.y * view.zoom}px)`, color: p?.color ?? "var(--stack-color-text-muted)" }}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1 1 L1 13 L4.5 9.5 L7 15 L9 14 L6.5 8.5 L11.5 8.5 Z" fill="currentColor" stroke="var(--stack-color-text-inverse)" strokeWidth="1" />
              </svg>
              <span className="collab-space-cursor__label" style={{ background: participantPaint(p?.color) }}>
                {c.displayName}
                {c.principalType === "agent" ? " · agent" : ""}
              </span>
            </div>
          );
        })}
        {state.data && shown.length === 0 && (
          <div className="collab-space-canvas__placeholder">
            <EmptyState title="Nothing on this canvas yet" body={canWrite ? "Add a note, shape or template from the toolbar, or double-click to write." : undefined} />
          </div>
        )}
        {state.error && (
          <div className="collab-space-canvas__placeholder">
            <ErrorPanel title="This canvas could not be loaded" message={state.error.message} />
          </div>
        )}
      </div>
      {dialog?.kind === "app" && (
        <AppDialog manifest={dialog.manifest} busy={introducing} onClose={() => setDialog(null)} onIntroduce={(manifest, config) => void introduce(manifest, config)} onEmbed={(content) => (setDialog(null), void add("embed", content))} />
      )}
      {(dialog?.kind === "link" || dialog?.kind === "image") && <AddDialog type={dialog.kind} onClose={() => setDialog(null)} onAdd={(content) => (setDialog(null), void add(dialog.kind, content))} />}
      {linking && (
        <LinkDialog
          current={linking.content.link ?? ""}
          targets={[
            ...canvases.filter((c) => c.rid !== canvas.rid).map((c) => ({ value: paths.canvas(ref, c.rid), label: `Canvas: ${c.name}` })),
            ...shown.filter((o) => o.rid !== linking.rid && o.type !== "draw" && o.type !== "comment").map((o) => ({ value: paths.object(ref, o.rid), label: `${o.type}: ${summaryOf(o).slice(0, 50) || "(empty)"}` })),
          ]}
          onClose={() => setDialog(null)}
          onSave={(link) => (setDialog(null), patchContent([linking.rid], { link: link || undefined }))}
        />
      )}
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

const newGroup = () => `g${Math.random().toString(36).slice(2, 12)}`;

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
