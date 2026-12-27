import { describe, expect, it } from 'vitest';
import type { SofaComboRow } from '@2990s/shared';
import { orderedBedframePrices, orderedSofaPrices, type OrderedSofa } from './sofa-fabric-change';
import { cellsFromComboModules } from './sofa-combo-cells';
import { bedframeTierOfFabric, comboTierPricesOf, comboTierPricesToSave, fabricLevel, sofaTierOfFabric, SOFA_TIER_CODE, SOFA_TIER_NAME, SOFA_TIER_SHORT } from './sofa-price-tiers';
import { sofaModuleCharges, whenBlank } from './products/sofa-tier-charges';
import type { SofaComboRule } from './products/sofa-combos-queries';

/* Owner 2026-12-25 and 12-27: a sofa and a bedframe have a price at each of Price 1-6,
   and the fabric chosen decides which one is charged. A blank one is not sold. */
const seat = (p2: number, p4?: number) => [
  { height: '24', tier: 'PRICE_2' as const, sellingPriceSen: p2 },
  ...(p4 ? [{ height: '24', tier: 'PRICE_4' as const, sellingPriceSen: p4 }] : []),
];
const sku = (module: string, prices: ReturnType<typeof seat>) => (
  { code: `TANNAH-${module}`, base_model: 'TANNAH', sell_price_sen: null, seat_height_prices: prices });
const LEATHER_ARMS = [sku('2A(LHF)', seat(200_000, 500_000)), sku('2A(RHF)', seat(200_000)), sku('L(RHF)', seat(150_000))];
const combo = (over: Partial<SofaComboRule> = {}): SofaComboRule => ({
  id: 'c1', baseModel: 'TANNAH', modules: [['2A(LHF)'], ['L(RHF)']], tier: 'PRICE_2', customerId: null, pricesByHeight: {},
  sellingPricesByHeight: { 24: 299_000 }, tierPrices: {}, label: null, effectiveFrom: '2020-01-01', deletedAt: null, notes: '', createdAt: '', updatedAt: '', createdBy: null, ...over,
});

it('calls the levels Price 1 to 6: full leather, kept as PRICE_4 since 2026-12-25, is Price 5', () => {
  expect(Object.values(SOFA_TIER_SHORT)).toEqual(['P1', 'P2', 'P3 (HL)', 'P4 (HTL)', 'P5 (FL)', 'P6 (FTL)']);
  expect([SOFA_TIER_NAME.PRICE_4, SOFA_TIER_NAME.PRICE_HTL, SOFA_TIER_NAME.PRICE_FTL]).toEqual(['Price 5 (FL)', 'Price 4 (HTL)', 'Price 6 (FTL)']);
  expect([SOFA_TIER_CODE.PRICE_4, SOFA_TIER_CODE.PRICE_HTL]).toEqual(['P5', 'P4']);
});

describe('the level a fabric sells at', () => {
  const library = [{ id: 'EM', sofaPriceTier: 'PRICE_4' as const, bedframePriceTier: 'PRICE_3' as const }, { id: 'NEW' }];
  const colours = [
    { colourId: 'EM-01', sofaPriceTier: 'PRICE_1' as const, bedframePriceTier: 'PRICE_FTL' as const },
    { colourId: 'EM-02', sofaPriceTier: null, bedframePriceTier: null },
  ];
  it('is its colour’s, its series’ while the colour is open, and the ordinary Price 2 otherwise', () => {
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: 'EM-01' }, library, colours)).toBe('PRICE_1');
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: null }, library, colours)).toBe('PRICE_4');
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: 'EM-02' }, library, colours)).toBe('PRICE_2');
    expect(sofaTierOfFabric({ fabricId: 'NEW', colourId: null }, library, colours)).toBe('PRICE_2');
    expect(sofaTierOfFabric(null, library, colours)).toBe('PRICE_2');
  });
  it('is a bedframe’s own, which may be another than a sofa’s', () => {
    expect(bedframeTierOfFabric({ fabricId: 'EM', colourId: 'EM-01' }, library, colours)).toBe('PRICE_FTL');
    expect(bedframeTierOfFabric({ fabricId: 'EM', colourId: null }, library, colours)).toBe('PRICE_3');
    expect(bedframeTierOfFabric(null, library, colours)).toBe('PRICE_2');
  });
  it('follows the sofa’s until a bedframe’s is set, and Houzs’s cost tier until a sofa’s is', () => {
    const row = { sofa_price_tier: 'PRICE_3' as const };
    expect([fabricLevel(row, 'SOFA'), fabricLevel(row, 'BEDFRAME')]).toEqual(['PRICE_3', 'PRICE_3']);
    const set = { ...row, pos_sofa_price_tier: 'PRICE_4' as const };
    expect([fabricLevel(set, 'SOFA'), fabricLevel(set, 'BEDFRAME')]).toEqual(['PRICE_4', 'PRICE_4']);
    const apart = { ...set, pos_bedframe_price_tier: 'PRICE_2' as const };
    expect([fabricLevel(apart, 'SOFA'), fabricLevel(apart, 'BEDFRAME')]).toEqual(['PRICE_4', 'PRICE_2']);
    expect(fabricLevel({ sofa_price_tier: null }, 'SOFA')).toBe('PRICE_2');
  });
});

