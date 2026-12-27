import { analyzeSofa, cellsBbox, groupSofas, orderSofaCellsLeftToRight, type Depth } from '@2990s/shared';
import { describe, expect, it } from 'vitest';
import { flip, modulesIn, standing, ways, type End } from './layout';

/** One sofa, closed at both ends, and read back in the order it was written. */
const whole = (codes: string[], depth: Depth, turned?: End): boolean => {
  const cells = standing(codes, depth, turned);
  return !!cells && groupSofas(cells, depth).length === 1 && analyzeSofa(cells, depth).closed;
};
const read = (codes: string[], depth: Depth, turned?: End): string[] => orderSofaCellsLeftToRight(standing(codes, depth, turned)!, depth).map((c) => c.moduleId);

describe('a sofa in words', () => {
  it('knows its compartments however they are written', () => {
    expect(modulesIn('1a (lhf) + 1na, 2A-RHF')).toEqual(['1A(LHF)', '1NA', '2A(RHF)']);
    expect(modulesIn('1a(p)(lhf) then console → cnr')).toEqual(['1A(P)(LHF)', 'Console', 'CNR']);
    expect(modulesIn('1A(LHF) + cnr2', ['CNR2'])).toBeNull();
    expect(modulesIn('l(lhf)(40cm)', ['L(LHF)(40CM)'])).toEqual(['L(LHF)(40CM)']);
    expect(modulesIn('The family one')).toBeNull();
  });

  it.each<[string, string[], Depth, End?]>([
    ['a row', ['1A(LHF)', '1NA', 'Console', '2A(RHF)'], '28'], ['a chaise', ['2A(LHF)', '1NA', 'L(RHF)'], '30'],
    ['a corner whose left side is the shorter', ['1A(LHF)', 'CNR', '2NA', '2A(RHF)'], '28'], ['a corner whose right side is', ['2A(LHF)', '2NA', 'CNR', '1A(RHF)'], '28'],
    ['two sides alike', ['1B(LHF)', 'CNR', '1B(RHF)'], '24'], ['a chaise after a corner', ['2A(LHF)', 'CNR', 'L(RHF)'], '28'], ['two corners', ['1A(LHF)', 'CNR', '2NA', 'CNR', '1A(RHF)'], '32'],
    ['lengths in a row', ['7FT', '6FT'], 'DEFAULT'], ['a length turned at the right', ['7FT', '6FT'], 'DEFAULT', 'right end'], ['and at the left', ['6FT', '7FT'], 'DEFAULT', 'left end'],
  ])('stands %s as one whole sofa', (_, codes, depth, turned) => {
    expect(whole(codes, depth, turned)).toBe(true);
    expect(read(codes, depth, turned)).toEqual(codes);
    const [other, end] = flip(codes, turned);
    expect(whole(other, depth, end)).toBe(true);
  });

  it('puts a turned length under the end of the straight one', () => {
    expect(cellsBbox(standing(['7FT', '6FT'], 'DEFAULT', 'right end')!, 'DEFAULT')).toEqual({ x: 0, y: 0, w: 213, h: 95 + 183 });
    expect(standing(['7FT', '6FT'], 'DEFAULT', 'right end')![1]).toMatchObject({ moduleId: '6FT', x: 213 - 95, y: 95, rot: 90 });
    expect(standing(['6FT', '7FT'], 'DEFAULT', 'left end')![0]).toMatchObject({ moduleId: '6FT', x: 0, y: 95, rot: 270 });
  });

  it('refuses to turn more often than a sofa does', () => {
    expect(standing(['1A(LHF)', 'CNR', 'CNR', 'CNR', '1A(RHF)'], '28')).toBeNull();
    expect(standing(['1A(LHF)', 'CNR', '1A(RHF)'], '28', 'left end')).toBeNull();
    expect(standing(['7FT'], 'DEFAULT', 'left end')).toBeNull();
  });

  it('finds the ways a combo can stand', () => {
    const of = (...slots: string[][]) => ways(slots, (codes) => whole(codes, '28')).map((w) => w.join(' + '));
    expect(of(['1A(P)(LHF)'], ['1A(P)(RHF)'], ['1NA'])).toEqual(['1A(P)(LHF) + 1NA + 1A(P)(RHF)']);
    expect(of(['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)'], ['CNR'])).toEqual(['1A(LHF) + CNR + 2A(RHF)', '2A(LHF) + CNR + 1A(RHF)']);
    expect(of(['1NA'], ['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)'])).toEqual(['2A(LHF) + 1NA + L(RHF)', 'L(LHF) + 1NA + 2A(RHF)']);
    expect(of(['1A(LHF)', '1A(RHF)'], ['1A(LHF)', '1A(RHF)'])).toEqual(['1A(LHF) + 1A(RHF)']);
    expect(of(['1S'], ['2S'], ['3S'])).toEqual([]);
  });
});
