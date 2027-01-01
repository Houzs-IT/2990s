import {
  ORDINARY_SOFA_TIER,
  cellDepth,
  combosAtTier,
  computeSofaPrice,
  findModule,
  normalizeComboAccessories,
  normalizeComboModules,
  pickComboMatch,
  sofaCompartmentsFromPriceBook,
  sofaModulePriceBookFromSkus,
  type Cell,
  type Depth,
  type SofaComboRow,
  type SofaPriceResult,
  type SofaPriceTier,
  type SofaProductPricing,
} from '../index';
import type { SofaModelData } from './catalogue';
import { isMixed, seatSizeText } from './sofa-mixed-sizes';
import { SOFA_TIER_NAME } from './sofa-price-tiers';

/* What the Custom build offers at one seat size, in the chosen fabric (owner
   2026-12-25, and 2026-12-27: a price nobody has set is not a price).
   A compartment on in Modular shows on the tablet only when it can be sold:
     1. it has a price of its own at that seat size and level, or
     2. it has none, but it is part of a combo that has one there. Then it is sold
        only in that set: it can be laid out, and added once the set is complete.
   Anything else on in Modular stays off the tablet: it used to go into the cart
   at RM 0.
   Every question is put to the pricing engine itself, never answered by a second
   set of rules, so what shows and what is charged cannot differ. */

/** What the engine prices a sofa of a Model with, at one seat size and in one fabric's level. */
export function sofaPricingAt(
  model: Pick<SofaModelData, 'sellingRows' | 'modelCode'>,
  combos: SofaComboRow[],
  depth: Depth,
  tier: SofaProductPricing['fabricTier'],
): SofaProductPricing {
  const book = sofaModulePriceBookFromSkus(model.sellingRows, model.modelCode, depth);
  return {
    compartments: sofaCompartmentsFromPriceBook(book),
    compartmentsAt: (size) => sofaCompartmentsFromPriceBook(book.at!(size)),
    bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, seatUpgradeFootrest: true,
    combos, fabricTier: tier, comboHeight: depth, baseModel: '',
  };
}

export interface SofaOffer {
  /** Compartment code → its own price in sen; null = none, sold only in a set. A
   *  code that is absent is not offered. */
  prices: ReadonlyMap<string, number | null>;
  /** The combos each of those is sold in. */
  sets: ReadonlyMap<string, readonly SofaComboRow[]>;
}

/** What one compartment sells at on its own, in sen (0 = no price). One priced on
 *  the other hand only is priced, as it is in the total. */
const ownSen = (code: string, depth: Depth, pricing: SofaProductPricing): number =>
  computeSofaPrice([{ id: code, moduleId: code, x: 0, y: 0, rot: 0 }], depth, {
    ...pricing, combos: [], bundles: [], accessories: [], reclinerUpgradeSen: 0,
  }).total;

/** Can this combo be completed and charged here? It must be in force with a price at
 *  this seat size and level, every slot must have a compartment that can go on the
 *  canvas (`placeable`), and every accessory it includes must be one that can be
 *  added. */
const canComplete = (
  combo: SofaComboRow,
  depth: Depth,
  pricing: SofaProductPricing,
  placeable: ReadonlySet<string>,
  hasAccessory: (modelId: string) => boolean,
): boolean => {
  const pieces = normalizeComboAccessories(combo.accessories);
  if (!pieces || pieces.some((p) => !hasAccessory(p.modelId))) return false;
  const modules = normalizeComboModules(combo.modules).map((slot) => slot.find((code) => placeable.has(code)) ?? '');
  if (modules.includes('')) return false;
  const cellIds = modules.map((_, i) => `cell-${i}`);
  const accessories = pieces.flatMap((p) => Array.from({ length: p.qty }, (_, i) => (
    { id: `${p.modelId}-${i}`, modelId: p.modelId, cellId: cellIds[0] ?? '', priceSen: 0 }
  )));
  const tier = pricing.fabricTier ?? null;
  const match = pickComboMatch({
    baseModel: pricing.baseModel ?? '', modules, cellIds, accessories, customerId: null, tier: tier ?? 'PRICE_1',
    height: pricing.comboHeight ?? String(depth),
  }, combosAtTier([combo], tier));
  return (match?.comboPriceCenti ?? 0) > 0;
};

