/** What can be done with the selection: items (one or several), or one connector. */
import { useEffect, useState } from "react";
import { Button, Select, TextField } from "@stack-ui/react";
import { CONNECTOR_CAPS, CONNECTOR_LINES, NOTE_COLORS, SHAPE_KINDS, TEXT_ALIGNS, TEXT_SIZES, type ConnectorStyle } from "../../shared/model";
import type { Alignment } from "./geometry";
import { Swatches } from "./Toolbar";
import { relLabel } from "./Connectors";
import type { Obj, Rel } from "./types";

const COLORABLE = new Set(["note", "card", "table", "shape", "text", "frame", "draw"]);
export const EDITABLE = new Set(["note", "card", "shape", "text", "frame", "table"]);
const options = (values: readonly string[]) => values.map((v) => ({ value: v, label: v.replace(/-/g, " ") }));
const ALIGNMENTS: { value: string; label: string }[] = [
  { value: "", label: "Arrange…" },
  ...["left", "center", "right", "top", "middle", "bottom"].map((v) => ({ value: v, label: `Align ${v}` })),
  { value: "distribute-h", label: "Space evenly across" },
  { value: "distribute-v", label: "Space evenly down" },
];

export interface InspectorProps {
  /** Show the bar at the bottom: the selection is where the top bar would cover it. */
  low: boolean;
  items: Obj[];
  onStyle: (patch: Record<string, unknown>) => void;
  onEdit: () => void;
  onLink: () => void;
  onCopyAddress: () => void;
  onDuplicate: () => void;
  onFront: () => void;
  onBack: () => void;
  onLock: (locked: boolean) => void;
  onGroup: (group: boolean) => void;
  onAlign: (how: Alignment) => void;
  onDelete: () => void;
}

export function Inspector({ low, items, onStyle, onEdit, onLink, onCopyAddress, onDuplicate, onFront, onBack, onLock, onGroup, onAlign, onDelete }: InspectorProps) {
  const one = items.length === 1 ? items[0]! : null;
  const locked = items.some((o) => o.content.locked);
  const all = (test: (o: Obj) => boolean) => items.every(test);
  const value = (key: string, fallback: string) => String(items[0]!.content[key] ?? fallback);
  // Package instance objects hold only the instance id (ADR 016): nothing is added to their content.
  const plain = all((o) => !o.content.instance);
  const act = (label: string, run: () => void, variant: "secondary" | "danger" = "secondary") => <Button size="sm" variant={variant} label={label} onClick={run} />;
  return (
    <div className={low ? "collab-space-canvas__selection collab-space-canvas__selection--low" : "collab-space-canvas__selection"} role="group" aria-label="Selected object">
      {!locked && plain && all((o) => COLORABLE.has(o.type)) && <Swatches onPick={(color) => onStyle({ color })} />}
      {!locked && all((o) => o.type === "shape") && (
        <>
          <Select id="inspector-shape" label="Shape" value={value("shape", "rectangle")} options={options(SHAPE_KINDS)} onChange={(shape) => onStyle({ shape })} />
          <Select id="inspector-stroke" label="Border" value={value("stroke", "")} options={[{ value: "", label: "default" }, ...options(NOTE_COLORS)]} onChange={(stroke) => onStyle({ stroke: stroke || undefined })} />
          {act(items[0]!.content.dashed ? "Solid" : "Dashed", () => onStyle({ dashed: !items[0]!.content.dashed }))}
        </>
      )}
      {!locked && all((o) => o.type === "shape" || o.type === "text") && (
        <>
          <Select id="inspector-size" label="Text size" value={value("size", "m")} options={options(TEXT_SIZES)} onChange={(size) => onStyle({ size })} />
          <Select id="inspector-align" label="Text align" value={value("align", items[0]!.type === "shape" ? "center" : "left")} options={options(TEXT_ALIGNS)} onChange={(align) => onStyle({ align })} />
        </>
      )}
      {!locked && one && EDITABLE.has(one.type) && act("Edit", onEdit)}
      {one && plain && !locked && act("Item link", onLink)}
      {one && act("Copy address", onCopyAddress)}
      {!locked && act("Duplicate", onDuplicate)}
      {!locked && act("Bring to front", onFront)}
      {!locked && act("Send to back", onBack)}
      {!locked && plain && act("Rotate", () => onStyle({ rotation: (Number(items[0]!.content.rotation ?? 0) + 45) % 360 }))}
      {plain && act(locked ? "Unlock" : "Lock", () => onLock(!locked))}
      {!locked && plain && items.length > 1 && act(all((o) => o.content.group && o.content.group === items[0]!.content.group) ? "Ungroup" : "Group", () => onGroup(!all((o) => o.content.group && o.content.group === items[0]!.content.group)))}
      {!locked && items.length > 1 && <Select id="inspector-arrange" label="Arrange" value="" options={ALIGNMENTS} onChange={(how) => how && onAlign(how as Alignment)} />}
      {!locked && act("Delete", onDelete, "danger")}
    </div>
  );
}

export function ConnectorInspector({ rel, onChange, onReverse, onDelete }: { rel: Rel; onChange: (patch: Partial<Rel>) => void; onReverse: () => void; onDelete: () => void }) {
  // Held here so a second change made before the first one is echoed back builds on it.
  const [style, setStyle] = useState<ConnectorStyle>(rel.style ?? {});
  const stored = JSON.stringify(rel.style ?? {});
  useEffect(() => setStyle(JSON.parse(stored)), [stored]);
  const set = (patch: ConnectorStyle) => {
    const next = { ...style, ...patch };
    setStyle(next);
    onChange({ style: next });
  };
  const [label, setLabel] = useState(relLabel(rel));
  const commit = () => label !== relLabel(rel) && onChange({ label });
  return (
    <div className="collab-space-canvas__selection" role="group" aria-label="Selected connector">
      <div onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}>
        <TextField id="connector-label" label="Label" maxlength={200} value={label} onChange={setLabel} />
      </div>
      <Select id="connector-line" label="Line" value={style.line ?? "curved"} options={options(CONNECTOR_LINES)} onChange={(line) => set({ line: line as ConnectorStyle["line"] })} />
      <Select id="connector-start" label="Start" value={style.start ?? "none"} options={options(CONNECTOR_CAPS)} onChange={(start) => set({ start: start as ConnectorStyle["start"] })} />
      <Select id="connector-end" label="End" value={style.end ?? "arrow"} options={options(CONNECTOR_CAPS)} onChange={(end) => set({ end: end as ConnectorStyle["end"] })} />
      <Select id="connector-width" label="Width" value={String(style.width ?? 2)} options={options(["1", "2", "4", "8"])} onChange={(width) => set({ width: Number(width) })} />
      <Swatches onPick={(color) => set({ color: color as ConnectorStyle["color"] })} />
      <Button size="sm" label={style.dashed ? "Solid" : "Dashed"} onClick={() => set({ dashed: !style.dashed })} />
      <Button size="sm" label="Reverse" onClick={onReverse} />
      <Button size="sm" variant="danger" label="Delete" onClick={onDelete} />
    </div>
  );
}
