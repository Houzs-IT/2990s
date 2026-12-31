// Modular › "Mix seat sizes" (owner 2026-12-31).
//
// A sofa is one seat size throughout, the tab at the top of its page. Switched on for a
// sofa Model, each compartment can have a size of its own: 8213 as 1B 36" + L 32", with
// the big cushion (BC08) on the 36" seat and the small one (BC07) on the 32".
//
// Stored on the sofa Model: allowed_options.mixed_seat_sizes = true, and
// allowed_options.sofa_accessory_sizes = { <accessory Model id>: ['36'] }, the seat sizes a
// ticked accessory is for (absent = every one). Houzs keeps both keys as sent.
//
// A module of another size than its sofa's carries it as `Cell.depth`. What that means for
// the price is sofa-build.ts's: each module at its own size's price, and a combo at the
// price typed for exactly those sizes (mixedSizeKey).

import {
  cellDepth, normalizeCompartmentCode, orderSofaCellsLeftToRight, sofaModulePricesAtTier,
  type Cell, type Depth, type SofaModulePriceBook, type SofaPriceTier,
} from '../index';

type Options = { mixed_seat_sizes?: unknown; sofa_accessory_sizes?: unknown } | null | undefined;

/** Whether the compartments of a sofa Model can be of different seat sizes. */
export const readMixedSizes = (allowedOptions: unknown): boolean => (allowedOptions as Options)?.mixed_seat_sizes === true;

/** The draft with the setting on or off. Only `true` is stored. */
export function writeMixedSizes<T extends object>(options: T, on: boolean): T & { mixed_seat_sizes?: boolean } {
  const { mixed_seat_sizes: _was, ...rest } = options as T & { mixed_seat_sizes?: boolean };
  return { ...rest, ...(on ? { mixed_seat_sizes: true } : {}) } as T & { mixed_seat_sizes?: boolean };
}

/** The seat sizes each accessory of a sofa Model is for. One not listed is for every size. */
export function readAccessorySizes(allowedOptions: unknown): Record<string, string[]> {
  const raw = (allowedOptions as Options)?.sofa_accessory_sizes;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([id, sizes]) => {
    const list = Array.isArray(sizes) ? sizes.filter((s): s is string => typeof s === 'string' && s !== '') : [];
    return list.length > 0 ? [[id, list]] : [];
  }));
}

/** The draft with one accessory's seat sizes changed: none = every one. */
export function writeAccessorySizes<T extends object>(options: T, modelId: string, sizes: readonly string[]): T & { sofa_accessory_sizes?: Record<string, string[]> } {
  const { [modelId]: _was, ...others } = readAccessorySizes(options);
  const next = sizes.length > 0 ? { ...others, [modelId]: [...sizes] } : others;
  const { sofa_accessory_sizes: _old, ...rest } = options as T & { sofa_accessory_sizes?: unknown };
  return { ...rest, ...(Object.keys(next).length > 0 ? { sofa_accessory_sizes: next } : {}) } as T & { sofa_accessory_sizes?: Record<string, string[]> };
}

/** 36", or a size that is no number as it is. */
export const seatSizeText = (size: string): string => (/^\d/.test(size) ? `${size}"` : size);

export const isMixed = (cells: readonly Pick<Cell, 'depth'>[], depth: Depth): boolean =>
  new Set(cells.map((c) => cellDepth(c, depth))).size > 1;

/** The compartments left to right; with their sizes when these differ: 1B(LHF) 36", L(RHF) 32". */
export const sofaCodes = (cells: readonly Cell[], depth: Depth): string[] => {
  const mixed = isMixed(cells, depth);
  return orderSofaCellsLeftToRight([...cells], depth).filter((c) => c.moduleId)
    .map((c) => (mixed ? `${c.moduleId} ${seatSizeText(cellDepth(c, depth))}` : c.moduleId));
};

/** A sofa's seat size in words: 32", or 36" + 32" for one built in several. */
export const sofaSeatText = (cells: readonly Cell[] | null | undefined, depth: Depth): string =>
  (cells && isMixed(cells, depth)
    ? orderSofaCellsLeftToRight([...cells], depth).map((c) => seatSizeText(cellDepth(c, depth))).join(' + ')
    : seatSizeText(cells?.[0] ? cellDepth(cells[0], depth) : depth));

/** One sofa's modules and seat size as the cart keeps them: modules that are all of one
 *  size are an ordinary sofa of that size. */
export const settleSizes = (cells: readonly Cell[], depth: Depth): { cells: Cell[]; depth: Depth } => {
  const base = isMixed(cells, depth) || !cells[0] ? depth : cellDepth(cells[0], depth);
  return { depth: base, cells: cells.map(({ depth: own, ...c }) => (own && own !== base ? { ...c, depth: own } : c)) };
};

/** As an order sends them. In a mixed sofa every module says its size, and the sofa's own
 *  one reads 36" + 32": no price is kept under that, so a server that does not know mixed
 *  sizes refuses the order and never books it in one size. */
export const sizesOnOrder = (cells: readonly Cell[], depth: Depth): { cells: Cell[]; depth: string } => (isMixed(cells, depth)
  ? { cells: cells.map((c) => ({ ...c, depth: cellDepth(c, depth) })), depth: sofaSeatText(cells, depth) }
  : settleSizes(cells, depth));

/** Each compartment's own price at its own size, for how Houzs shares a sofa's price among
 *  its rows. One code in two sizes reads as the lower. */
export const modulePricesOf = (book: SofaModulePriceBook, cells: unknown, depth: Depth, tier: SofaPriceTier): Record<string, number> => {
  if (!Array.isArray(cells) || !isMixed(cells as Cell[], depth)) return sofaModulePricesAtTier(book, tier);
  const out: Record<string, number> = {};
  for (const c of cells as Cell[]) {
    const code = normalizeCompartmentCode(String(c.moduleId ?? ''));
    const size = cellDepth(c, depth);
    const sen = sofaModulePricesAtTier(size === depth || !book.at ? book : book.at(size), tier)[code] ?? 0;
    out[code] = Math.min(out[code] ?? sen, sen);
  }
  return out;
};

/** Does this accessory go on seats of this size? `sizes`: readAccessorySizes. */
export const goesOnSize = (sizes: Record<string, string[]>, modelId: string, size: string): boolean => !sizes[modelId] || sizes[modelId].includes(size);

/** The draft with one seat size of an accessory flipped. The last one stays: a piece that
 *  is for no size is unticked on the sofa instead. `all`: the seat sizes the sofa sells. */
export function toggleAccessorySize<T extends object>(options: T, modelId: string, size: string, all: readonly string[]): T {
  const now = readAccessorySizes(options);
  const next = all.filter((s) => goesOnSize(now, modelId, s) !== (s === size));
  if (next.length === 0) return options;
  return writeAccessorySizes(options, modelId, next.length === all.length ? [] : next);
}
