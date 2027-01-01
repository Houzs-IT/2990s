// SKU prices, for the phone's SKU Master (screens 25 and 26) and the CSV import: which SKUs
// share a row, what a blank one means, and what a change sends. A sofa's price is one slot of
// the SKU's `seat_height_prices`, which also holds the COST: it is only ever changed through
// upsertHeightTierSelling, and the whole list goes back. A bedframe's prices at the levels
// besides Price 2 are `pos_tier_prices`, sent one level at a time.
import { bedframePriceAt, moduleCodeFromSku, normalizeCompartmentCode, ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, type PosTierPrices, type SofaPriceTier } from '@2990s/shared';
import { moduleGroup, splitHand, type Hand, type ModuleGroup } from '../sofa-module-words';
import { serverAnswer } from '../server-words';
import type { MfgProductRow } from './mfg-products-queries';
import type { Product } from './products-list';
import { seatLabel, seatSizesOf } from './seat-sizes';
import { SOFA_TIER_NAME } from '../sofa-price-tiers';
import { sellingForHeightTier, upsertHeightTierSelling, type SeatHeightPrice } from './seat-height-selling';
import { sofaModuleCharges } from './sofa-tier-charges';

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

/** Every price of one is the other's too, at every seat size and Price 1-6. */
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

/** The seat sizes each sofa SKU is on the POS at, by its id. Elsewhere a blank price is
 *  not one that is missing. */
export const offeredSizes = (products: readonly Product[]): Map<string, ReadonlySet<string>> => new Map(products.filter((p) => p.category === 'SOFA').flatMap((p) => {
  const off = new Set(notOnPos(p, p.skus));
  const sizes = new Set(seatSizesOf(p).filter((s) => s.sold).map((s) => s.size));
  return p.skus.map((sku) => [sku.id, off.has(sku) ? new Set<string>() : sizes] as const);
}));

/** What the picked SKUs sell at once this price is blank, which is their other hand's: the
 *  lowest and the highest, `null` when one of them would not be sold on its own. */
export function soldWhenBlank(skus: readonly Sku[], picked: readonly string[], sizes: readonly string[], tier: SofaPriceTier): { low: number; high: number } | null {
  const without = skus.map((s) => (picked.includes(s.id)
    ? { ...s, seat_height_prices: sizes.reduce<SeatHeightPrice[]>((list, size) => upsertHeightTierSelling(list, size, tier, null), s.seat_height_prices ?? []) }
    : s));
  const charges = sofaModuleCharges(without);
  const sold = without.filter((s) => picked.includes(s.id)).flatMap((s) => sizes.map((size) => charges(s, size, tier) ?? 0));
  return sold.length && sold.every((sen) => sen > 0) ? { low: Math.min(...sold), high: Math.max(...sold) } : null;
}

/** The prices of an SKU, as they were on the screen. */
export type PricesShown = Pick<Sku, 'seat_height_prices' | 'sell_price_sen' | 'pwp_price_sen' | 'pos_tier_prices'>;

type Amounts = { price?: number | null; pwp?: number | null };
/** A change to one SKU: for a sofa some seat sizes at a Price 1-6, for the others the price
 *  and the PWP price, and for a bedframe those two at its other levels as well. null = blank;
 *  left out = not touched. */
export interface SkuChange extends Amounts {
  id: string;
  /** "1A LHF", "King": to say what was saved and what was not. */
  name: string;
  /** What the person was looking at. Houzs refuses a price that someone else changed since. */
  seen: PricesShown;
  seats?: readonly { size: string; tier: SofaPriceTier; sen: number | null }[];
  levels?: readonly (Amounts & { tier: SofaPriceTier })[];
}

/** What was typed, for a person to read: "Price 2 · seat 24″" and its amount, null = blank. */
export const typedIn = ({ seats = [], levels = [], price, pwp }: SkuChange): { where: string; sen: number | null }[] => [
  ...seats.map((s) => ({ where: `${SOFA_TIER_NAME[s.tier]} · seat ${seatLabel(s.size)}`, sen: s.sen })),
  ...[{ tier: null, price, pwp }, ...levels].flatMap((at) => ([['Price', at.price], ['PWP price', at.pwp]] as const)
    .flatMap(([name, sen]) => (sen === undefined ? [] : [{ where: [name, at.tier && SOFA_TIER_NAME[at.tier]].filter(Boolean).join(' · '), sen }]))),
];

/** The price and the PWP price of an SKU at one level: Price 2 is where a product that has
 *  only one price keeps it. */
export const atLevel = (tier: SofaPriceTier, amounts: Amounts): Pick<SkuChange, 'price' | 'pwp' | 'levels'> =>
  (tier === ORDINARY_SOFA_TIER ? amounts : { levels: [{ tier, ...amounts }] });

interface SellingPrices { seatHeightPrices?: SeatHeightPrice[]; sellPriceSen?: number | null; pwpPriceSen?: number | null; posTierPrices?: PosTierPrices }
/** Selling prices as they are sent, and under `was` what each of them was changed from. Left out = not touched. */
export interface SkuPrices extends SellingPrices { was: SellingPrices }

/** The same prices as `change` has, as the person saw them. In a sofa's list everything else is as
 *  it is sent, which tells Houzs that only these were changed. */
