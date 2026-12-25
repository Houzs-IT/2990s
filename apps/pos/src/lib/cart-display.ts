import { useMemo } from 'react';
import { useMfgCatalog, type MfgCatalogRow } from './queries';

export { cartLineTitle } from '@2990s/shared/pos/cart';

/** Index the mfg catalog by SKU id (`mfg-<hex>` — what cart lines store as
 *  `config.productId`) so render surfaces can resolve the Model name + photo
 *  per line. Same cached ['mfg-catalog'] query the Catalog page uses; while
 *  it loads (or for SKUs since hidden from the catalog) lookups miss and
 *  callers fall back to the stored snapshot. */
export const useMfgCatalogIndex = (): Map<string, MfgCatalogRow> => {
  const mfg = useMfgCatalog();
  return useMemo(
    () => new Map((mfg.data ?? []).map((r) => [r.id, r])),
    [mfg.data],
  );
};
