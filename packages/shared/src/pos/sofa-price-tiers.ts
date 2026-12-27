// Price 1-6: what a sofa or a bedframe sells at, by the fabric it is made in (owner
// 2026-12-25; six of them, and bedframes too, since 2026-12-27). Which price is
// charged is @2990s/shared's rule: the level's own, and with none it is not sold.
// Here is what staff call the levels, and which one a chosen fabric is.
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, type FabricTier, type SofaComboTierPrices, type SofaPriceTier } from '../index';
import type { FabricColourRow, FabricLibraryRow } from './catalogue';

/** HL = half leather, HTL = half thick, FL = full, FTL = full thick. The Houzs ERP
 *  calls its own cost of full leather P4 (FL): that one is a cost, not this. */
export const SOFA_TIER_LEATHER: Partial<Record<SofaPriceTier, string>> = {
  PRICE_3: 'HL', PRICE_HTL: 'HTL', PRICE_4: 'FL', PRICE_FTL: 'FTL',
};
const named = (word: string): Record<SofaPriceTier, string> => Object.fromEntries(
  SOFA_PRICE_TIERS.map((tier, i) => [tier, `${word}${i + 1}${SOFA_TIER_LEATHER[tier] ? ` (${SOFA_TIER_LEATHER[tier]})` : ''}`]),
) as Record<SofaPriceTier, string>;
/** "P5 (FL)" */
export const SOFA_TIER_SHORT = named('P');
/** "Price 5 (FL)" */
export const SOFA_TIER_NAME = named('Price ');
/** "P5", where there is no room for more. */
export const SOFA_TIER_CODE = Object.fromEntries(SOFA_PRICE_TIERS.map((tier, i) => [tier, `P${i + 1}`])) as Record<SofaPriceTier, string>;

/** Is a product of this category sold at a Price 1-6, by the fabric it is made in? */
export const hasLevels = (category: string): boolean => category === 'SOFA' || category === 'BEDFRAME';

/** What a fabric sells at a level of its own (owner 2026-12-27). */
export type FabricUse = 'SOFA' | 'BEDFRAME';
export const FABRIC_USES: readonly FabricUse[] = ['SOFA', 'BEDFRAME'];
export const FABRIC_USE_NAME: Record<FabricUse, string> = { SOFA: 'Sofa', BEDFRAME: 'Bedframe' };
/** A fabric's levels as Products › Fabrics reads them. */
export interface FabricLevels {
  /** COST: what Houzs pays the supplier for a sofa in it. */
  sofa_price_tier: SofaPriceTier | null;
  /** Set on the POS. Blank = it follows the cost tier. */
  pos_sofa_price_tier?: SofaPriceTier | null;
  /** Set on the POS. Blank = it follows the sofa's. */
  pos_bedframe_price_tier?: SofaPriceTier | null;
}
/** The level a sofa or a bedframe in this fabric sells at, as Houzs's order re-price
 *  reads it (its scm/lib/sofa-fabric-tiers.ts). */
export const fabricLevel = (row: FabricLevels, use: FabricUse): SofaPriceTier =>
  (use === 'BEDFRAME' ? row.pos_bedframe_price_tier : null) ?? row.pos_sofa_price_tier ?? row.sofa_price_tier ?? ORDINARY_SOFA_TIER;

/** What staff call the fabric add-on's levels (owner 2026-12-25). Stored as
 *  PRICE_1-3, but not the Price 1-6 a sofa itself sells at. */
export const FABRIC_ADDON_LEVEL: Record<FabricTier, string> = {
  PRICE_1: 'No add-on', PRICE_2: 'Add-on A', PRICE_3: 'Add-on B',
};

type ChosenFabric = { fabricId?: string | null; colourId?: string | null } | null | undefined;
type LevelField = 'sofaPriceTier' | 'bedframePriceTier';

/** The level a chosen fabric sells at, read as Houzs reads the order line: its
 *  colour's, or its series' while the colour is open. No fabric yet, or one with no
 *  level, sells as an ordinary one. */
const levelOfFabric = <F extends LevelField>(field: F) => (
  fabric: ChosenFabric,
  library: readonly Pick<FabricLibraryRow, 'id' | F>[] | undefined,
  colours: readonly Pick<FabricColourRow, 'colourId' | F>[] | undefined,
): SofaPriceTier => ((fabric?.colourId
  ? colours?.find((c) => c.colourId === fabric.colourId)
  : library?.find((f) => f.id === fabric?.fabricId))?.[field] as SofaPriceTier | null | undefined) ?? ORDINARY_SOFA_TIER;

export const sofaTierOfFabric = levelOfFabric('sofaPriceTier');
/** A bedframe's own level for the same fabric (owner 2026-12-27: they may differ). */
export const bedframeTierOfFabric = levelOfFabric('bedframePriceTier');

/** A combo's prices at its other levels, as the API sends and takes them. */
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

/** …and as a save sends them: every level by name, a blank one empty. Houzs keeps the
 *  stored prices of a level the save does not name, because a page from before that
 *  level existed cannot mean to delete them. */
export const comboTierPricesToSave = (wire: ComboTierPricesWire | null | undefined, ownTier: SofaPriceTier | null): ComboTierPricesWire =>
  Object.fromEntries(SOFA_PRICE_TIERS.filter((tier) => tier !== (ownTier ?? ORDINARY_SOFA_TIER))
    .map((tier) => [tier, wire?.[tier] ?? { sellingPricesByHeight: {}, pwpPricesByHeight: {} }]));
