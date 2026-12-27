// What a change of a sofa combo sends, and what it does to what fabrics sell at: for Combo
// Pricing on the tablet (components/products/SofaComboTab.tsx) and on phones.
//
// A save never rewrites a combo. It adds a version with the day it starts, and the newest one
// that has started is the one that sells. The server's list holds only that one: prices that
// wait for a later day are in the combo's history.
import { ORDINARY_SOFA_TIER, type SofaPriceTier } from '@2990s/shared';
import { ownTier, pricedTiers, pricesAt, sellsInstead, withoutTier, type HeightPrices } from '@2990s/shared/pos/sofa-combo-rule';
import { SOFA_TIER_NAME } from '../sofa-price-tiers';
import type { ProductModelRow } from './product-models-queries';
import type { SofaComboRule } from './sofa-combos-queries';
import { sofaComboCharges, type SkuPriceRow } from './sofa-tier-charges';

type Dated = Pick<SofaComboRule, 'effectiveFrom' | 'createdAt' | 'deletedAt'>;

/** The version that sells on a day (YYYY-MM-DD). undefined = the combo was deleted. */
export const versionOn = <V extends Dated>(versions: readonly V[], day: string): V | undefined => versions
  .filter((v) => !v.deletedAt && v.effectiveFrom <= day)
  .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt))[0];

/** The version that takes over next after that day, if one waits. */
export const versionAfter = <V extends Dated>(versions: readonly V[], day: string): V | undefined => {
  const next = versions.flatMap((v) => (!v.deletedAt && v.effectiveFrom > day ? [v.effectiveFrom] : [])).sort()[0];
  return next === undefined ? undefined : versionOn(versions, next);
};

export type ComboPrices = Pick<SofaComboRule, 'sellingPricesByHeight' | 'pwpPricesByHeight' | 'tierPrices'>;

/** The combo's prices with one tier's changed at some seat heights. null = blank; what is left out stays. */
export function withPrices(rule: SofaComboRule, tier: SofaPriceTier, heights: readonly string[], change: { selling?: number | null; pwp?: number | null }): ComboPrices {
  const put = (prices: HeightPrices | undefined, sen: number | null | undefined): HeightPrices =>
    ({ ...prices, ...(sen === undefined ? {} : Object.fromEntries(heights.map((h) => [h, sen]))) });
  const at = pricesAt(rule, tier);
  const next = { sellingPricesByHeight: put(at.selling, change.selling), pwpPricesByHeight: put(at.pwp, change.pwp) };
  return tier === ownTier(rule)
    ? { ...next, tierPrices: rule.tierPrices ?? {} }
    : { sellingPricesByHeight: rule.sellingPricesByHeight, pwpPricesByHeight: rule.pwpPricesByHeight ?? {}, tierPrices: { ...rule.tierPrices, [tier]: next } };
}

/** The body of a save: these prices, and everything else of the combo as it was. The cost
 *  goes back unchanged (Houzs asks for it), and so do the label and the notes. */
export const comboSave = (rule: SofaComboRule, prices: ComboPrices, effectiveFrom: string = rule.effectiveFrom) => ({
  id: rule.id,
  pricesByHeight: rule.pricesByHeight ?? {},
  sellingPricesByHeight: prices.sellingPricesByHeight,
  pwpPricesByHeight: prices.pwpPricesByHeight ?? {},
  tierPrices: prices.tierPrices ?? {},
  label: rule.label,
  effectiveFrom,
  notes: rule.notes || null,
});

/** Deleting a combo's price at one tier: the tiers that stay, the combo without it, and what
 *  someone should know first. */
export function deletingAt(rule: SofaComboRule, tier: SofaPriceTier, skus: readonly SkuPriceRow[]) {
  const others = pricedTiers(rule).filter((t) => t !== tier);
  const without = withoutTier(rule, tier);
  // The tier its fabrics sell at then, asked of the pricing engine: modules with a
  // price of their own at this tier don't join a cheaper tier's combo.
  const next = sellsInstead(without, tier, sofaComboCharges(skus, [without]));
  const words = others.length === 0
    ? `${SOFA_TIER_NAME[tier]} is the only price this combo has, so the combo goes with it. Its modules then sell at their own prices.`
    : `Its ${others.map((t) => SOFA_TIER_NAME[t]).join(', ')} ${others.length === 1 ? 'stays' : 'stay'}. ${next
      ? `${SOFA_TIER_NAME[tier]} fabrics then sell at its ${SOFA_TIER_NAME[next]}.`
      : `${SOFA_TIER_NAME[tier]} fabrics then pay for each piece on its own${tier === ORDINARY_SOFA_TIER ? ', and so does a sofa with no fabric chosen yet' : ''}.`}`;
  return { others, without, words };
}

export type AccessoryText = (pieces: SofaComboRule['accessories'], by?: 'code' | 'name') => string;

/** Writes a combo's pieces as "BC06 × 2 · SB01 × 1", or by name. A piece goes by
 *  its SKU, or by its Model once the SKU is switched off. */
export function accessoryTextOf(
  models: readonly Pick<ProductModelRow, 'id' | 'model_code' | 'name'>[],
  skus: readonly { model_id: string | null; code: string; name: string }[],
): AccessoryText {
  const known = new Map<string, { code: string; name: string }>();
  for (const m of models) known.set(m.id, { code: m.model_code, name: m.name });
  for (const s of skus) if (s.model_id) known.set(s.model_id, s);
  return (pieces, by = 'code') => (pieces ?? [])
    .map((p) => `${known.get(p.modelId)?.[by] ?? 'accessory'} × ${p.qty}`)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .join(' · ');
}
