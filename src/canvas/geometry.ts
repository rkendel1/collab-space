/** Pure canvas geometry: bounds, hit tests, connector routing, alignment. World coordinates throughout. */
import type { Side } from "../../shared/model";
import type { Box, Point, Rel } from "./types";

export const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const intersects = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const contains = (outer: Box, p: Point) => p.x >= outer.x && p.x <= outer.x + outer.w && p.y >= outer.y && p.y <= outer.y + outer.h;
export const boxFrom = (a: Point, b: Point): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

export function anchor(b: Box, side: Side): Point {
  if (side === "top") return { x: b.x + b.w / 2, y: b.y };
  if (side === "bottom") return { x: b.x + b.w / 2, y: b.y + b.h };
  if (side === "left") return { x: b.x, y: b.y + b.h / 2 };
  return { x: b.x + b.w, y: b.y + b.h / 2 };
}

const NORMAL: Record<Side, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** The sides that face each other, when a connector does not say. */
export function facingSides(a: Box, b: Box): { from: Side; to: Side } {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  if (Math.abs(dx) / (a.w + b.w) > Math.abs(dy) / (a.h + b.h)) return dx > 0 ? { from: "right", to: "left" } : { from: "left", to: "right" };
  return dy > 0 ? { from: "bottom", to: "top" } : { from: "top", to: "bottom" };
}

export function nearestSide(b: Box, p: Point): Side {
  const sides: Side[] = ["top", "right", "bottom", "left"];
  const dist = (s: Side) => Math.hypot(anchor(b, s).x - p.x, anchor(b, s).y - p.y);
  return sides.reduce((best, s) => (dist(s) < dist(best) ? s : best));
}

export interface Route {
  d: string;
  start: Point;
  end: Point;
  /** Direction of travel (radians) as the line leaves the start backwards, and as it arrives at the end. */
  startAngle: number;
  endAngle: number;
  middle: Point;
}

const angle = (from: Point, to: Point) => Math.atan2(to.y - from.y, to.x - from.x);
const poly = (pts: Point[]) => pts.map((p, i) => `${i ? "L" : "M"}${round(p.x)} ${round(p.y)}`).join(" ");
const round = (n: number) => Math.round(n * 100) / 100;

function polyMiddle(pts: Point[]): Point {
  const lengths = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
  let half = lengths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    if (half <= len && len > 0) return { x: pts[i]!.x + ((pts[i + 1]!.x - pts[i]!.x) * half) / len, y: pts[i]!.y + ((pts[i + 1]!.y - pts[i]!.y) * half) / len };
    half -= len;
  }
  return pts[0]!;
}

export function route(a: Box, b: Box, rel: Pick<Rel, "fromSide" | "toSide" | "style">): Route {
  const facing = facingSides(a, b);
  const fs = rel.fromSide ?? facing.from;
  const ts = rel.toSide ?? facing.to;
  const start = anchor(a, fs);
  const end = anchor(b, ts);
  const n1 = NORMAL[fs];
  const n2 = NORMAL[ts];
  const line = rel.style?.line ?? "curved";
  if (line === "straight") return { d: poly([start, end]), start, end, startAngle: angle(end, start), endAngle: angle(start, end), middle: polyMiddle([start, end]) };
  if (line === "curved") {
    const k = Math.max(30, Math.hypot(end.x - start.x, end.y - start.y) * 0.4);
    const c1 = { x: start.x + n1.x * k, y: start.y + n1.y * k };
    const c2 = { x: end.x + n2.x * k, y: end.y + n2.y * k };
    const at = (p0: number, p1: number, p2: number, p3: number) => (p0 + 3 * p1 + 3 * p2 + p3) / 8;
    return {
      d: `M${round(start.x)} ${round(start.y)} C${round(c1.x)} ${round(c1.y)} ${round(c2.x)} ${round(c2.y)} ${round(end.x)} ${round(end.y)}`,
      start,
      end,
      startAngle: angle(c1, start),
      endAngle: angle(c2, end),
      middle: { x: at(start.x, c1.x, c2.x, end.x), y: at(start.y, c1.y, c2.y, end.y) },
    };
  }
  // Elbow: leave each end along its normal, then turn at right angles.
  const gap = 24;
  const p1 = { x: start.x + n1.x * gap, y: start.y + n1.y * gap };
  const p2 = { x: end.x + n2.x * gap, y: end.y + n2.y * gap };
  const h1 = n1.x !== 0;
  const h2 = n2.x !== 0;
  let mid: Point[];
  if (h1 && h2) mid = [{ x: (p1.x + p2.x) / 2, y: p1.y }, { x: (p1.x + p2.x) / 2, y: p2.y }];
  else if (!h1 && !h2) mid = [{ x: p1.x, y: (p1.y + p2.y) / 2 }, { x: p2.x, y: (p1.y + p2.y) / 2 }];
  else mid = [h1 ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y }];
  const pts = [start, p1, ...mid, p2, end];
  return { d: poly(pts), start, end, startAngle: angle(p1, start), endAngle: angle(p2, end), middle: polyMiddle(pts) };
}

/** An end cap as a filled path whose tip is at `tip`, pointing along `a`. */
export function capPath(cap: "arrow" | "dot" | "diamond", tip: Point, a: number, width: number): string {
  const s = 6 + width * 2;
  const at = (back: number, side: number) => `${round(tip.x - Math.cos(a) * back + Math.sin(a) * side)} ${round(tip.y - Math.sin(a) * back - Math.cos(a) * side)}`;
  if (cap === "arrow") return `M${at(0, 0)} L${at(s, s * 0.55)} L${at(s, -s * 0.55)} Z`;
  if (cap === "diamond") return `M${at(0, 0)} L${at(s * 0.7, s * 0.45)} L${at(s * 1.4, 0)} L${at(s * 0.7, -s * 0.45)} Z`;
  const r = s * 0.4;
  return `M${at(0, 0)} A${r} ${r} 0 1 1 ${at(r * 2, 0)} A${r} ${r} 0 1 1 ${at(0, 0)} Z`;
}

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom" | "distribute-h" | "distribute-v";

/** New positions that align or space out the given boxes. Only boxes that move are returned. */
export function align<T extends Box & { rid: string }>(items: T[], how: Alignment): { rid: string; x: number; y: number }[] {
  if (items.length < 2) return [];
  const all = bounds(items);
  const next = new Map(items.map((o) => [o.rid, { rid: o.rid, x: o.x, y: o.y }]));
  if (how === "distribute-h" || how === "distribute-v") {
    const [pos, size] = how === "distribute-h" ? (["x", "w"] as const) : (["y", "h"] as const);
    const sorted = [...items].sort((a, b) => a[pos] - b[pos]);
    const free = all[size] - sorted.reduce((n, o) => n + o[size], 0);
    let at = all[pos];
    for (const o of sorted) {
      next.get(o.rid)![pos] = Math.round(at);
      at += o[size] + free / (sorted.length - 1);
    }
  } else
    for (const o of items) {
      const n = next.get(o.rid)!;
      if (how === "left") n.x = all.x;
      if (how === "center") n.x = Math.round(all.x + (all.w - o.w) / 2);
      if (how === "right") n.x = all.x + all.w - o.w;
      if (how === "top") n.y = all.y;
      if (how === "middle") n.y = Math.round(all.y + (all.h - o.h) / 2);
      if (how === "bottom") n.y = all.y + all.h - o.h;
    }
  return items.map((o) => next.get(o.rid)!).filter((n) => items.some((o) => o.rid === n.rid && (o.x !== n.x || o.y !== n.y)));
}
