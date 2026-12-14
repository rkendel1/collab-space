/** The canvas as a picture: a self-contained SVG (no external resources), or that SVG rendered to PNG. */
import type { ShapeKind } from "../../shared/model";
import { bounds, capPath, route } from "./geometry";
import { relLabel } from "./Connectors";
import { isOpenShape, shapePath, tableRows } from "./shapes";
import { isReply, type Obj, type Rel } from "./types";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The concrete value of a theme token right now (an exported file has no stylesheet). */
function paint(probe: HTMLElement, token: string): string {
  probe.style.color = `var(${token})`;
  return getComputedStyle(probe).color;
}

function wrap(measure: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const source of text.split("\n")) {
    let line = "";
    for (const word of source.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

export function toSvg(objects: Obj[], rels: Rel[]): { svg: string; width: number; height: number } {
  const items = objects.filter((o) => !isReply(o) && o.type !== "comment").sort((a, b) => Number(b.type === "frame") - Number(a.type === "frame") || a.z - b.z);
  const box = items.length ? bounds(items) : { x: 0, y: 0, w: 400, h: 300 };
  const pad = 40;
  const width = Math.ceil(box.w + pad * 2);
  const height = Math.ceil(box.h + pad * 2);
  const probe = document.body.appendChild(document.createElement("span"));
  const measure = document.createElement("canvas").getContext("2d")!;
  // The font the canvas itself is set in (the page body does not carry it).
  const font = getComputedStyle(document.querySelector(".collab-space-viewport") ?? document.body).fontFamily;
  const c = {
    text: paint(probe, "--stack-color-text-default"),
    muted: paint(probe, "--stack-color-text-muted"),
    surface: paint(probe, "--stack-color-bg-surface"),
    canvas: paint(probe, "--stack-color-bg-canvas"),
    border: paint(probe, "--stack-color-border-default"),
  };
  const fill = (name?: string, fallback = c.surface) => (name ? paint(probe, `--collab-space-note-${name}`) : fallback);
  const ink = (name?: string, fallback = c.text) => (name ? paint(probe, `--collab-space-ink-${name}`) : fallback);
  const lines = (text: string, x: number, y: number, w: number, size: number, color: string, anchor: "start" | "middle" | "end" = "start", weight = 400) => {
    measure.font = `${weight} ${size}px ${font}`;
    const tx = anchor === "start" ? x : anchor === "middle" ? x + w / 2 : x + w;
    return wrap(measure, text, w)
      .map((l, i) => `<text x="${tx}" y="${y + size + i * size * 1.35}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(l)}</text>`)
      .join("");
  };
  const sizes: Record<string, number> = { s: 12, m: 15, l: 22, xl: 34 };
  const anchors = { left: "start", center: "middle", right: "end" } as const;
  const rect = (o: Obj, color: string, stroke = c.border) => `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="10" fill="${color}" stroke="${stroke}"/>`;
  const draw = (o: Obj): string => {
    const k = o.content;
    switch (o.type) {
      case "note":
        return rect(o, fill(k.color ?? "yellow"), "none") + lines(k.text ?? "", o.x + 14, o.y + 12, o.w - 28, 15, c.text);
      case "card":
        return rect(o, fill(k.color)) + lines(k.title ?? "", o.x + 16, o.y + 12, o.w - 32, 16, c.text, "start", 600) + lines(k.body ?? "", o.x + 16, o.y + 40, o.w - 32, 13, c.muted);
      case "shape": {
        const size = sizes[k.size ?? "m"]!;
        const align = anchors[(k.align ?? "center") as keyof typeof anchors];
        measure.font = `400 ${size}px ${font}`;
        const top = o.y + Math.max(4, (o.h - wrap(measure, k.text ?? "", o.w - 24).length * size * 1.35) / 2);
        return `<path transform="translate(${o.x} ${o.y})" d="${shapePath(k.shape as ShapeKind, o.w, o.h)}" fill="${isOpenShape(k.shape) ? "none" : fill(k.color)}" stroke="${ink(k.stroke)}" stroke-width="2"${k.dashed ? ' stroke-dasharray="8 6"' : ""}/>` + lines(k.text ?? "", o.x + 12, top, o.w - 24, size, c.text, align);
      }
      case "text":
        return lines(k.text ?? "", o.x + 4, o.y + 2, o.w - 8, sizes[k.size ?? "m"]!, ink(k.color), anchors[(k.align ?? "left") as keyof typeof anchors]);
      case "frame":
        return `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="8" fill="${fill(k.color, "none")}" fill-opacity="0.35" stroke="${c.border}" stroke-width="2"/>` + lines(k.title ?? "", o.x + 12, o.y + 6, o.w - 24, 15, c.muted, "start", 600);
      case "table": {
        const rows = tableRows(k.text ?? "");
        const cols = Math.max(...rows.map((r) => r.length));
        const cw = o.w / cols;
        const rh = o.h / rows.length;
        return rect(o, fill(k.color)) + rows.flatMap((row, i) => Array.from({ length: cols }, (_, j) => `<rect x="${o.x + j * cw}" y="${o.y + i * rh}" width="${cw}" height="${rh}" fill="none" stroke="${c.border}"/>` + lines(row[j] ?? "", o.x + j * cw + 8, o.y + i * rh + 4, cw - 16, 13, c.text, "start", i === 0 ? 600 : 400))).join("");
      }
      case "draw": {
        const pts = (k.points as [number, number][]).map(([x, y]) => ({ x: o.x + x * o.w, y: o.y + y * o.h }));
        const color = ink(k.color);
        const end = pts[pts.length - 1]!;
        const before = pts[pts.length - 2]!;
        const head = k.head === "arrow" ? `<path d="${capPath("arrow", end, Math.atan2(end.y - before.y, end.x - before.x), k.width)}" fill="${color}"/>` : "";
        return `<path d="${pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="${k.width}" stroke-linecap="round" stroke-linejoin="round"${k.highlight ? ' opacity="0.4"' : ""}/>${head}`;
      }
      case "stamp":
        return `<text x="${o.x + o.w / 2}" y="${o.y + o.h / 2}" font-size="${Math.min(o.w, o.h) * 0.8}" text-anchor="middle" dominant-baseline="central">${esc(k.emoji)}</text>`;
      // Remote content is not fetched into an export: it is named.
      default:
        return rect(o, c.surface) + lines(String(k.title || k.alt || k.url || k.src || k.appId || "application"), o.x + 12, o.y + 10, o.w - 24, 14, c.muted);
    }
  };
  const boxes = new Map(items.map((o) => [o.rid, o]));
  const links = rels.map((r) => {
    const a = boxes.get(r.from);
    const b = boxes.get(r.to);
    if (!a || !b) return "";
    const p = route(a, b, r);
    const w = r.style?.width ?? 2;
    const color = ink(r.style?.color, c.muted);
    const caps = ([[r.style?.start ?? "none", p.start, p.startAngle], [r.style?.end ?? "arrow", p.end, p.endAngle]] as const).map(([cap, at, angle]) => (cap === "none" ? "" : `<path d="${capPath(cap, at, angle, w)}" fill="${color}"/>`)).join("");
    const label = relLabel(r) ? `<text x="${p.middle.x}" y="${p.middle.y}" font-size="13" fill="${c.text}" stroke="${c.canvas}" stroke-width="4" paint-order="stroke" text-anchor="middle" dominant-baseline="middle">${esc(relLabel(r))}</text>` : "";
    return `<path d="${p.d}" fill="none" stroke="${color}" stroke-width="${w}"${r.style?.dashed ? ' stroke-dasharray="8 6"' : ""}/>${caps}${label}`;
  });
  const body = items.map((o) => (o.content.rotation ? `<g transform="rotate(${o.content.rotation} ${o.x + o.w / 2} ${o.y + o.h / 2})">${draw(o)}</g>` : draw(o))).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box.x - pad} ${box.y - pad} ${width} ${height}" font-family="${esc(font)}"><rect x="${box.x - pad}" y="${box.y - pad}" width="${width}" height="${height}" fill="${c.canvas}"/>${body}${links.join("")}</svg>`;
  probe.remove();
  return { svg, width, height };
}

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function download(kind: "svg" | "png", name: string, objects: Obj[], rels: Rel[]) {
  const { svg, width, height } = toSvg(objects, rels);
  const file = name.replace(/[^\w.-]+/g, "-") || "canvas";
  if (kind === "svg") return save(new Blob([svg], { type: "image/svg+xml" }), `${file}.svg`);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  // Browsers refuse very large canvases: scale down to fit.
  const scale = Math.min(2, 8000 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const g = canvas.getContext("2d")!;
  g.scale(scale, scale);
  g.drawImage(image, 0, 0);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture is too large to render as PNG. Export SVG instead.");
  save(blob, `${file}.png`);
}
