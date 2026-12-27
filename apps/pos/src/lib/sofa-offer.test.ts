import { describe, expect, it } from 'vitest';
import { SOFA_PRICE_TIERS, computeSofaPrice, type Cell, type SofaComboRow, type SofaPriceTier, type SofaProductPricing } from '@2990s/shared';
import { cellsFromComboModules } from './sofa-combo-cells';
import { describeUnsold, sofaOffer, unsoldModules } from './sofa-offer';

/** Prices as the Configurator hands them over, in an ordinary fabric: only modules priced at `height`. */
const pricing = (
  prices: Record<string, number>,
  combos: SofaComboRow[] = [],
  height = '36',
): SofaProductPricing => ({
  compartments: Object.entries(prices).map(([compartmentId, rm]) => ({ compartmentId, active: true, priceSen: rm * 100, tierPricesSen: { PRICE_2: rm * 100 } })),
  bundles: [], reclinerUpgradeSen: 0, combos, fabricTier: 'PRICE_2', comboHeight: height, baseModel: '',
});

const combo = (modules: string[][], prices: Record<string, number | null>, over: Partial<SofaComboRow> = {}): SofaComboRow => ({
  id: modules.map((s) => s.join('/')).join('+'), baseModel: '9081', modules, accessories: [], tier: 'PRICE_2', customerId: null,
  pricesByHeight: Object.fromEntries(Object.entries(prices).map(([h, rm]) => [h, rm == null ? null : rm * 100])),
  effectiveFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', deletedAt: null, label: null, ...over,
});

const ONE_TWO = [['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)']];
const TICKED = ['1S', '2S', '1NA', '1A(LHF)', '1A(RHF)', '2A(LHF)', '2A(RHF)', 'L(LHF)', 'L(RHF)'];
const shown = (offer: ReturnType<typeof sofaOffer>) => Object.fromEntries(offer.prices);

/* Owner 2026-12-25: a compartment shows on the tablet only when it is on in
   Modular AND the system can charge for it: it has a price at that seat size, or
   it is part of a combo that has one. Then it is only sold in a set. */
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
    // WEDGE is on, but the canvas cannot draw it.
    expect(shown(sofaOffer(['6FT', 'WEDGE'], '36', pricing({}, [combo([['6FT'], ['WEDGE']], { 36: 4990 })])))).toEqual({});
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
const unsold = (cells: Cell[], p: SofaProductPricing) => unsoldModules(computeSofaPrice(cells, '24', p), cells).map((u) => u.code);

