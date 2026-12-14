/** One item as it looks on the canvas, and its editor when it is being edited. */
import React, { useRef, useState } from "react";
import { Button, StatusIndicator } from "@stack-ui/react";
import { participantPaint, type ShapeKind } from "../../shared/model";
import { fileSize } from "../collab/uploads";
import { isOpenShape, shapePath, tableRows } from "./shapes";
import { who, type Obj } from "./types";

export type Remote = { name: string; color: string; activity: string };
export type Instance = { rid: string; title: string; package: { id: string; version: string; artifactSha256: string; capabilities: string[]; owns: string[] }; config: Record<string, unknown>; binding: { endpoint: string; instanceRef: string } | null };

/** Types whose box takes the item's colour as its background. */
const PAPER = new Set(["note", "card", "table"]);

export interface ObjectViewProps {
  o: Obj;
  selected: boolean;
  /** The only selected item: it gets the resize handle and connector anchors. */
  primary: boolean;
  editing: boolean;
  conflicted: boolean;
  canWrite: boolean;
  remote: Remote[];
  replies: number;
  instance?: Instance | null;
  onChange: (content: Record<string, unknown>) => void;
  onSave: (content: Record<string, unknown>) => void;
  onFollow: (link: string) => void;
  /** Where to download this item's uploaded file, once known. */
  fileUrl?: string;
  /** The open or closed vote, for this item: the caller's own votes, and everyone's once closed. */
  vote?: { mine: number; total: number | null; left: number; cast: (delta: number) => void };
}