const wasOf = (change: SkuChange, sku: Sku): SellingPrices => ({
  ...(change.seats ? { seatHeightPrices: change.seats.reduce<SeatHeightPrice[]>((list, s) => upsertHeightTierSelling(list, s.size, s.tier, sellingForHeightTier(change.seen.seat_height_prices, s.size, s.tier)), sku.seat_height_prices ?? []) } : {}),
  ...(change.price !== undefined ? { sellPriceSen: change.seen.sell_price_sen } : {}),
  ...(change.pwp !== undefined ? { pwpPriceSen: change.seen.pwp_price_sen } : {}),
  ...(change.levels ? { posTierPrices: Object.fromEntries(change.levels.map(({ tier }) => [tier, change.seen.pos_tier_prices?.[tier] ?? {}])) } : {}),
});

/** What is sent for it. A sofa's list goes back whole, with its costs: a Houzs that does not read
 *  `was` takes a seat size that is left out as one without a cost. */
export const bodyOf = (change: SkuChange, sku: Sku): SkuPrices => ({
  ...(change.seats ? { seatHeightPrices: change.seats.reduce<SeatHeightPrice[]>((list, s) => upsertHeightTierSelling(list, s.size, s.tier, s.sen), sku.seat_height_prices ?? []) } : {}),
  ...(change.price !== undefined ? { sellPriceSen: change.price } : {}),
  // The column cannot be empty: 0 is no PWP price.
  ...(change.pwp !== undefined ? { pwpPriceSen: change.pwp ?? 0 } : {}),
  ...(change.levels ? { posTierPrices: Object.fromEntries(change.levels.map(({ tier, price, pwp }) => [tier, {
    ...(price !== undefined ? { sellingPriceSen: price } : {}),
    ...(pwp !== undefined ? { pwpPriceSen: pwp } : {}),
  }])) } : {}),
  was: wasOf(change, sku),
});

/** The SKU as it is once that was saved. */
export const skuAfter = (sku: Sku, body: SkuPrices): Sku => ({
  ...sku,
  ...(body.seatHeightPrices ? { seat_height_prices: body.seatHeightPrices } : {}),
  ...(body.sellPriceSen !== undefined ? { sell_price_sen: body.sellPriceSen } : {}),
  ...(body.pwpPriceSen !== undefined ? { pwp_price_sen: body.pwpPriceSen } : {}),
  ...(body.posTierPrices ? { pos_tier_prices: {
    ...sku.pos_tier_prices,
    ...Object.fromEntries(SOFA_PRICE_TIERS.flatMap((t) => { const at = body.posTierPrices![t]; return at ? [[t, { ...sku.pos_tier_prices?.[t], ...at }]] : []; })),
  } } : {}),
});

/** The change that puts it back as it was. */
export const undoOf = (change: SkuChange, sku: Sku): SkuChange => ({
  id: change.id,
  name: change.name,
  seen: skuAfter(sku, bodyOf(change, sku)),
  ...(change.seats ? { seats: change.seats.map((s) => ({ ...s, sen: ownPrice(sku, s.size, s.tier) })) } : {}),
  ...(change.price !== undefined ? { price: sku.sell_price_sen } : {}),
  ...(change.pwp !== undefined ? { pwp: sku.pwp_price_sen || null } : {}),
  ...(change.levels ? { levels: change.levels.map(({ tier, price, pwp }) => {
    const { sellSen, pwpSen } = bedframePriceAt(sku, tier);
    return { tier, ...(price !== undefined ? { price: sellSen || null } : {}), ...(pwp !== undefined ? { pwp: pwpSen || null } : {}) };
  }) } : {}),
});

/** One change in place of another: it has to be a different one to be worth saving. */
export const changesSku = (change: SkuChange, sku: Sku): boolean =>
  !!change.seats?.some((s) => (s.sen || null) !== ownPrice(sku, s.size, s.tier))
  || [{ tier: ORDINARY_SOFA_TIER, price: change.price, pwp: change.pwp }, ...(change.levels ?? [])].some(({ tier, price, pwp }) => {
    const { sellSen, pwpSen } = bedframePriceAt(sku, tier);
    return (price !== undefined && (price || 0) !== sellSen) || (pwp !== undefined && (pwp || 0) !== pwpSen);
  });

/* ─────────────── Changed by someone else meanwhile ─────────────── */

interface PriceClash { field: string; current?: number | null; height?: string; tier?: SofaPriceTier; part?: 'sellingPriceSen' | 'pwpPriceSen' }

export const isPriceClash = (error: unknown): boolean => serverAnswer(error)?.error === 'price_changed';

/** The same change once the person was told the price there now: saved again, it takes that one's place. */
export function ontoPricesNow(change: SkuChange, error: unknown): SkuChange {
  if (!isPriceClash(error)) return change;
  const clashes = (serverAnswer(error)?.clashes ?? []) as PriceClash[];
  const seen = clashes.reduce<PricesShown>((shown, { field, current = null, height, tier = ORDINARY_SOFA_TIER, part }) => {
    if (field === 'sellPriceSen') return { ...shown, sell_price_sen: current };
    if (field === 'pwpPriceSen') return { ...shown, pwp_price_sen: current };
    if (field === 'seatHeightPrices' && height) return { ...shown, seat_height_prices: upsertHeightTierSelling(shown.seat_height_prices, height, tier, current) };
    if (field === 'posTierPrices' && part) return { ...shown, pos_tier_prices: { ...shown.pos_tier_prices, [tier]: { ...shown.pos_tier_prices?.[tier], [part]: current } } };
    return shown;
  }, change.seen);
  return { ...change, seen };
}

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
