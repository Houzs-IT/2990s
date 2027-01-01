// "Start from this layout" (owner 2027-01-01): the sofa in a customer's home, laid out on the canvas of
// Choose layout in the same seat size and fabric, where it is still sold. Whether it is, the tablet's own
// pricing engine says, at today's prices. Nothing is put in the place of what is not sold, except that the
// fabric may be left open: the layout is often what someone likes, and a fabric can be chosen again.

import {
  ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, cellsBbox, computeSofaPrice, findModule, moduleFootprint, normalizeCompartmentCode, type Cell, type Depth, type SofaComboRow, type SofaPriceTier,
} from '../index';
import type { FabricColourRow, FabricLibraryRow, SofaModelData } from './catalogue';
import { cellsFromComboModules } from './sofa-combo-cells';
import { seatInches, sofaPricingAt } from './sofa-offer';
import { sofaTierOfFabric } from './sofa-price-tiers';
import { newId, standing } from './sofa-standing';
import { colourName, colourWord } from './story-homes';
import type { HomeFacts } from './story-model';

/** What a home says that a sofa can be started from. */
export type HomeSofa = Pick<HomeFacts, 'parts' | 'seatSize' | 'fabricCode' | 'colour'>;
/** Its compartments have to be known, and one seat size for all of them. */
export type KnownSofa = HomeSofa & { parts: string[]; seatSize: string };
export const canStart = (f: HomeSofa | undefined): f is KnownSofa => !!f?.parts?.length && !!f.seatSize && !f.seatSize.includes('/');

/** "2A + L" */
export const layoutName = (parts: readonly string[]): string => parts.map((p) => p.replace(/\((LHF|RHF)\)/, '')).join(' + ');
/** "2A + L, 30″, CG-002 Sand" */
export const homeSofaText = (f: HomeSofa): string => [layoutName(f.parts ?? []), seatInches(f.seatSize ?? ''), colourName(f)].filter(Boolean).join(', ');

/** It goes to Choose layout in the address, so a page that is loaded again still has it. */
export const startQuery = (f: HomeSofa): string => new URLSearchParams({
  from: (f.parts ?? []).join(' + '), seat: f.seatSize ?? '', ...(f.fabricCode ? { fabric: f.fabricCode } : {}), ...(f.colour ? { colour: f.colour } : {}),
}).toString();
export function readStartQuery(q: URLSearchParams): KnownSofa | null {
  const f: HomeSofa = { parts: q.get('from')?.split(' + ').filter(Boolean), seatSize: q.get('seat') ?? undefined, fabricCode: q.get('fabric') ?? undefined, colour: q.get('colour') ?? undefined };
  return canStart(f) ? f : null;
}

/** A sofa Model as it is sold today: what Choose layout works with. */
export interface SofaToday { name: string; model: SofaModelData; combos: SofaComboRow[]; fabrics: readonly FabricLibraryRow[]; colours: readonly FabricColourRow[] }
export type Start =
  /** `colour` null: the fabric is left open, and `note` says why when the home had one. `todo`: what is
   *  left to do on the canvas to have the home's sofa, or ''. */
  | { ok: true; depth: Depth; cells: Cell[]; colour: FabricColourRow | null; note: string; todo: string }
  | { ok: false; why: string };

