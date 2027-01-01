import { describe, expect, it } from 'vitest';
import type { MfgProductRow } from './mfg-products-queries';
import { atLevel, bodyOf, changedSen, changesSku, moduleRows, notOnPos, offeredSizes, isPriceClash, ontoPricesNow, skuAfter, soldWhenBlank, undoOf, type SkuChange } from './sku-prices';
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

  it('gives each a row of its own once one price differs, at any seat size or Price 1-6', () => {
    const other: SeatHeightPrice = { height: '28', tier: 'PRICE_4', sellingPriceSen: 299_000 };
    expect(moduleRows([sku('1A(LHF)', [p2('24', 149_000)]), sku('1A(RHF)', [p2('24', 149_000), other])]).map((r) => [r.name, r.hands])).toEqual([['1A', ['LHF']], ['1A', ['RHF']]]);
  });

  it('reads an old price without a level as Price 2, and a blank one as none', () => {
    expect(moduleRows([sku('1A(LHF)', [{ height: '24', sellingPriceSen: 149_000 }]), sku('1A(RHF)', [p2('24', 149_000), p2('28', null)])])).toHaveLength(1);
  });
});

describe('a changed price', () => {
  const seats = [p2('24', 149_000), { height: '24', tier: 'PRICE_3', priceSen: 70_000 }, p2('28', 159_000)] satisfies SeatHeightPrice[];
  const one = sku('1A(LHF)', seats);
  const to = (sen: number | null, size = '24', tier: 'PRICE_2' | 'PRICE_3' | 'PRICE_4' = 'PRICE_2'): SkuChange => ({ id: one.id, name: '1A LHF', seen: one, seats: [{ size, tier, sen }] });

  it('sends the whole list back with that one selling price changed and every cost as it was', () => {
    const { seatHeightPrices } = bodyOf(to(159_000), one);
    expect(costs(seatHeightPrices)).toEqual(costs(seats));
    expect(seatHeightPrices!.map((p) => p.sellingPriceSen)).toEqual([159_000, undefined, 159_000]);
    expect(bodyOf(to(199_000, '24', 'PRICE_3'), one).seatHeightPrices![1]).toEqual({ height: '24', tier: 'PRICE_3', priceSen: 70_000, sellingPriceSen: 199_000 });
    expect(Object.keys(bodyOf(to(159_000), one))).toEqual(['seatHeightPrices', 'was']);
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
    const change: SkuChange = { id: 'K', name: 'King', seen: king, price: 179_000, pwp: null };
    expect(bodyOf(change, king)).toEqual({ sellPriceSen: 179_000, pwpPriceSen: 0, was: { sellPriceSen: 169_000, pwpPriceSen: 149_000 } });
    expect(bodyOf({ id: 'K', name: 'King', seen: king, pwp: 139_000 }, king)).toEqual({ pwpPriceSen: 139_000, was: { pwpPriceSen: 149_000 } });
    expect(undoOf(change, king)).toMatchObject({ id: 'K', name: 'King', price: 169_000, pwp: 149_000, seen: { sell_price_sen: 179_000, pwp_price_sen: 0 } });
  });

  it('is only worth saving when it is another price', () => {
    expect([changesSku(to(149_000), one), changesSku(to(150_000), one), changesSku(to(null, '24', 'PRICE_4'), one)]).toEqual([false, true, false]);
  });
});

describe('a price someone else may have changed meanwhile', () => {
  const shown = sku('1A(LHF)', [p2('24', 149_000), p2('28', 159_000)]);
  const change: SkuChange = { id: shown.id, name: '1A LHF', seen: shown, seats: [{ size: '24', tier: 'PRICE_2', sen: 169_000 }] };
  /** Read again before it is sent: another seat size, another level and a cost are new. */
  const now = sku('1A(LHF)', [p2('24', 149_000), p2('28', 199_000, 60_000), { height: '28', tier: 'PRICE_4', sellingPriceSen: 299_000 }]);
  const refusal = (...clashes: object[]) => new Error(`409 : ${JSON.stringify({ error: 'price_changed', reason: 'It is now RM 1,790.00.', clashes })}`);

  it('is sent with what the person saw, and differs from it in that one price only', () => {
    const { seatHeightPrices, was } = bodyOf(change, now);
    expect(was.seatHeightPrices).toEqual(now.seat_height_prices);
    expect(seatHeightPrices!.filter((p, i) => JSON.stringify(p) !== JSON.stringify(was.seatHeightPrices![i]))).toEqual([p2('24', 169_000)]);
  });

  it('is held against what the person saw, never against what was read again', () => {
    const changed = { ...now, seat_height_prices: [p2('24', 179_000)] };
    expect(bodyOf(change, changed).was.seatHeightPrices).toEqual([p2('24', 149_000)]);
  });

  it('takes the price there now as the one it replaces, once the person was told', () => {
    const again = ontoPricesNow(change, refusal({ field: 'seatHeightPrices', height: '24', tier: 'PRICE_2', part: 'sellingPriceSen', current: 179_000 }));
    expect(again.seats).toEqual(change.seats);
    expect(again.seen.seat_height_prices).toEqual([p2('24', 179_000), p2('28', 159_000)]);

    const bed: SkuChange = { id: 'K', name: 'King', seen: sku('K', null, { sell_price_sen: 1, pwp_price_sen: 2, pos_tier_prices: { PRICE_4: { sellingPriceSen: 3, pwpPriceSen: 4 } } }), price: 9, pwp: 9 };
    expect(ontoPricesNow(bed, refusal(
      { field: 'sellPriceSen', current: null }, { field: 'pwpPriceSen', current: 20 }, { field: 'posTierPrices', tier: 'PRICE_4', part: 'pwpPriceSen', current: 40 },
    )).seen).toMatchObject({ sell_price_sen: null, pwp_price_sen: 20, pos_tier_prices: { PRICE_4: { sellingPriceSen: 3, pwpPriceSen: 40 } } });
  });

  it('stays as it is after any other refusal', () => {
    for (const error of [new Error('Failed to fetch'), new Error('403 : {"error":"forbidden"}'), new Error('502 : {not json')]) {
      expect(isPriceClash(error)).toBe(false);
      expect(ontoPricesNow(change, error)).toBe(change);
    }
  });
});

