// ----------------------------------------------------------------------------
// A sofa's layout in words, for the AI Connector (owner 2026-12-25): its compartments, read
// from its left end to its right as one stands facing it, and where that puts each of them on
// the canvas. The canvas itself is turned by hand; here a corner turns the sofa by itself.
// ----------------------------------------------------------------------------

import { SOFA_MODULES, findModule, mirrorModules, moduleFootprint, normalizeCompartmentCode, type Cell, type Depth } from '@2990s/shared';
import { z } from 'zod';
import { same } from './kit';

export const newId = (): string => crypto.randomUUID().slice(0, 8);
export const labelOf = (modules: readonly (readonly string[])[]): string => modules.map((slot) => slot[0]).join(' + ');

/** "1A(LHF) + 2A(RHF)", however the person wrote it, or null when it is not a list of compartments. Each is spelled as in `among`, else as the POS spells it. */
export function modulesIn(text: string, among: readonly string[] = []): string[] | null {
  const spelled = [...among, ...SOFA_MODULES.map((m) => m.id)];
  const parts = text.split(/\s*(?:\+|,|\bthen\b|→)\s*/i).map((s) => s.trim()).filter(Boolean);
  const codes = parts.map((s) => {
    const code = normalizeCompartmentCode(s.replace(/\s+/g, '').replace(/[-_]?\(?(LHF|RHF)\)?$/i, '-$1'));
    return spelled.find((id) => same(id, code)) ?? code;
  });
  return codes.length && codes.every((c) => findModule(c)) ? codes : null;
}

const ENDS = ['left end', 'right end'] as const;
export type End = (typeof ENDS)[number];
export const turnedArg = z.enum(ENDS).optional().describe('Sofa made of lengths such as 7FT and 6FT: this end is turned to come forward, which makes an L. A corner piece (CNR) turns a sofa by itself');

/** The same sofa flipped left to right, with the end that comes forward. */
export const flip = (codes: readonly string[], turned?: End): [string[], End | undefined] =>
  [mirrorModules(codes.map((c) => [c])).map((slot) => slot[0]!), turned && (turned === 'left end' ? 'right end' : 'left end')];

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

/** Which of its compartments come forward without a corner piece, in words: the list of them does not say. */
export function forward(cells: ReadonlyArray<{ moduleId?: string; x?: number; rot?: number }>): string {
  if (cells.some((c) => findModule(c.moduleId ?? '')?.group === 'Corner')) return '';
  const along = cells.filter((c) => (c.rot ?? 0) % 180 === 0).map((c) => c.x ?? 0);
  if (!along.length) return '';
  return cells.filter((c) => (c.rot ?? 0) % 180 !== 0).map((c) => `the ${c.moduleId} comes forward at the ${(c.x ?? 0) <= Math.min(...along) ? ENDS[0] : ENDS[1]}`).join(', ');
}

/** The ways a set of compartments makes a sofa: in any order, and of those that may be one or another, either. A combo is kept as such a set. */
export function ways(slots: readonly (readonly string[])[], makes: (codes: string[]) => boolean, most = 6): string[][] {
  const found = new Map<string, string[]>();
  const next = (left: readonly (readonly string[])[], codes: string[]): void => {
    if (found.size >= most) return;
    if (!left.length) { const key = codes.join(); if (!found.has(key) && makes(codes)) found.set(key, codes); return; }
    left.forEach((slot, i) => slot.forEach((code) => next(left.filter((_, n) => n !== i), [...codes, code])));
  };
  if (slots.length <= 5) next(slots, []);
  return [...found.values()];
}
