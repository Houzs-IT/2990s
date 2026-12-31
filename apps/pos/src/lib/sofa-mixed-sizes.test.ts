import { describe, expect, it, vi } from 'vitest';
import {
  cellBbox, computeSofaPrice, computeSofaSellingAtTier, sofaModulePriceBookFromSkus, splitSofaBuildIntoModuleLines, groupSofas,
  type Cell, type SofaComboRow,
} from '@2990s/shared';
vi.mock('./supabase', () => ({ supabase: {} }));
import { mixedLabel, sellsHeight, storedSizeKey } from '@2990s/shared/pos/sofa-combo-rule';
import { groupSoLinesForDisplay } from '@2990s/shared/so-line-display';
import { fitAccessoriesToSeats, type PlacedAccessory, type SofaAccessoryOption } from './sofa-accessories';
import {
  goesOnSize, isMixed, modulePricesOf, readAccessorySizes, readMixedSizes, settleSizes, sizesOnOrder, sofaCodes, sofaSeatText, toggleAccessorySize, writeMixedSizes,
} from './sofa-mixed-sizes';
import { resizeModules } from './sofa-quick-pick-layout';
import { planSwapSeed } from './sofa-swap-seed';

// 8213 as the owner sells it: 1B(LHF) 36" with L(RHF) 32", BC08 on the big seat, BC07 on the small.
const at = (a: number, b: number) => [{ height: '32', tier: 'PRICE_2', sellingPriceSen: a }, { height: '36', tier: 'PRICE_2', sellingPriceSen: b }];
const book = (depth = '32') => sofaModulePriceBookFromSkus([
  { code: '8213-1B(LHF)', sellPriceSen: null, seatHeightPrices: at(149_000, 169_000) },
  { code: '8213-L(RHF)', sellPriceSen: null, seatHeightPrices: at(189_000, 219_000) },
] as never, '8213', depth);
const laid: Cell[] = [{ id: 'b', moduleId: '1B(LHF)', x: 100, y: 100, rot: 0 }, { id: 'l', moduleId: 'L(RHF)', x: 220, y: 100, rot: 0 }];
const joined = (): Cell[] => { const w = cellBbox(laid[0]!, '32')!.w; return [laid[0]!, { ...laid[1]!, x: 100 + w }]; };
const mixed = (): Cell[] => resizeModules(joined(), new Set(['b']), '36', '32');
const combo = (prices: Record<string, number | null>): SofaComboRow => ({
  id: 'c1', baseModel: '8213', modules: [['1B(LHF)'], ['L(RHF)']], tier: 'PRICE_2', customerId: null, pricesByHeight: prices, label: null, effectiveFrom: '2026-01-01', deletedAt: null,
} as never);
const total = (cells: Cell[], combos: SofaComboRow[] = [], depth = '32') => computeSofaSellingAtTier(cells, depth, book(depth), combos, 'PRICE_2').total;

describe('a sofa of several seat sizes', () => {
  it('charges each compartment at its own size, whichever tab is open', () => {
    expect(total(joined())).toBe(149_000 + 189_000);
    expect(total(mixed())).toBe(169_000 + 189_000);
    const fromTheOther = mixed().map((c) => (c.id === 'b' ? { ...c, depth: undefined } : { ...c, depth: '32' }));
    expect(total(fromTheOther, [], '36')).toBe(169_000 + 189_000);
  });

  it('takes a combo only at the price for exactly those sizes', () => {
    expect(total(mixed(), [combo({ 32: 300_000, 36: 330_000 })])).toBe(358_000);
    expect(total(mixed(), [combo({ '36_32': 320_050 })])).toBe(320_050);
    expect(total(mixed(), [combo({ '32_36': 100_000 })])).toBe(358_000);
    expect(total(joined(), [combo({ '36_32': 100_000, 32: 300_000 })])).toBe(300_000);
  });

  it('names a module with no price at its size', () => {
    const none = sofaModulePriceBookFromSkus([{ code: '8213-1B(LHF)', seatHeightPrices: [at(149_000, 0)[0]] }, { code: '8213-L(RHF)', seatHeightPrices: at(189_000, 0) }] as never, '8213', '32');
    expect(computeSofaSellingAtTier(mixed(), '32', none, [], 'PRICE_2').unpricedCellIds).toEqual(['b']);
    // Prices that know one size only never pass for another's.
    expect(computeSofaPrice(mixed(), '32', { compartments: [{ compartmentId: '1B(LHF)', active: true, priceSen: 1 }, { compartmentId: 'L(RHF)', active: true, priceSen: 1 }], bundles: [], reclinerUpgradeSen: 0, combos: [] } as never).unpricedCellIds).toEqual(['b']);
  });

  it('stays one sofa when a compartment grows, and goes back', () => {
    expect(groupSofas(mixed(), '32')).toHaveLength(1);
    expect(isMixed(mixed(), '32')).toBe(true);
    expect(resizeModules(mixed(), new Set(['b']), '32', '32')).toEqual(joined());
  });

  it('says the sizes', () => {
    expect(sofaCodes(mixed(), '32')).toEqual(['1B(LHF) 36"', 'L(RHF) 32"']);
    expect(sofaCodes(joined(), '32')).toEqual(['1B(LHF)', 'L(RHF)']);
    expect(sofaSeatText(mixed(), '32')).toBe('36" + 32"');
    expect(sofaSeatText(joined(), '32')).toBe('32"');
  });

  it('is an ordinary sofa again when every compartment is one size', () => {
    const all36 = resizeModules(joined(), new Set(['b', 'l']), '36', '32');
    expect(settleSizes(all36, '32')).toMatchObject({ depth: '36' });
    expect(settleSizes(all36, '32').cells.every((c) => !('depth' in c))).toBe(true);
  });

  it('goes to the order with a size on every compartment, and none that a server could take for one size', () => {
    const sent = sizesOnOrder(mixed(), '32');
    expect(sent.depth).toBe('36" + 32"');
    expect(sent.cells.map((c) => c.depth)).toEqual(['36', '32']);
    const plain = sizesOnOrder(joined(), '32');
    expect(plain).toEqual({ cells: joined(), depth: '32' });

    const prices = modulePricesOf(book(), mixed(), '32', 'PRICE_2');
    expect(prices).toEqual({ '1B(LHF)': 169_000, 'L(RHF)': 189_000 });
    const rows = splitSofaBuildIntoModuleLines({ baseModel: '8213', cells: sent.cells, buildUnitPriceSen: 358_000, buildUnitCostSen: 0, modulePrices: prices, depth: '32' })!;
    expect(rows.map((r) => [r.itemCode, r.depth, r.unitPriceSen])).toEqual([['8213-1B(LHF)', '36', 169_000], ['8213-L(RHF)', '32', 189_000]]);
    const [shown] = groupSoLinesForDisplay(rows.map((r) => ({
      id: r.itemCode, item_code: r.itemCode, item_group: 'sofa', description: r.description, description2: `SEAT ${r.depth}" / LEG 6"`, qty: 1, unit_price_sen: r.unitPriceSen, total_sen: r.unitPriceSen,
      variants: { buildKey: 'k', cellIndex: r.cellIndex, x: r.x, y: r.y, rot: r.rot, seatHeight: r.depth },
    })) as never);
    expect(JSON.stringify(shown)).toContain('1B(LHF) 36\\" + L(RHF) 32\\"');
  });

  it('opens an order for exchange with the sizes it has, where the Model still sells them', () => {
    const saved = mixed().map((c) => ({ moduleId: c.moduleId, x: c.x, y: c.y, rot: c.rot, depth: c.depth ?? '32' }));
    let n = 0;
    const plan = planSwapSeed(saved, '32', ['32', '36'], () => `n${n++}`)!;
    expect(sofaCodes(plan.cells, plan.depth)).toEqual(['1B(LHF) 36"', 'L(RHF) 32"']);
    expect(groupSofas(plan.cells, plan.depth)).toHaveLength(1);
    expect(isMixed(planSwapSeed(saved, '32', ['32'], () => `n${n++}`)!.cells, '32')).toBe(false);
  });
});

