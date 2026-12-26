import { describe, expect, it } from 'vitest';
import { comboPartsSen } from './combo-parts';
import type { MfgProductRow } from './mfg-products-queries';
import type { ProductModelRow } from './product-models-queries';
import { productsOf } from './products-list';
import { productPrices } from './products-to-check';
import { seatSizesOf } from './seat-sizes';

const model = (id: string, model_code: string, category: string, allowed_options: object = {}) => ({ id, model_code, name: model_code, category, photo_url: null, active: true, allowed_options }) as ProductModelRow;
const sku = (id: string, model_id: string | null, code: string, category: string, more: Partial<MfgProductRow> = {}) =>
  ({ id, code, name: code, category, model_id, base_model: code.split('-')[0], pos_active: true, sell_price_sen: null, pwp_price_sen: 0, seat_height_prices: null, ...more }) as MfgProductRow;
const module = (id: string, model_id: string, code: string, sen24: number | null, tier: 'PRICE_1' | 'PRICE_2' = 'PRICE_2') =>
  sku(id, model_id, code, 'SOFA', { seat_height_prices: sen24 ? [{ height: '24', tier, priceSen: 1, sellingPriceSen: sen24 }] : [] });

const SOFA = { sizes: ['24', '28'] };
const MODELS = [
  model('good', 'GOOD', 'SOFA', SOFA), model('combo', 'COMBO', 'SOFA', SOFA), model('none', 'NONE', 'SOFA', SOFA), model('dear', 'DEAR', 'SOFA', { ...SOFA, sofa_accessories: ['cushion'] }),
  model('bed', 'BED', 'BEDFRAME'), model('chair', 'CHAIR', 'DINING'), model('cushion', 'CUSHION', 'FABRIC_ACCESSORY'),
];
const SKUS = [
  module('g1', 'good', 'GOOD-1A(LHF)', 149_000), module('g2', 'good', 'GOOD-1A(RHF)', null), module('g3', 'good', 'GOOD-2NA', 199_000),
  module('c1', 'combo', 'COMBO-1S', null), module('n1', 'none', 'NONE-1S', null),
  module('d1', 'dear', 'DEAR-1NA', 99_000), module('d2', 'dear', 'DEAR-2NA', 149_000),
  sku('b1', 'bed', 'BED-K', 'BEDFRAME', { sell_price_sen: 139_000, pwp_price_sen: 169_000 }), sku('b2', 'bed', 'BED-Q', 'BEDFRAME', { sell_price_sen: 169_000 }),
  sku('h1', 'chair', 'CHAIR-1', 'DINING', { pos_active: false }),
  sku('a1', 'cushion', 'CUSHION-1', 'FABRIC_ACCESSORY', { pos_active: false }),
  sku('s1', null, 'SVC-DELIVERY', 'SERVICE'),
];
const combo = (baseModel: string, modules: string[][], sen: number, accessories?: { modelId: string; qty: number }[]) =>
  ({ baseModel, modules, label: null, tier: 'PRICE_2' as const, sellingPricesByHeight: { 24: sen }, ...(accessories ? { accessories } : {}) });

describe('productPrices', () => {
  const products = productsOf(SKUS, MODELS);
  const prices = productPrices(products, [combo('COMBO', [['1S']], 299_000), combo('DEAR', [['1NA'], ['2NA']], 282_000)]);
  const of = (id: string) => prices.get(id)!;

  it('gives the range at Price 2, for the seat sizes the sofa is sold in', () => {
    expect(of('good').range).toEqual([149_000, 199_000]);
    expect(of('bed').range).toEqual([139_000, 169_000]);
    expect(of('good').reasons).toEqual([]);
  });

  it('asks for a price only where nothing sells it', () => {
    expect(of('none').reasons).toEqual(['No price yet']);
    expect(of('combo')).toMatchObject({ combosOnly: true, reasons: [] });
  });

  it('points at a PWP price above the normal one, and a combo dearer than its pieces', () => {
    expect(of('bed').reasons).toEqual(['PWP above the price']);
    expect(of('dear').reasons).toEqual(['Combo RM 340 above its parts']);
  });

  it('leaves out what is not on the POS, and services, which are priced elsewhere', () => {
    expect(of('chair')).toMatchObject({ onPos: false, reasons: [] });
    expect(of('sku-s1')).toMatchObject({ onPos: true, reasons: [] });
  });

  it('counts a sofa accessory as on the POS where a sofa ticks it, whatever its own switch says', () => {
    expect(of('cushion')).toMatchObject({ onPos: true, reasons: ['No price yet'] });
  });
});

describe('comboPartsSen', () => {
  const rows = SKUS.filter((s) => s.category === 'SOFA');
  it('adds up the pieces, a module priced on its other hand included', () => {
    const parts = comboPartsSen(rows, () => 9_900);
    expect(parts({ baseModel: 'GOOD', modules: [['1A(RHF)', '1A(LHF)'], ['2NA']], accessories: [{ modelId: 'cushion', qty: 2 }] }, '24', 'PRICE_2')).toBe(149_000 + 199_000 + 19_800);
    expect(parts({ baseModel: 'GOOD', modules: [['1A(LHF)']] }, '24', 'PRICE_3')).toBe(149_000); // blank there: sells at Price 2
  });
  it('says nothing while a piece has no price', () => {
    expect(comboPartsSen(rows, () => null)({ baseModel: 'GOOD', modules: [['2NA']], accessories: [{ modelId: 'cushion', qty: 1 }] }, '24', 'PRICE_2')).toBeNull();
    expect(comboPartsSen(rows, () => null)({ baseModel: 'NONE', modules: [['1S']] }, '24', 'PRICE_2')).toBeNull();
    expect(comboPartsSen(rows, () => null)({ baseModel: 'GOOD', modules: [['CNR']] }, '24', 'PRICE_2')).toBeNull();
  });
});

it('seatSizesOf lists the sizes the sofa is sold in, then any other that has a price', () => {
  const [product] = productsOf([sku('x', 'm', 'X-1NA', 'SOFA', { seat_height_prices: [{ height: '32', tier: 'PRICE_2', sellingPriceSen: 1 }, { height: '35', tier: 'PRICE_2', priceSen: 5 }] })], [model('m', 'X', 'SOFA', { sizes: ['28', '24', 'DEFAULT'] })]);
  expect(seatSizesOf(product!)).toEqual([{ size: '24', sold: true }, { size: '28', sold: true }, { size: '32', sold: false }, { size: 'DEFAULT', sold: true }]);
});
