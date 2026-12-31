// The free gifts of a product as their window shows them (screen 35c): one block for each size
// that gets something of its own, and one for every size. King gets a King protector and Queen
// a Queen one, which one row of sizes for all gifts could not say (owner 2026-12-27).
import type { DefaultFreeGift, TargetRefinement } from '@2990s/shared';
import { cleanGifts } from '@2990s/shared/pos/promotions';

/** A gift as it is saved, with its place in the saved list (a new one goes last). A count of 0
 *  takes it off. */
type BlockGift = DefaultFreeGift & { at: number };
export interface GiftBlock {
  key: string;
  /** null = every size. */
  condition: TargetRefinement | null;
  gifts: BlockGift[];
}

const SIZES = ['SK', 'K', 'Q', 'SS', 'S'];
/** Super King, King, Queen, Super Single, Single, then any other. */
export const bySize = (a: string, b: string): number => (SIZES.indexOf(a) + 1 || 9) - (SIZES.indexOf(b) + 1 || 9) || a.localeCompare(b);

const keyOf = (c: TargetRefinement | null | undefined): string =>
  (!c || c.scope === 'model' ? '' : [c.scope, ...[...(c.sizeCodes ?? c.compartments ?? c.comboIds ?? [])].sort()].join(' '));
/** Every size first, then by size, then what is not about sizes. */
const rank = (b: GiftBlock): number => (!b.condition ? 0 : b.condition.sizeCodes ? 1 : 2);
const inOrder = (a: GiftBlock, b: GiftBlock): number =>
  rank(a) - rank(b) || bySize(a.condition?.sizeCodes?.[0] ?? '', b.condition?.sizeCodes?.[0] ?? '') || a.key.localeCompare(b.key);

export function giftBlocks(gifts: readonly DefaultFreeGift[]): GiftBlock[] {
  const blocks = new Map<string, GiftBlock>();
  gifts.forEach((gift, at) => {
    const key = keyOf(gift.condition);
    if (!blocks.has(key)) blocks.set(key, { key, condition: key ? gift.condition! : null, gifts: [] });
    blocks.get(key)!.gifts.push({ ...gift, at });
  });
  return [...blocks.values()].sort(inOrder);
}

/** The blocks with one more: for a size, or for every size (null). */
export function withBlock(blocks: readonly GiftBlock[], size: string | null): GiftBlock[] {
  const condition: TargetRefinement | null = size ? { scope: 'variant', sizeCodes: [size] } : null;
  const key = keyOf(condition);
  return blocks.some((b) => b.key === key) ? [...blocks] : [...blocks, { key, condition, gifts: [] }].sort(inOrder);
}

/** One more gift in a block, or one that was at 0 back on. */
export const withGift = (block: GiftBlock, giftProductId: string): GiftBlock => (block.gifts.some((g) => g.giftProductId === giftProductId)
  ? { ...block, gifts: block.gifts.map((g) => (g.giftProductId === giftProductId ? { ...g, qty: Math.max(1, g.qty) } : g)) }
  : { ...block, gifts: [...block.gifts, { giftProductId, qty: 1, campaignName: null, ...(block.condition ? { condition: block.condition } : {}), at: Infinity }] });

/** What is saved. Blocks nobody changed give back the very gifts they were read from. */
export const giftsOf = (blocks: readonly GiftBlock[]): DefaultFreeGift[] => cleanGifts(
  blocks.flatMap((b) => b.gifts).filter((g) => g.qty > 0).sort((a, b) => a.at - b.at || 0).map(({ at: _at, ...gift }) => gift),
);

const KNOWN = /pillow|protector|topper|cushion|bolster|blanket/i;
/** "2 pillows, 1 protector". A gift is called by its kind where there is one, or by its name. */
function giftWords(gifts: readonly DefaultFreeGift[], nameOf: (id: string) => string): string {
  const counts = new Map<string, number>();
  for (const g of gifts) {
    const name = nameOf(g.giftProductId);
    const word = KNOWN.exec(name)?.[0].toLowerCase() ?? name;
    if (g.qty > 0) counts.set(word, (counts.get(word) ?? 0) + g.qty);
  }
  return [...counts].sort(([, a], [, b]) => b - a).map(([word, n]) => `${n} ${word}${n > 1 && KNOWN.test(word) ? 's' : ''}`).join(', ');
}

/** What comes with one of a product, for its row. `sizes` are the ones it is sold in: one answer
 *  (`condition` null) where all that get something get the same. What goes by a sofa's modules or
 *  combo is said by itself. */
export function giftSummary(blocks: readonly GiftBlock[], sizes: readonly string[], nameOf: (id: string) => string): { condition: TargetRefinement | null; words: string }[] {
  const every = blocks.find((b) => !b.condition)?.gifts ?? [];
  const sized = blocks.filter((b) => b.condition?.sizeCodes);
  const sizesBy = new Map<string, string[]>();
  for (const size of [...new Set([...sizes, ...sized.flatMap((b) => b.condition!.sizeCodes!)])].sort(bySize)) {
    const words = giftWords([...every, ...sized.filter((b) => b.condition!.sizeCodes!.includes(size)).flatMap((b) => b.gifts)], nameOf);
    sizesBy.set(words, [...(sizesBy.get(words) ?? []), size]);
  }
  if (!sizesBy.size) sizesBy.set(giftWords(every, nameOf), []);
  sizesBy.delete(''); // the sizes that get nothing
  return [
    ...[...sizesBy].map(([words, sizeCodes]) => ({ condition: sizesBy.size > 1 ? { scope: 'variant' as const, sizeCodes } : null, words })),
    ...blocks.filter((b) => b.condition && !b.condition.sizeCodes).map((b) => ({ condition: b.condition, words: giftWords(b.gifts, nameOf) })),
  ];
}