/** `ticked`: the Model's compartments on in Modular, by canonical code. `depth` and
 *  `pricing`: what the total is priced with. `hasAccessory`: whether this build can
 *  carry an accessory Model (an exchange and an add to an order cannot). */
export function sofaOffer(
  ticked: readonly string[],
  depth: Depth,
  pricing: SofaProductPricing,
  hasAccessory: (modelId: string) => boolean = () => false,
): SofaOffer {
  const placeable = new Set(ticked.filter((code) => findModule(code)));
  const combos = (pricing.combos ?? []).filter((c) => canComplete(c, depth, pricing, placeable, hasAccessory));
  const prices = new Map<string, number | null>();
  const sets = new Map<string, readonly SofaComboRow[]>();
  for (const code of ticked) {
    const sen = ownSen(code, depth, pricing);
    if (sen > 0) { prices.set(code, sen); continue; }
    const partOf = combos.filter((c) => c.modules.some((slot) => slot.includes(code)));
    if (partOf.length === 0) continue;
    prices.set(code, null);
    sets.set(code, partOf);
  }
  return { prices, sets };
}

/** A module on the canvas that nothing charges for. `sets`: the sets it is sold in,
 *  the one nearest to complete first, each with what is still missing: nothing, when
 *  its pieces are all on the canvas but not joined up. No sets = it has no price here
 *  at all. */
export interface UnsoldModule { code: string; sets: { label: string; add: string[] }[]; /** In a sofa of several seat sizes: its own. */ size?: string }

/** One slot in short: both hands of a compartment read as the compartment. */
const slotLabel = (slot: readonly string[]): string => {
  const bare = new Set(slot.map((code) => code.replace(/\((LHF|RHF)\)/, '')));
  return slot.length === 2 && bare.size === 1 ? [...bare][0]! : slot.join(' / ');
};

/** The slots these modules leave empty, filled as far as they go. */
const emptySlots = (slots: readonly string[][], free: readonly string[]): string[][] => {
  const [slot, ...rest] = slots;
  if (!slot) return [];
  let best = [slot, ...emptySlots(rest, free)];
  for (const code of new Set(free)) {
    if (!slot.includes(code)) continue;
    const at = free.indexOf(code);
    const left = emptySlots(rest, [...free.slice(0, at), ...free.slice(at + 1)]);
    if (left.length < best.length) best = left;
  }
  return best;
};

/** The modules of a priced layout that nothing charges for, each code once.
 *  `offer`: what is offered here, to say which set would sell them. `pieces`: the
 *  Sofa Accessories on the layout. */
export function unsoldModules(
  price: Pick<SofaPriceResult, 'groups'>,
  cells: readonly Cell[],
  offer?: SofaOffer | null,
  pieces: readonly { id: string; modelId: string; cellId: string }[] = [],
  accessoryCode: (modelId: string) => string = (id) => id,
  depth: Depth = '',
): UnsoldModule[] {
  if (isMixed(cells, depth)) {
    const unpriced = new Set(price.groups.flatMap((g) => g.unpricedCellIds));
    return [...new Map(cells.filter((c) => unpriced.has(c.id ?? '')).map((c) => {
      const size = cellDepth(c, depth);
      return [`${c.moduleId}|${size}`, { code: c.moduleId, sets: [], size }];
    })).values()];
  }
  const codeOf = new Map(cells.map((c) => [c.id, c.moduleId]));
  const inSet = new Set(price.groups.flatMap((g) => [...(g.comboMatchedCellIds ?? []), ...(g.comboMatchedAccessoryIds ?? [])]));
  const free = price.groups.flatMap((g) => g.cellIds).filter((id) => !inSet.has(id)).map((id) => codeOf.get(id) ?? '');
  const attached = pieces.filter((p) => !inSet.has(p.id)).map((p) => p.modelId);
  const out = new Map<string, UnsoldModule>();
  for (const g of price.groups) {
    for (const id of g.unpricedCellIds) {
      const code = codeOf.get(id);
      if (!code || out.has(code)) continue;
      const others = [...free];
      others.splice(others.indexOf(code), 1);
      const sets = (offer?.sets.get(code) ?? []).map((combo) => {
        const slots = normalizeComboModules(combo.modules);
        const ways = slots.flatMap((slot, j) => (slot.includes(code) ? [emptySlots(slots.filter((_, k) => k !== j), others)] : []));
        const empty = ways.sort((a, b) => a.length - b.length)[0] ?? slots;
        const needs = normalizeComboAccessories(combo.accessories) ?? [];
        const said = needs.map((p) => `${accessoryCode(p.modelId)} × ${p.qty}`);
        const short = needs.flatMap((p) => {
          const more = p.qty - attached.filter((m) => m === p.modelId).length;
          return more > 0 ? [`${accessoryCode(p.modelId)} × ${more}`] : [];
        });
        return {
          label: slots.map(slotLabel).join(' + ') + (said.length > 0 ? ` with ${said.join(' · ')}` : ''),
          add: [...empty.map(slotLabel), ...short],
        };
      });
      out.set(code, { code, sets: sets.sort((a, b) => a.add.length - b.add.length) });
    }
  }
  return [...out.values()];
}