describe('what a blank price means in SKU Master', () => {
  it('is its other hand’s price at that level, and never another level’s', () => {
    const charged = sofaModuleCharges(LEATHER_ARMS);
    expect(charged(LEATHER_ARMS[1]!, '24', 'PRICE_4')).toBe(500_000); // 2A(RHF), priced as 2A(LHF)
    expect(charged(LEATHER_ARMS[2]!, '24', 'PRICE_4')).toBeNull(); // L(RHF) has Price 2 only
    expect(charged(LEATHER_ARMS[1]!, '24', 'PRICE_3')).toBeNull();
    expect(charged(LEATHER_ARMS[0]!, '24', 'PRICE_1')).toBeNull();
    expect(charged(LEATHER_ARMS[1]!, '28', 'PRICE_4')).toBeNull();
  });

  it('is only sold in a set where a combo with it is priced at that seat size and level, and otherwise not sold', () => {
    const priced = combo({ label: 'Corner set', tierPrices: { PRICE_HTL: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: {} } } });
    const means = whenBlank(LEATHER_ARMS, [priced]);
    expect(means(LEATHER_ARMS[2]!, '24', 'PRICE_HTL')).toEqual({ sets: ['Corner set'] });
    expect(means(LEATHER_ARMS[2]!, '28', 'PRICE_HTL')).toBeNull();
    expect(means(LEATHER_ARMS[2]!, '24', 'PRICE_3')).toBeNull();
    expect(means(LEATHER_ARMS[1]!, '24', 'PRICE_4')).toEqual({ sen: 500_000 });
    // Deleted, or not in force yet.
    for (const gone of [{ deletedAt: '2026-12-01' }, { effectiveFrom: '2999-01-01' }]) expect(whenBlank(LEATHER_ARMS, [{ ...priced, ...gone }])(LEATHER_ARMS[2]!, '24', 'PRICE_HTL')).toBeNull();
  });
});

it('a combo is saved with every level by name, the blank ones empty', () => {
  const at = { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: {} };
  const empty = { sellingPricesByHeight: {}, pwpPricesByHeight: {} };
  expect(comboTierPricesToSave({ PRICE_4: at }, 'PRICE_2')).toEqual({ PRICE_1: empty, PRICE_3: empty, PRICE_HTL: empty, PRICE_4: at, PRICE_FTL: empty });
});

