import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import type { Story } from '../../lib/product-story-api';

vi.mock('../../lib/queries', () => ({ resolvePhotoUrl: (raw: string | null) => (raw ? `https://photos.test/${raw}` : null) }));
vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '' }));

import { StoryListTab } from './StoryListTab';
import { emptyContent, storyModels } from './story-model';

const model = (id: string, photo_url: string | null) => ({ id, name: id, category: 'ACCESSORY', active: true, photo_url }) as unknown as ProductModelRow;
afterEach(cleanup);

it('shows a Model photo from its resolved address, and "No photo yet" when it cannot load', () => {
  render(<MemoryRouter><StoryListTab models={[model('Protector', 'a.jpg'), model('Sofa', null)]} stories={[]} /></MemoryRouter>);
  const img = screen.getByAltText('Protector');
  expect(img).toHaveAttribute('src', 'https://photos.test/a.jpg');
  expect(screen.getAllByText('No photo yet')).toHaveLength(1);
  fireEvent.error(img);
  expect(screen.queryByAltText('Protector')).toBeNull();
  expect(screen.getAllByText('No photo yet')).toHaveLength(2);
});

it('narrows the list by category, Model and status from drop-downs, and remembers the category', () => {
  const sofas = Array.from({ length: 14 }, (_, i) => ({ ...model(`Sofa ${String.fromCharCode(65 + i)}`, null), category: 'SOFA' }) as ProductModelRow);
  const list = <MemoryRouter><StoryListTab models={[model('Protector', null), ...sofas]} stories={[]} /></MemoryRouter>;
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

it('shows the series each product was given, and picks by it', () => {
  const story = (modelId: string, series: 1 | 2 | 3) => ({ modelId, series, content: emptyContent() }) as unknown as Story;
  render(<MemoryRouter><StoryListTab models={['A', 'B', 'C'].map((n) => ({ ...model(n, null), category: 'SOFA' }) as ProductModelRow)} stories={[story('A', 2), story('B', 3)]} /></MemoryRouter>);
  expect(screen.getByText('3990 Beyond')).toBeInTheDocument();
  expect(screen.getByText('4990 Atelier')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^Series:/ }));
  fireEvent.click(screen.getByRole('button', { name: '3990 Beyond (1)' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.queryByText('4990 Atelier')).toBeNull();
}, 20_000);

it('marks a draft, and offers sales no way in', () => {
  const story = (modelId: string, draft: boolean) => ({ modelId, series: 2, content: { ...emptyContent(), draft, items: [{ id: 'a', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null }] } }) as unknown as Story;
  render(<MemoryRouter><StoryListTab models={['A', 'B', 'C'].map((n) => ({ ...model(n, null), category: 'SOFA' }) as ProductModelRow)} stories={[story('A', true), story('B', false)]} /></MemoryRouter>);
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