describe('a bedframe’s price at a level of its own', () => {
  const king = sku('K', null, { category: 'BEDFRAME', sell_price_sen: 169_000, pwp_price_sen: 149_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 299_000, pwpPriceSen: 249_000 } } });
  const to = (over: Partial<SkuChange>): SkuChange => ({ id: 'K', name: 'King', seen: king, ...over });

  it('is the SKU’s own two prices at Price 2, and is named by its level at the others', () => {
    expect(atLevel('PRICE_2', { price: 179_000 })).toEqual({ price: 179_000 });
    expect(bodyOf(to(atLevel('PRICE_2', { price: 179_000 })), king)).toEqual({ sellPriceSen: 179_000, was: { sellPriceSen: 169_000 } });
    expect(bodyOf(to(atLevel('PRICE_HTL', { price: 259_000, pwp: null })), king)).toEqual({ posTierPrices: { PRICE_HTL: { sellingPriceSen: 259_000, pwpPriceSen: null } }, was: { posTierPrices: { PRICE_HTL: {} } } });
  });

  it('leaves its other price and the other levels as they were, and can be put back', () => {
    const change = to({ levels: [{ tier: 'PRICE_4', price: 319_000 }, { tier: 'PRICE_FTL', price: 399_000 }] });
    const after = skuAfter(king, bodyOf(change, king));
    expect(after.pos_tier_prices).toEqual({ PRICE_4: { sellingPriceSen: 319_000, pwpPriceSen: 249_000 }, PRICE_FTL: { sellingPriceSen: 399_000 } });
    expect(undoOf(change, king).levels).toEqual([{ tier: 'PRICE_4', price: 299_000 }, { tier: 'PRICE_FTL', price: null }]);
    expect(after.sell_price_sen).toBe(169_000);
  });

  it('is only worth saving when it is another price', () => {
    const differs = (tier: 'PRICE_4' | 'PRICE_3', price: number | null) => changesSku(to({ levels: [{ tier, price }] }), king);
    expect([differs('PRICE_4', 299_000), differs('PRICE_4', 300_000), differs('PRICE_3', null), differs('PRICE_3', 1)]).toEqual([false, true, false, true]);
  });
});

describe('soldWhenBlank', () => {
  const skus = [sku('1A(LHF)', [p2('24', 149_000)]), sku('1A(RHF)', [p2('24', 159_000)]), sku('1NA', [p2('24', 99_000)])];

  it('is the other hand’s price, which a module without one sells at', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24'], 'PRICE_2')).toEqual({ low: 159_000, high: 159_000 });
  });

  it('is never another level’s, nor the one being changed', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24'], 'PRICE_4')).toBeNull();
    expect(soldWhenBlank(skus, ['1A(LHF)', '1A(RHF)'], ['24'], 'PRICE_2')).toBeNull();
  });

  it('is nothing as soon as one of them has no other price', () => {
    expect(soldWhenBlank(skus, ['1A(LHF)', '1NA'], ['24'], 'PRICE_2')).toBeNull();
    expect(soldWhenBlank(skus, ['1A(LHF)'], ['24', '28'], 'PRICE_2')).toBeNull();
  });
});

it('offeredSizes: a sofa module is on the POS at the seat sizes its Model sells, and at none while it is off in Modular', () => {
  const model = { active: true, allowed_options: { sizes: ['24', '28'], compartments: ['1A(LHF)'] } } as never;
  const product = { id: 'm', name: 'Booqit', code: null, category: 'SOFA', photoUrl: null, model, skus: [sku('1A(LHF)', [p2('35', 1)]), sku('CNR', [p2('24', 1)])] };
  const at = offeredSizes([product, { ...product, id: 'b', category: 'BEDFRAME' }]);
  expect([[...at.get('1A(LHF)')!], [...at.get('CNR')!]]).toEqual([['24', '28'], []]);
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
