import { describe, expect, it } from 'vitest';
import { moduleGroup, moduleNote, splitHand } from './sofa-module-words';

describe('sofa module words', () => {
  it('takes the hand off a code, and only the hand', () => {
    expect(splitHand('1A(LHF)')).toEqual({ base: '1A', hand: 'LHF' });
    expect(splitHand('1A(P)(RHF)')).toEqual({ base: '1A(P)', hand: 'RHF' });
    expect(splitHand('L-LHF')).toEqual({ base: 'L', hand: 'LHF' }); // the old way of writing it
    expect(splitHand('CNR')).toEqual({ base: 'CNR', hand: null });
  });

  it('puts every module under one of three tabs', () => {
    expect(['1NA', '1S(P)', '2B(RHF)', '2S'].map(moduleGroup)).toEqual(['1-seater', '1-seater', '2-seater', '2-seater']);
    expect(['CNR', 'L(LHF)', '3S', 'STOOL', '7FT', 'CURVE', 'Console'].map(moduleGroup)).toEqual(Array(7).fill('Others'));
  });

  it('says what a module is in a few words', () => {
    expect(['1A(LHF)', '2B(RHF)', '1NA', '3S', 'CNR', 'L(RHF)', '6FT', 'Console'].map((c) => moduleNote(c)))
      .toEqual(['One arm', 'Wide arm', 'No arms', 'Arms on both sides', 'Corner', 'Chaise', 'Straight base', 'Console']);
    expect(moduleNote('1A(P)(LHF)')).toBe('Power recliner');
    expect(moduleNote('1NA(L)')).toBe('Power leg');
    expect(moduleNote('WAVE', 'Wavy seat')).toBe('Wavy seat');
  });
});
