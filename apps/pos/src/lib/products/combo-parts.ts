// What a combo's pieces cost one by one, to hold its price against ("saves RM 480").
import { mixedSizesOf, moduleCodeFromSku, normalizeCompartmentCode, type SofaPriceTier } from '@2990s/shared';
import { sofaModuleCharges, type SkuPriceRow } from './sofa-tier-charges';

export interface ComboPieces {
  baseModel: string;
  /** Ordered slots, each a set of codes that may stand there. */
  modules: readonly (readonly string[])[];
  accessories?: readonly { modelId: string; qty: number }[];
}

/**
 * `rows`: the sofa SKUs. `accessorySen`: what one accessory sells at, by its Model's id.
 * The answer is null while a piece has no price: then there is nothing to compare with.
 */
export const comboPartsSen = (rows: readonly SkuPriceRow[], accessorySen: (modelId: string) => number | null | undefined) => {
  const charges = sofaModuleCharges(rows);
  const bySlot = new Map(rows.map((r) => [`${r.base_model}|${normalizeCompartmentCode(moduleCodeFromSku(r.code, r.base_model))}`, r]));
  return (combo: ComboPieces, height: string, tier: SofaPriceTier): number | null => {
    let sum = 0;
    // A mix of seat sizes: each slot at its own.
    const sizes = mixedSizesOf(height);
    for (const [i, slot] of combo.modules.entries()) {
      const row = slot.map((code) => bySlot.get(`${combo.baseModel}|${normalizeCompartmentCode(code)}`)).find((r) => r !== undefined);
      const sen = row ? charges(row, sizes?.[i] ?? height, tier) : null;
      if (!sen) return null;
      sum += sen;
    }
    for (const { modelId, qty } of combo.accessories ?? []) {
      const sen = accessorySen(modelId);
      if (!sen) return null;
      sum += sen * qty;
    }
    return sum;
  };
};
