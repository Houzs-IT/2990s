// The seat sizes of one sofa, for the phone's Products screens.
import { SOFA_PRICE_TIERS } from '@2990s/shared';
import { byHeight, heightLabel } from '@2990s/shared/pos/sofa-combo-rule';
import type { Product } from './products-list';

/** 24″, and "DEFAULT" as it is. */
export const seatLabel = (size: string): string => heightLabel(size).replace(/"/g, '″');

/** The sizes its Model sells (Modular › Seat sizes), and any other that already has a price. */
export function seatSizesOf(product: Pick<Product, 'model' | 'skus'>): { size: string; sold: boolean }[] {
  const sold = product.model?.allowed_options.sizes ?? [];
  const priced = product.skus.flatMap((s) => (s.seat_height_prices ?? []).flatMap((p) => (p.sellingPriceSen ? [p.height] : [])));
  return [...new Set([...sold, ...priced])].sort(byHeight).map((size) => ({ size, sold: sold.length === 0 || sold.includes(size) }));
}

/** How many modules have a price of their own at a size, at any tier: the page opens on the fullest one. */
export const pricedAtSize = (product: Pick<Product, 'skus'>, size: string): number =>
  product.skus.filter((s) => SOFA_PRICE_TIERS.some((t) => (s.seat_height_prices ?? []).some((p) => p.height === size && (p.tier ?? 'PRICE_2') === t && !!p.sellingPriceSen))).length;
