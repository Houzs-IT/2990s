import {
  SOFA_PRICE_TIERS,
  combosAtTier,
  computeSofaPrice,
  findModule,
  normalizeComboAccessories,
  normalizeComboModules,
  pickComboMatch,
  sofaTierWalk,
  type Cell,
  type Depth,
  type SofaComboRow,
  type SofaGroupPrice,
  type SofaPriceTier,
  type SofaProductPricing,
} from '@2990s/shared';

/* What the Custom build offers at one seat size (owner 2026-12-25).
   A compartment on in Modular shows on the tablet only when the system can charge
   for it:
     1. it has a selling price at that seat size, or
     2. it has none, but it is part of a combo that has one there. It reads TBC.
   Both in the chosen fabric: at its own Price 1-4, else the nearest cheaper one,
   and where Price 1 is blank, Price 2.
   Anything else on in Modular stays off the tablet: it used to go into the cart
   at RM 0.
   Every question is put to the pricing engine itself, never answered by a second
   set of rules, so what shows and what is charged cannot differ. */

export interface SofaOffer {
  /** Compartment code → its price in sen; null = TBC, priced only in a combo. A
   *  code that is absent is not offered. */
  prices: ReadonlyMap<string, number | null>;
  /** The combos each TBC compartment is priced in. */
  sets: ReadonlyMap<string, readonly SofaComboRow[]>;
}

/** What one compartment sells at on its own, in sen (0 = no price), and the tier
 *  that price came from. One priced on the other hand only is priced, as it is in
 *  the total. */
const ownPrice = (code: string, depth: Depth, pricing: SofaProductPricing): { sen: number; tier: SofaPriceTier } => {
  const { total, priceTier } = computeSofaPrice([{ id: code, moduleId: code, x: 0, y: 0, rot: 0 }], depth, {
    ...pricing, combos: [], bundles: [], accessories: [], reclinerUpgradeSen: 0,
  });
  return { sen: total, tier: priceTier };
};

/** Can this combo be completed and charged here? It must be in force with a price
 *  at this seat size, every slot must have a compartment that can go on the
 *  canvas, and every accessory it includes must be one that can be added.
 *  `placeable`: those compartments, with the tier each one's own price is at. As in
 *  the total (groupPrice), the fabric's tier is tried first, then each cheaper one,
 *  and a compartment with a dearer price of its own can't join a cheaper combo. */
const canComplete = (
  combo: SofaComboRow,
  depth: Depth,
  pricing: SofaProductPricing,
  placeable: ReadonlyMap<string, SofaPriceTier>,
  hasAccessory: (modelId: string) => boolean,
): boolean => {
  const slots = normalizeComboModules(combo.modules);
  const pieces = normalizeComboAccessories(combo.accessories);
  if (!pieces || pieces.some((p) => !hasAccessory(p.modelId))) return false;
  const cellIds = slots.map((_, i) => `cell-${i}`);
  const accessories = pieces.flatMap((p) => Array.from({ length: p.qty }, (_, i) => (
    { id: `${p.modelId}-${i}`, modelId: p.modelId, cellId: cellIds[0] ?? '', priceSen: 0 }
  )));
  return sofaTierWalk(pricing.fabricTier ?? 'PRICE_2').some((tier) => {
    const joins = (code: string) => {
      const own = placeable.get(code);
      return own != null && SOFA_PRICE_TIERS.indexOf(own) <= SOFA_PRICE_TIERS.indexOf(tier);
    };
    const modules = slots.map((slot) => slot.find(joins) ?? '');
    if (modules.includes('')) return false;
    const match = pickComboMatch({
      baseModel: pricing.baseModel ?? '', modules, cellIds, accessories, customerId: null, tier,
      height: pricing.comboHeight ?? String(depth),
    }, combosAtTier([combo], tier));
    return (match?.comboPriceCenti ?? 0) > 0;
  });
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
  const own = new Map(ticked.map((code) => [code, ownPrice(code, depth, pricing)]));
  const placeable = new Map([...own].filter(([code]) => findModule(code)).map(([code, price]) => [code, price.tier]));
  const combos = (pricing.combos ?? []).filter((c) => canComplete(c, depth, pricing, placeable, hasAccessory));
  const prices = new Map<string, number | null>();
  const sets = new Map<string, readonly SofaComboRow[]>();
  for (const [code, { sen }] of own) {
    if (sen > 0) { prices.set(code, sen); continue; }
    const partOf = combos.filter((c) => c.modules.some((slot) => slot.includes(code)));
    if (partOf.length === 0) continue;
    prices.set(code, null);
    sets.set(code, partOf);
  }
  return { prices, sets };
}

