// Which Models Modular lists, and which of them the selling screens do not show: for the
// tablet's page (pages/Products.tsx) and the phone's (components/products/phone/Modular.tsx).
import { isSingleSkuCategory } from './product-categories';
import type { ProductModelRow } from './product-models-queries';
import { modelShownInPos, sofasDecide, sofasOffering, type ShelfSku } from './show-in-pos';

/** An inactive sofa, bedframe or mattress is managed from the Backend portal. Any other
 *  inactive Model stays in the list, or nobody could switch it on again here. */
export const inModular = (m: Pick<ProductModelRow, 'active' | 'category'>): boolean => m.active || isSingleSkuCategory(m.category);

/** Whether the tablets and phones do not sell it. `everyModel` left out = still loading. */
export function hiddenFromPos(m: ProductModelRow, skus: readonly ShelfSku[], everyModel: readonly ProductModelRow[] | undefined): boolean {
  if (!isSingleSkuCategory(m.category)) return !m.active;
  // On the sofa, it is on the tablet wherever a sofa ticks it.
  if (sofasDecide(m, m.allowed_options)) return !!everyModel && sofasOffering(m.id, everyModel).length === 0;
  return !modelShownInPos(m.active, skus);
}
