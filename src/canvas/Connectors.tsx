/** Relationships drawn between items. Clicking a line selects it. */
import { capPath, route } from "./geometry";
import type { Box, Rel } from "./types";

export const relLabel = (r: Rel) => r.label ?? (r.kind === "connects" ? "" : r.kind);

export function Connectors({ rels, boxes, selected, preview }: { rels: Rel[]; boxes: Map<string, Box>; selected: string | null; preview: { d: string } | null }) {
  return (
    <svg className="collab-space-connectors" width="1" height="1">
      {rels.map((r) => {
        const a = boxes.get(r.from);
        const b = boxes.get(r.to);
        if (!a || !b) return null;
        const path = route(a, b, r);
        const width = r.style?.width ?? 2;
        const color = r.style?.color ? `var(--collab-space-ink-${r.style.color})` : "var(--stack-color-text-muted)";
        const start = r.style?.start ?? "none";
        const end = r.style?.end ?? "arrow";
        const label = relLabel(r);
        return (
          <g key={r.rid} data-rel={r.rid} data-testid="connector" className={selected === r.rid ? "collab-space-connector selected" : "collab-space-connector"}>
            <path className="collab-space-connector__halo" d={path.d} strokeWidth={width + 8} />
            <path d={path.d} fill="none" stroke={color} strokeWidth={width} strokeDasharray={r.style?.dashed ? "8 6" : undefined} />
            {start !== "none" && <path d={capPath(start, path.start, path.startAngle, width)} fill={color} />}
            {end !== "none" && <path d={capPath(end, path.end, path.endAngle, width)} fill={color} />}
            <path className="collab-space-hit" d={path.d} fill="none" strokeWidth={Math.max(16, width)} />
            {label && (
              <text className="collab-space-connector__label" x={path.middle.x} y={path.middle.y} textAnchor="middle" dominantBaseline="middle">
                {label}
              </text>
            )}
          </g>
        );
      })}
      {preview && <path d={preview.d} fill="none" stroke="var(--stack-focus-ring-color)" strokeWidth="2" strokeDasharray="6 4" />}
    </svg>
  );
}
