import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import type { StoriesState, Story } from '../../lib/product-story-api';

const api = vi.hoisted(() => ({ setSeries: vi.fn(), saveSeries: vi.fn() }));
vi.mock('../../lib/queries', () => ({ resolvePhotoUrl: (raw: string | null) => (raw ? `https://photos.test/${raw}` : null) }));
vi.mock('../../lib/product-story-api', () => ({
  mediaUrl: () => '',
  useSetSeries: () => ({ mutateAsync: api.setSeries }), useSaveSeries: () => ({ mutateAsync: api.saveSeries, isPending: false }),
}));

import { StoryListTab } from './StoryListTab';
import { SERIES, emptyContent, seriesName, storyModels, type Series, type SeriesInfo } from './story-model';

const model = (id: string, photo_url: string | null) => ({ id, name: id, category: 'ACCESSORY', active: true, photo_url }) as unknown as ProductModelRow;
const sofas = (...names: string[]) => names.map((n) => ({ ...model(n, null), category: 'SOFA' }) as ProductModelRow);
const info = (series: Series, over: Partial<SeriesInfo> = {}): SeriesInfo => ({ series, name: seriesName([], series), description: '', tone: '', features: '', updatedAt: 'v1', updatedByName: null, ...over });
const state = (over: Partial<StoriesState> = {}): StoriesState => ({ stories: [], lists: {}, series: SERIES.map((n) => info(n)), seriesOf: {}, ...over });
const toast = vi.fn();
afterEach(() => { cleanup(); toast.mockReset(); api.setSeries.mockReset(); api.saveSeries.mockReset(); });

it('shows a Model photo from its resolved address, and "No photo yet" when it cannot load', () => {
  render(<MemoryRouter><StoryListTab models={[model('Protector', 'a.jpg'), model('Sofa', null)]} state={state()} toast={toast} /></MemoryRouter>);
  const img = screen.getByAltText('Protector');
  expect(img).toHaveAttribute('src', 'https://photos.test/a.jpg');
  expect(screen.getAllByText('No photo yet')).toHaveLength(1);
  fireEvent.error(img);
  expect(screen.queryByAltText('Protector')).toBeNull();
  expect(screen.getAllByText('No photo yet')).toHaveLength(2);
});

