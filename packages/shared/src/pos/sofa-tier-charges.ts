// What a sofa is charged where a Price 1-4 is left blank (owner 2026-12-25), for
// the grey figures in SKU Master and Combo Pricing. The pricing engine works
// them out, so they are what an order would be billed.
import {
  computeSofaSellingAtTier,
  moduleCodeFromSku,
  normalizeCompartmentCode,
  sofaModulePriceBookFromSkus,
  sofaSoldTier,
  type SofaModulePriceBook,
  type SofaPriceTier,
  type SofaComboRow,
} from '../index';
import { cellsFromComboModules } from './sofa-combo-cells';
import { comboTierPricesOf, type ComboTierPricesWire } from './sofa-price-tiers';
import type { SeatHeightPrice } from './seat-height-selling';

/** As much of a SKU as its selling price needs. */
export interface SkuPriceRow { code: string; base_model: string | null; sell_price_sen: number | null; seat_height_prices: SeatHeightPrice[] | null }
/** As much of a combo as its price needs, as the API sends it. */
export type ComboPriceRow = Omit<SofaComboRow, 'pricesByHeight' | 'tierPrices'> & { sellingPricesByHeight: Record<string, number | null>; tierPrices?: ComboTierPricesWire | null };

/** One Model's prices at one seat size, from every one of its rows: a module can
 *  be priced on its other hand. */
const priceBooks = (rows: readonly SkuPriceRow[]) => {
  const byModel = new Map<string | null, SkuPriceRow[]>();
  for (const row of rows) byModel.set(row.base_model, [...(byModel.get(row.base_model) ?? []), row]);
  const books = new Map<string, SofaModulePriceBook>();
  return (baseModel: string | null, size: string): SofaModulePriceBook => {
    const key = `${size}|${baseModel ?? ''}`;
    const book = books.get(key) ?? sofaModulePriceBookFromSkus(
      (byModel.get(baseModel) ?? []).map((r) => ({ code: r.code, sellPriceSen: r.sell_price_sen, seatHeightPrices: r.seat_height_prices })),
      baseModel,
      size,
    );
    books.set(key, book);
    return book;
  };
};

/** One module sold on its own, and the Price 1-4 it then sells at: where a blank one gets its price from. null = no price at all. */
export const sofaModuleSoldAt = (rows: readonly SkuPriceRow[]) => {
  const bookOf = priceBooks(rows);
  return (row: SkuPriceRow, size: string, tier: SofaPriceTier): { sen: number; tier: SofaPriceTier } | null => {
    const moduleId = normalizeCompartmentCode(moduleCodeFromSku(row.code, row.base_model));
    const cells = [{ id: 'module', moduleId, x: 0, y: 0, rot: 0 as const }];
    const priceAt = (t: SofaPriceTier) => computeSofaSellingAtTier(cells, size, bookOf(row.base_model, size), [], t);
    const sen = priceAt(tier).total;
    return sen ? { sen, tier: sofaSoldTier(tier, priceAt) } : null;
  };
};
/** One module sold on its own. null = no price at all. */
export const sofaModuleCharges = (rows: readonly SkuPriceRow[]) => {
  const soldAt = sofaModuleSoldAt(rows);
  return (row: SkuPriceRow, size: string, tier: SofaPriceTier): number | null => soldAt(row, size, tier)?.sen ?? null;
};

/** A combo's modules laid out as one sofa. null = nothing to charge, or a set
 *  with accessories that would not sell as a set: its pieces are then charged
 *  one by one. */
export const sofaComboCharges = (rows: readonly SkuPriceRow[], rules: readonly ComboPriceRow[]) => {
  const bookOf = priceBooks(rows);
  const combos = rules.map((r) => ({ ...r, pricesByHeight: r.sellingPricesByHeight, tierPrices: comboTierPricesOf(r.tierPrices) }));
  return (rule: ComboPriceRow, height: string, tier: SofaPriceTier): number | null => {
    const cells = cellsFromComboModules(rule.modules, height);
    const pieces = (rule.accessories ?? []).flatMap(({ modelId, qty }) => Array.from({ length: qty }, (_, i) => (
      { id: `${modelId}-${i}`, modelId, cellId: cells[0]?.id ?? '', priceSen: 0 })));
    const sold = computeSofaSellingAtTier(
      cells, height, bookOf(rule.baseModel, height), combos.filter((c) => c.baseModel === rule.baseModel), tier, pieces,
    );
    const asSet = sold.groups.some((g) => (g.comboMatchedAccessoryIds ?? []).length === pieces.length);
    return pieces.length > 0 && !asSet ? null : sold.total || null;
  };
};
