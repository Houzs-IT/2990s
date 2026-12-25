import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import type { StoriesState, Story, StoryDraft } from '../../lib/product-story-api';

const api = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../../lib/product-story-api', () => ({
  ACCEPT: 'image/jpeg', mediaUrl: () => '', modelPhoto: async () => { throw new Error('none'); },
  useSaveList: () => ({ mutateAsync: vi.fn() }), useSaveStory: () => ({ mutateAsync: api.save, isPending: false }),
}));

import { StoryEditor } from './StoryEditor';
import { SERIES, emptyContent, seriesName, type Series } from './story-model';

const models = ['BOOQIT', 'LINEA'].map((name) => ({ id: name, name, category: 'SOFA', active: true, photo_url: null }) as unknown as ProductModelRow);
const words = { ...emptyContent(), items: [{ id: 'a', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null }] };
const story = { id: 's1', modelId: 'BOOQIT', modelName: 'BOOQIT', category: 'Sofa', series: 2, content: words, updatedAt: 'v1', updatedByName: null } as Story;
const state: StoriesState = {
  stories: [story], lists: {}, seriesOf: { BOOQIT: 2 },
  series: SERIES.map((series) => ({ series, name: seriesName([], series), description: '', tone: '', features: '', updatedAt: '', updatedByName: null })),
};
const open = (id: string) => render(<StoryEditor models={models} state={state} story={state.stories.find((s) => s.modelId === id) ?? null} modelId={id} onLeave={() => {}} onOpen={() => {}} />);
const choices = () => within(screen.getByRole('group', { name: 'Series' })).getAllByRole('button').map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? ' *' : ''}`);
const pick = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Series' })).getByRole('button', { name }));
const pressSave = async () => {
  const before = api.save.mock.calls.length;
  fireEvent.click(screen.getByText('Save'));
  await vi.waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument());
  expect(api.save).toHaveBeenCalledTimes(before + 1);
  return (api.save.mock.lastCall as [{ draft: StoryDraft }])[0].draft;
};
afterEach(() => { cleanup(); api.save.mockReset(); });

it('opens on the product’s own series, one of the four', () => {
  open('BOOQIT');
  expect(choices()).toEqual(['Signature', 'Beyond *', 'Atelier', 'Non-series']);
  cleanup();
  open('LINEA');
  expect(choices()).toEqual(['Signature', 'Beyond', 'Atelier', 'Non-series *']);
});

it('sends the series only when it was changed here, and takes the one that was saved', async () => {
  // Meanwhile someone put the product in Atelier from the list.
  api.save.mockImplementation(async ({ draft }: { draft: StoryDraft }) => ({ ...story, series: (draft.series ?? 3) as Series, updatedAt: `v${api.save.mock.calls.length + 1}` }));
  open('BOOQIT');
  fireEvent.change(screen.getByLabelText('Short text'), { target: { value: 'New words' } });
  expect(await pressSave()).not.toHaveProperty('series');
  expect(choices()).toEqual(['Signature', 'Beyond', 'Atelier *', 'Non-series']);

  pick('Non-series');
  expect((await pressSave()).series).toBe(0);
  expect(choices()).toEqual(['Signature', 'Beyond', 'Atelier', 'Non-series *']);
});

it('asks an Atelier design for its own price, never below where they start', async () => {
  api.save.mockImplementation(async ({ draft }: { draft: StoryDraft }) => ({ ...story, series: (draft.series ?? 2) as Series, updatedAt: `v${api.save.mock.calls.length + 1}` }));
  open('BOOQIT');
  expect(screen.queryByLabelText('Price (RM)')).toBeNull();
  pick('Atelier');
  const price = screen.getByLabelText('Price (RM)');
  expect(price).toHaveAttribute('placeholder', 'From 4,990');
  fireEvent.change(price, { target: { value: '499' } });
  fireEvent.click(screen.getByText('Save'));
  expect(screen.getByRole('alert')).toHaveTextContent('The price starts from RM 4,990.');
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.change(price, { target: { value: 'RM 6,990' } });
  expect(price).toHaveValue('6990');
  expect((await pressSave()).content.price).toBe(6990);
  // Out of Atelier it goes, and what was typed there cannot hold up the save.
  fireEvent.change(price, { target: { value: '12' } });
  pick('Beyond');
  expect((await pressSave()).content.price).toBeNull();
});
