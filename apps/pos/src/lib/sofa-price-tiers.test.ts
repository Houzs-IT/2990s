import { describe, expect, it } from 'vitest';
import type { SofaComboRow } from '@2990s/shared';
import { orderedSofaPrices, type OrderedSofa } from './sofa-fabric-change';
import { cellsFromComboModules } from './sofa-combo-cells';
import { comboTierPricesOf, sofaTierOfFabric } from './sofa-price-tiers';
import { sofaComboCharges, sofaModuleCharges } from './products/sofa-tier-charges';
import type { SofaComboRule } from './products/sofa-combos-queries';

/* Owner 2026-12-25: a sofa has its own price at Price 1-4, and the fabric chosen
   decides which one it sells at. */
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

describe('the tier a fabric sells a sofa at', () => {
  const library = [{ id: 'EM', sofaPriceTier: 'PRICE_4' as const }, { id: 'NEW' }];
  const colours = [{ colourId: 'EM-01', sofaPriceTier: 'PRICE_1' as const }, { colourId: 'EM-02', sofaPriceTier: null }];
  it('is its colour’s, its series’ while the colour is open, and the ordinary Price 2 otherwise', () => {
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: 'EM-01' }, library, colours)).toBe('PRICE_1');
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: null }, library, colours)).toBe('PRICE_4');
    expect(sofaTierOfFabric({ fabricId: 'EM', colourId: 'EM-02' }, library, colours)).toBe('PRICE_2');
    expect(sofaTierOfFabric({ fabricId: 'NEW', colourId: null }, library, colours)).toBe('PRICE_2');
    expect(sofaTierOfFabric(null, library, colours)).toBe('PRICE_2');
  });
});

describe('what a blank price sells at', () => {
  it('is the module’s price at the nearest cheaper tier, or its other hand’s at this one', () => {
    const charged = sofaModuleCharges(LEATHER_ARMS);
    expect(charged(LEATHER_ARMS[2]!, '24', 'PRICE_4')).toBe(150_000);
    expect(charged(LEATHER_ARMS[1]!, '24', 'PRICE_4')).toBe(500_000);
    expect(charged(LEATHER_ARMS[1]!, '24', 'PRICE_3')).toBe(200_000);
    expect(charged(LEATHER_ARMS[0]!, '24', 'PRICE_1')).toBe(200_000);
    expect(charged(LEATHER_ARMS[1]!, '28', 'PRICE_4')).toBeNull();
  });

  it('is the combo’s cheaper price, until a module has a price of its own in that fabric', () => {
    const plain = [sku('2A(LHF)', seat(200_000)), sku('L(RHF)', seat(150_000))];
    expect(sofaComboCharges(plain, [combo()])(combo(), '24', 'PRICE_4')).toBe(299_000);
    expect(sofaComboCharges(plain, [combo()])(combo(), '24', 'PRICE_1')).toBe(299_000);
    expect(sofaComboCharges(LEATHER_ARMS, [combo()])(combo(), '24', 'PRICE_4')).toBe(650_000);
    const priced = combo({ tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: {} } } });
    expect(sofaComboCharges(LEATHER_ARMS, [priced])(priced, '24', 'PRICE_4')).toBe(599_000);
  });

  it('is not guessed for a set whose accessories would then be charged one by one', () => {
    const set = combo({ accessories: [{ modelId: 'cushion', qty: 2 }] });
    expect(sofaComboCharges(LEATHER_ARMS, [set])(set, '24', 'PRICE_3')).toBe(299_000);
    expect(sofaComboCharges(LEATHER_ARMS, [set])(set, '24', 'PRICE_4')).toBeNull();
  });
});

describe('a new fabric on a sofa already ordered', () => {
  const model = {
    modelCode: 'TANNAH',
    sellingRows: LEATHER_ARMS.map((r) => ({ code: r.code, sellPriceSen: null, seatHeightPrices: r.seat_height_prices })),
  };
  const toEngine = (r: SofaComboRule): SofaComboRow => ({ ...r, pricesByHeight: r.sellingPricesByHeight, tierPrices: comboTierPricesOf(r.tierPrices) });
  const sofa = (variants: Record<string, unknown> = {}, over: Partial<OrderedSofa> = {}): OrderedSofa => ({
    itemCode: 'TANNAH-2A(LHF)', variants: { seatHeight: '24', ...variants }, isPwp: false,
    buildCells: cellsFromComboModules([['2A(LHF)'], ['L(RHF)']], '24'), ...over,
  });

  it('moves it by the difference between the two tiers’ prices, and not at all within one tier', () => {
    const prices = orderedSofaPrices(sofa(), model, [toEngine(combo())]);
    expect(prices.changeRM('PRICE_2', 'PRICE_4')).toBe(6_500 - 2_990);
    expect(prices.changeRM('PRICE_4', 'PRICE_4')).toBe(0);
    expect(prices.changeRM('PRICE_1', 'PRICE_3')).toBe(0);
    expect(prices.extraRM('PRICE_4')).toBe(3_510);
  });

  it('works back from the tier it was sold at, not from what its old fabric is today', () => {
    const leather = orderedSofaPrices(sofa({ sofaPriceTier: 'PRICE_4' }), model, [toEngine(combo())]);
    expect(leather.changeRM('PRICE_4', 'PRICE_2')).toBe(2_990 - 6_500);
    const soldBeforeLeatherPrices = orderedSofaPrices(sofa(), model, [toEngine(combo())]);
    expect(soldBeforeLeatherPrices.changeRM('PRICE_4', 'PRICE_2')).toBe(0);
  });

  it('moves a redeemed voucher between its voucher prices', () => {
    const reward = combo({
      pwpPricesByHeight: { 24: 199_000 },
      tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: { 24: 399_000 } } },
    });
    expect(orderedSofaPrices(sofa({ pwp: true }, { isPwp: true }), model, [toEngine(reward)]).changeRM('PRICE_2', 'PRICE_4')).toBe(2_000);
  });

  it('reads a line that is the whole sofa from its own module', () => {
    const { buildCells: _none, ...single } = sofa();
    expect(orderedSofaPrices(single, model, []).changeRM('PRICE_2', 'PRICE_4')).toBe(3_000);
  });
});
