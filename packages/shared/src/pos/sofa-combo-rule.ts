// ----------------------------------------------------------------------------
// A sofa combo as Products › Combo Pricing keeps it: one row with a price for each seat height,
// at Price 2 and at the other fabric tiers that have one of their own. Pure, so that the POS's
// page (components/products/SofaComboTab.tsx) and the AI Connector (owner 2026-12-25) read and
// change a combo in the same way. Matching and charging one is ../sofa-combo-pricing.ts.
// ----------------------------------------------------------------------------

import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, buildComboLabel, mirrorCode, sofaTierWalk, type SofaPriceTier } from '../index';
import type { ComboTierPricesWire } from './sofa-price-tiers';

export type HeightPrices = Record<string, number | null>;
export interface ComboRule {
  label: string | null; modules: string[][]; tier: SofaPriceTier | null;
  sellingPricesByHeight: HeightPrices; pwpPricesByHeight?: HeightPrices; tierPrices?: ComboTierPricesWire | null;
}

/** The tier a combo's own prices are for; its other tiers' are in tierPrices. */
export const ownTier = (rule: Pick<ComboRule, 'tier'> | undefined): SofaPriceTier => rule?.tier ?? ORDINARY_SOFA_TIER;

/** A combo's prices at one fabric tier; undefined = not priced there. */
export const pricesAt = (rule: Omit<ComboRule, 'label' | 'modules'> | undefined, tier: SofaPriceTier): { selling?: HeightPrices; pwp?: HeightPrices } => {
  if (tier === ownTier(rule)) return { selling: rule?.sellingPricesByHeight, pwp: rule?.pwpPricesByHeight };
  const at = rule?.tierPrices?.[tier];
  return { selling: at?.sellingPricesByHeight, pwp: at?.pwpPricesByHeight };
};

export const hasPrice = (prices: HeightPrices | undefined): boolean => Object.values(prices ?? {}).some((sen) => sen != null);

/** The tiers a combo has a price of its own at, a PWP one included. */
export const pricedTiers = (rule: Omit<ComboRule, 'label' | 'modules'>): SofaPriceTier[] => SOFA_PRICE_TIERS.filter((t) => {
  const { selling, pwp } = pricesAt(rule, t);
  return hasPrice(selling) || hasPrice(pwp);
});

/** The tiers a fabric of one tier may be sold at, nearest first: a cheaper one
 *  where its own is blank, and Price 2 where Price 1 is. */
export const sellsFrom = (tier: SofaPriceTier): SofaPriceTier[] =>
  (tier === 'PRICE_1' ? ['PRICE_1', ORDINARY_SOFA_TIER] : sofaTierWalk(tier));

/** Is this combo on a tier's list? It is where it sells there, at its own price or
 *  another tier's. One priced for leather only is not sold in an ordinary fabric. */
export const listedAt = (rule: Omit<ComboRule, 'label' | 'modules'>, tier: SofaPriceTier): boolean =>
  sellsFrom(tier).some((t) => hasPrice(pricesAt(rule, t).selling)) || pricedTiers(rule).includes(tier);

export const comboName = (rule: Pick<ComboRule, 'modules'> & { label?: string | null }): string => rule.label || buildComboLabel(rule.modules);

/** 24, 26, 43, then the ones in words: DEFAULT, Flat. */
export const byHeight = (a: string, b: string): number =>
  (parseFloat(a) || Infinity) - (parseFloat(b) || Infinity) || a.localeCompare(b);

export const heightLabel = (h: string): string => (/^\d/.test(h) ? `${h}"` : h);

/** The combo once its price at one tier is deleted. */
export function withoutTier<R extends Omit<ComboRule, 'label' | 'modules'>>(rule: R, tier: SofaPriceTier): R & { tierPrices: ComboTierPricesWire } {
  const { [tier]: _deleted, ...tierPrices } = rule.tierPrices ?? {};
  return { ...rule, tierPrices, ...(tier === ownTier(rule) ? { sellingPricesByHeight: {}, pwpPricesByHeight: {} } : {}) };
}
/** The tier whose price fabrics of `tier` sell at when the combo has none of its own there.
 *  undefined = each piece is charged by itself. `charged`: sofa-tier-charges.ts. */
export const sellsInstead = <R extends Omit<ComboRule, 'label' | 'modules'>>(
  rule: R, tier: SofaPriceTier, charged: (rule: R, height: string, tier: SofaPriceTier) => number | null,
): SofaPriceTier | undefined => sellsFrom(tier).slice(1).find((t) => Object.entries(pricesAt(rule, t).selling ?? {})
  .some(([h, sen]) => sen != null && charged(rule, h, tier) === sen));

/** The same set for either way round: each slot takes its module's other hand too. */
export const eitherWayRound = (modules: string[][]): string[][] =>
  modules.map((slot) => [...new Set(slot.flatMap((code) => [code, mirrorCode(code)]))]);
