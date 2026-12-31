// What a new fabric does to the price of a sofa or a bedframe already on an order (owner
// 2026-12-25; bedframes, and refused where a level has no price, 2026-12-27), for the
// figures My Orders shows before saving. The same working as Houzs's tbc-update (its
// scm/lib/sofa-fabric-change.ts), which books it.
import {
  ORDINARY_SOFA_TIER,
  SOFA_PRICE_TIERS,
  bedframePriceAt,
  comboAtPwpPrices,
  computeSofaSellingAtTier,
  fabricTierChange,
  normalizeCompartmentCode,
  sofaHeightKey,
  sofaModulePriceBookFromSkus,
  splitSofaCode,
  type Cell,
  type SofaComboRow,
  type SofaPriceResult,
  type SofaPriceTier,
} from '../index';
import type { MfgCatalogApiRow, SofaCustomizerData } from './catalogue';
import { describeUnsold, unsoldModules, whereSold } from './sofa-offer';
import type { FabricPriceChange } from './sofa-quick-pick-layout';
import { SOFA_TIER_NAME } from './sofa-price-tiers';

/** RM the bill moves by, or why this fabric can't be chosen. */
export type FabricChange = { rm: number; no?: undefined } | { no: string; rm?: undefined };

export interface OrderedLinePrices {
  /** RM this line costs more in a fabric of `tier` than in an ordinary one. */
  extraRM: (tier: SofaPriceTier) => FabricPriceChange;
  /** What its fabric going from one level to another does. */
  change: (from: SofaPriceTier, to: SofaPriceTier) => FabricChange;
}

type LevelPrice = Pick<SofaPriceResult, 'total' | 'unpricedCellIds'>;

const pricesOf = (
  what: string,
  soldAt: SofaPriceTier,
  priceAt: (tier: SofaPriceTier) => LevelPrice,
  noPriceAt: (tier: SofaPriceTier) => string,
): OrderedLinePrices => {
  const sold = (tier: SofaPriceTier): boolean => priceAt(tier).unpricedCellIds.length === 0 && priceAt(tier).total > 0;
  return {
    extraRM: (tier) => (!sold(tier) ? 'unsold' : !sold(ORDINARY_SOFA_TIER) ? 'varies' : (priceAt(tier).total - priceAt(ORDINARY_SOFA_TIER).total) / 100),
    change: (from, to) => {
      const moved = fabricTierChange({ soldAt, from, to, priceAt });
      if (!moved.unpriced) return { rm: moved.deltaSen / 100 };
      return {
        no: moved.unpriced.tier === to
          ? `${noPriceAt(to)} Choose another fabric, or set the price in SKU Master.`
          : `This ${what} was sold at ${SOFA_TIER_NAME[soldAt]}, which has no price now, so what the change costs can't be worked out. Set that price in SKU Master first.`,
      };
    },
  };
};

/** The level a line was sold at: Houzs writes it on the line, none = the ordinary one. */
const levelSoldAt = (said: unknown): SofaPriceTier => SOFA_PRICE_TIERS.find((t) => t === said) ?? ORDINARY_SOFA_TIER;

interface SwapCellIn { moduleId: string; x: number; y: number; rot: number; depth?: string }

export interface OrderedSofa {
  itemCode: string;
  variants: Record<string, unknown>;
  /** A split build's modules; a line that is the whole sofa lists its `cells`. */
  buildCells?: SwapCellIn[];
  isPwp: boolean;
}

const modulesOf = ({ itemCode, variants, buildCells }: OrderedSofa): SwapCellIn[] => {
  if (buildCells) return buildCells;
  if (Array.isArray(variants.cells)) return variants.cells as SwapCellIn[];
  return [{ moduleId: splitSofaCode(itemCode).sizeCode, x: 0, y: 0, rot: 0 }];
};

/** Prices one ordered sofa in a fabric of any level, at today's prices. */
export const orderedSofaPrices = (
  sofa: OrderedSofa,
  model: Pick<SofaCustomizerData, 'sellingRows' | 'modelCode'>,
  modelCombos: SofaComboRow[],
): OrderedLinePrices => {
  const v = sofa.variants;
  const depth = sofaHeightKey(v) || '24';
  const book = sofaModulePriceBookFromSkus(model.sellingRows, model.modelCode, depth);
  const combos = sofa.isPwp ? modelCombos.map(comboAtPwpPrices) : modelCombos;
  // A set sold with its Sofa Accessories included keeps its combo price only
  // while those pieces are counted.
  const isSet = Boolean(v.sofaAccessoryGroupKey);
  const cells = modulesOf(sofa).map((c, i): Cell => ({
    id: isSet ? 'set' : `module-${i}`, moduleId: normalizeCompartmentCode(c.moduleId), x: c.x, y: c.y, rot: c.rot as Cell['rot'],
    ...(c.depth ? { depth: c.depth } : {}),
  }));
  const pieces = isSet && Array.isArray(v.sofaAccessories)
    ? (v.sofaAccessories as Array<{ id?: unknown; modelId?: unknown }>)
      .map((p) => ({ id: String(p.id ?? ''), modelId: String(p.modelId ?? ''), cellId: 'set', priceSen: 0 }))
    : [];
  const at = new Map<SofaPriceTier, SofaPriceResult>();
  const priceAt = (tier: SofaPriceTier): SofaPriceResult => {
    const known = at.get(tier);
    if (known) return known;
    const price = computeSofaSellingAtTier(cells, depth, book, combos, tier, pieces);
    // Its accessories are on the order at RM 0, so a set is sold only as a set.
    const whole = !isSet || price.groups.some((g) => (g.comboMatchedAccessoryIds ?? []).length > 0);
    const sold = whole ? price : { ...price, unpricedCellIds: ['set'] };
    at.set(tier, sold);
    return sold;
  };
  return pricesOf('sofa', levelSoldAt(v.sofaPriceTier), priceAt, (tier) => (isSet
    ? `This set with its accessories has no price${whereSold(depth, tier)}.`
    : describeUnsold(unsoldModules(priceAt(tier), cells, null, [], undefined, depth), depth, tier)?.full ?? ''));
};

/** The same for a bedframe: one price for its size at each level, its PWP one when a
 *  voucher paid for it. */
export const orderedBedframePrices = (
  bedframe: { variants: Record<string, unknown>; isPwp: boolean },
  sku: Pick<MfgCatalogApiRow, 'name' | 'sell_price_sen' | 'pwp_price_sen' | 'pos_tier_prices'>,
): OrderedLinePrices => pricesOf('bedframe', levelSoldAt(bedframe.variants.bedframePriceTier),
  (tier) => {
    const { sellSen, pwpSen } = bedframePriceAt(sku, tier);
    const total = bedframe.isPwp ? pwpSen : sellSen;
    return { total, unpricedCellIds: total > 0 ? [] : ['bedframe'] };
  },
  (tier) => `${sku.name} has no ${bedframe.isPwp ? 'PWP price' : 'price'}${whereSold('', tier)}.`);
