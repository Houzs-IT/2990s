// What SKU Master says where a module's Price 1-6 is left blank (owner 2026-12-27): it is
// not sold in those fabrics, or only in a set that is priced there. The pricing engine
// works it out, so it is what an order would be told.
import {
  combosAtTier,
  computeSofaSellingAtTier,
  mixedSizesOf,
  moduleCodeFromSku,
  normalizeComboModules,
  normalizeCompartmentCode,
  sofaModulePriceBookFromSkus,
  todayMY,
  type SofaModulePriceBook,
  type SofaPriceTier,
  type SofaComboRow,
} from '../index';
import { comboName } from './sofa-combo-rule';
import { comboTierPricesOf, type ComboTierPricesWire } from './sofa-price-tiers';
import type { SeatHeightPrice } from './seat-height-selling';

/** As much of a SKU as its selling price needs. */
export interface SkuPriceRow { code: string; base_model: string | null; sell_price_sen: number | null; seat_height_prices: SeatHeightPrice[] | null }
/** As much of a combo as its price needs, as the API sends it. */
export type ComboPriceRow = Omit<SofaComboRow, 'pricesByHeight' | 'tierPrices'> & { sellingPricesByHeight: Record<string, number | null>; tierPrices?: ComboTierPricesWire | null };

/** The combo as the pricing engine reads it. */
export const comboToEngine = (r: ComboPriceRow): SofaComboRow => ({ ...r, pricesByHeight: r.sellingPricesByHeight, tierPrices: comboTierPricesOf(r.tierPrices) });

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

/** One module sold on its own, SEN. null = it has no price there, so it is not. */
export const sofaModuleCharges = (rows: readonly SkuPriceRow[]) => {
  const bookOf = priceBooks(rows);
  return (row: SkuPriceRow, size: string, tier: SofaPriceTier): number | null => {
    const moduleId = normalizeCompartmentCode(moduleCodeFromSku(row.code, row.base_model));
    return computeSofaSellingAtTier([{ id: 'module', moduleId, x: 0, y: 0, rot: 0 }], size, bookOf(row.base_model, size), [], tier).total || null;
  };
};

/** The combos that sell a module where it has no price of its own: those priced at
 *  that seat size and level with it in one of their slots. */
export const setsSelling = (rules: readonly ComboPriceRow[]) => {
  const combos = rules.filter((r) => !r.deletedAt && r.effectiveFrom <= todayMY()).map(comboToEngine);
  return (row: Pick<SkuPriceRow, 'code' | 'base_model'>, size: string, tier: SofaPriceTier): SofaComboRow[] => {
    const code = normalizeCompartmentCode(moduleCodeFromSku(row.code, row.base_model));
    return combosAtTier(combos.filter((c) => c.baseModel === row.base_model), tier)
      .filter((c) => {
        const slots = normalizeComboModules(c.modules);
        // A price for a mix of seat sizes sells each slot at its own.
        return Object.entries(c.pricesByHeight).some(([key, sen]) => (sen ?? 0) > 0
          && slots.some((slot, i) => slot.includes(code) && (mixedSizesOf(key)?.[i] ?? key) === size));
      });
  };
};

/** What a module without a price of its own is there: sold at its other hand's price, sold
 *  only in a set, or not sold. */
export type WhenBlank = { sen: number } | { sets: string[] } | null;

/** Asks the pricing engine that, so it is what an order would be told. */
export const whenBlank = (skus: readonly SkuPriceRow[], rules: readonly ComboPriceRow[]) => {
  const charges = sofaModuleCharges(skus);
  const sets = setsSelling(rules);
  return (row: SkuPriceRow, size: string, tier: SofaPriceTier): WhenBlank => {
    const sen = charges(row, size, tier);
    if (sen) return { sen };
    const names = sets(row, size, tier).map(comboName);
    return names.length ? { sets: names } : null;
  };
};
