import { useMemo } from 'react';
import { useMfgProducts } from '../../../lib/products/mfg-products-queries';
import { useProductModels } from '../../../lib/products/product-models-queries';
import { productsOf } from '../../../lib/products/products-list';
import { productPrices } from '../../../lib/products/products-to-check';
import { useSofaCombos } from '../../../lib/products/sofa-combos-queries';

/** Every product with its SKUs, and what each sells at. undefined while the lists load.
 *  `old`: the prices are still those of the last visit. */
export function useProducts() {
  const skus = useMfgProducts();
  const models = useProductModels();
  const combos = useSofaCombos({ customerId: null });
  const products = useMemo(() => (skus.data && models.data ? productsOf(skus.data, models.data) : undefined), [skus.data, models.data]);
  const prices = useMemo(() => (products && combos.data ? productPrices(products, combos.data) : undefined), [products, combos.data]);
  return { products, prices, old: skus.old, error: skus.error ?? models.error ?? null };
}

/** The products under "To check", with the reasons. undefined while loading: no number then. */
export function useProductsToCheck(): Map<string, string[]> | undefined {
  const { prices } = useProducts();
  return useMemo(() => (prices ? new Map([...prices].flatMap(([id, p]) => (p.reasons.length ? [[id, p.reasons] as [string, string[]]] : []))) : undefined), [prices]);
}
