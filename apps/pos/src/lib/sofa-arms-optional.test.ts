import { describe, expect, it } from 'vitest';
import { analyzeSofa, type Cell } from '@2990s/shared';
import { completeWithoutArms, readArmsOptional, writeArmsOptional } from './sofa-arms-optional';

// Uborr's RM 2,990 set, left to right: two armless seats and a chaise.
const uborrSet = (): Cell[] => [
  { id: 'a', moduleId: '1NA', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1NA', x: 175, y: 100, rot: 0 },
  { id: 'c', moduleId: 'L(RHF)', x: 250, y: 100, rot: 0 },
];

describe('readArmsOptional', () => {
  it('is on only when the Model stores true', () => {
    expect(readArmsOptional({ arms_optional: true })).toBe(true);
    expect(readArmsOptional({ arms_optional: false })).toBe(false);
    expect(readArmsOptional({ arms_optional: 'true' })).toBe(false);
    expect(readArmsOptional({ compartments: ['1NA'] })).toBe(false);
    expect(readArmsOptional(null)).toBe(false);
    expect(readArmsOptional(undefined)).toBe(false);
  });
});

describe('writeArmsOptional', () => {
  it('stores only true, keeps every other option and leaves the draft untouched', () => {
    const draft = { compartments: ['1NA', 'L(RHF)'], sofa_accessories_needed: ['arm'] };
    const on = writeArmsOptional(draft, true);
    expect(on).toEqual({ ...draft, arms_optional: true });
    expect(draft).not.toHaveProperty('arms_optional');

    const off = writeArmsOptional(on, false);
    expect(off).toEqual(draft);
    expect(off).not.toHaveProperty('arms_optional');
  });
});

describe('completeWithoutArms', () => {
  it('lets an armless sofa through when nothing collides', () => {
    const a = analyzeSofa(uborrSet(), '24');
    expect(a.closed).toBe(false);
    expect(a.reason).toBe('Left end has no arm');
    expect(completeWithoutArms({ group: uborrSet(), violations: a.violations })).toBe(true);
  });

  it('still refuses arms that collide', () => {
    const facing: Cell[] = [
      { id: 'a', moduleId: '1A(RHF)', x: 100, y: 100, rot: 0 },
      { id: 'b', moduleId: '1A(LHF)', x: 195, y: 100, rot: 0 },
    ];
    const a = analyzeSofa(facing, '24');
    expect(a.violations.length).toBeGreaterThan(0);
    expect(completeWithoutArms({ group: facing, violations: a.violations })).toBe(false);
  });

  it('still needs a sofa piece — a console alone is not a sofa', () => {
    const consoleOnly: Cell[] = [{ id: 'a', moduleId: 'Console', x: 100, y: 100, rot: 0 }];
    const a = analyzeSofa(consoleOnly, '24');
    expect(a.closed).toBe(false);
    expect(completeWithoutArms({ group: consoleOnly, violations: a.violations })).toBe(false);
  });
});
