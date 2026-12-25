// Price 1-4: a sofa's own selling price, by the fabric it is made in (owner
// 2026-12-25). Which tier's price is charged is @2990s/shared's rule
// (sofaTierWalk); here is what staff call the tiers, and which one a chosen
// fabric is.
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, type FabricTier, type SofaComboTierPrices, type SofaPriceTier } from '@2990s/shared';
import type { FabricColourRow, FabricLibraryRow } from './queries';

/** HL = half leather, FL = full leather, as in the Houzs ERP SKU Master. */
export const SOFA_TIER_SHORT: Record<SofaPriceTier, string> = {
  PRICE_1: 'P1', PRICE_2: 'P2', PRICE_3: 'P3 (HL)', PRICE_4: 'P4 (FL)',
};
export const SOFA_TIER_NAME: Record<SofaPriceTier, string> = {
  PRICE_1: 'Price 1', PRICE_2: 'Price 2', PRICE_3: 'Price 3 (HL)', PRICE_4: 'Price 4 (FL)',
};

/** What staff call the fabric add-on's levels (owner 2026-12-25). Stored as
 *  PRICE_1-3, but not the Price 1-4 a sofa itself sells at. */
export const FABRIC_ADDON_LEVEL: Record<FabricTier, string> = {
  PRICE_1: 'No add-on', PRICE_2: 'Add-on A', PRICE_3: 'Add-on B',
};

/** The tier a chosen fabric sells a sofa at, read as Houzs reads the order line:
 *  its colour's, or its series' while the colour is open. No fabric yet, or one
 *  with no tier, sells as an ordinary one. */
export const sofaTierOfFabric = (
  fabric: { fabricId?: string | null; colourId?: string | null } | null | undefined,
  library: readonly Pick<FabricLibraryRow, 'id' | 'sofaPriceTier'>[] | undefined,
  colours: readonly Pick<FabricColourRow, 'colourId' | 'sofaPriceTier'>[] | undefined,
): SofaPriceTier => (fabric?.colourId
  ? colours?.find((c) => c.colourId === fabric.colourId)
  : library?.find((f) => f.id === fabric?.fabricId))?.sofaPriceTier ?? ORDINARY_SOFA_TIER;

/** A combo's fabric tier prices as the API sends and takes them. */
export type ComboTierPricesWire = Partial<Record<SofaPriceTier, {
  sellingPricesByHeight: Record<string, number | null>;
  pwpPricesByHeight: Record<string, number | null>;
}>>;

/** …and as the pricing engine reads them. */
export const comboTierPricesOf = (wire: ComboTierPricesWire | null | undefined): SofaComboTierPrices => {
  const out: SofaComboTierPrices = {};
  for (const tier of SOFA_PRICE_TIERS) {
    const at = wire?.[tier];
    if (at) out[tier] = { pricesByHeight: at.sellingPricesByHeight, pwpPricesByHeight: at.pwpPricesByHeight };
  }
  return out;
};
