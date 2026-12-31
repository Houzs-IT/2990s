// ----------------------------------------------------------------------------
// A sofa combo as Products › Combo Pricing keeps it: one row with a price for each seat height,
// at Price 2 and at the other levels it is sold at. Pure, so that the POS's page
// (components/products/SofaComboTab.tsx) and the AI Connector (owner 2026-12-25) read and
// change a combo in the same way. Matching and charging one is ../sofa-combo-pricing.ts.
// ----------------------------------------------------------------------------

import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, buildComboLabel, mirrorCode, mixedSizesOf, type SofaPriceTier } from '../index';
import { seatSizeText } from './sofa-mixed-sizes';
import type { ComboTierPricesWire } from './sofa-price-tiers';

export type HeightPrices = Record<string, number | null>;
export interface ComboRule {
  label: string | null; modules: string[][]; tier: SofaPriceTier | null;
  sellingPricesByHeight: HeightPrices; pwpPricesByHeight?: HeightPrices; tierPrices?: ComboTierPricesWire | null;
}

/** The level a combo's own prices are for; its other levels' are in tierPrices. */
export const ownTier = (rule: Pick<ComboRule, 'tier'> | undefined): SofaPriceTier => rule?.tier ?? ORDINARY_SOFA_TIER;

/** A combo's prices at one level; undefined = not priced there. */
export const pricesAt = (rule: Omit<ComboRule, 'label' | 'modules'> | undefined, tier: SofaPriceTier): { selling?: HeightPrices; pwp?: HeightPrices } => {
  if (tier === ownTier(rule)) return { selling: rule?.sellingPricesByHeight, pwp: rule?.pwpPricesByHeight };
  const at = rule?.tierPrices?.[tier];
  return { selling: at?.sellingPricesByHeight, pwp: at?.pwpPricesByHeight };
};

export const hasPrice = (prices: HeightPrices | undefined): boolean => Object.values(prices ?? {}).some((sen) => sen != null);

/** The levels a combo has a price at, a PWP one included. At any other it does not
 *  exist (owner 2026-12-27): its pieces are charged one by one. */
export const pricedTiers = (rule: Omit<ComboRule, 'label' | 'modules'>): SofaPriceTier[] => SOFA_PRICE_TIERS.filter((t) => {
  const { selling, pwp } = pricesAt(rule, t);
  return hasPrice(selling) || hasPrice(pwp);
});

/** Is this combo on a level's list? */
export const listedAt = (rule: Omit<ComboRule, 'label' | 'modules'>, tier: SofaPriceTier): boolean => pricedTiers(rule).includes(tier);

export const comboName = (rule: Pick<ComboRule, 'modules'> & { label?: string | null }): string => rule.label || buildComboLabel(rule.modules);

/** 24, 26, 43, then the ones in words: DEFAULT, Flat; a mix of sizes (36_32) after those. */
export const byHeight = (a: string, b: string): number =>
  Number(mixedSizesOf(a) !== null) - Number(mixedSizesOf(b) !== null) || (parseFloat(a) || Infinity) - (parseFloat(b) || Infinity) || a.localeCompare(b);

export const heightLabel = (h: string): string => (mixedSizesOf(h) ?? [h]).map(seatSizeText).join(' + ');

/** Which size each slot of a mixed price is for: 1B(LHF) 36" + L(RHF) 32". Null for one
 *  that is a single size throughout. */
export const mixedLabel = (modules: readonly string[][], key: string): string | null => {
  const sizes = mixedSizesOf(key);
  return sizes && sizes.length === modules.length
    ? modules.map((slot, i) => `${slot.join(' / ')} ${seatSizeText(sizes[i]!)}`).join(' + ') : null;
};

/** The combo once its price at one level is deleted. */
export function withoutTier<R extends Omit<ComboRule, 'label' | 'modules'>>(rule: R, tier: SofaPriceTier): R & { tierPrices: ComboTierPricesWire } {
  const { [tier]: _deleted, ...tierPrices } = rule.tierPrices ?? {};
  return { ...rule, tierPrices, ...(tier === ownTier(rule) ? { sellingPricesByHeight: {}, pwpPricesByHeight: {} } : {}) };
}

/** The same set for either way round: each slot takes its module's other hand too. */
export const eitherWayRound = (modules: string[][]): string[][] =>
  modules.map((slot) => [...new Set(slot.flatMap((code) => [code, mirrorCode(code)]))]);

/** A mix as it is saved. A combo's slots are stored sorted by their first module
 *  (canonicalizeComboModulesForStorage), and its sizes go with them. */
export const storedSizeKey = (modules: readonly string[][], key: string): string => {
  const sizes = mixedSizesOf(key);
  if (!sizes || sizes.length !== modules.length) return key;
  return modules.map((slot, i) => ({ first: [...slot].sort()[0] ?? '', i }))
    .sort((a, b) => a.first.localeCompare(b.first) || a.i - b.i)
    .map(({ i }) => sizes[i]!).join('_');
};

/** Is this height one the sofa sells? A mix is when each of its sizes is. */
export const sellsHeight = (sizes: readonly string[], height: string): boolean =>
  (mixedSizesOf(height) ?? [height]).every((size) => sizes.includes(size));
