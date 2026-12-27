import { describe, expect, it, vi } from 'vitest';
import type { SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { comboHistory, comboWords, ownName, sinceWords } from './ComboWords';

vi.mock('../../../lib/apiClient', () => ({ IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({}));

const both = (base: string) => [`${base}(LHF)`, `${base}(RHF)`];
const version = (over: Partial<SofaComboRule>): SofaComboRule => ({
  id: 'v', baseModel: 'BOOQIT', modules: [both('1B'), both('2A'), ['CNR']], accessories: [], tier: 'PRICE_2', customerId: null,
  pricesByHeight: {}, sellingPricesByHeight: { '24': 449000 }, pwpPricesByHeight: {}, tierPrices: {}, label: null,
  effectiveFrom: '2026-12-16', deletedAt: null, notes: '', createdAt: '2026-12-16T02:00:00Z', updatedAt: '', createdBy: null, ...over,
});

describe('a combo in words', () => {
  it('names a module by its hand only where the hand matters', () => {
    expect(comboWords([both('1B'), both('2A'), ['CNR']])).toBe('1B + 2A + CNR');
    expect(comboWords([['1A(LHF)'], ['1NA'], ['1A(RHF)']])).toBe('1A LHF + 1NA + 1A RHF');
    expect(comboWords([['1A(P)(RHF)'], ['1A(LHF)', '1B(LHF)']])).toBe('1A(P) RHF + 1A LHF / 1B LHF');
  });

  it('shows a label only when it says something else than the modules', () => {
    const modules = [['1B(LHF)'], ['CNR'], ['2A(RHF)']];
    expect(ownName({ label: null, modules })).toBe('');
    expect(ownName({ label: '1B(LHF) + 2A(RHF) + CNR', modules })).toBe(''); // in any order
    expect(ownName({ label: '1B LHF + CNR + 2A RHF', modules })).toBe('');
    expect(ownName({ label: '1B(RHF) / 1B(LHF) + BC06 × 2 · SB01 × 1', modules: [both('1B')] })).toBe(''); // the POS's own
    expect(ownName({ label: 'Corner promo', modules })).toBe('Corner promo');
    expect(ownName({ label: '1B(LHF) + CNR + 2A(RHF) + 2 cushions', modules })).toBe('1B(LHF) + CNR + 2A(RHF) + 2 cushions');
  });

  it('says since when, with the year when it was another one', () => {
    expect(sinceWords('2026-12-16', '2026-12-27')).toBe('Since 16 Dec');
    expect(sinceWords('2020-01-01', '2026-12-27')).toBe('Since 1 Jan 2020');
    expect(sinceWords('2027-01-01', '2026-12-27')).toBe('From 1 Jan');
  });
});

describe('the history of a combo', () => {
  it('lists what each version changed, the newest first', () => {
    const first = version({ id: 'first' });
    const dearer = version({ id: 'dearer', effectiveFrom: '2026-12-20', createdAt: '2026-12-20T02:00:00Z', sellingPricesByHeight: { '24': 459000, '28': 469000 } });
    const later = version({ id: 'later', effectiveFrom: '2027-01-01', createdAt: '2026-12-21T02:00:00Z', sellingPricesByHeight: { '24': 459000, '28': null }, tierPrices: { PRICE_4: { sellingPricesByHeight: { '24': 549000 }, pwpPricesByHeight: { '24': 399000 } } } });
    expect(comboHistory([first, later, dearer], '2026-12-27')).toEqual([
      { id: 'later', day: '2027-01-01', waiting: true, changes: [
        { what: 'Price 2 · 28″', was: 'RM 4,690', now: 'blank' },
        { what: 'Price 4 (FL) · 24″', was: '–', now: 'RM 5,490' },
        { what: 'Price 4 (FL) · 24″ · PWP', was: '–', now: 'RM 3,990' },
      ] },
      { id: 'dearer', day: '2026-12-20', waiting: false, changes: [
        { what: 'Price 2 · 24″', was: 'RM 4,490', now: 'RM 4,590' },
        { what: 'Price 2 · 28″', was: '–', now: 'RM 4,690' },
      ] },
      { id: 'first', day: '2026-12-16', waiting: false, changes: [{ what: 'Price 2 · 24″', was: '–', now: 'RM 4,490' }] },
    ]);
  });

  it('shows prices that wait for a day once, as they were saved last', () => {
    const first = version({ id: 'first' });
    const wait = (id: string, sen: number, more = {}) => version({ id, effectiveFrom: '2027-01-01', createdAt: `2026-12-2${id}T02:00:00Z`, sellingPricesByHeight: { '24': sen }, ...more });
    expect(comboHistory([first, wait('1', 459000), wait('2', 479000)], '2026-12-27').map((d) => [d.id, d.waiting, d.changes])).toEqual([
      ['2', true, [{ what: 'Price 2 · 24″', was: 'RM 4,490', now: 'RM 4,790' }]],
      ['first', false, [{ what: 'Price 2 · 24″', was: '–', now: 'RM 4,490' }]],
    ]);
    // Taken back before it started, the combo itself was never deleted.
    expect(comboHistory([first, wait('1', 459000, { deletedAt: '2026-12-26T02:00:00Z' })], '2026-12-27')[0]).toEqual(
      { id: '1', day: '2026-12-26', changes: [{ what: 'Prices for 1 Jan', was: 'RM 4,590', now: 'taken back' }] },
    );
  });

  it('puts a deleted version on the day it was deleted, and compares nothing with it', () => {
    const gone = version({ id: 'gone', deletedAt: '2026-12-18T17:30:00Z' }); // 01:30 on the 19th in Malaysia
    const again = version({ id: 'again', effectiveFrom: '2026-12-20', createdAt: '2026-12-20T02:00:00Z' });
    expect(comboHistory([again, gone], '2026-12-27')).toEqual([
      { id: 'again', day: '2026-12-20', waiting: false, changes: [{ what: 'Price 2 · 24″', was: '–', now: 'RM 4,490' }] },
      { id: 'gone', day: '2026-12-19', changes: [{ what: 'Deleted', was: 'RM 4,490', now: '–' }] },
    ]);
  });
});
