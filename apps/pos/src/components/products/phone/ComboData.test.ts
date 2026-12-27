import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../../../lib/products/products-list';
import type { SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { combosBySofa, comboSofaData, heightsOf, lowestCombo } from './ComboData';

vi.mock('../../../lib/apiClient', () => ({ IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({}));

const sofa = (name: string, sizes: string[] = [], over: Partial<Product> = {}): Product => ({
  id: name.toLowerCase(), name, code: null, category: 'SOFA', photoUrl: null,
  model: { id: name.toLowerCase(), model_code: name.toUpperCase(), allowed_options: { sizes } } as unknown as Product['model'],
  skus: [{ id: `${name}-1`, code: `${name.toUpperCase()}-1A(LHF)`, base_model: name.toUpperCase(), sell_price_sen: null, seat_height_prices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 100_000 }] }] as unknown as Product['skus'], ...over,
});
const combo = (id: string, baseModel: string, prices: Record<string, number | null>, over: Partial<SofaComboRule> = {}) => ({
  id, baseModel, modules: [['1A(LHF)']], tier: 'PRICE_2', sellingPricesByHeight: prices, tierPrices: {}, ...over,
}) as SofaComboRule;

describe('the list of sofas', () => {
  it('has every sofa with SKUs, and a row for the combos of one that is no longer there', () => {
    const rows = combosBySofa(
      [sofa('Booqit'), sofa('Bare', [], { skus: [] }), sofa('Pillow', [], { category: 'ACCESSORY' })],
      [combo('a', 'BOOQIT', { 24: 1 }), combo('b', 'GONE', { 24: 1 }), combo('c', 'GONE', { 28: 1 })],
    );
    expect(rows.map((r) => [r.product.name, r.combos.map((c) => c.id)])).toEqual([['Booqit', ['a']], ['GONE', ['b', 'c']]]);
  });

  it('shows the lowest Price 2, at the seat sizes the sofa sells', () => {
    const product = sofa('Booqit', ['24', '28']);
    const combos = [
      combo('a', 'BOOQIT', { 24: 449_000, 28: null }),
      combo('b', 'BOOQIT', { 28: 429_000, Flat: 100_000 }),
      combo('leather', 'BOOQIT', {}, { tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 99_000 }, pwpPricesByHeight: {} } } }),
    ];
    expect(lowestCombo({ product, combos })).toBe(429_000);
    expect(lowestCombo({ product, combos: combos.slice(2) })).toBeNull();
    expect(lowestCombo({ product: sofa('Booqit'), combos })).toBe(100_000);
  });
});

it('a combo shows every seat size the sofa sells, and any other it has a price at', () => {
  expect(heightsOf(combo('a', 'BOOQIT', { Flat: 1, 26: null }), ['28', '24'])).toEqual(['24', '28', 'Flat']);
});

it('its pieces add up with the accessories of the set, and not while one has no price', () => {
  const pillow = (sen: number | null) => sofa('Pillow', [], { id: 'p', category: 'FABRIC_ACCESSORY', model: { id: 'p', model_code: 'PIL', name: 'Pillow' } as never, skus: [{ model_id: 'p', code: 'PIL', name: 'Pillow', sell_price_sen: sen }] as never });
  const booqit = sofa('Booqit', ['24']);
  const set = combo('a', 'BOOQIT', { 24: 1 }, { accessories: [{ modelId: 'p', qty: 2 }] });
  expect(comboSofaData(booqit, [booqit, pillow(9_900)], [set]).partsSen(set, '24', 'PRICE_2')).toBe(119_800);
  expect(comboSofaData(booqit, [booqit, pillow(null)], [set]).partsSen(set, '24', 'PRICE_2')).toBeNull();
});
