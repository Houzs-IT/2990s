import { describe, expect, it, vi } from 'vitest';
import { firingFlags } from '@2990s/shared/hr-commission';

// apiClient builds a Supabase client on import, which needs env; toLine needs none of it.
vi.mock('./apiClient', () => ({ authedFetch: vi.fn(), bearerToken: vi.fn() }));

import { toLine } from './commission-engine';

/* 2990-0075: 2990-SO-2612-020 stores its add-ons as
   variants.specials = ["Latex Seat", "Sofa Full Fabric"] — plain codes. */
const row = (specials: unknown[]) => ({
  item_code: 'KABBIN-2A(LHF)', qty: 1, total_sen: 374000,
  variants: { buildKey: 'build-1', specials },
});

describe('toLine special codes', () => {
  it('reads plain-string codes, as the handover writes them', () => {
    expect(toLine(row(['Latex Seat', 'Sofa Full Fabric'])).specialCodes)
      .toEqual(['Latex Seat', 'Sofa Full Fabric']);
  });

  it('still reads the { code } shape', () => {
    expect(toLine(row([{ code: 'Latex Seat' }])).specialCodes).toEqual(['Latex Seat']);
  });

  it('lets a Latex Seat special rule fire on such a line', () => {
    const l = toLine(row(['Latex Seat']));
    const unit = { itemCodes: [l.itemCode], category: null, fabricId: null, specialCodes: l.specialCodes };
    expect(firingFlags(unit, [{ flagType: 'special', ref: 'Latex Seat', bonusCenti: 5000 }])).toHaveLength(1);
  });
});
