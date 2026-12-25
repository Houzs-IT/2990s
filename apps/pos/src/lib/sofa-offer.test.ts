import { describe, expect, it } from 'vitest';
import { SOFA_PRICE_TIERS, computeSofaPrice, type Cell, type SofaComboRow, type SofaPriceTier, type SofaProductPricing } from '@2990s/shared';
import { describeUncharged, sofaOffer, unchargedModules } from './sofa-offer';

/** Prices as the Configurator hands them over: only modules priced at `height`. */
const pricing = (
  prices: Record<string, number>,
  combos: SofaComboRow[] = [],
  height = '36',
): SofaProductPricing => ({
  compartments: Object.entries(prices).map(([compartmentId, rm]) => ({ compartmentId, active: true, priceSen: rm * 100 })),
  bundles: [], reclinerUpgradeSen: 0, combos, fabricTier: 'PRICE_1', comboHeight: height, baseModel: '',
});

const combo = (modules: string[][], prices: Record<string, number | null>, over: Partial<SofaComboRow> = {}): SofaComboRow => ({
  id: modules.map((s) => s.join('/')).join('+'), baseModel: '9081', modules, accessories: [], tier: 'PRICE_1', customerId: null,
  pricesByHeight: Object.fromEntries(Object.entries(prices).map(([h, rm]) => [h, rm == null ? null : rm * 100])),
  effectiveFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', deletedAt: null, label: null, ...over,
});

const ONE_TWO = [['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)']];
const TICKED = ['1S', '2S', '1NA', '1A(LHF)', '1A(RHF)', '2A(LHF)', '2A(RHF)', 'L(LHF)', 'L(RHF)'];
const shown = (offer: ReturnType<typeof sofaOffer>) => Object.fromEntries(offer.prices);

/* Owner 2026-12-25: a compartment shows on the tablet only when it is on in
   Modular AND the system can charge for it: it has a price at that seat size, or
   it is part of a combo that has one. Then it reads TBC. */
describe('sofaOffer · what the Custom build may offer at one seat size', () => {
  it('9081 at 36": everything is on in Modular, only the 2S has a price, so only the 2S shows', () => {
    expect(shown(sofaOffer(TICKED, '36', pricing({ '2S': 2990 })))).toEqual({ '2S': 299_000 });
  });

  it('a combo priced at that seat size brings its pieces back, without a price of their own', () => {
    const offer = sofaOffer(TICKED, '36', pricing({ '2S': 2990 }, [combo(ONE_TWO, { 36: 3990 })]));
    expect(shown(offer)).toEqual({
      '2S': 299_000, '1A(LHF)': null, '1A(RHF)': null, '2A(LHF)': null, '2A(RHF)': null,
    });
  });

  it('a combo priced only at another seat size does not', () => {
    expect(shown(sofaOffer(TICKED, '36', pricing({ '2S': 2990 }, [combo(ONE_TWO, { 30: 3990, 36: null })])))).toEqual({ '2S': 299_000 });
  });

  it('a piece off in Modular stays off, priced or in a combo', () => {
    const offer = sofaOffer(['1A(LHF)', '2A(RHF)'], '36', pricing({ '3S': 3190 }, [combo(ONE_TWO, { 36: 3990 })]));
    expect(shown(offer)).toEqual({ '1A(LHF)': null, '2A(RHF)': null });
  });

  it('a combo that cannot be finished with what is on brings nothing', () => {
    // The combo needs a 2A and no 2A is on.
    expect(shown(sofaOffer(['1A(LHF)', '1A(RHF)', '2S'], '36', pricing({ '2S': 2990 }, [combo(ONE_TWO, { 36: 3990 })])))).toEqual({ '2S': 299_000 });
    // CURVE is on, but the canvas cannot draw it.
    expect(shown(sofaOffer(['6FT', 'CURVE'], '36', pricing({}, [combo([['6FT'], ['CURVE']], { 36: 4990 })])))).toEqual({});
  });

  it('a combo that is deleted, not in force yet or at RM 0 brings nothing', () => {
    const off = [
      combo(ONE_TWO, { 36: 3990 }, { deletedAt: '2026-12-01T00:00:00Z' }),
      combo(ONE_TWO, { 36: 3990 }, { effectiveFrom: '2999-01-01' }),
      combo(ONE_TWO, { 36: 0 }),
    ];
    for (const c of off) expect(shown(sofaOffer(TICKED, '36', pricing({}, [c])))).toEqual({});
  });

  it('a combo that includes sofa accessories counts only where they can be added', () => {
    const set = combo([['1B(LHF)', '1B(RHF)'], ['L(LHF)', 'L(RHF)']], { 36: 3990 }, { accessories: [{ modelId: 'cushion', qty: 2 }] });
    const ticked = ['1B(LHF)', '1B(RHF)', 'L(LHF)', 'L(RHF)'];
    const priced = pricing({ '1B(LHF)': 1690, '1B(RHF)': 1690 }, [set]);
    expect(shown(sofaOffer(ticked, '36', priced, (id) => id === 'cushion'))).toMatchObject({ 'L(LHF)': null, 'L(RHF)': null });
    expect(sofaOffer(ticked, '36', priced).prices.has('L(LHF)')).toBe(false);
  });

  it('a piece priced on one hand is priced on the other, as the total is', () => {
    expect(shown(sofaOffer(['L(LHF)', 'L(RHF)'], '36', pricing({ 'L(LHF)': 990 })))).toEqual({ 'L(LHF)': 99_000, 'L(RHF)': 99_000 });
  });

  it('keeps a part-ringgit price exact', () => {
    expect(shown(sofaOffer(['2S'], '36', pricing({ '2S': 2990.5 })))).toEqual({ '2S': 299_050 });
  });
});

