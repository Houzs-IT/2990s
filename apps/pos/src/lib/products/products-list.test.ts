import { describe, expect, it } from 'vitest';
import type { MfgProductRow } from './mfg-products-queries';
import type { ProductModelRow } from './product-models-queries';
import { findProducts, findSkus, productsOf, shownProducts } from './products-list';

const model = (id: string, model_code: string, name: string, category = 'SOFA') => ({ id, model_code, name, category, photo_url: null, active: true }) as ProductModelRow;
const sku = (id: string, code: string, more: Partial<MfgProductRow> = {}) => ({ id, code, name: code, category: 'SOFA', model_id: null, base_model: null, ...more }) as MfgProductRow;

const MODELS = [model('m1', 'BOOQIT', 'Booqit'), model('m2', '2385', 'BADDAK'), model('m3', 'ARIA', 'Aria', 'BEDFRAME'), model('m4', 'NEW', 'Not made yet')];
const SKUS = [
  sku('s1', 'BOOQIT-1A(LHF)', { model_id: 'm1', base_model: 'BOOQIT' }),
  sku('s2', '2385-1NA', { base_model: '2385' }), // from before SKUs had a model_id
  sku('s3', 'ARIA-K', { model_id: 'm3', category: 'BEDFRAME' }),
  sku('s4', 'SVC-DELIVERY', { name: 'Delivery fee', category: 'SERVICE' }),
];

describe('productsOf', () => {
  const products = productsOf(SKUS, MODELS);

  it('is one product per Model, and an SKU without one by itself', () => {
    expect(products.map((p) => [p.id, p.name, p.skus.map((s) => s.id)])).toEqual([
      ['m2', 'BADDAK', ['s2']], ['m1', 'Booqit', ['s1']], ['m4', 'Not made yet', []], ['m3', 'Aria', ['s3']], ['sku-s4', 'Delivery fee', ['s4']],
    ]);
  });

  it('gives the code only where it is not the name again', () => {
    expect(products.map((p) => p.code)).toEqual(['2385', null, 'NEW', null, 'SVC-DELIVERY']);
  });

  it('finds a product by name or code, and an SKU by its own', () => {
    expect(findProducts(products, 'booq').map((p) => p.id)).toEqual(['m1']);
    expect(findProducts(products, '2385').map((p) => p.id)).toEqual(['m2']);
    expect(findProducts(products, '').length).toBe(5);
    expect(findProducts(products, '1a(lhf)')).toEqual([]);
    expect(findSkus(products, '1a(lhf)').map((x) => [x.product.id, x.sku.id])).toEqual([['m1', 's1']]);
  });

  it('takes the words apart, in any order', () => {
    expect(findSkus(products, 'lhf booqit').map((x) => x.sku.id)).toEqual(['s1']);
    expect(findProducts(products, 'fee delivery').map((p) => p.id)).toEqual(['sku-s4']);
    expect(findProducts(products, 'sofa baddak').map((p) => p.id)).toEqual(['m2']);
  });

  it('searches every category, and shows one when nothing is typed', () => {
    expect(shownProducts(products, { text: '', category: 'SERVICE' }).map((p) => p.id)).toEqual(['sku-s4']);
    expect(shownProducts(products, { text: 'aria', category: 'SERVICE' }).map((p) => p.id)).toEqual(['m3']);
    expect(shownProducts(products, { text: ' ', category: 'all' })).toHaveLength(5);
  });
});
