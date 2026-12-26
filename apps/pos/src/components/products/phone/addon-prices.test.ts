import { describe, expect, it } from 'vitest';
import type { UpgradePriceChange } from '../../../lib/upgrade-prices';
import { extraCharge, priceDays } from './addon-prices';

const change = (id: string, startsOn: string, kind: UpgradePriceChange['kind'], ref: string, was: object, now: object, waiting = false) =>
  ({ id, startsOn, kind, ref, was, now, waiting }) as UpgradePriceChange;
const names: Record<string, string> = { KN: 'EMBRACE', EM: 'EMBRACE', W: 'WEAVE', 'Latex Seat': 'Latex Seat', CNR: 'Sofa with CNR' };
const nameOf = (c: UpgradePriceChange) => names[c.ref] ?? c.ref;

describe('an extra charge', () => {
  it('is written with its sign, and nothing is Free', () => {
    expect([49000, 0, -10000, 9950].map(extraCharge)).toEqual(['+RM 490', 'Free', '−RM 100', '+RM 99.50']);
  });
});

describe('the history of extra charges', () => {
  it('has the newest day first, with everything that changed that day', () => {
    const days = priceDays([
      change('1', '2026-12-16', 'amounts', '', { sofaTier2Delta: 125, sofaTier3Delta: 250 }, { sofaTier2Delta: 190, sofaTier3Delta: 290 }),
      change('2', '2026-12-26', 'series', 'W', { sofaTier: 'PRICE_1' }, { sofaTier: 'PRICE_2' }),
      change('3', '2026-12-26', 'compartment', 'CNR', { tier2Delta: null }, { tier2Delta: 250 }),
    ], nameOf);
    expect(days).toEqual([
      { id: '2026-12-26', day: '2026-12-26', waiting: false, ids: ['3', '2'], changes: [{ what: 'Sofa with CNR, A', was: 'standard', now: '250' }, { what: 'WEAVE, sofa', was: '–', now: 'A' }] },
      { id: '2026-12-16', day: '2026-12-16', waiting: false, ids: ['1'], changes: [{ what: 'Sofa, A', was: '125', now: '190' }, { what: 'Sofa, B', was: '250', now: '290' }] },
    ]);
  });

  it('says a series of several fabrics once, and cancels all of them', () => {
    const [day] = priceDays([
      change('1', '2027-01-01', 'series', 'KN', { sofaTier: 'PRICE_2' }, { sofaTier: 'PRICE_3' }, true),
      change('2', '2027-01-01', 'series', 'EM', { sofaTier: 'PRICE_2' }, { sofaTier: 'PRICE_3' }, true),
    ], nameOf);
    expect(day!.changes).toEqual([{ what: 'EMBRACE, sofa', was: 'A', now: 'B' }]);
    expect(day!.ids).toEqual(['2', '1']);
  });

  it('keeps apart what waits for the same day, so that one can be cancelled alone', () => {
    const days = priceDays([
      change('1', '2027-01-01', 'series', 'W', { sofaTier: 'PRICE_1' }, { sofaTier: 'PRICE_2' }, true),
      change('2', '2027-01-01', 'amounts', '', { bedframeTier2Delta: 0 }, { bedframeTier2Delta: 90 }, true),
    ], nameOf);
    expect(days.map((d) => d.ids)).toEqual([['2'], ['1']]);
  });

  it('tells which compartment or choice of an add-on changed, and leaves out the ones that did not', () => {
    const [day] = priceDays([change('1', '2026-12-01', 'special', 'Latex Seat', {
      sellingPriceSen: 0, compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 100000 }, { compartment: 'L(LHF)', sellingPriceSen: 80000 }],
      optionGroups: [{ label: 'Thickness', required: true, choices: [{ label: '8″', extraSen: 0 }, { label: '10″', extraSen: 5000 }] }],
    }, {
      sellingPriceSen: -5000, compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 99000 }, { compartment: 'L(LHF)', sellingPriceSen: 80000 }, { compartment: '2NA', sellingPriceSen: 70000 }],
      optionGroups: [{ label: 'Thickness', required: true, choices: [{ label: '8″', extraSen: 0 }] }],
    })], nameOf);
    expect(day!.changes).toEqual([
      { what: 'Latex Seat', was: '0', now: '−50' },
      { what: 'Latex Seat, with CNR', was: '1,000', now: '990' },
      { what: 'Latex Seat, with 2NA', was: '–', now: '700' },
      { what: 'Latex Seat, Thickness 10″', was: '50', now: '–' },
    ]);
  });
});