const list = (xs: string[]): string => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const plain = (s: string): string => s.replace(/["″”\s]/g, '').toUpperCase();

/** In centimetres: far enough from the sofa for a stool to be a piece of its own. */
const APART = 20;
/** On the canvas as the home has it. A stool stands in front of the sofa, where one beside an arm would collide with it. */
function laidOut(parts: string[], depth: Depth): Cell[] {
  const sofa = parts.filter((p) => p !== 'STOOL' && p !== 'HEADREST');
  const cells = standing(sofa, depth) ?? cellsFromComboModules(sofa.map((p) => [p]), depth);
  const box = cells.length ? cellsBbox(cells, depth) : null;
  let x = box?.x ?? 0;
  for (const moduleId of parts.filter((p) => p === 'STOOL')) {
    cells.push({ id: newId(), moduleId, x, y: box ? box.y + box.h + APART : 0, rot: 0 });
    x += moduleFootprint(findModule(moduleId)!, 0, depth).w + APART;
  }
  return cells;
}
/** What cannot be read off the order: which seat a headrest was on, and whether one of two lengths (7FT + 6FT) was turned to make an L. */
const leftToDo = (parts: string[]): string => [
  parts.includes('HEADREST') && 'Put its headrest on.',
  parts.filter((p) => findModule(p)?.bare).length > 1 && 'It stands in a row here: turn one end if it is an L in the photo.',
].filter(Boolean).join(' ');

/** The home's fabric among those sold today: by its code, as long as that is still the colour it came with. A
 *  series can be numbered anew (BROWNIE-06 was Forest, and is Caramel), and then its name says which one it is.
 *  Where no colour of the series has that name, nobody knows, and the fabric is left open. */
function colourToday(f: HomeSofa, colours: readonly FabricColourRow[], sold: (c: FabricColourRow) => boolean): FabricColourRow | null {
  // Where only its name was sent, the name begins with the code.
  const code = plain(f.fabricCode || (f.colour ?? '').trim().split(/\s/)[0]!);
  const word = plain(colourWord(f.colour ?? ''));
  const words = (c: FabricColourRow): string[] => [c.label, c.cardName ?? ''].map((n) => plain(colourWord(n))).filter(Boolean);
  const coded = colours.filter((c) => plain(c.colourId) === code);
  return coded.find((c) => sold(c) && (!word || !words(c).length || words(c).includes(word)))
    ?? colours.find((c) => sold(c) && !!word && words(c).includes(word) && coded.some((x) => x.fabricId === c.fabricId)) ?? null;
}

export function startFrom(f: KnownSofa, { name, model, combos, fabrics, colours }: SofaToday): Start {
  const no = (why: string, other: 'layout' | 'size'): Start => ({ ok: false, why: `${why} Use Choose layout to pick another ${other}.` });
  const parts = f.parts.map(normalizeCompartmentCode);
  const on = new Set(model.compartments.map((c) => c.normalizedCode));
  const off = [...new Set(parts)].filter((p) => !on.has(p) || !findModule(p));
  if (off.length) return no(`${list(off)} ${off.length > 1 ? 'are' : 'is'} not sold for ${name} now.`, 'layout');
  const seat = seatInches(f.seatSize) ?? 'This size';
  const sizes = model.sizes.length ? model.sizes : ['24'];
  // A sofa made in one size has no inches, and is "Flat" on one list and "DEFAULT" on another.
  const depth = sizes.find((s) => plain(s) === plain(f.seatSize)) ?? (seatInches(f.seatSize) ? undefined : sizes.find((s) => !seatInches(s)));
  if (!depth) return no(`${seat} is not sold for ${name} now.`, 'size');
  const cells = laidOut(parts, depth);
  const todo = leftToDo(parts);

  // A set that comes with cushions can be made on the canvas, where those are added.
  const pieces = new Set(model.accessories.map((a) => a.modelId));
  const sets = combos.filter((c) => (c.accessories ?? []).every((a) => pieces.has(a.modelId))).map((c) => ({ ...c, accessories: [] }));
  /** The compartments nothing charges for in a fabric of that level. */
  const unpriced = (tier: SofaPriceTier): string[] => {
    const ids = new Set(computeSofaPrice(cells, depth, sofaPricingAt(model, sets, depth, tier)).groups.flatMap((g) => g.unpricedCellIds));
    return [...new Set(cells.filter((c) => ids.has(c.id ?? '')).map((c) => c.moduleId))];
  };
  const colour = colourToday(f, colours, (c) => c.active && model.fabricIds.includes(c.colourId) && fabrics.some((x) => x.id === c.fabricId && x.active));
  if (colour && !unpriced(sofaTierOfFabric(colour, fabrics, colours)).length) return { ok: true, depth, cells, colour, note: '', todo };
  if (SOFA_PRICE_TIERS.some((tier) => !unpriced(tier).length)) {
    const fabric = colourName(f);
    // Without a code nobody can say that it is not sold.
    return { ok: true, depth, cells, colour: null, todo, note: colour ? `${name} has no price in ${fabric} at this size.` : f.fabricCode ? `${fabric} is not sold for ${name} now.` : '' };
  }
  const none = unpriced(ORDINARY_SOFA_TIER);
  return no(none.length === new Set(cells.map((c) => c.moduleId)).size ? `${seat} has no price for ${name}.` : `${list(none)} ${none.length > 1 ? 'have' : 'has'} no price for ${name} at this size.`, 'size');
}
