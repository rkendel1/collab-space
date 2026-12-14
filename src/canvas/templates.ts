/** Starting boards. Each builds ordinary items and connectors around (0, 0): everything stays editable. */
import type { LinkSpec, Spec } from "./types";

export type Template = { name: string; build: () => { items: Spec[]; links?: LinkSpec[] } };

const frame = (title: string, x: number, y: number, w: number, h: number): Spec => ({ type: "frame", x, y, w, h, content: { title } });
const note = (text: string, color: string, x: number, y: number): Spec => ({ type: "note", x, y, w: 200, h: 140, content: { text, color } });
const box = (key: string, text: string, x: number, y: number, shape = "rounded", color = "blue", w = 180, h = 80): Spec => ({ key, type: "shape", x, y, w, h, content: { shape, text, color, align: "center" } });
const link = (from: string, to: string, extra: Partial<LinkSpec> = {}): LinkSpec => ({ from, to, style: { line: "elbow", end: "arrow" }, ...extra });

function columns(names: [string, string][], width = 260, height = 560) {
  return { items: names.flatMap(([title, color], i) => [frame(title, i * (width + 24), 0, width, height), note("", color, i * (width + 24) + 30, 48)]) };
}

export const TEMPLATES: Template[] = [
  { name: "Kanban", build: () => columns([["To do", "yellow"], ["Doing", "blue"], ["Done", "green"]]) },
  { name: "Retrospective", build: () => columns([["Went well", "green"], ["To improve", "pink"], ["Actions", "blue"]]) },
  {
    name: "SWOT",
    build: () => ({
      items: ([["Strengths", "green", 0, 0], ["Weaknesses", "pink", 1, 0], ["Opportunities", "blue", 0, 1], ["Threats", "orange", 1, 1]] as const).flatMap(([title, color, cx, cy]) => [frame(title, cx * 484, cy * 364, 460, 340), note("", color, cx * 484 + 30, cy * 364 + 48)]),
    }),
  },
  {
    name: "Flowchart",
    build: () => ({
      items: [box("s", "Start", 0, 0, "terminator", "green"), box("a", "Step", 0, 140, "rectangle"), box("q", "Decision?", 0, 280, "diamond", "yellow", 180, 120), box("y", "Yes path", 0, 470, "rectangle"), box("n", "No path", 280, 300, "rectangle", "pink")],
      links: [link("s", "a"), link("a", "q"), link("q", "y", { label: "yes" }), link("q", "n", { label: "no", fromSide: "right", toSide: "left" })],
    }),
  },
  {
    name: "Mind map",
    build: () => ({
      items: [box("c", "Central idea", 0, 0, "ellipse", "purple", 220, 110), box("a", "Branch", -320, -120), box("b", "Branch", 360, -120), box("d", "Branch", -320, 150), box("e", "Branch", 360, 150)],
      links: ["a", "b", "d", "e"].map((to) => ({ from: "c", to, style: { line: "curved" as const, end: "none" as const } })),
    }),
  },
  {
    name: "Business model canvas",
    build: () => ({
      items: ([["Key partners", 0, 0, 1, 2], ["Key activities", 1, 0, 1, 1], ["Key resources", 1, 1, 1, 1], ["Value propositions", 2, 0, 1, 2], ["Customer relationships", 3, 0, 1, 1], ["Channels", 3, 1, 1, 1], ["Customer segments", 4, 0, 1, 2], ["Cost structure", 0, 2, 2.5, 1], ["Revenue streams", 2.5, 2, 2.5, 1]] as const).map(([title, cx, cy, cw, ch]) => frame(title, cx * 280, cy * 260, cw * 280, ch * 260)),
    }),
  },
  {
    name: "Timeline",
    build: () => ({
      items: [0, 1, 2, 3].map((i) => box(`m${i}`, `Milestone ${i + 1}`, i * 260, 0, "chevron", "blue", 220, 90)),
      links: [],
    }),
  },
  {
    name: "Org chart",
    build: () => ({
      items: [box("top", "Lead", 260, 0), box("a", "Team A", 0, 180), box("b", "Team B", 260, 180), box("c", "Team C", 520, 180)],
      links: ["a", "b", "c"].map((to) => link("top", to, { fromSide: "bottom", toSide: "top", style: { line: "elbow", end: "none" } })),
    }),
  },
];
