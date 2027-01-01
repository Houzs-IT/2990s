// ----------------------------------------------------------------------------
// A sofa's layout in words, for the AI Connector (owner 2026-12-25): its compartments, read
// from its left end to its right as one stands facing it. Where that puts each of them on the
// canvas is a rule of the tablet's too: packages/shared/src/pos/sofa-standing.ts.
// ----------------------------------------------------------------------------

import { SOFA_MODULES, findModule, mirrorModules, normalizeCompartmentCode } from '@2990s/shared';
import { ENDS, type End } from '@2990s/shared/pos/sofa-standing';
import { z } from 'zod';
import { same } from './kit';

export { TURNS, newId, standing, type End } from '@2990s/shared/pos/sofa-standing';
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

export const turnedArg = z.enum(ENDS).optional().describe('Sofa made of lengths such as 7FT and 6FT: this end is turned to come forward, which makes an L. A corner piece (CNR) turns a sofa by itself');

/** The same sofa flipped left to right, with the end that comes forward. */
export const flip = (codes: readonly string[], turned?: End): [string[], End | undefined] =>
  [mirrorModules(codes.map((c) => [c])).map((slot) => slot[0]!), turned && (turned === 'left end' ? 'right end' : 'left end')];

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