/** "36″", or nothing for a sofa sold in one size ("DEFAULT", "Flat"). */
export const seatInches = (depth: string): string | null => (/^\d/.test(depth) ? `${depth}″` : null);

/** " at 36″ in this fabric (Price 4 HTL)", as much of it as says something. */
export const whereSold = (depth: string, tier: SofaPriceTier | null | undefined): string => {
  const seat = seatInches(depth);
  return `${seat ? ` at ${seat}` : ''}${tier && tier !== ORDINARY_SOFA_TIER ? ` in this fabric (${SOFA_TIER_NAME[tier].replace(/[()]/g, '')})` : ''}`;
};

const list = (items: readonly string[], last: 'and' | 'or'): string => (items.length < 3
  ? items.join(` ${last} `)
  : `${items.slice(0, -1).join(', ')}, ${last} ${items[items.length - 1]}`);

const SETS_SHOWN = 3;

/** Why a sofa with unsold modules can't be added: `short` for the button, `full` to
 *  say what to do about it. Null when there are none. */
export function describeUnsold(
  unsold: readonly UnsoldModule[],
  depth: string,
  tier?: SofaPriceTier | null,
): { short: string; full: string } | null {
  if (unsold.length === 0) return null;
  if (unsold[0]!.size) {
    const names = unsold.map((m) => `${m.code} ${seatSizeText(m.size!)}`);
    return {
      short: names.length > 1 ? `${names.length} modules have no price` : `${names[0]} has no price`,
      full: `${list(names, 'and')} ${names.length === 1 ? 'has' : 'have'} no price${whereSold('', tier)}, and no combo in these sizes covers ${names.length === 1 ? 'it' : 'them'}.`,
    };
  }
  const never = unsold.filter((m) => m.sets.length === 0).map((m) => m.code);
  const said: string[] = [];
  if (never.length > 0) said.push(`${list(never, 'and')} ${never.length === 1 ? 'has' : 'have'} no price${whereSold(depth, tier)}.`);
  // Modules that need the same are said together.
  const alike = new Map<string, { codes: string[]; sets: UnsoldModule['sets'] }>();
  for (const { code, sets } of unsold) {
    if (sets.length === 0) continue;
    const key = sets.map((s) => [s.label, ...s.add].join('|')).sort().join('||');
    const with_ = alike.get(key);
    if (with_) with_.codes.push(code); else alike.set(key, { codes: [code], sets });
  }
  for (const { codes, sets } of alike.values()) {
    const here = sets.find((s) => s.add.length === 0);
    const ways = [...new Map(sets.map((s) => [s.label, `${list(s.add, 'and')} for ${s.label}`])).values()];
    const more = ways.length - SETS_SHOWN;
    said.push(`${list(codes, 'and')} ${codes.length === 1 ? 'is' : 'are'} only sold in a set. ${here
      ? `Put the pieces of ${here.label} together.`
      : `Add ${list(more > 0 ? [...ways.slice(0, SETS_SHOWN), `${more} more`] : ways, 'or')}.`}`);
  }
  const [first] = alike.values();
  const only = never.length === 0 && alike.size === 1 && first!.sets.length === 1 ? first!.sets[0]!.add : null;
  return {
    short: never.length > 1 ? `${never.length} modules have no price`
      : never.length === 1 ? `${never[0]} has no price`
        : only?.length ? `Add ${list(only, 'and')} to finish the set` : `${first!.codes[0]} is only sold in a set`,
    full: said.join(' '),
  };
}
