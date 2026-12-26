import { describe, expect, it } from 'vitest';
import type { DatedUpgradePrices } from '../../../lib/upgrade-prices';
import { amountsOf, amountsOn, levelNow, levelOf, levelWords, type Amounts } from './fabric-addon';

const config = { sofaTier2Delta: 190, sofaTier3Delta: 290, bedframeTier2Delta: 0, bedframeTier3Delta: 90 };

describe('what a fabric adds', () => {
  it('is the sofa’s own, or the bedframe’s', () => {
    expect(amountsOf('Sofa', { config, corner: { tier2Delta: 250, tier3Delta: 500 } })).toEqual({ a: 190, b: 290, inherited: [false, false] });
    expect(amountsOf('Bedframe', { config })).toEqual({ a: 0, b: 90, inherited: [false, false] });
  });

  it('is the sofa’s on a sofa with a corner, where that has none of its own', () => {
    expect(amountsOf('Sofa with CNR', { config })).toEqual({ a: 190, b: 290, inherited: [true, true] });
    // 0 is an amount: with a corner it is free.
    expect(amountsOf('Sofa with CNR', { config, corner: { tier2Delta: 0, tier3Delta: null } })).toEqual({ a: 0, b: 290, inherited: [false, true] });
  });

  it('is what is planned, on a later day', () => {
    const live: Amounts = { config, corner: { tier2Delta: 250, tier3Delta: 500 } };
    const day = { addonConfig: { ...config, sofaTier2Delta: 390 }, compartmentOverrides: [{ compartmentId: 'L', tier2Delta: 1, tier3Delta: 1 }] } as DatedUpgradePrices;
    expect(amountsOf('Sofa', amountsOn(day, live)).a).toBe(390);
    expect(amountsOf('Sofa with CNR', amountsOn(day, live))).toEqual({ a: 390, b: 290, inherited: [true, true] });
    expect(amountsOn(undefined, live)).toBe(live);
  });
});

describe('the level of a series', () => {
  const fabrics = (...sofa: (string | null)[]) => sofa.map((sofaTier) => ({ sofaTier, bedframeTier: 'PRICE_1' }));

  it('is none until one is chosen, and Mixed when its fabrics differ', () => {
    expect(levelWords(fabrics(null, 'PRICE_1'), 'sofaTier')).toBe('–');
    expect(levelWords(fabrics('PRICE_2'), 'sofaTier')).toBe('A');
    expect(levelWords(fabrics('PRICE_2', 'PRICE_3'), 'sofaTier')).toBe('Mixed');
    expect(levelNow(fabrics('PRICE_2', 'PRICE_3'), 'sofaTier')).toBe('');
  });

  it('puts the series with the highest one first', () => {
    expect([fabrics('PRICE_1'), fabrics('PRICE_2', 'PRICE_3'), fabrics('PRICE_2')].map(levelOf)).toEqual([1, 3, 2]);
  });
});