describe('a new fabric on a sofa already ordered', () => {
  const model = {
    modelCode: 'TANNAH',
    sellingRows: [...LEATHER_ARMS.slice(0, 2), sku('L(RHF)', seat(150_000, 150_000))].map((r) => ({ code: r.code, sellPriceSen: null, seatHeightPrices: r.seat_height_prices })),
  };
  const toEngine = (r: SofaComboRule): SofaComboRow => ({ ...r, pricesByHeight: r.sellingPricesByHeight, tierPrices: comboTierPricesOf(r.tierPrices) });
  const sofa = (variants: Record<string, unknown> = {}, over: Partial<OrderedSofa> = {}): OrderedSofa => ({
    itemCode: 'TANNAH-2A(LHF)', variants: { seatHeight: '24', ...variants }, isPwp: false,
    buildCells: cellsFromComboModules([['2A(LHF)'], ['L(RHF)']], '24'), ...over,
  });

  it('moves it by the difference between the two levels’ prices, and not at all within one level', () => {
    const prices = orderedSofaPrices(sofa(), model, [toEngine(combo())]);
    expect(prices.change('PRICE_2', 'PRICE_4')).toEqual({ rm: 6_500 - 2_990 });
    expect(prices.change('PRICE_4', 'PRICE_4')).toEqual({ rm: 0 });
    expect(prices.extraRM('PRICE_4')).toBe(3_510);
  });

  it('is refused where the new fabric has no price for the sofa, and says which module', () => {
    const prices = orderedSofaPrices(sofa(), model, [toEngine(combo())]);
    expect(prices.extraRM('PRICE_3')).toBe('unsold');
    expect(prices.change('PRICE_2', 'PRICE_3')).toEqual({ no: '2A(LHF) and L(RHF) have no price at 24″ in this fabric (Price 3 HL). Choose another fabric, or set the price in SKU Master.' });
  });

  it('works back from the level it was sold at, not from what its old fabric is today', () => {
    const leather = orderedSofaPrices(sofa({ sofaPriceTier: 'PRICE_4' }), model, [toEngine(combo())]);
    expect(leather.change('PRICE_4', 'PRICE_2')).toEqual({ rm: 2_990 - 6_500 });
    const soldAtPrice2 = orderedSofaPrices(sofa(), model, [toEngine(combo())]);
    expect(soldAtPrice2.change('PRICE_4', 'PRICE_2')).toEqual({ rm: 0 });
  });

  it('moves a redeemed voucher between its voucher prices', () => {
    const reward = combo({
      pwpPricesByHeight: { 24: 199_000 },
      tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: { 24: 399_000 } } },
    });
    expect(orderedSofaPrices(sofa({ pwp: true }, { isPwp: true }), model, [toEngine(reward)]).change('PRICE_2', 'PRICE_4')).toEqual({ rm: 2_000 });
  });

  it('reads a line that is the whole sofa from its own module', () => {
    const { buildCells: _none, ...single } = sofa();
    expect(orderedSofaPrices(single, model, []).change('PRICE_2', 'PRICE_4')).toEqual({ rm: 3_000 });
  });
});

describe('a new fabric on a bedframe already ordered', () => {
  const king = { name: 'Hilton King', sell_price_sen: 299_000, pwp_price_sen: 149_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 459_000 }, PRICE_FTL: { sellingPriceSen: 559_000, pwpPriceSen: 349_000 } } };
  it('moves it by the difference between the two levels, voucher prices for one bought with a voucher', () => {
    const own = orderedBedframePrices({ variants: {}, isPwp: false }, king);
    expect([own.change('PRICE_2', 'PRICE_4'), own.extraRM('PRICE_4')]).toEqual([{ rm: 1_600 }, 1_600]);
    expect(orderedBedframePrices({ variants: { bedframePriceTier: 'PRICE_4' }, isPwp: false }, king).change('PRICE_4', 'PRICE_FTL')).toEqual({ rm: 1_000 });
    expect(orderedBedframePrices({ variants: {}, isPwp: true }, king).change('PRICE_2', 'PRICE_FTL')).toEqual({ rm: 2_000 });
  });
  it('is refused where it has no price in the new fabric', () => {
    expect(orderedBedframePrices({ variants: {}, isPwp: false }, king).change('PRICE_2', 'PRICE_3')).toEqual({ no: 'Hilton King has no price in this fabric (Price 3 HL). Choose another fabric, or set the price in SKU Master.' });
    expect(orderedBedframePrices({ variants: {}, isPwp: true }, king).change('PRICE_2', 'PRICE_4')).toEqual({ no: 'Hilton King has no PWP price in this fabric (Price 5 FL). Choose another fabric, or set the price in SKU Master.' });
  });
});
