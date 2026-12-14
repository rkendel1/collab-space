/** Panels over the canvas: the minimap, search, and a comment thread. */
import { useState } from "react";
import { Button, TextField } from "@stack-ui/react";
import { bounds } from "./geometry";
import { who, type Box, type Obj, type Point, type View } from "./types";

export function Minimap({ objects, view, size, onGo }: { objects: Obj[]; view: View; size: { w: number; h: number }; onGo: (p: Point) => void }) {
  const screen: Box = { x: -view.x / view.zoom, y: -view.y / view.zoom, w: size.w / view.zoom, h: size.h / view.zoom };
  const all = bounds([screen, ...objects]);
  return (
    <svg
      className="collab-space-minimap"
      data-testid="minimap"
      viewBox={`${all.x} ${all.y} ${all.w} ${all.h}`}
      onPointerDown={(e) => {
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
        onGo({ x: p.x, y: p.y });
      }}
    >
      {objects.map((o) => (
        <rect key={o.rid} x={o.x} y={o.y} width={o.w} height={o.h} fill={o.type === "frame" ? "none" : "var(--stack-color-text-muted)"} stroke="var(--stack-color-text-muted)" vectorEffect="non-scaling-stroke" />
      ))}
      <rect x={screen.x} y={screen.y} width={screen.w} height={screen.h} fill="none" stroke="var(--stack-focus-ring-color)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Search({ objects, summary, onGo, onClose }: { objects: Obj[]; summary: (o: Obj) => string; onGo: (o: Obj) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const found = q.trim() ? objects.filter((o) => summary(o).toLowerCase().includes(q.trim().toLowerCase())) : [];
  return (
    <div className="collab-space-panel" role="search">
      <TextField id="canvas-search" label="Find on this canvas" type="search" value={q} onChange={setQ} />
      {q.trim() && <p className="collab-space-muted">{found.length} found</p>}
      {found.slice(0, 20).map((o) => (
        <Button key={o.rid} size="sm" variant="ghost" className="collab-space-record" label={summary(o).slice(0, 60)} onClick={() => onGo(o)} />
      ))}
      <Button size="sm" label="Close search" onClick={onClose} />
    </div>
  );
}

export function CommentThread({ root, replies, canWrite, people = [], onSave, onReply, onResolve, onDelete, onClose }: { root: Obj; replies: Obj[]; canWrite: boolean; people?: string[]; onSave: (text: string) => void; onReply: (text: string) => void; onResolve: () => void; onDelete: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const starting = !root.content.text;
  // "@" and the start of a name at the end of the text offers the people it may mean.
  const typed = /(^|\s)@([^@\n]{0,40})$/.exec(text)?.[2];
  const suggestions = typed === undefined ? [] : people.filter((n) => n.toLowerCase().startsWith(typed.toLowerCase()) && n.toLowerCase() !== typed.trim().toLowerCase()).slice(0, 6);
  const send = () => {
    const value = text.trim();
    if (!value) return;
    setText("");
    if (starting) onSave(value);
    else onReply(value);
  };
  return (
    <div className="collab-space-panel" data-testid="comment-thread" role="group" aria-label="Comment">
      {[root, ...replies].filter((o) => o.content.text).map((o) => (
        <div key={o.rid} className="collab-space-comment">
          <strong>{who(o.createdBy)}</strong> <span className="collab-space-muted">{new Date(o.createdAt).toLocaleString()}</span>
          <div>{o.content.text}</div>
        </div>
      ))}
      {canWrite && (
        <>
          <TextField id="comment-text" label={starting ? "Comment" : "Reply"} multiline rows={3} value={text} onChange={setText} maxlength={4000} />
          {suggestions.length > 0 && (
            <div className="collab-space-row" role="group" aria-label="Mention">
              {suggestions.map((n) => (
                <Button key={n} size="sm" label={`@${n}`} onClick={() => setText((t) => `${t.slice(0, t.length - typed!.length)}${n} `)} />
              ))}
            </div>
          )}
          <div className="collab-space-row">
            <Button size="sm" variant="primary" label={starting ? "Post comment" : "Post reply"} onClick={send} />
            {!starting && <Button size="sm" label={root.content.resolved ? "Reopen" : "Resolve"} onClick={onResolve} />}
            <Button size="sm" variant="danger" label="Delete thread" onClick={onDelete} />
          </div>
        </>
      )}
      <Button size="sm" variant="ghost" label="Close comment" onClick={onClose} />
    </div>
  );
}
