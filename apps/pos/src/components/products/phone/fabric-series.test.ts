import { describe, expect, it, vi } from 'vitest';
import type { FabricTrackingRow } from '../../../lib/products/fabric-queries';
import { fabricLevels, fabricName, fabricSeries, idsBy } from './fabric-series';

vi.mock('../../../lib/apiClient', () => ({}));

const fabric = (fabric_code: string, series: string | null, tier: string | null = null, cost: string | null = 'PRICE_2') =>
  ({ id: `id-${fabric_code}`, fabric_code, fabric_description: fabric_code, series, pos_sofa_price_tier: tier, sofa_price_tier: cost }) as FabricTrackingRow;
const codes = (rows: { label: string; fabrics: FabricTrackingRow[] }[]) => rows.map((s) => [s.label, ...s.fabrics.map((f) => f.fabric_code)]);

describe('the fabrics by series', () => {
  it('go by the series they are saved with, in the order they come', () => {
    expect(codes(fabricSeries([fabric('EM-01', 'EMBRACE'), fabric('BROWNIE-1', 'HOMELY'), fabric('EM-02', 'embrace ')], [], []))).toEqual([
      ['EMBRACE', 'EM-01', 'EM-02'], ['HOMELY', 'BROWNIE-1'],
    ]);
  });

  it('without a saved series go where the selling library has them', () => {
    const library = [{ id: 'CG', label: 'Cotton Grey' }];
    const colours = [{ fabricId: 'CG', colourId: 'CG-01', label: '' }, { fabricId: 'CG', colourId: 'cg-02', label: '' }];
    expect(codes(fabricSeries([fabric('CG-01', null), fabric('CG-02', null), fabric('ODD-9', null)], library, colours))).toEqual([
      ['Cotton Grey', 'CG-01', 'CG-02'], ['ODD-9', 'ODD-9'],
    ]);
  });

  it('are all there, and nothing the library has besides', () => {
    const rows = ['A-1', 'A-2', 'B-1', 'C-1'].map((code, i) => fabric(code, i < 2 ? 'A' : null));
    const shown = fabricSeries(rows, [{ id: 'Z', label: 'Z' }], [{ fabricId: 'Z', colourId: 'Z-1', label: '' }]);
    expect(shown.flatMap((s) => s.fabrics.map((f) => f.id)).sort()).toEqual(rows.map((r) => r.id).sort());
  });
});

describe('one fabric', () => {
  it('is called by its name, with the code only where that is not in it', () => {
    expect(fabricName({ fabric_code: 'EM-01', fabric_description: 'EM-01 Pearl' })).toEqual({ name: 'EM-01 Pearl' });
    expect(fabricName({ fabric_code: 'HG1313-01', fabric_description: 'BE-01 Cream' })).toEqual({ name: 'BE-01 Cream', code: 'HG1313-01' });
    expect(fabricName({ fabric_code: 'CG-01', fabric_description: null })).toEqual({ name: 'CG-01' });
  });
});

describe('the price they sell at', () => {
  it('is one level, or all that there are, cheapest first', () => {
    expect(fabricLevels([fabric('A', null), fabric('B', null, 'PRICE_2', 'PRICE_1')])).toEqual({ words: 'P2', ordinary: true });
    expect(fabricLevels([fabric('A', null, 'PRICE_4'), fabric('B', null, 'PRICE_3'), fabric('C', null, 'PRICE_HTL')])).toEqual({ words: 'P3, P4, P5', ordinary: false });
    // Nobody chose one on the POS: it follows Houzs's.
    expect(fabricLevels([fabric('A', null, null, 'PRICE_1')])).toEqual({ words: 'P1', ordinary: false });
  });

  it('names a bedframe’s where it is another than a sofa’s', () => {
    expect(fabricLevels([{ ...fabric('BF-15', null, 'PRICE_1'), pos_bedframe_price_tier: 'PRICE_2' }])).toEqual({ words: 'Sofa P1 · Bed P2', ordinary: false });
  });

  it('can be put back for each as it was', () => {
    const rows = [{ id: '1', tier: 'PRICE_2' }, { id: '2', tier: 'PRICE_3' }, { id: '3', tier: 'PRICE_2' }];
    expect(idsBy(rows, (r) => r.tier)).toEqual([['PRICE_2', ['1', '3']], ['PRICE_3', ['2']]]);
  });
});
