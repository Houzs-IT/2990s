// SKU Master's "To check" on a phone (screens 23 and 24): products a price is missing on, or
// where one looks wrong. Worked out from the lists the page has loaded.
import { ORDINARY_SOFA_TIER } from '@2990s/shared';
import { pricesAt, type ComboRule } from '@2990s/shared/pos/sofa-combo-rule';
import { comboPartsSen, type ComboPieces } from './combo-parts';
import type { Product } from './products-list';
import { seatSizesOf } from './seat-sizes';
import { sellingForHeightTier } from './seat-height-selling';
import { modelShownInPos, sofasDecide, sofasOffering } from './show-in-pos';
import { sofaModuleCharges } from './sofa-tier-charges';

/** A combo this much dearer than its pieces is worth a look, in sen. */
const DEARER_SEN = 5_000;

export interface ProductPrice {
  /** The lowest and highest selling price, in sen, at Price 2 for a sofa. null = none. */
  range: [low: number, high: number] | null;
  /** Combos and no price on any module. */
  combosOnly: boolean;
  /** On the tablets and phones that sell. */
  onPos: boolean;
  /** Why it is under "To check". */
  reasons: string[];
}

type Combo = ComboPieces & Omit<ComboRule, 'modules'> & { modules: string[][] };

export function productPrices(products: readonly Product[], combos: readonly Combo[]): Map<string, ProductPrice> {
  const models = products.flatMap((p) => (p.model ? [p.model] : []));
  const sofaRows = products.filter((p) => p.category === 'SOFA').flatMap((p) => p.skus);
  const charges = sofaModuleCharges(sofaRows);
  const accessorySen = new Map(products.flatMap((p) => (p.category === 'FABRIC_ACCESSORY' && p.model ? [[p.model.id, p.skus.find((s) => s.sell_price_sen)?.sell_price_sen]] : [])) as [string, number | null | undefined][]);
  const partsSen = comboPartsSen(sofaRows, (id) => accessorySen.get(id));

  return new Map(products.map((product): [string, ProductPrice] => {
    const { model, skus, category } = product;
    const sofa = category === 'SOFA';
    const own = sofa ? combos.filter((c) => skus.some((s) => s.base_model === c.baseModel) || c.baseModel === model?.model_code) : [];
    const sizes = sofa ? seatSizesOf(product).filter((s) => s.sold).map((s) => s.size) : [];
    const prices = (sofa
      // Only a blank one needs the pricing engine: it may sell at another tier, or its other hand's.
      ? skus.flatMap((s) => sizes.map((size) => sellingForHeightTier(s.seat_height_prices, size, ORDINARY_SOFA_TIER) ?? charges(s, size, ORDINARY_SOFA_TIER)))
      : skus.map((s) => s.sell_price_sen)).filter((sen): sen is number => !!sen);
    const onPos = !model ? skus.some((s) => s.pos_active !== false)
      : sofasDecide(model, model.allowed_options) ? sofasOffering(model.id, models).length > 0
        : modelShownInPos(model.active, skus);

    const reasons: string[] = [];
    // A Service SKU is priced elsewhere or by hand on the order (owner 2026-12-27).
    if (onPos && category !== 'SERVICE' && skus.length > 0) {
      if (prices.length === 0 && own.length === 0) reasons.push('No price yet');
      if (skus.some((s) => !sofa && !!s.sell_price_sen && !!s.pwp_price_sen && s.pwp_price_sen > s.sell_price_sen)) reasons.push('PWP above the price');
      const above = Math.max(0, ...own.flatMap((combo) => sizes.map((size) => {
        const price = pricesAt(combo, ORDINARY_SOFA_TIER).selling?.[size];
        const parts = price ? partsSen(combo, size, ORDINARY_SOFA_TIER) : null;
        return price && parts ? price - parts : 0;
      })));
      if (above >= DEARER_SEN) reasons.push(`Combo RM ${Math.round(above / 100).toLocaleString('en-MY')} above its parts`);
    }
    return [product.id, {
      range: prices.length ? [Math.min(...prices), Math.max(...prices)] : null,
      combosOnly: prices.length === 0 && own.length > 0,
      onPos,
      reasons,
    }];
  }));
}
