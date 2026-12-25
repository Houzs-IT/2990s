// What a new fabric does to the price of a sofa already on an order (owner
// 2026-12-25), for the figures My Orders shows before saving. The same working
// as Houzs's tbc-update (its scm/lib/sofa-fabric-change.ts), which books it.
import {
  ORDINARY_SOFA_TIER,
  SOFA_PRICE_TIERS,
  comboAtPwpPrices,
  computeSofaSellingAtTier,
  normalizeCompartmentCode,
  sofaFabricTierChange,
  sofaHeightKey,
  sofaModulePriceBookFromSkus,
  splitSofaCode,
  type Cell,
  type SofaComboRow,
  type SofaPriceResult,
  type SofaPriceTier,
} from '../index';
import type { SofaCustomizerData } from './catalogue';

interface SwapCellIn { moduleId: string; x: number; y: number; rot: number }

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

/** Prices one ordered sofa in any fabric tier, at today's prices. */
export const orderedSofaPrices = (
  sofa: OrderedSofa,
  model: Pick<SofaCustomizerData, 'sellingRows' | 'modelCode'>,
  modelCombos: SofaComboRow[],
) => {
  const v = sofa.variants;
  const depth = sofaHeightKey(v) || '24';
  const book = sofaModulePriceBookFromSkus(model.sellingRows, model.modelCode, depth);
  const combos = sofa.isPwp ? modelCombos.map(comboAtPwpPrices) : modelCombos;
  // A set sold with its Sofa Accessories included keeps its combo price only
  // while those pieces are counted.
  const isSet = Boolean(v.sofaAccessoryGroupKey);
  const cells = modulesOf(sofa).map((c, i): Cell => ({
    id: isSet ? 'set' : `module-${i}`, moduleId: normalizeCompartmentCode(c.moduleId), x: c.x, y: c.y, rot: c.rot as Cell['rot'],
  }));
  const pieces = isSet && Array.isArray(v.sofaAccessories)
    ? (v.sofaAccessories as Array<{ id?: unknown; modelId?: unknown }>)
      .map((p) => ({ id: String(p.id ?? ''), modelId: String(p.modelId ?? ''), cellId: 'set', priceSen: 0 }))
    : [];
  const at = new Map<SofaPriceTier, SofaPriceResult>();
  const priceAt = (tier: SofaPriceTier): SofaPriceResult => {
    const known = at.get(tier) ?? computeSofaSellingAtTier(cells, depth, book, combos, tier, pieces);
    at.set(tier, known);
    return known;
  };
  // Houzs writes the tier a sofa was sold at on its line; none = the ordinary one.
  const soldAt = SOFA_PRICE_TIERS.find((t) => t === v.sofaPriceTier) ?? ORDINARY_SOFA_TIER;
  return {
    /** RM this sofa costs more in a fabric of `tier` than in an ordinary one. */
    extraRM: (tier: SofaPriceTier): number => (priceAt(tier).total - priceAt(ORDINARY_SOFA_TIER).total) / 100,
    /** RM the bill moves by when its fabric goes from one tier to another. */
    changeRM: (from: SofaPriceTier, to: SofaPriceTier): number =>
      sofaFabricTierChange({ soldAt, from, to, priceAt }).deltaSen / 100,
  };
};
