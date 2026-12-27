import { useMaintenanceConfig, type MfgProductRow } from '../../../lib/products/mfg-products-queries';
import { sizeMeasureOf, sizeNameOf } from '../../../lib/products/size-words';

/** How a bedframe's or mattress's size is written: "King" and "6 ft · 183 × 190 cm". */
export function useSizeWords() {
  const config = useMaintenanceConfig('master').data?.data;
  return {
    /** Of an SKU without a size: its own name. */
    name: (sku: MfgProductRow) => sizeNameOf(sku, config) || sku.name,
    measure: (sku: MfgProductRow) => sizeMeasureOf(sku, config),
  };
}