describe('the cushions of a sofa of several seat sizes', () => {
  const cushion = (modelId: string, seatSizes?: string[]): SofaAccessoryOption => ({ modelId, code: modelId, name: modelId, role: 'back', armWidthCm: null, priceSen: 1, ...(seatSizes ? { seatSizes } : {}) } as never);
  const on = (modelId: string, cellId: string): PlacedAccessory => ({ id: `${modelId}-${cellId}`, modelId, cellId, slot: 0 } as never);
  const both = new Map([['BC07', cushion('BC07', ['32'])], ['BC08', cushion('BC08', ['36'])]]);

  it('follow their seat: BC08 on 36", BC07 on 32"', () => {
    expect(fitAccessoriesToSeats([on('BC07', 'b'), on('BC07', 'l')], mixed(), both, '32').map((p) => p.modelId)).toEqual(['BC08', 'BC07']);
    const fitting = [on('BC08', 'b'), on('BC07', 'l')];
    expect(fitAccessoriesToSeats(fitting, mixed(), both, '32')).toBe(fitting);
  });
  it('come off when nothing of the kind is for that size', () => {
    expect(fitAccessoriesToSeats([on('BC07', 'b')], mixed(), new Map([['BC07', cushion('BC07', ['32'])]]), '32')).toEqual([]);
  });
});

describe('what Modular keeps', () => {
  it('stores the switch only when it is on', () => {
    expect(readMixedSizes(null)).toBe(false);
    expect(writeMixedSizes({ sizes: ['32'] }, true)).toEqual({ sizes: ['32'], mixed_seat_sizes: true });
    expect(writeMixedSizes({ sizes: ['32'], mixed_seat_sizes: true }, false)).toEqual({ sizes: ['32'] });
  });
  it('ties an accessory to seat sizes, and never to none', () => {
    const only36 = toggleAccessorySize({}, 'BC08', '32', ['32', '36']);
    expect(readAccessorySizes(only36)).toEqual({ BC08: ['36'] });
    expect(goesOnSize(readAccessorySizes(only36), 'BC08', '32')).toBe(false);
    expect(goesOnSize(readAccessorySizes(only36), 'BC07', '32')).toBe(true);
    expect(toggleAccessorySize(only36, 'BC08', '36', ['32', '36'])).toBe(only36);
    expect(toggleAccessorySize(only36, 'BC08', '32', ['32', '36'])).toEqual({});
  });
  it('keeps a combo\'s mix in the order its slots are stored', () => {
    expect(storedSizeKey([['L(RHF)'], ['1B(LHF)']], '32_36')).toBe('36_32');
    expect(storedSizeKey([['1B(LHF)'], ['L(RHF)']], '36_32')).toBe('36_32');
    expect(storedSizeKey([['L(RHF)'], ['1B(LHF)']], '32')).toBe('32');
    expect(mixedLabel([['1B(LHF)'], ['L(RHF)']], '36_32')).toBe('1B(LHF) 36" + L(RHF) 32"');
    expect(sellsHeight(['32', '36'], '36_32')).toBe(true);
    expect(sellsHeight(['32'], '36_32')).toBe(false);
  });
});
