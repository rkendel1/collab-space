/**
 * Three-way merge of text, line by line (the diff3 rule git uses): a region changed on one side only takes
 * that side; a region changed identically on both takes it once; a region changed differently on both is a
 * conflict, and nothing is merged automatically. Pure and deterministic.
 *
 * Only plain text fields are merged (a note's text, a card's title and body: see mergeContent). Other
 * structured content is never merged automatically (ADR 009).
 */
export type TextMerge = { clean: true; text: string } | { clean: false; conflicts: number };

const MAX_CELLS = 4_000_000; // LCS table bound: beyond this, no automatic merge

function lcsPairs(a: string[], b: string[]): Map<number, number> | null {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) return null;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const pairs = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) pairs.set(i++, j++);
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);

export function merge3(base: string, mine: string, theirs: string): TextMerge {
  if (mine === theirs) return { clean: true, text: mine };
  if (mine === base) return { clean: true, text: theirs };
  if (theirs === base) return { clean: true, text: mine };
  const o = base.split("\n");
  const a = mine.split("\n");
  const b = theirs.split("\n");
  const ma = lcsPairs(o, a);
  const mb = lcsPairs(o, b);
  if (!ma || !mb) return { clean: false, conflicts: 1 };
  const out: string[] = [];
  let conflicts = 0;
  let io = 0;
  let ia = 0;
  let ib = 0;
  for (;;) {
    let i = io;
    while (i < o.length && !(ma.has(i) && mb.has(i))) i++;
    const ja = i < o.length ? ma.get(i)! : a.length;
    const jb = i < o.length ? mb.get(i)! : b.length;
    const O = o.slice(io, i);
    const A = a.slice(ia, ja);
    const B = b.slice(ib, jb);
    if (same(A, O)) out.push(...B);
    else if (same(B, O) || same(A, B)) out.push(...A);
    else conflicts++;
    if (i >= o.length) break;
    out.push(o[i]!);
    io = i + 1;
    ia = ja + 1;
    ib = jb + 1;
  }
  return conflicts ? { clean: false, conflicts } : { clean: true, text: out.join("\n") };
}

/** The text fields of each type that may be merged. Everything else in content must agree or be unchanged. */
export const MERGEABLE_TEXT: Record<string, readonly string[]> = { note: ["text"], card: ["title", "body"], shape: ["text"], text: ["text"], table: ["text"], frame: ["title"], comment: ["text"] };

/**
 * Merges content field by field: a field changed on one side only takes that side; a text field changed on
 * both is merged with merge3. Anything else changed on both sides (a colour, a URL), or any type without
 * mergeable text, is not merged: the caller decides.
 */
export function mergeContent(type: string, base: Record<string, unknown>, mine: Record<string, unknown>, theirs: Record<string, unknown>): { clean: true; content: Record<string, unknown> } | { clean: false; fields: string[] } {
  const text = MERGEABLE_TEXT[type];
  if (!text) return { clean: false, fields: ["content"] };
  const keys = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
  const content: Record<string, unknown> = {};
  const conflicted: string[] = [];
  for (const k of keys) {
    const [o, a, b] = [base[k], mine[k], theirs[k]];
    const eq = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
    if (eq(a, b) || eq(a, o)) content[k] = b;
    else if (eq(b, o)) content[k] = a;
    else if (text.includes(k) && typeof o === "string" && typeof a === "string" && typeof b === "string") {
      const m = merge3(o, a, b);
      if (m.clean) content[k] = m.text;
      else conflicted.push(k);
    } else conflicted.push(k);
  }
  return conflicted.length ? { clean: false, fields: conflicted } : { clean: true, content };
}