describe('unsoldModules · what is on the canvas and nothing charges for', () => {
  const at24 = (prices: Record<string, number>, combos: SofaComboRow[] = []) => pricing(prices, combos, '24');

  it('nothing, when every module has a price', () => {
    expect(unsold(row('1A(LHF)', '2A(RHF)'), at24({ '1A(LHF)': 1390, '2A(RHF)': 2090 }))).toEqual([]);
  });

  it('nothing, when a combo covers the ones without a price', () => {
    expect(unsold(row('1A(LHF)', '2A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual([]);
  });

  it('the piece left over beside the combo', () => {
    // 1A + 1NA + 2A: the combo covers 1A + 2A, and 1NA has no price of its own.
    expect(unsold(row('1A(LHF)', '1NA', '2A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual(['1NA']);
    expect(unsold(row('1A(LHF)', '1NA', '2A(RHF)'), at24({ '1NA': 990 }, [combo(ONE_TWO, { 24: 2990 })]))).toEqual([]);
  });

  it('each module once, when the build completes no combo', () => {
    expect(unsold(row('1A(LHF)', '1NA', '1NA', '1A(RHF)'), at24({}, [combo(ONE_TWO, { 24: 2990 })]))).toEqual(['1A(LHF)', '1NA', '1A(RHF)']);
  });
});

/* Owner 2026-12-27: a sofa sells at the price of its own fabric's level, never at another's.
   What shows follows the chosen fabric the same way. */
describe('sofaOffer · by the level of the chosen fabric', () => {
  type ByTier = Partial<Record<SofaPriceTier, number>>;
  const inFabric = (fabricTier: SofaPriceTier, modules: Record<string, ByTier>, combos: SofaComboRow[]): SofaProductPricing => ({
    ...pricing({}, combos, '24'), fabricTier,
    compartments: Object.entries(modules).map(([compartmentId, own]) => ({
      compartmentId, active: true, priceSen: 0, tierPricesSen: Object.fromEntries(Object.entries(own).map(([t, rm]) => [t, rm * 100])),
    })),
  });
  const setAt = (prices: ByTier): SofaComboRow => combo(ONE_TWO, { 24: prices.PRICE_2 ?? null }, {
    tierPrices: Object.fromEntries(Object.entries(prices).filter(([t]) => t !== 'PRICE_2').map(([t, rm]) => [t, { pricesByHeight: { 24: rm * 100 } }])),
  });
  const at24 = (p: SofaProductPricing) => shown(sofaOffer(['1A(LHF)', '2A(RHF)'], '24', p));

  // The owner's three cases, for half thick leather (Price 4).
  it('no Price 4 and no set at Price 4: not offered in half thick leather', () => {
    const others = { PRICE_1: 1190, PRICE_2: 1390, PRICE_3: 1990, PRICE_4: 2990, PRICE_FTL: 3490 };
    expect(at24(inFabric('PRICE_HTL', { '1A(LHF)': others, '2A(RHF)': others }, []))).toEqual({});
  });
  it('no Price 4, but a set at Price 4 has it: offered, sold only in that set', () => {
    const p = inFabric('PRICE_HTL', { '1A(LHF)': { PRICE_2: 1390 }, '2A(RHF)': { PRICE_2: 2090 } }, [setAt({ PRICE_HTL: 4690 })]);
    expect(at24(p)).toEqual({ '1A(LHF)': null, '2A(RHF)': null });
    const whole = computeSofaPrice(row('1A(LHF)', '2A(RHF)'), '24', p);
    expect([whole.total, whole.unpricedCellIds]).toEqual([469_000, []]);
    expect(unsold(row('1A(LHF)'), p)).toEqual(['1A(LHF)']);
  });
  it('no Price 4, and only a set at Price 3 has it: not offered', () => {
    expect(at24(inFabric('PRICE_HTL', { '1A(LHF)': { PRICE_3: 1990 }, '2A(RHF)': { PRICE_3: 2990 } }, [setAt({ PRICE_3: 4190 })]))).toEqual({});
  });

  it('a compartment priced only for leather shows once that leather is chosen', () => {
    const only = { '2A(RHF)': { PRICE_3: 3090 } };
    for (const tier of SOFA_PRICE_TIERS) expect(at24(inFabric(tier, only, []))).toEqual(tier === 'PRICE_3' ? { '2A(RHF)': 309_000 } : {});
  });

  it('a set is offered at the levels it is priced at, whatever its modules cost', () => {
    const modules = { '2A(RHF)': { PRICE_2: 2090, PRICE_3: 3090 } };
    expect(at24(inFabric('PRICE_2', modules, [setAt({ PRICE_2: 2990 })]))).toEqual({ '1A(LHF)': null, '2A(RHF)': 209_000 });
    expect(at24(inFabric('PRICE_3', modules, [setAt({ PRICE_2: 2990 })]))).toEqual({ '2A(RHF)': 309_000 });
    expect(at24(inFabric('PRICE_3', modules, [setAt({ PRICE_2: 2990, PRICE_3: 4990 })]))).toEqual({ '1A(LHF)': null, '2A(RHF)': 309_000 });
  });

  // 1A + 2A with every mix of prices: both show exactly when the total leaves neither out.
  it('agrees with the total for every mix of prices', () => {
    const own: ByTier[] = [{}, { PRICE_2: 1390 }, { PRICE_HTL: 1590 }, { PRICE_4: 2390 }, { PRICE_2: 1390, PRICE_3: 1990 }];
    const sets: ByTier[] = [{}, { PRICE_2: 2990 }, { PRICE_HTL: 3290 }, { PRICE_2: 2990, PRICE_3: 4990 }, { PRICE_FTL: 5990 }];
    const cells = row('1A(LHF)', '2A(RHF)');
    let seen = 0;
    for (const fabric of SOFA_PRICE_TIERS) for (const one of own) for (const two of own) for (const set of sets) {
      const p = inFabric(fabric, { '1A(LHF)': one, '2A(RHF)': two }, [setAt(set)]);
      const everything = Object.keys(at24(p)).length === 2;
      expect([JSON.stringify({ fabric, one, two, set }), everything]).toEqual([JSON.stringify({ fabric, one, two, set }), unsold(cells, p).length === 0]);
      seen++;
    }
    expect(seen).toBe(750);
  });
});

describe('describeUnsold · why the sofa cannot be added yet', () => {
  const set = combo(ONE_TWO, { 36: 3990 });
  const says = (cells: Cell[], p: SofaProductPricing, offer = sofaOffer(TICKED, '36', p), pieces: { id: string; modelId: string; cellId: string }[] = [], tier: SofaPriceTier = 'PRICE_2') =>
    describeUnsold(unsoldModules(computeSofaPrice(cells, '36', p), cells, offer, pieces, () => 'BC07-MF'), '36', tier);

  it('names the piece with no price, its seat size, and the fabric when it is not an ordinary one', () => {
    expect(says(row('1A(LHF)'), pricing({}))).toEqual({ short: '1A(LHF) has no price', full: '1A(LHF) has no price at 36″.' });
    expect(says(row('1A(LHF)', '2A(RHF)'), pricing({}))).toEqual({ short: '2 modules have no price', full: '1A(LHF) and 2A(RHF) have no price at 36″.' });
    expect(says(row('1A(LHF)'), pricing({}), undefined, [], 'PRICE_HTL')?.full).toBe('1A(LHF) has no price at 36″ in this fabric (Price 4 HTL).');
    const flat = row('1A(LHF)');
    expect(describeUnsold(unsoldModules(computeSofaPrice(flat, 'DEFAULT', pricing({})), flat), 'DEFAULT')?.full).toBe('1A(LHF) has no price.');
  });

  it('says what is still missing from the set a piece is sold in', () => {
    const p = pricing({}, [set, combo([['2A(LHF)', '2A(RHF)'], ['L(LHF)']], { 36: 4490 })]);
    expect(says(row('1A(LHF)'), p)).toEqual({ short: 'Add 2A to finish the set', full: '1A(LHF) is only sold in a set. Add 2A for 1A + 2A.' });
    expect(says(row('2A(RHF)'), p)).toEqual({ short: '2A(RHF) is only sold in a set', full: '2A(RHF) is only sold in a set. Add 1A for 1A + 2A or L(LHF) for 2A + L(LHF).' });
  });

  it('says to put them together when the pieces of the set stand apart', () => {
    const apart = (...codes: string[]) => codes.map((moduleId, i) => ({ id: `apart-${i}`, moduleId, x: i * 500, y: 0, rot: 0 as const }));
    const p = pricing({}, [set]);
    expect(says(apart('1A(LHF)', '2A(RHF)'), p)).toEqual({
      short: '1A(LHF) is only sold in a set', full: '1A(LHF) and 2A(RHF) are only sold in a set. Put the pieces of 1A + 2A together.',
    });
    // One set is whole, so the 1A beside it still needs a 2A of its own.
    expect(says([...cellsFromComboModules([['1A(LHF)'], ['2A(RHF)']], '36'), ...apart('1A(LHF)').map((c) => ({ ...c, y: 900 }))], p)?.full).toBe('1A(LHF) is only sold in a set. Add 2A for 1A + 2A.');
    // Apart, and a piece short: only the piece is missing from the canvas.
    const three = pricing({}, [combo([['1A(LHF)', '1A(RHF)'], ['1NA'], ['2A(LHF)', '2A(RHF)']], { 36: 3990 })]);
    expect(says(apart('1A(LHF)', '2A(RHF)'), three)?.full).toBe('1A(LHF) and 2A(RHF) are only sold in a set. Add 1NA for 1A + 1NA + 2A.');
  });

  it('counts the accessories of a set as well', () => {
    const withPieces = combo([['1B(LHF)', '1B(RHF)'], ['L(LHF)', 'L(RHF)']], { 36: 3990 }, { accessories: [{ modelId: 'cushion', qty: 2 }] });
    const p = pricing({}, [withPieces]);
    const offer = sofaOffer(['1B(LHF)', '1B(RHF)', 'L(LHF)', 'L(RHF)'], '36', p, () => true);
    const both = cellsFromComboModules([['1B(LHF)'], ['L(RHF)']], '36');
    expect(says(both, p, offer)?.full).toBe('1B(LHF) and L(RHF) are only sold in a set. Add BC07-MF × 2 for 1B + L with BC07-MF × 2.');
    expect(says(both, p, offer, [{ id: 'p1', modelId: 'cushion', cellId: both[0]!.id! }])?.full).toBe('1B(LHF) and L(RHF) are only sold in a set. Add BC07-MF × 1 for 1B + L with BC07-MF × 2.');
  });

  it('is silent when everything is sold', () => {
    expect(describeUnsold([], '36')).toBeNull();
  });
});
