// One product's SKU prices on a phone (screens 25 and 26): which SKUs share a row, what a
// blank one sells at, and what a change sends. A sofa's price is one slot of the SKU's
// `seat_height_prices`, which also holds the COST: it is only ever changed through
// upsertHeightTierSelling, and the whole list goes back.
import { moduleCodeFromSku, normalizeCompartmentCode, SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { moduleGroup, splitHand, type Hand, type ModuleGroup } from '../sofa-module-words';
import type { MfgProductRow } from './mfg-products-queries';
import type { Product } from './products-list';
import { sellingForHeightTier, upsertHeightTierSelling, type SeatHeightPrice } from './seat-height-selling';
import { sofaModuleSoldAt } from './sofa-tier-charges';

type Sku = MfgProductRow;

/** The price a module has of its own there. A saved 0 is no price. */
export const ownPrice = (sku: Pick<Sku, 'seat_height_prices'>, size: string, tier: SofaPriceTier): number | null =>
  sellingForHeightTier(sku.seat_height_prices, size, tier) || null;

export const moduleCodeOf = (sku: Pick<Sku, 'code' | 'base_model'>): string => normalizeCompartmentCode(moduleCodeFromSku(sku.code, sku.base_model));

export interface ModuleRow {
  /** "1A", "1A(P)": the code without its hand. */
  name: string;
  /** The code of its first SKU, which its picture and its words go by. */
  code: string;
  group: ModuleGroup;
  /** Of its SKUs, in their order. None for a module without a side. */
  hands: Hand[];
  skus: Sku[];
}

/** Every price of one is the other's too, at every seat size and Price 1-4. */
function samePrices(a: Sku, b: Sku): boolean {
  const sizes = new Set([a, b].flatMap((s) => (s.seat_height_prices ?? []).map((p) => p.height)));
  return (a.sell_price_sen || null) === (b.sell_price_sen || null)
    && [...sizes].every((size) => SOFA_PRICE_TIERS.every((tier) => ownPrice(a, size, tier) === ownPrice(b, size, tier)));
}

/** One row for each module. LHF and RHF share one only while all their prices are equal. */
export function moduleRows(skus: readonly Sku[]): ModuleRow[] {
  const rows: ModuleRow[] = [];
  const modules = skus.map((sku) => { const code = moduleCodeOf(sku); return { sku, code, ...splitHand(code) }; })
    .sort((a, b) => a.base.localeCompare(b.base, undefined, { numeric: true }) || (a.hand ?? '').localeCompare(b.hand ?? ''));
  for (const { sku, code, base, hand } of modules) {
    const twin = hand && rows.find((r) => r.name === base && r.hands.length === 1 && r.hands[0] !== hand && samePrices(r.skus[0]!, sku));
    if (twin) { twin.skus.push(sku); twin.hands.push(hand); }
    else rows.push({ name: base, code, group: moduleGroup(code), hands: hand ? [hand] : [], skus: [sku] });
  }
  return rows;
}

/** The SKUs the POS does not sell: off the shelf, or a module that is off in Modular. */
export function notOnPos(product: Pick<Product, 'model' | 'category'>, skus: readonly Sku[]): Sku[] {
  const { model, category } = product;
  if (model && !model.active) return [...skus];
  const on = category === 'SOFA' && model ? new Set((model.allowed_options.compartments ?? []).map(normalizeCompartmentCode)) : null;
  return skus.filter((s) => s.pos_active === false || (on && !on.has(moduleCodeOf(s))));
}

/** What the picked SKUs sell at once this price is blank: the lowest and the highest, and the
 *  Price 1-4 it comes from (this one = from the other hand). null = one of them has no other price. */
export function soldWhenBlank(skus: readonly Sku[], picked: readonly string[], sizes: readonly string[], tier: SofaPriceTier):
{ low: number; high: number; tier: SofaPriceTier } | null {
  const without = skus.map((s) => (picked.includes(s.id)
    ? { ...s, seat_height_prices: sizes.reduce<SeatHeightPrice[]>((list, size) => upsertHeightTierSelling(list, size, tier, null), s.seat_height_prices ?? []) }
    : s));
  const soldAt = sofaModuleSoldAt(without);
  const sold = without.filter((s) => picked.includes(s.id)).flatMap((s) => sizes.map((size) => soldAt(s, size, tier)));
  if (!sold.length || sold.some((x) => !x)) return null;
  const all = sold as { sen: number; tier: SofaPriceTier }[];
  return { low: Math.min(...all.map((x) => x.sen)), high: Math.max(...all.map((x) => x.sen)), tier: all[0]!.tier };
}

/** A change to one SKU: for a sofa some seat sizes at a Price 1-4, for the others the price
 *  and the PWP price. null = blank; left out = not touched. */
export interface SkuChange {
  id: string;
  /** "1A LHF", "King": to say what was saved and what was not. */
  name: string;
  seats?: readonly { size: string; tier: SofaPriceTier; sen: number | null }[];
  price?: number | null;
  pwp?: number | null;
}

/** Selling prices as they are sent. Left out = not touched. */
export interface SkuPrices { seatHeightPrices?: SeatHeightPrice[]; sellPriceSen?: number | null; pwpPriceSen?: number }

/** What is sent for it. A sofa's list goes back whole, with its costs. */
export const bodyOf = (change: SkuChange, sku: Sku): SkuPrices => ({
  ...(change.seats ? { seatHeightPrices: change.seats.reduce<SeatHeightPrice[]>((list, s) => upsertHeightTierSelling(list, s.size, s.tier, s.sen), sku.seat_height_prices ?? []) } : {}),
  ...(change.price !== undefined ? { sellPriceSen: change.price } : {}),
  // The column cannot be empty: 0 is no PWP price.
  ...(change.pwp !== undefined ? { pwpPriceSen: change.pwp ?? 0 } : {}),
});

/** The SKU as it is once that was saved. */
export const skuAfter = (sku: Sku, body: SkuPrices): Sku => ({
  ...sku,
  ...(body.seatHeightPrices ? { seat_height_prices: body.seatHeightPrices } : {}),
  ...(body.sellPriceSen !== undefined ? { sell_price_sen: body.sellPriceSen } : {}),
  ...(body.pwpPriceSen !== undefined ? { pwp_price_sen: body.pwpPriceSen } : {}),
});

/** The change that puts it back as it was. */
export const undoOf = (change: SkuChange, sku: Sku): SkuChange => ({
  id: change.id,
  name: change.name,
  ...(change.seats ? { seats: change.seats.map((s) => ({ ...s, sen: ownPrice(sku, s.size, s.tier) })) } : {}),
  ...(change.price !== undefined ? { price: sku.sell_price_sen } : {}),
  ...(change.pwp !== undefined ? { pwp: sku.pwp_price_sen || null } : {}),
});

/** One change in place of another: it has to be a different one to be worth saving. */
export const changesSku = (change: SkuChange, sku: Sku): boolean =>
  !!change.seats?.some((s) => (s.sen || null) !== ownPrice(sku, s.size, s.tier))
  || (change.price !== undefined && (change.price || null) !== (sku.sell_price_sen || null))
  || (change.pwp !== undefined && (change.pwp || null) !== (sku.pwp_price_sen || null));

/* ─────────────── Change all ─────────────── */

export interface HowMuch { way: 'rm' | 'percent'; by: number }

/** The new amount in sen, or null when nothing would be left of it. By % it is rounded so
 *  that a price still ends in 90; where that would take it the other way (RM 99 and 5% more
 *  is 90) it stays as it is. */
export function changedSen(sen: number, { way, by }: HowMuch): number | null {
  if (!by) return sen;
  const next = way === 'rm' ? sen + by * 100 : (Math.round(((sen / 100) * (1 + by / 100) + 10) / 100) * 100 - 10) * 100;
  if (next <= 0) return null;
  return Math.sign(next - sen) === Math.sign(by) ? next : sen;
}
