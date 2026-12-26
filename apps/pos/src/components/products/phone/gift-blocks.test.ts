import { describe, expect, it } from 'vitest';
import type { DefaultFreeGift } from '@2990s/shared';
import { giftBlocks, giftSummary, giftsOf, withBlock, withGift } from './gift-blocks';

const sizes = (...sizeCodes: string[]) => ({ scope: 'variant' as const, sizeCodes });
const gift = (giftProductId: string, qty: number, condition?: DefaultFreeGift['condition'], campaignName: string | null = null): DefaultFreeGift =>
  ({ giftProductId, qty, campaignName, ...(condition ? { condition } : {}) });

const NAMES: Record<string, string> = {
  pillow: 'MEMORY CONTOUR PILLOW', easy: 'Easy sleep pillow', k: 'Waterproof Matt Protector (K)', q: 'Waterproof Matt Protector (Q)', throw: 'Wool throw',
};
const nameOf = (id: string) => NAMES[id] ?? id;

/** Six mattresses are like this today: the protector goes by the size. */
const SIX = [gift('pillow', 2, sizes('K'), 'GWP'), gift('k', 1, sizes('K'), 'GWP'), gift('pillow', 2, sizes('Q'), 'GWP'), gift('q', 1, sizes('Q'), 'GWP')];

describe('the gifts of a product in blocks', () => {
  it.each<[string, DefaultFreeGift[]]>([
    ['a protector for each size', SIX],
    ['for every size', [gift('easy', 2)]],
    ['some for every size, some for one', [gift('k', 1, sizes('K'), 'Sleep essentials'), gift('q', 1, sizes('Q')), gift('pillow', 2)]],
    ['one gift for two sizes, written either way round', [gift('pillow', 2, sizes('Q', 'K')), gift('easy', 1, sizes('K', 'Q'))]],
    ['the same gift twice under two campaigns', [gift('pillow', 1, undefined, 'A'), gift('pillow', 1, undefined, 'B')]],
    ['a sofa by its modules and by combo', [gift('throw', 1, { scope: 'compartment', compartments: ['CNR'] }), gift('pillow', 2, { scope: 'combo', comboIds: ['c1'] })]],
    ['nothing', []],
  ])('gives back the very same gifts when nothing is changed: %s', (_, saved) => {
    expect(giftsOf(giftBlocks(saved))).toEqual(saved);
  });

  it('puts every size first, then a block for each', () => {
    const blocks = giftBlocks([...SIX, gift('easy', 1)]);
    expect(blocks.map((b) => [b.condition?.sizeCodes ?? null, b.gifts.map((g) => `${g.qty} ${g.giftProductId}`)])).toEqual([
      [null, ['1 easy']], [['K'], ['2 pillow', '1 k']], [['Q'], ['2 pillow', '1 q']],
    ]);
  });

  it('changes King only, and keeps the campaign names', () => {
    const blocks = giftBlocks(SIX).map((b) => (b.key === 'variant K' ? { ...b, gifts: b.gifts.map((g) => ({ ...g, qty: g.giftProductId === 'k' ? 0 : 1 })) } : b));
    expect(giftsOf(blocks)).toEqual([gift('pillow', 1, sizes('K'), 'GWP'), ...SIX.slice(2)]);
  });

  it('adds a gift for a size that had none of its own, after the others', () => {
    const blocks = withBlock(giftBlocks([gift('pillow', 2)]), 'S').map((b) => (b.condition ? withGift(b, 'throw') : b));
    expect(giftsOf(blocks)).toEqual([gift('pillow', 2), gift('throw', 1, sizes('S'))]);
  });

  it('has one block for a size, and drops one that stays empty', () => {
    const blocks = giftBlocks(SIX);
    expect(withBlock(blocks, 'K')).toHaveLength(blocks.length);
    expect(giftsOf(withBlock(blocks, 'SS'))).toEqual(SIX);
  });

  it('brings a gift that was taken off back in its place', () => {
    const [block] = giftBlocks([gift('pillow', 2, undefined, 'GWP'), gift('easy', 1)]);
    const off = { ...block!, gifts: block!.gifts.map((g) => (g.giftProductId === 'pillow' ? { ...g, qty: 0 } : g)) };
    expect(giftsOf([off])).toEqual([gift('easy', 1)]);
    expect(giftsOf([withGift(off, 'pillow')])).toEqual([gift('pillow', 1, undefined, 'GWP'), gift('easy', 1)]);
  });
});

describe('what comes with a product, for its row', () => {
  const said = (gifts: DefaultFreeGift[], sold = ['K', 'Q', 'SS', 'S']) => giftSummary(giftBlocks(gifts), sold, nameOf);
  it('counts what one customer gets, not every size together', () => {
    expect(said(SIX)).toEqual([{ condition: null, words: '2 pillows, 1 protector' }]);
    expect(said([gift('k', 1, sizes('K')), gift('q', 1, sizes('Q')), gift('pillow', 2)], ['K', 'Q'])).toEqual([{ condition: null, words: '2 pillows, 1 protector' }]);
    expect(said([gift('easy', 1), gift('pillow', 1)])).toEqual([{ condition: null, words: '2 pillows' }]);
  });
  it('says it by size where they do not get the same', () => {
    expect(said([gift('pillow', 2), gift('k', 1, sizes('K')), gift('throw', 1, sizes('Q', 'S'))], ['K', 'Q', 'S'])).toEqual([
      { condition: sizes('K'), words: '2 pillows, 1 protector' }, { condition: sizes('Q', 'S'), words: '2 pillows, 1 Wool throw' },
    ]);
    expect(said([gift('pillow', 2), gift('k', 1, sizes('K'))])).toEqual([
      { condition: sizes('K'), words: '2 pillows, 1 protector' }, { condition: sizes('Q', 'SS', 'S'), words: '2 pillows' },
    ]);
  });
  it('says what goes by a module of a sofa by itself', () => {
    const corner = { scope: 'compartment' as const, compartments: ['CNR'] };
    expect(said([gift('pillow', 2), gift('throw', 1, corner)], [])).toEqual([{ condition: null, words: '2 pillows' }, { condition: corner, words: '1 Wool throw' }]);
    expect(said([gift('throw', 1, corner)], [])).toEqual([{ condition: corner, words: '1 Wool throw' }]);
  });
});
