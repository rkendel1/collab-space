/** The tool palette and the flyouts that open from it. */
import { useState } from "react";
import { Button } from "@stack-ui/react";
import { NOTE_COLORS, SHAPE_KINDS, type ShapeKind } from "../../shared/model";
import { shapePath } from "./shapes";
import { TEMPLATES, type Template } from "./templates";

export type Tool = "select" | "connect" | "pen" | "highlighter" | "line" | "arrow";
export type Pen = { color: string; width: number };
type Flyout = "shapes" | "draw" | "stamps" | "templates" | "more" | null;

export const STAMPS = ["👍", "👎", "❤️", "⭐", "✅", "❌", "❓", "❗", "🔥", "🎉", "💡", "⚠️", "🚀", "👀", "😀", "🤔", "1️⃣", "2️⃣", "3️⃣", "🔴"];
const words = (s: string) => s.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export function Swatches({ label = "Color", onPick }: { label?: string; onPick: (color: string) => void }) {
  return (
    <>
      {NOTE_COLORS.map((c) => (
        <Button key={c} size="sm" variant="ghost" label="" className={`collab-space-swatch collab-space-swatch--${c}`} attrs={{ "aria-label": `${label} ${c}`, title: c }} onClick={() => onPick(c)} />
      ))}
    </>
  );
}

export interface ToolbarProps {
  tool: Tool;
  pen: Pen;
  onTool: (tool: Tool) => void;
  onPen: (pen: Pen) => void;
  onAdd: (kind: "note" | "text" | "frame" | "card" | "table" | "comment") => void;
  onShape: (shape: ShapeKind) => void;
  onStamp: (emoji: string) => void;
  onDialog: (kind: "link" | "image" | "app") => void;
  onTemplate: (template: Template) => void;
  /** Tools this installation offers beyond the canvas itself. */
  extras?: { label: string; title: string; run: () => void }[];
}

export function Toolbar({ tool, pen, onTool, onPen, onAdd, onShape, onStamp, onDialog, onTemplate, extras = [] }: ToolbarProps) {
  const [open, setOpen] = useState<Flyout>(null);
  const pick = <T,>(run: (value: T) => void) => (value: T) => (setOpen(null), run(value));
  const button = (label: string, run: () => void, title: string, active = false, expanded?: boolean) => (
    <Button size="sm" variant={active ? "secondary" : "ghost"} label={label} attrs={{ title, ...(expanded === undefined ? { "aria-pressed": active ? "true" : "false" } : { "aria-expanded": expanded ? "true" : "false" }) }} onClick={run} />
  );
  const act = (label: string, run: () => void, title: string) => <Button size="sm" variant="ghost" label={label} attrs={{ title }} onClick={() => (setOpen(null), onTool("select"), run())} />;
  const flyout = (name: Exclude<Flyout, null>) => () => setOpen((v) => (v === name ? null : name));
  const drawing = tool === "pen" || tool === "highlighter" || tool === "line" || tool === "arrow";
  return (
    <>
      <div className="collab-space-canvas__tools" role="toolbar" aria-label="Add to canvas" aria-orientation="vertical">
        {button("Select", () => (setOpen(null), onTool("select")), "Select and move (V). Shift-drag to select an area.", tool === "select")}
        {act("Note", () => onAdd("note"), "Sticky note (N)")}
        {act("Text", () => onAdd("text"), "Text (T)")}
        {button("Shapes", flyout("shapes"), "Shapes (S adds a rectangle)", false, open === "shapes")}
        {button("Connect", () => (setOpen(null), onTool(tool === "connect" ? "select" : "connect")), "Connector: click one item, then another (L)", tool === "connect")}
        {button("Draw", flyout("draw"), "Pen, highlighter, line and arrow (P)", drawing, open === "draw")}
        {act("Frame", () => onAdd("frame"), "Frame (F)")}
        {act("Card", () => onAdd("card"), "Card")}
        {act("Table", () => onAdd("table"), "Table")}
        {button("Stamp", flyout("stamps"), "Stamps and reactions", false, open === "stamps")}
        {act("Comment", () => onAdd("comment"), "Comment (C)")}
        {act("Link", () => onDialog("link"), "Web link")}
        {act("Image", () => onDialog("image"), "Image from an address")}
        {act("App", () => onDialog("app"), "Add an application: a web app by its address, or a package artifact")}
        {button("Templates", flyout("templates"), "Start from a template", false, open === "templates")}
        {extras.length > 0 && button("More", flyout("more"), extras.map((x) => x.label).join(", "), false, open === "more")}
      </div>
      {open === "shapes" && (
        <div className="collab-space-flyout collab-space-flyout--grid" role="group" aria-label="Shapes">
          {SHAPE_KINDS.map((s) => (
            <Button
              key={s}
              size="sm"
              variant="ghost"
              attrs={{ "aria-label": words(s), title: words(s) }}
              label={
                <svg width="28" height="24" viewBox="0 0 28 24" aria-hidden="true">
                  <path d={shapePath(s, 28, 24)} fill="none" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              }
              onClick={() => (onTool("select"), pick(onShape)(s))}
            />
          ))}
        </div>
      )}
      {open === "draw" && (
        <div className="collab-space-flyout" role="group" aria-label="Drawing tools">
          <div className="collab-space-row">
            {(["pen", "highlighter", "line", "arrow"] as const).map((t) => (
              <Button key={t} size="sm" variant={tool === t ? "secondary" : "ghost"} label={words(t)} onClick={() => onTool(t)} />
            ))}
          </div>
          <div className="collab-space-row">
            <Swatches label="Pen color" onPick={(color) => onPen({ ...pen, color })} />
          </div>
          <div className="collab-space-row">
            {[2, 4, 8, 16].map((width) => (
              <Button key={width} size="sm" variant={pen.width === width ? "secondary" : "ghost"} label={`${width}px`} onClick={() => onPen({ ...pen, width })} />
            ))}
            <Button size="sm" variant="ghost" label="Done" onClick={() => (setOpen(null), onTool("select"))} />
          </div>
        </div>
      )}
      {open === "stamps" && (
        <div className="collab-space-flyout collab-space-flyout--grid" role="group" aria-label="Stamps">
          {STAMPS.map((s) => (
            <Button key={s} size="sm" variant="ghost" label={s} attrs={{ "aria-label": `Stamp ${s}` }} onClick={() => (onTool("select"), pick(onStamp)(s))} />
          ))}
        </div>
      )}
      {open === "more" && (
        <div className="collab-space-flyout" role="group" aria-label="More tools">
          {extras.map((x) => (
            <Button key={x.label} size="sm" variant="ghost" label={x.label} attrs={{ title: x.title }} onClick={() => (setOpen(null), x.run())} />
          ))}
        </div>
      )}
      {open === "templates" && (
        <div className="collab-space-flyout" role="group" aria-label="Templates">
          {TEMPLATES.map((t) => (
            <Button key={t.name} size="sm" variant="ghost" label={t.name} onClick={() => (onTool("select"), pick(onTemplate)(t))} />
          ))}
        </div>
      )}
    </>
  );
}
