import { describe, expect, it } from 'vitest';
import type { MfgProductRow } from './mfg-products-queries';
import { bodyOf, changedSen, changesSku, moduleRows, notOnPos, skuAfter, soldWhenBlank, undoOf, type SkuChange } from './sku-prices';
import type { SeatHeightPrice } from './seat-height-selling';

const sku = (module: string, seat_height_prices: SeatHeightPrice[] | null = [], more: Partial<MfgProductRow> = {}) => ({
  id: module, code: `BOOQIT-${module}`, base_model: 'BOOQIT', name: module, category: 'SOFA', pos_active: true,
  sell_price_sen: null, pwp_price_sen: null, seat_height_prices, ...more,
}) as MfgProductRow;
/** A price that has a cost beside it, as Houzs keeps them. */
const p2 = (height: string, sellingPriceSen: number | null, priceSen = 51_975): SeatHeightPrice => ({ height, tier: 'PRICE_2', priceSen, sellingPriceSen });
/** Everything in a list but the selling prices. */
const costs = (list: readonly SeatHeightPrice[] | null | undefined) => (list ?? []).map(({ height, tier, priceSen }) => ({ height, tier, priceSen }));

describe('moduleRows', () => {
  it('puts LHF and RHF in one row while all their prices are equal, whatever their costs', () => {
    const rows = moduleRows([sku('CNR'), sku('1A(RHF)', [p2('24', 149_000, 1)]), sku('1A(LHF)', [p2('24', 149_000, 2)]), sku('1A(P)(LHF)')]);
    expect(rows.map((r) => [r.name, r.hands, r.skus.map((s) => s.id), r.group])).toEqual([
      ['1A', ['LHF', 'RHF'], ['1A(LHF)', '1A(RHF)'], '1-seater'], ['1A(P)', ['LHF'], ['1A(P)(LHF)'], '1-seater'], ['CNR', [], ['CNR'], 'Others'],
    ]);
  });

  it('gives each a row of its own once one price differs, at any seat size or Price 1-4', () => {
    const other: SeatHeightPrice = { height: '28', tier: 'PRICE_4', sellingPriceSen: 299_000 };
    expect(moduleRows([sku('1A(LHF)', [p2('24', 149_000)]), sku('1A(RHF)', [p2('24', 149_000), other])]).map((r) => [r.name, r.hands])).toEqual([['1A', ['LHF']], ['1A', ['RHF']]]);
  });

  it('reads an old price without a Price 1-4 as Price 2, and a blank one as none', () => {
    expect(moduleRows([sku('1A(LHF)', [{ height: '24', sellingPriceSen: 149_000 }]), sku('1A(RHF)', [p2('24', 149_000), p2('28', null)])])).toHaveLength(1);
  });
});

describe('a changed price', () => {
  const seats = [p2('24', 149_000), { height: '24', tier: 'PRICE_3', priceSen: 70_000 }, p2('28', 159_000)] satisfies SeatHeightPrice[];
  const one = sku('1A(LHF)', seats);
  const to = (sen: number | null, size = '24', tier: 'PRICE_2' | 'PRICE_3' | 'PRICE_4' = 'PRICE_2'): SkuChange => ({ id: one.id, name: '1A LHF', seats: [{ size, tier, sen }] });

  it('sends the whole list back with that one selling price changed and every cost as it was', () => {
    const { seatHeightPrices } = bodyOf(to(159_000), one);
    expect(costs(seatHeightPrices)).toEqual(costs(seats));
    expect(seatHeightPrices!.map((p) => p.sellingPriceSen)).toEqual([159_000, undefined, 159_000]);
    expect(bodyOf(to(199_000, '24', 'PRICE_3'), one).seatHeightPrices![1]).toEqual({ height: '24', tier: 'PRICE_3', priceSen: 70_000, sellingPriceSen: 199_000 });
    expect(Object.keys(bodyOf(to(159_000), one))).toEqual(['seatHeightPrices']);
  });

  it('clears one with a null in its place: leaving it out would bring the old price back', () => {
    expect(bodyOf(to(null), one).seatHeightPrices).toEqual([{ ...seats[0], sellingPriceSen: null }, seats[1], seats[2]]);
  });

  it('starts a slot that is not there without making up a cost', () => {
    expect(bodyOf(to(259_000, '24', 'PRICE_4'), one).seatHeightPrices!.at(-1)).toEqual({ height: '24', tier: 'PRICE_4', sellingPriceSen: 259_000 });
  });

  it('can be put back', () => {
    const change: SkuChange = { ...to(159_000), seats: [{ size: '24', tier: 'PRICE_2', sen: 159_000 }, { size: '28', tier: 'PRICE_2', sen: null }] };
    const after = skuAfter(one, bodyOf(change, one));
    expect(skuAfter(after, bodyOf(undoOf(change, one), after)).seat_height_prices).toEqual(seats);
  });

  it('is the price and the PWP price of the others, where no PWP price is 0', () => {
    const king = sku('K', null, { category: 'MATTRESS', sell_price_sen: 169_000, pwp_price_sen: 149_000, base_price_sen: 80_000 });
    const change: SkuChange = { id: 'K', name: 'King', price: 179_000, pwp: null };
    expect(bodyOf(change, king)).toEqual({ sellPriceSen: 179_000, pwpPriceSen: 0 });
    expect(bodyOf({ id: 'K', name: 'King', pwp: 139_000 }, king)).toEqual({ pwpPriceSen: 139_000 });
    expect(undoOf(change, king)).toEqual({ id: 'K', name: 'King', price: 169_000, pwp: 149_000 });
  });

  it('is only worth saving when it is another price', () => {
    expect([changesSku(to(149_000), one), changesSku(to(150_000), one), changesSku(to(null, '24', 'PRICE_4'), one)]).toEqual([false, true, false]);
  });
});

