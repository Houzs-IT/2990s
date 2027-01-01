// Where the compartments of a sofa stand, read from its left end to its right as one stands facing it.
// The canvas itself is turned by hand; here a corner turns the sofa by itself. The AI Connector lays a
// sofa out by this (apps/api/src/lib/ai/layout.ts), and so does "Start from this layout" (./start-from-home.ts).

import { findModule, moduleFootprint, type Cell, type Depth } from '../index';

export const newId = (): string => crypto.randomUUID().slice(0, 8);
export const ENDS = ['left end', 'right end'] as const;
export type End = (typeof ENDS)[number];

export const TURNS = 'A sofa turns at two corners at most. An end can be turned only where there is no corner piece.';
/** Where each compartment stands. At a corner the shorter side of the sofa comes forward; with two corners both sides do.
 *  `turned`: that end comes forward without one. Null: it turns more than that (TURNS). */
export function standing(codes: readonly string[], depth: Depth, turned?: End): Cell[] | null {
  const size = (i: number, rot: 0 | 90 | 270) => moduleFootprint(findModule(codes[i]!)!, rot, depth);
  const all = codes.map((_, i) => i);
  const length = (list: number[]): number => list.reduce((n, i) => n + size(i, 0).w, 0);
  const corners = all.filter((i) => findModule(codes[i]!)?.group === 'Corner');
  if (corners.length > 2 || (turned && (corners.length || codes.length < 2))) return null;
  let [left, top, right]: [number[], number[], number[]] = [[], all, []];
  let [atLeft, atRight]: Array<number | undefined> = [];
  if (corners.length) {
    const [a, b] = [corners[0]!, corners.at(-1)!];
    const [before, after] = [all.slice(0, a), all.slice(b + 1)];
    if (a !== b) { [left, atLeft, top, atRight, right] = [before, a, all.slice(a + 1, b), b, after]; }
    else if (length(before) < length(after)) { [left, atLeft, top] = [before, a, after]; }
    else { [top, atRight, right] = [before, a, after]; }
  } else if (turned === 'left end') { [left, top] = [all.slice(0, 1), all.slice(1)]; }
  else if (turned) { [top, right] = [all.slice(0, -1), all.slice(-1)]; }

  const cells: Cell[] = [];
  const put = (i: number, x: number, y: number, rot: 0 | 90 | 270): void => { cells[i] = { id: newId(), moduleId: codes[i]!, x, y, rot }; };
  let x = 0;
  if (atLeft !== undefined) { put(atLeft, 0, 0, 0); x = size(atLeft, 0).w; }
  let y = left.length ? size(atLeft ?? top[0]!, 0).h : 0;
  for (const i of [...left].reverse()) { put(i, 0, y, 270); y += size(i, 270).h; }
  for (const i of top) { put(i, x, 0, 0); x += size(i, 0).w; }
  if (atRight !== undefined) { put(atRight, x, 0, 90); x += size(atRight, 90).w; }
  y = right.length ? (atRight === undefined ? size(top.at(-1)!, 0) : size(atRight, 90)).h : 0;
  for (const i of right) { const s = size(i, 90); put(i, x - s.w, y, 90); y += s.h; }
  return cells;
}