export function ObjectView({ o, selected, primary, editing, conflicted, canWrite, remote, replies, instance, onChange, onSave, onFollow, fileUrl, vote }: ObjectViewProps) {
  const c = o.content;
  const color: string | undefined = PAPER.has(o.type) ? (c.color ?? (o.type === "note" ? "yellow" : undefined)) : undefined;
  const first = remote[0];
  const frame = o.type === "frame";
  const locked = c.locked === true;
  // Frames stay behind everything; a selected item comes forward while it is selected.
  const zIndex = frame ? o.z - 2_000_000 : selected ? 1_000_000 : o.z;
  const field = (name: string, extra: React.TextareaHTMLAttributes<HTMLTextAreaElement> = {}, label = "Note text") => <TextEditor text={c[name] ?? ""} label={label} {...extra} onChange={(v) => onChange({ ...c, [name]: v })} onSave={(v) => onSave({ ...c, [name]: v })} />;
  const textClass = `collab-space-type--${c.size ?? "m"} collab-space-align--${c.align ?? (o.type === "shape" ? "center" : "left")}`;
  const ink = (name?: string) => (name ? `var(--collab-space-ink-${name})` : "var(--stack-color-text-default)");
  return (
    <div
      className={`obj obj-${o.type === "table" ? "cells" : o.type} ${color ? `c-${color}` : ""} ${selected ? "selected" : ""} ${locked ? "locked" : ""} ${conflicted ? "conflicted" : ""} ${first ? "remote-active" : ""} ${c.resolved ? "resolved" : ""}`}
      data-rid={o.rid}
      data-type={o.type}
      data-revision={o.revision}
      data-testid="object"
      style={{ left: o.x, top: o.y, width: o.w, height: o.h, zIndex, ...(c.rotation ? { transform: `rotate(${c.rotation}deg)` } : {}), ...(first ? { outlineColor: participantPaint(first.color) } : {}) }}
    >
      {first && (
        <div className="remote-tag" data-testid="remote-indicator" style={{ background: participantPaint(first.color) }}>
          {first.name} {first.activity === "editing" ? "is editing" : first.activity === "moving" ? "is moving" : "selected"}
          {remote.length > 1 ? ` +${remote.length - 1}` : ""}
        </div>
      )}
      {o.type === "note" && (editing ? field("text") : <div className="note-text">{c.text || <span className="placeholder">{canWrite ? "Double-click to write" : ""}</span>}</div>)}
      {o.type === "card" &&
        (editing ? (
          <CardEditor title={c.title ?? ""} body={c.body ?? ""} onChange={(title, body) => onChange({ ...c, title, body })} onSave={(title, body) => onSave({ ...c, title, body })} />
        ) : (
          <>
            <div className="card-title">{c.title || <span className="placeholder">Untitled</span>}</div>
            <div className="card-body">{c.body}</div>
          </>
        ))}
      {o.type === "shape" && (
        <>
          <svg className="collab-space-outline" width={o.w} height={o.h} aria-hidden="true">
            <path
              d={shapePath(c.shape as ShapeKind, o.w, o.h)}
              fill={isOpenShape(c.shape) ? "none" : c.color ? `var(--collab-space-note-${c.color})` : "var(--stack-color-bg-surface)"}
              stroke={ink(c.stroke)}
              strokeWidth="2"
              strokeDasharray={c.dashed ? "8 6" : undefined}
            />
          </svg>
          <div className={`collab-space-shape-text ${textClass}`}>{editing ? field("text", {}, "Shape text") : c.text}</div>
        </>
      )}
      {o.type === "text" && (
        <div className={`collab-space-free-text ${textClass}`} style={c.color ? { color: ink(c.color) } : undefined}>
          {editing ? field("text", {}, "Text") : c.text || <span className="placeholder">{canWrite ? "Double-click to write" : ""}</span>}
        </div>
      )}
      {frame && (
        <>
          {c.color && <div className="collab-space-frame-fill" style={{ background: `var(--collab-space-note-${c.color})` }} />}
          <div className="collab-space-frame-title">{editing ? field("title", { rows: 1, maxLength: 200 }, "Frame title") : c.title || <span className="placeholder">Frame</span>}</div>
          <div className="collab-space-frame-edge collab-space-frame-edge--left" />
          <div className="collab-space-frame-edge collab-space-frame-edge--right" />
          <div className="collab-space-frame-edge collab-space-frame-edge--bottom" />
        </>
      )}
      {o.type === "table" &&
        (editing ? (
          field("text", { placeholder: "One row per line, cells separated by |" }, "Table cells")
        ) : (
          <div className="collab-space-cells" style={{ gridTemplateColumns: `repeat(${Math.max(...tableRows(c.text ?? "").map((r) => r.length))}, minmax(0, 1fr))` }}>
            {tableRows(c.text ?? "").flatMap((row, i, rows) =>
              Array.from({ length: Math.max(...rows.map((r) => r.length)) }, (_, j) => (
                <div key={`${i}-${j}`} className={i === 0 ? "collab-space-cell collab-space-cell--head" : "collab-space-cell"}>
                  {row[j] ?? ""}
                </div>
              )),
            )}
          </div>
        ))}
      {o.type === "draw" && <Stroke o={o} />}
      {o.type === "stamp" && (
        <div className="collab-space-stamp" style={{ fontSize: Math.min(o.w, o.h) * 0.8 }}>
          {c.emoji}
        </div>
      )}
      {o.type === "comment" && (
        <div className="collab-space-pin" title={`${who(o.createdBy)}: ${c.text}`}>
          💬{replies > 0 && <span className="collab-space-pin__count">{replies + 1}</span>}
        </div>
      )}
      {o.type === "link" && (
        <div className="link">
          <div className="link-title">{c.title || hostOf(c.url)}</div>
          <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="link-url">
            {c.url}
          </a>
        </div>
      )}
      {o.type === "image" &&
        (!c.file || fileUrl ? <img className="image" src={c.file ? fileUrl : c.src} alt={c.alt ?? ""} draggable={false} referrerPolicy="no-referrer" /> : <div className="collab-space-file__name">{c.name}</div>)}
      {o.type === "file" && (
        <div className="collab-space-file">
          <span className="collab-space-file__name">📄 {c.name}</span>
          <span className="collab-space-muted">{fileSize(c.size)}</span>
          {fileUrl && (
            <a href={fileUrl} download={c.name}>
              Download
            </a>
          )}
        </div>
      )}
      {o.type === "embed" && (
        <div className="collab-space-embed">
          <div className="collab-space-embed__head">
            <span className="app-title">{c.title || hostOf(c.url)}</span>
            <a href={c.url} target="_blank" rel="noopener noreferrer nofollow">
              Open
            </a>
          </div>
          {/* An embedded app never runs as this application: a page of our own origin gets no origin at all. */}
          <iframe title={c.title || c.url} src={c.url} referrerPolicy="no-referrer" sandbox={`allow-scripts allow-forms allow-popups${sameOrigin(c.url) ? "" : " allow-same-origin"}`} style={{ pointerEvents: primary ? "auto" : "none" }} />
        </div>
      )}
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
      {c.link && !editing && <Button size="sm" label="↗" className="collab-space-item-link no-drag" attrs={{ "aria-label": "Open link", title: c.link }} onClick={() => onFollow(c.link)} />}
      {vote && (
        <div className="collab-space-votes no-drag" data-testid="votes">
          {vote.total === null ? (
            <>
              {vote.mine > 0 && <Button size="sm" label="−" attrs={{ "aria-label": "Take back a vote" }} onClick={() => vote.cast(-1)} />}
              <Button size="sm" variant={vote.mine ? "primary" : "secondary"} label={vote.mine ? `▲ ${vote.mine}` : "▲"} disabled={vote.left <= 0} attrs={{ "aria-label": "Vote for this", "data-mine": String(vote.mine) }} onClick={() => vote.cast(1)} />
            </>
          ) : (
            vote.total > 0 && <strong data-testid="vote-total">{vote.total} {vote.total === 1 ? "vote" : "votes"}</strong>
          )}
        </div>
      )}
      {locked && <span className="collab-space-lock" title="Locked">🔒</span>}
      {primary && canWrite && !editing && !locked && (
        <>
          {o.type !== "comment" && <div className="handle" data-handle="resize" aria-label="Resize" data-testid="resize" />}
          {o.type !== "comment" && o.type !== "draw" && (["top", "right", "bottom", "left"] as const).map((side) => <div key={side} className={`collab-space-anchor collab-space-anchor--${side}`} data-anchor={side} data-testid={`anchor-${side}`} title="Drag to connect" />)}
        </>
      )}
    </div>
  );
}

