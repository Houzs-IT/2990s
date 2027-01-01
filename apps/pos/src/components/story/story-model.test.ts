// @ts-expect-error tests run in Node, while this project's types are the browser's
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LOOK, SERIES, VEIL, WRITTEN_ELSEWHERE, emptyContent, fullName, leadOf, priceOf, seriesName, shortName, storySeries, type Series, type StoryContent, type StoryView } from './story-model';

const words: StoryContent = { ...emptyContent(), items: [{ id: 'a', name: 'About', h: 'A quiet corner', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null }] };
const view = (series: Series, name: string): StoryView => ({ modelName: 'BOOQIT', category: 'Sofa', series, seriesName: storySeries(series, name), ...priceOf(series, words), spec: [], content: words });

it('has a design for each of the four series', () => {
  for (const s of SERIES) expect([LOOK[s], VEIL[s]]).toEqual([expect.anything(), expect.anything()]);
});

it('calls a series what Marketing named it, without the brand beside the logo', () => {
  const list = [{ series: 2 as const, name: '2990’s Further', description: '', tone: '', features: '', updatedAt: '', updatedByName: null }];
  expect(seriesName(list, 2)).toBe('2990’s Further');
  expect(seriesName(undefined, 3)).toBe("2990's Atelier");
  expect(['2990’s Further', "2990's Atelier", 'Essentials', '2990'].map(shortName)).toEqual(['Further', 'Atelier', 'Essentials', '2990']);
});

it('shows a product in no series by its own name, with no series and no price', () => {
  expect(fullName(view(1, "2990's Signature"))).toBe('Signature BOOQIT');
  const plain = view(0, 'Non-series');
  expect([plain.seriesName, fullName(plain), plain.price]).toEqual(['', 'BOOQIT', null]);
  // It opens on its message, as Signature does.
  expect([leadOf(0, 'BOOQIT', words), leadOf(1, 'BOOQIT', words), leadOf(2, 'BOOQIT', words)]).toEqual(['A quiet corner', 'A quiet corner', 'BOOQIT']);
});

it('shows each Atelier design’s own price, and where they start until it has one', () => {
  const at = (s: Series, price: number | null) => priceOf(s, { ...words, price });
  expect(at(3, null)).toEqual({ price: 4990, priceFrom: true });
  expect(at(3, 6990)).toEqual({ price: 6990, priceFrom: false });
  // The other series have one price, whatever was typed while it was in Atelier.
  expect([1, 2, 0].map((s) => at(s as Series, 6990))).toEqual([2990, 3990, null].map((price) => ({ price, priceFrom: false })));
});

it('prices a story, and says where it is written, as the database does (migration 0241)', () => {
  const sql = readFileSync('../../packages/db/migrations/0241_products_from_marketing_view.sql', 'utf8') as string;
  expect(sql).toContain(`RAISE EXCEPTION '${WRITTEN_ELSEWHERE}'`);
  // The prices it tells the portal.
  const told = JSON.parse(/'series', '(\{[^']+\})'::jsonb/.exec(sql)![1]!) as Record<string, number>;
  expect(told).toEqual(Object.fromEntries(([1, 2, 3] as Series[]).map((s) => [s, priceOf(s, words).price])));
});
