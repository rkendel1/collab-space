/** The outline of each shape as SVG path data inside a w×h box. Used on screen and in exports. */
import type { ShapeKind } from "../../shared/model";

const r = (n: number) => Math.round(n * 100) / 100;

export function shapePath(kind: ShapeKind, w: number, h: number): string {
  const i = 2; // inset, so the stroke is not clipped
  const [l, t, R, B] = [i, i, w - i, h - i];
  const W = R - l;
  const H = B - t;
  const cx = l + W / 2;
  const cy = t + H / 2;
  const P = (pts: [number, number][]) => `${pts.map(([x, y], n) => `${n ? "L" : "M"}${r(x)} ${r(y)}`).join(" ")} Z`;
  const u = (pts: [number, number][]) => P(pts.map(([x, y]) => [l + x * W, t + y * H]));
  const round = (rad: number) => {
    const k = Math.min(rad, W / 2, H / 2);
    return `M${r(l + k)} ${t} H${r(R - k)} A${r(k)} ${r(k)} 0 0 1 ${R} ${r(t + k)} V${r(B - k)} A${r(k)} ${r(k)} 0 0 1 ${r(R - k)} ${B} H${r(l + k)} A${r(k)} ${r(k)} 0 0 1 ${l} ${r(B - k)} V${r(t + k)} A${r(k)} ${r(k)} 0 0 1 ${r(l + k)} ${t} Z`;
  };
  const star = () => {
    const pts: [number, number][] = [];
    for (let n = 0; n < 10; n++) {
      const a = -Math.PI / 2 + (n * Math.PI) / 5;
      const k = n % 2 ? 0.45 : 1;
      pts.push([cx + Math.cos(a) * k * (W / 2), cy + Math.sin(a) * k * (H / 2)]);
    }
    return P(pts);
  };
  switch (kind) {
    case "rectangle":
      return u([[0, 0], [1, 0], [1, 1], [0, 1]]);
    case "rounded":
      return round(14);
    case "terminator":
      return round(H / 2);
    case "ellipse":
      return `M${r(l)} ${r(cy)} A${r(W / 2)} ${r(H / 2)} 0 1 1 ${r(R)} ${r(cy)} A${r(W / 2)} ${r(H / 2)} 0 1 1 ${r(l)} ${r(cy)} Z`;
    case "triangle":
      return u([[0.5, 0], [1, 1], [0, 1]]);
    case "right-triangle":
      return u([[0, 0], [1, 1], [0, 1]]);
    case "diamond":
      return u([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
    case "parallelogram":
      return u([[0.2, 0], [1, 0], [0.8, 1], [0, 1]]);
    case "trapezoid":
      return u([[0.2, 0], [0.8, 0], [1, 1], [0, 1]]);
    case "pentagon":
      return u([[0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]]);
    case "hexagon":
      return u([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]);
    case "octagon":
      return u([[0.29, 0], [0.71, 0], [1, 0.29], [1, 0.71], [0.71, 1], [0.29, 1], [0, 0.71], [0, 0.29]]);
    case "star":
      return star();
    case "cross":
      return u([[0.35, 0], [0.65, 0], [0.65, 0.35], [1, 0.35], [1, 0.65], [0.65, 0.65], [0.65, 1], [0.35, 1], [0.35, 0.65], [0, 0.65], [0, 0.35], [0.35, 0.35]]);
    case "arrow-right":
      return u([[0, 0.25], [0.6, 0.25], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.75], [0, 0.75]]);
    case "arrow-left":
      return u([[1, 0.25], [0.4, 0.25], [0.4, 0], [0, 0.5], [0.4, 1], [0.4, 0.75], [1, 0.75]]);
    case "arrow-double":
      return u([[0, 0.5], [0.25, 0], [0.25, 0.25], [0.75, 0.25], [0.75, 0], [1, 0.5], [0.75, 1], [0.75, 0.75], [0.25, 0.75], [0.25, 1]]);
    case "chevron":
      return u([[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1], [0.25, 0.5]]);
    case "callout":
      return u([[0, 0], [1, 0], [1, 0.75], [0.45, 0.75], [0.2, 1], [0.25, 0.75], [0, 0.75]]);
    case "cloud": {
      const c = (x: number, y: number) => `${r(l + x * W)} ${r(t + y * H)}`;
      return `M${c(0.22, 0.82)} C${c(-0.04, 0.82)} ${c(-0.04, 0.42)} ${c(0.18, 0.4)} C${c(0.14, 0.08)} ${c(0.48, -0.02)} ${c(0.6, 0.2)} C${c(0.82, 0.04)} ${c(1.02, 0.28)} ${c(0.86, 0.46)} C${c(1.06, 0.6)} ${c(0.94, 0.92)} ${c(0.72, 0.82)} C${c(0.6, 1.02)} ${c(0.34, 1.02)} ${c(0.22, 0.82)} Z`;
    }
    case "cylinder": {
      const e = Math.min(H * 0.15, 30);
      return `M${l} ${r(t + e)} A${r(W / 2)} ${r(e)} 0 0 1 ${R} ${r(t + e)} V${r(B - e)} A${r(W / 2)} ${r(e)} 0 0 1 ${l} ${r(B - e)} Z M${l} ${r(t + e)} A${r(W / 2)} ${r(e)} 0 0 0 ${R} ${r(t + e)}`;
    }
    case "document":
      return `M${l} ${t} H${R} V${r(B - H * 0.12)} C${r(l + W * 0.7)} ${r(B - H * 0.3)} ${r(l + W * 0.35)} ${r(B + H * 0.1)} ${l} ${r(B - H * 0.12)} Z`;
    case "predefined-process":
      return `${u([[0, 0], [1, 0], [1, 1], [0, 1]])} M${r(l + W * 0.12)} ${t} V${B} M${r(R - W * 0.12)} ${t} V${B}`;
    case "manual-input":
      return u([[0, 0.25], [1, 0], [1, 1], [0, 1]]);
    case "delay":
      return `M${l} ${t} H${r(l + W / 2)} A${r(W / 2)} ${r(H / 2)} 0 0 1 ${r(l + W / 2)} ${B} H${l} Z`;
    case "brace-left":
      return `M${R} ${t} C${r(cx)} ${t} ${r(R - W * 0.3)} ${r(cy - H * 0.05)} ${l} ${r(cy)} C${r(R - W * 0.3)} ${r(cy + H * 0.05)} ${r(cx)} ${B} ${R} ${B}`;
    case "brace-right":
      return `M${l} ${t} C${r(cx)} ${t} ${r(l + W * 0.3)} ${r(cy - H * 0.05)} ${R} ${r(cy)} C${r(l + W * 0.3)} ${r(cy + H * 0.05)} ${r(cx)} ${B} ${l} ${B}`;
  }
}

/** Braces are open curves: they are stroked, never filled. */
export const isOpenShape = (kind: ShapeKind) => kind === "brace-left" || kind === "brace-right";

export const tableRows = (text: string) => text.split("\n").map((line) => line.split("|").map((c) => c.trim()));