function Stroke({ o }: { o: Obj }) {
  const c = o.content;
  const pts = (c.points as [number, number][]).map(([x, y]) => [x * o.w, y * o.h] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const color = c.color ? `var(--collab-space-ink-${c.color})` : "var(--stack-color-text-default)";
  const [end, before] = [pts[pts.length - 1]!, pts[pts.length - 2]!];
  const a = Math.atan2(end[1] - before[1], end[0] - before[0]);
  const s = 8 + c.width * 2;
  return (
    <svg className="collab-space-outline collab-space-stroke" width={o.w} height={o.h} aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth={c.width} strokeLinecap="round" strokeLinejoin="round" opacity={c.highlight ? 0.4 : 1} />
      {c.head === "arrow" && <path d={`M${end[0]} ${end[1]} L${end[0] - s * Math.cos(a - 0.5)} ${end[1] - s * Math.sin(a - 0.5)} L${end[0] - s * Math.cos(a + 0.5)} ${end[1] - s * Math.sin(a + 0.5)} Z`} fill={color} />}
      <path className="collab-space-hit" d={d} fill="none" strokeWidth={Math.max(14, c.width)} />
    </svg>
  );
}

function sameOrigin(url: string) {
  try {
    return new URL(url).origin === location.origin;
  } catch {
    return true;
  }
}

export function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function TextEditor({ text, label, onChange, onSave, ...rest }: { text: string; label: string; onChange: (text: string) => void; onSave: (text: string) => void } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange">) {
  const [value, setValue] = useState(text);
  return <textarea className="editor" autoFocus maxLength={10_000} {...rest} value={value} onFocus={(e) => e.target.select()} onChange={(e) => (setValue(e.target.value), onChange(e.target.value))} onBlur={() => onSave(value)} onKeyDown={(e) => e.key === "Escape" && (e.target as HTMLTextAreaElement).blur()} aria-label={label} />;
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