it('narrows the list by category, Model and status from drop-downs, and remembers the category', () => {
  const many = sofas(...Array.from({ length: 14 }, (_, i) => `Sofa ${String.fromCharCode(65 + i)}`));
  const list = <MemoryRouter><StoryListTab models={[model('Protector', null), ...many]} state={state()} toast={toast} /></MemoryRouter>;
  const { unmount } = render(list);
  const rows = () => screen.queryAllByRole('link', { name: 'Add info' }).length;
  const choose = (filter: string, name: string) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${filter}:`) }));
    fireEvent.click(screen.getByRole('button', { name }));
  };
  expect(rows()).toBe(15);
  choose('Category', 'Accessory');
  expect(rows()).toBe(1);
  choose('Category', 'Sofa');
  expect(rows()).toBe(14);
  fireEvent.click(screen.getByRole('button', { name: 'Model: All models' }));
  fireEvent.change(screen.getByLabelText('Search model'), { target: { value: 'sofa n' } });
  expect(screen.queryByRole('button', { name: 'Sofa A' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sofa N' }));
  expect(rows()).toBe(1);
  expect(screen.getByRole('button', { name: 'Model: Sofa N' })).toHaveAttribute('aria-expanded', 'false');
  choose('Category', 'Bedframe');
  expect(screen.getByRole('button', { name: 'Model: All models' })).toBeInTheDocument();
  expect(screen.getByText('No bedframes yet.')).toBeInTheDocument();
  choose('Category', 'Sofa');
  choose('Status', 'Ready (0)');
  expect(rows()).toBe(0);
  unmount();
  render(list);
  expect(rows()).toBe(14);
}, 20_000);

it('shows the series each product is in, story or no story, and picks by it', () => {
  render(<MemoryRouter><StoryListTab models={sofas('A', 'B', 'C')} state={state({ seriesOf: { A: 2, B: 3 } })} toast={toast} /></MemoryRouter>);
  expect(screen.getByLabelText('Series of A')).toHaveDisplayValue("2990's Beyond");
  expect(screen.getByLabelText('Series of C')).toHaveDisplayValue('Non-series');
  const pick = (name: string) => { fireEvent.click(screen.getByRole('button', { name: /^Series:/ })); fireEvent.click(screen.getByRole('button', { name })); };
  pick("2990's Atelier (1)");
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByLabelText('Series of B')).toBeInTheDocument();
  pick('Non-series (1)');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByLabelText('Series of C')).toBeInTheDocument();
  pick("2990's Signature (0)");
  expect(screen.getByText('No product in this series yet.')).toBeInTheDocument();
}, 20_000);

it('puts a product in a series from its row, and says when it was not saved', async () => {
  render(<MemoryRouter><StoryListTab models={sofas('A')} state={state()} toast={toast} /></MemoryRouter>);
  const choose = (n: Series) => fireEvent.change(screen.getByLabelText('Series of A'), { target: { value: String(n) } });
  api.setSeries.mockResolvedValueOnce({});
  choose(2);
  expect(api.setSeries).toHaveBeenCalledWith({ modelId: 'A', modelName: 'A', series: 2 });
  await vi.waitFor(() => expect(toast).toHaveBeenLastCalledWith("A is now in 2990's Beyond"));
  api.setSeries.mockRejectedValueOnce(new Error('No connection.'));
  choose(3);
  await vi.waitFor(() => expect(toast).toHaveBeenLastCalledWith('A was not changed. No connection.'));
});

it('counts the products in each series, and opens what is written about it', async () => {
  const series = SERIES.map((n) => info(n, n === 2 ? { description: 'One idea further.', updatedByName: 'Mei' } : {}));
  render(<MemoryRouter><StoryListTab models={sofas('A', 'B', 'C')} state={state({ series, seriesOf: { A: 2, B: 2 } })} toast={toast} /></MemoryRouter>);
  const card = screen.getByRole('button', { name: "Edit 2990's Beyond" });
  expect(card).toHaveTextContent('2 products');
  expect(screen.getByRole('button', { name: 'Edit Non-series' })).toHaveTextContent('1 product');

  fireEvent.click(card);
  const dialog = within(screen.getByRole('dialog', { name: "2990's Beyond" }));
  expect(dialog.getByLabelText('Description')).toHaveValue('One idea further.');
  expect(dialog.getByText('Last saved by Mei')).toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: ' ' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(dialog.getByRole('alert')).toHaveTextContent('Give this series a name.');
  expect(api.saveSeries).not.toHaveBeenCalled();

  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: "2990's Further " } });
  fireEvent.change(dialog.getByLabelText('Tone'), { target: { value: 'Curious' } });
  api.saveSeries.mockRejectedValueOnce(new Error('Someone else saved this series after you opened it.'));
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await dialog.findByText('Someone else saved this series after you opened it.');
  expect(dialog.getByLabelText('Tone')).toHaveValue('Curious');

  api.saveSeries.mockResolvedValueOnce({});
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.saveSeries).toHaveBeenLastCalledWith(info(2, { name: "2990's Further", description: 'One idea further.', tone: 'Curious', updatedByName: 'Mei' }));
  expect(toast).toHaveBeenLastCalledWith("2990's Further saved");
}, 20_000);

it('marks a draft, and offers sales no way in', () => {
  const story = (modelId: string, draft: boolean) => ({ modelId, content: { ...emptyContent(), draft, items: [{ id: 'a', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null }] } }) as unknown as Story;
  render(<MemoryRouter><StoryListTab models={sofas('A', 'B', 'C')} state={state({ stories: [story('A', true), story('B', false)] })} toast={toast} /></MemoryRouter>);
  expect(screen.getByText('Draft')).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Sales view' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /^Status:/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Draft (1)' }));
  expect(screen.getByRole('link', { name: 'Edit info' })).toHaveAttribute('href', '/marketing/story/A');
  expect(screen.queryByRole('link', { name: 'Sales view' })).toBeNull();
}, 20_000);

it('is for every sofa, mattress, bedframe and dining Model in use, and any that already has a story', () => {
  const m = (id: string, category: string, active = true) => ({ id, category, active });
  const models = [m('sofa', 'SOFA'), m('mattress', 'MATTRESS'), m('bed', 'BEDFRAME'), m('dining', 'DINING'), m('pillow', 'ACCESSORY'), m('closed', 'SOFA', false), m('storied', 'ACCESSORY')];
  expect(storyModels(models, ['storied']).map((x) => x.id)).toEqual(['sofa', 'mattress', 'bed', 'dining', 'storied']);
});

it('only reads once Marketing View writes the stories', () => {
  render(<MemoryRouter><StoryListTab models={sofas('ADDA', 'BELLA')} state={state({ fromMarketing: true, seriesOf: { ADDA: 2 } })} toast={toast} /></MemoryRouter>);
  expect(screen.getByRole('note')).toHaveTextContent('Written in Marketing View now.');
  expect(screen.queryAllByRole('link')).toEqual([]);
  expect(screen.queryAllByRole('combobox')).toEqual([]);
  expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
  // It still says what the tablets have: the card, and the product in it.
  expect(screen.getAllByText("2990's Beyond")).toHaveLength(2);
});

it('tells a product with customers’ homes and no words from one with nothing', () => {
  const home = { id: 'h', no: 1, photo: { key: 'product-stories/1.jpg', kind: 'image' as const }, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null };
  const stories = [{ id: 's', modelId: 'ADDA', modelName: 'ADDA', category: 'Sofa', series: 0, content: { ...emptyContent(), homes: [home] }, updatedAt: 'v1', updatedByName: null }] as Story[];
  render(<MemoryRouter><StoryListTab models={sofas('ADDA', 'BELLA')} state={state({ fromMarketing: true, stories })} toast={toast} /></MemoryRouter>);
  expect(screen.getAllByRole('listitem').map((x) => within(x).queryByText(/Photos only|No info yet/)?.textContent)).toEqual(['Photos only', 'No info yet']);
  expect(screen.getByRole('link', { name: 'Sales view' })).toHaveAttribute('href', '/product-story/ADDA');
});
