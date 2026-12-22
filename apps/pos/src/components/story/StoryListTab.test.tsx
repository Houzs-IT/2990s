import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { ProductModelRow } from '../../lib/products/product-models-queries';

vi.mock('../../lib/queries', () => ({ resolvePhotoUrl: (raw: string | null) => (raw ? `https://photos.test/${raw}` : null) }));
vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '' }));

import { StoryListTab } from './StoryListTab';
import { storyModels } from './story-model';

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

it('is for the sofas, mattresses, bedframes and dining the Catalog shows, and any that already has a story', () => {
  const models = ['shown', 'off-shelf', 'on-a-sofa', 'storied', 'closed', 'pillow'].map((id) => ({ id, category: id === 'pillow' ? 'ACCESSORY' : 'SOFA', active: id !== 'closed' }));
  const catalog = [{ modelId: 'shown', onSofa: false }, { modelId: 'on-a-sofa', onSofa: true }, { modelId: 'closed', onSofa: false }, { modelId: 'pillow', onSofa: false }, { modelId: null, onSofa: false }];
  expect(storyModels(models, catalog, ['storied']).map((m) => m.id)).toEqual(['shown', 'storied']);
});
