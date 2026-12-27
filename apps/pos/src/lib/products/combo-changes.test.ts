import { describe, expect, it } from 'vitest';
import { accessoryTextOf, comboSave, deletingAt, versionAfter, versionOn, withPrices } from './combo-changes';
import type { SofaComboRule } from './sofa-combos-queries';

const combo = (id: string, over: Partial<SofaComboRule> = {}): SofaComboRule => ({
  id, baseModel: 'TANNAH', modules: [['2A(LHF)'], ['L(RHF)']], accessories: [], tier: 'PRICE_2', customerId: null, pricesByHeight: { 24: 111_100 },
  sellingPricesByHeight: { 24: 299_000, 28: 319_000 }, pwpPricesByHeight: { 24: 199_000 },
  tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_050 }, pwpPricesByHeight: {} } },
  label: 'Family set', notes: 'from the fair', effectiveFrom: '2026-12-01', createdAt: '2026-12-01T02:00:00Z', updatedAt: '', createdBy: null, deletedAt: null, ...over,
});

describe('which version of a combo sells', () => {
  const versions = [
    combo('waits', { effectiveFrom: '2027-01-01' }),
    combo('waits, saved later', { effectiveFrom: '2027-01-01', createdAt: '2026-12-02T02:00:00Z' }),
    combo('later still', { effectiveFrom: '2027-02-01' }),
    combo('now'),
    combo('same day, saved later', { createdAt: '2026-12-01T09:00:00Z' }),
    combo('taken back', { effectiveFrom: '2026-12-20', deletedAt: '2026-12-21T00:00:00Z' }),
  ];
  it('is the newest that has started and was not taken back', () => {
    expect(versionOn(versions, '2026-12-27')?.id).toBe('same day, saved later');
    expect(versionOn(versions, '2027-01-15')?.id).toBe('waits, saved later');
    expect(versionOn(versions, '2026-11-30')).toBeUndefined();
  });
  it('and the next one takes over on its own day', () => {
    expect(versionAfter(versions, '2026-12-27')?.id).toBe('waits, saved later');
    expect(versionAfter(versions, '2027-01-01')?.id).toBe('later still');
    expect(versionAfter(versions, '2027-02-01')).toBeUndefined();
  });
});

describe('a change of its prices', () => {
  it('touches one tier, one of its two prices and the seat heights it is for', () => {
    const rule = combo('now');
    expect(withPrices(rule, 'PRICE_2', ['24'], { selling: 309_000 })).toEqual({
      sellingPricesByHeight: { 24: 309_000, 28: 319_000 }, pwpPricesByHeight: rule.pwpPricesByHeight, tierPrices: rule.tierPrices,
    });
    expect(withPrices(rule, 'PRICE_3', ['24', '28'], { selling: 399_000, pwp: null })).toEqual({
      sellingPricesByHeight: rule.sellingPricesByHeight, pwpPricesByHeight: rule.pwpPricesByHeight,
      tierPrices: { ...rule.tierPrices, PRICE_3: { sellingPricesByHeight: { 24: 399_000, 28: 399_000 }, pwpPricesByHeight: { 24: null, 28: null } } },
    });
  });
  it('sends back what this page does not show: the cost, the label and the notes', () => {
    const rule = combo('now');
    expect(comboSave(rule, withPrices(rule, 'PRICE_2', ['28'], { selling: null }), '2027-01-01')).toEqual({
      id: 'now', pricesByHeight: { 24: 111_100 }, sellingPricesByHeight: { 24: 299_000, 28: null }, pwpPricesByHeight: { 24: 199_000 },
      tierPrices: rule.tierPrices, label: 'Family set', notes: 'from the fair', effectiveFrom: '2027-01-01',
    });
    expect(comboSave(rule, rule).effectiveFrom).toBe('2026-12-01');
  });
});

describe('deleting one tier’s price', () => {
  const skus = [['2A(LHF)', 200_000], ['L(RHF)', 150_000]].map(([code, sen]) => ({
    code: `TANNAH-${code}`, base_model: 'TANNAH', sell_price_sen: null, seat_height_prices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: sen as number }],
  })) as never;
  it('says what its fabrics sell at then', () => {
    const dear = deletingAt(combo('now'), 'PRICE_4', skus);
    expect(dear.words).toBe('Its Price 2 stays. Price 4 (FL) fabrics then sell at its Price 2.');
    expect(dear.without.tierPrices).toEqual({});
    expect(deletingAt(combo('now'), 'PRICE_2', skus).words)
      .toBe('Its Price 4 (FL) stays. Price 2 fabrics then pay for each piece on its own, and so does a sofa with no fabric chosen yet.');
  });
  it('and that the combo goes when it is the only one', () => {
    expect(deletingAt(combo('now', { tierPrices: {} }), 'PRICE_2', skus)).toMatchObject({
      others: [], words: 'Price 2 is the only price this combo has, so the combo goes with it. Its modules then sell at their own prices.',
    });
  });
});

it('names its accessories by their SKU, or by the Model once that is switched off', () => {
  const text = accessoryTextOf([{ id: 'a', model_code: 'SB', name: 'Sand' }, { id: 'b', model_code: 'BC', name: 'Cushion' }], [{ model_id: 'a', code: 'SB01', name: 'Sand back' }]);
  expect(text([{ modelId: 'a', qty: 1 }, { modelId: 'b', qty: 2 }, { modelId: 'gone', qty: 1 }])).toBe('accessory × 1 · BC × 2 · SB01 × 1');
  expect(text([{ modelId: 'a', qty: 1 }], 'name')).toBe('Sand back × 1');
  expect(text(undefined)).toBe('');
});