describe('soldWhenBlank', () => {
  const skus = [sku('1A(LHF)', [p2('24', 149_000)]), sku('1A(RHF)', [p2('24', 159_000)]), sku('1NA')];

  it('is the price of a cheaper Price 1-4, and never the one being changed', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24'], 'PRICE_4')).toEqual({ low: 149_000, high: 149_000, tier: 'PRICE_2' });
    expect(soldWhenBlank(skus, ['1A(LHF)', '1A(RHF)'], ['24'], 'PRICE_3')).toEqual({ low: 149_000, high: 159_000, tier: 'PRICE_2' });
    expect(soldWhenBlank(skus, ['1A(LHF)', '1A(RHF)'], ['24'], 'PRICE_2')).toBeNull();
  });

  it('is the other hand’s, which a module without a price sells at', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24'], 'PRICE_2')).toEqual({ low: 159_000, high: 159_000, tier: 'PRICE_2' });
  });

  it('is nothing as soon as one of them has no other price', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)', '1NA'], ['24'], 'PRICE_4')).toBeNull();
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24', '28'], 'PRICE_4')).toBeNull();
  });
});

describe('changedSen', () => {
  it('adds RM as it is, and rounds a % so that the price ends in 90', () => {
    expect(changedSen(149_050, { way: 'rm', by: 100 })).toBe(159_050);
    expect(changedSen(149_000, { way: 'percent', by: 5 })).toBe(159_000);
    expect(changedSen(149_000, { way: 'percent', by: -10 })).toBe(139_000);
    expect(changedSen(150_050, { way: 'percent', by: 0 })).toBe(150_050);
  });

  it('leaves a price alone that rounding would take the other way', () => {
    expect(changedSen(9_900, { way: 'percent', by: 5 })).toBe(9_900);
    expect(changedSen(99_000, { way: 'percent', by: 5 })).toBe(99_000);
    expect(changedSen(15_000, { way: 'percent', by: -5 })).toBe(15_000);
  });

  it('never takes a price down to nothing: that would leave it blank', () => {
    expect(changedSen(9_000, { way: 'rm', by: -100 })).toBeNull();
    expect(changedSen(10_000, { way: 'rm', by: -100 })).toBeNull();
    expect(changedSen(4_000, { way: 'percent', by: -5 })).toBeNull();
  });
});

describe('notOnPos', () => {
  const model = { active: true, allowed_options: { compartments: ['1A(LHF)', 'CNR'] } } as never;
  it('is an SKU off the shelf, and a module that is off in Modular', () => {
    const skus = [sku('1A(LHF)'), sku('1A(RHF)'), sku('CNR', [], { pos_active: false })];
    expect(notOnPos({ model, category: 'SOFA' }, skus).map((s) => s.id)).toEqual(['1A(RHF)', 'CNR']);
    expect(notOnPos({ model, category: 'MATTRESS' }, skus).map((s) => s.id)).toEqual(['CNR']);
  });
});
