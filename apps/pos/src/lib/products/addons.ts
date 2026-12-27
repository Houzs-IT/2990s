// What the two editors of Products › Special Add-ons share: the tablet's (pages/Products.tsx)
// and the phone's (components/products/phone/Addon*).
import type { SpecialAddonInput } from '../queries';

export const emptySpecialAddon = (): SpecialAddonInput => ({
  code: '', label: '', soDescription: '', categories: [],
  sellingPriceSen: 0, costPriceSen: 0, optionGroups: [], compartmentPrices: [], active: true, sortOrder: 0,
});

export const oaSlugify = (s: string): string =>
  s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

/** An order add-on that is on an order is not deleted. null: it was refused for another reason. */
export const usedOnOrders = (label: string, refusal: string): string | null => (/foreign key|23503|still referenced/i.test(refusal)
  ? `"${label}" is used on existing orders — can't delete. Use the Off switch to retire it.`
  : null);