const row = (...ids: string[]): Cell[] => {
  const width: Record<string, number> = { '1A(LHF)': 95, '1A(RHF)': 95, '2A(LHF)': 158, '2A(RHF)': 158, '1NA': 75, '2S': 174 };
  let x = 0;
  return ids.map((moduleId, i) => { const cell: Cell = { id: `c${i}`, moduleId, x, y: 0, rot: 0 }; x += width[moduleId] ?? 95; return cell; });
};
const uncharged = (cells: Cell[], p: SofaProductPricing) => unchargedModules(computeSofaPrice(cells, '24', p).groups, cells, '24', p);

describe('unchargedModules · what is on the canvas and nothing charges for', () => {
  const at24 = (prices: Record<string, number>, combos: SofaComboRow[] = []) => pricing(prices, combos, '24');

  it('nothing, when every module has a price', () => {
    expect(uncharged(row('1A(LHF)', '2A(RHF)'), at24({ '1A(LHF)': 1390, '2A(RHF)': 2090 }))).toEqual([]);
  });

  it('nothing, when a combo covers the ones without a price', () => {
    expect(uncharged(row('1A(LHF)', '2A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual([]);
  });

  it('the piece left over beside the combo', () => {
    // 1A + 1NA + 2A: the combo covers 1A + 2A, and 1NA has no price of its own.
    expect(uncharged(row('1A(LHF)', '1NA', '2A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual(['1NA']);
    expect(uncharged(row('1A(LHF)', '1NA', '2A(RHF)'), at24({ '1NA': 990 }, [combo(ONE_TWO, { 24: 2990 })]))).toEqual([]);
  });

  it('each module once, when the build completes no combo', () => {
    expect(uncharged(row('1A(LHF)', '1NA', '1NA', '1A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual(['1A(LHF)', '1NA', '1A(RHF)']);
  });
});

/* A sofa sells at the price of its fabric's tier, else at the nearest cheaper one
   (owner 2026-12-25). What shows follows the chosen fabric the same way. */
describe('sofaOffer · in a fabric of a dearer tier', () => {
  type ByTier = Partial<Record<SofaPriceTier, number>>;
  const inFabric = (fabricTier: SofaPriceTier, modules: Record<string, ByTier>, combos: SofaComboRow[]): SofaProductPricing => ({
    ...pricing({}, combos, '24'), fabricTier,
    compartments: Object.entries(modules).map(([compartmentId, { PRICE_1 = 0, ...dearer }]) => ({
      compartmentId, active: true, priceSen: PRICE_1 * 100,
      tierPricesSen: Object.fromEntries(Object.entries(dearer).map(([t, rm]) => [t, rm * 100])),
    })),
  });
  const setAt = (prices: ByTier): SofaComboRow => combo(ONE_TWO, { 24: prices.PRICE_1 ?? null }, {
    tierPrices: Object.fromEntries(Object.entries(prices).filter(([t]) => t !== 'PRICE_1').map(([t, rm]) => [t, { pricesByHeight: { 24: rm * 100 } }])),
  });
  const at24 = (p: SofaProductPricing) => shown(sofaOffer(['1A(LHF)', '2A(RHF)'], '24', p));

  it('a combo with one price for every fabric still brings its pieces', () => {
    expect(at24(inFabric('PRICE_3', {}, [setAt({ PRICE_1: 2990 })]))).toEqual({ '1A(LHF)': null, '2A(RHF)': null });
  });

  it('a compartment priced only for leather shows once a leather is chosen', () => {
    const only = { '2A(RHF)': { PRICE_3: 3090 } };
    expect(at24(inFabric('PRICE_1', only, []))).toEqual({});
    expect(at24(inFabric('PRICE_3', only, []))).toEqual({ '2A(RHF)': 309_000 });
  });

  it('a piece with a leather price cannot join the ordinary combo, so that combo brings nothing in leather', () => {
    const modules = { '2A(RHF)': { PRICE_1: 2090, PRICE_3: 3090 } };
    expect(at24(inFabric('PRICE_1', modules, [setAt({ PRICE_1: 2990 })]))).toEqual({ '1A(LHF)': null, '2A(RHF)': 209_000 });
    expect(at24(inFabric('PRICE_3', modules, [setAt({ PRICE_1: 2990 })]))).toEqual({ '2A(RHF)': 309_000 });
    expect(at24(inFabric('PRICE_3', modules, [setAt({ PRICE_1: 2990, PRICE_3: 4990 })]))).toEqual({ '1A(LHF)': null, '2A(RHF)': 309_000 });
  });

  // 1A + 2A with every mix of prices: both show exactly when the total leaves neither out.
  it('agrees with the total for every mix of prices', () => {
    const own: ByTier[] = [{}, { PRICE_1: 1390 }, { PRICE_2: 1590 }, { PRICE_4: 2390 }, { PRICE_1: 1390, PRICE_3: 1990 }];
    const sets: ByTier[] = [{}, { PRICE_1: 2990 }, { PRICE_2: 3290 }, { PRICE_1: 2990, PRICE_3: 4990 }, { PRICE_4: 5990 }];
    const cells = row('1A(LHF)', '2A(RHF)');
    let seen = 0;
    for (const fabric of SOFA_PRICE_TIERS) for (const one of own) for (const two of own) for (const set of sets) {
      const p = inFabric(fabric, { '1A(LHF)': one, '2A(RHF)': two }, [setAt(set)]);
      const everything = Object.keys(at24(p)).length === 2;
      expect([JSON.stringify({ fabric, one, two, set }), everything]).toEqual([JSON.stringify({ fabric, one, two, set }), uncharged(cells, p).length === 0]);
      seen++;
    }
    expect(seen).toBe(500);
  });
});

describe('describeUncharged · why the sofa cannot be added yet', () => {
  const set = combo(ONE_TWO, { 36: 3990 });

  it('names the seat size for a piece with no price there', () => {
    expect(describeUncharged(['1A(LHF)'], '36')).toEqual({
      short: '1A(LHF) has no price', full: 'No price at 36″: 1A(LHF).',
    });
    expect(describeUncharged(['1A(LHF)', '2A(RHF)'], 'DEFAULT')).toEqual({
      short: '2 modules have no price', full: 'No price: 1A(LHF), 2A(RHF).',
    });
  });

  it('names the sets a TBC piece is priced in', () => {
    const offer = sofaOffer(TICKED, '36', pricing({}, [set, combo([['2A(LHF)', '2A(RHF)'], ['L(LHF)']], { 36: 4490 })]));
    expect(describeUncharged(['1A(LHF)'], '36', offer)?.full).toBe('1A(LHF) is priced only in a set: 1A + 2A.');
    expect(describeUncharged(['2A(RHF)'], '36', offer)?.full).toBe('2A(RHF) is priced only in a set: 1A + 2A, or 2A + L(LHF).');
  });

  it('says which accessories the set comes with', () => {
    const withPieces = combo([['1B(LHF)', '1B(RHF)'], ['L(LHF)', 'L(RHF)']], { 36: 3990 }, { accessories: [{ modelId: 'cushion', qty: 2 }] });
    const offer = sofaOffer(['1B(LHF)', '1B(RHF)', 'L(LHF)', 'L(RHF)'], '36', pricing({}, [withPieces]), () => true);
    expect(describeUncharged(['L(LHF)'], '36', offer, () => 'BC07-MF')?.full).toBe('L(LHF) is priced only in a set: 1B + L with BC07-MF × 2.');
  });

  it('is silent when everything is charged', () => {
    expect(describeUncharged([], '36')).toBeNull();
  });
});