/** The modules on a canvas that nothing charges for, each code once: no price of
 *  their own at this seat size and not covered by a combo the build completes.
 *  Sold like that they would go out at RM 0. */
export function unchargedModules(
  groups: readonly SofaGroupPrice[],
  cells: readonly Cell[],
  depth: Depth,
  pricing: SofaProductPricing,
): string[] {
  const codeOf = new Map(cells.map((c) => [c.id, c.moduleId]));
  const out = new Set<string>();
  for (const g of groups) {
    if (g.basis === 'bundle') continue; // one price for the whole shape
    const covered = new Set(g.comboMatchedCellIds ?? []);
    for (const id of g.cellIds) {
      const code = codeOf.get(id);
      if (code && !covered.has(id) && ownPrice(code, depth, pricing).sen <= 0) out.add(code);
    }
  }
  return [...out];
}

/** "36″", or nothing for a sofa sold in one size ("DEFAULT", "Flat"). */
export const seatInches = (depth: string): string | null => (/^\d/.test(depth) ? `${depth}″` : null);

/** One slot in short: both hands of a compartment read as the compartment. */
const slotLabel = (slot: readonly string[]): string => {
  const bare = new Set(slot.map((code) => code.replace(/\((LHF|RHF)\)/, '')));
  return slot.length === 2 && bare.size === 1 ? [...bare][0]! : slot.join(' / ');
};

const orList = (items: readonly string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`;

const SETS_SHOWN = 3;

/** Why a sofa with uncharged modules can't be added: `short` for the button,
 *  `full` to say what to do about it. Null when there are none. */
export function describeUncharged(
  codes: readonly string[],
  depth: string,
  offer?: SofaOffer | null,
  accessoryCode: (modelId: string) => string = (id) => id,
): { short: string; full: string } | null {
  if (codes.length === 0) return null;
  const inSets = codes.filter((code) => offer?.sets.has(code));
  const never = codes.filter((code) => !offer?.sets.has(code));
  const said: string[] = [];
  if (never.length > 0) {
    const seat = seatInches(depth);
    said.push(`No price${seat ? ` at ${seat}` : ''}: ${never.join(', ')}.`);
  }
  if (inSets.length > 0) {
    const labels = [...new Set(inSets.flatMap((code) => offer!.sets.get(code)!).map((c) => {
      const pieces = (normalizeComboAccessories(c.accessories) ?? []).map((p) => `${accessoryCode(p.modelId)} × ${p.qty}`);
      return normalizeComboModules(c.modules).map(slotLabel).join(' + ') + (pieces.length > 0 ? ` with ${pieces.join(' · ')}` : '');
    }))];
    const more = labels.length - SETS_SHOWN;
    const list = orList(more > 0 ? [...labels.slice(0, SETS_SHOWN), `${more} more`] : labels);
    said.push(`${inSets.join(', ')} ${inSets.length === 1 ? 'is' : 'are'} priced only in a set: ${list}.`);
  }
  return {
    short: codes.length === 1 ? `${codes[0]} has no price` : `${codes.length} modules have no price`,
    full: said.join(' '),
  };
}
