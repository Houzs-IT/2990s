import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { ProductModelRow } from '../../lib/products/product-models-queries';

vi.mock('../../lib/queries', () => ({ resolvePhotoUrl: (raw: string | null) => (raw ? `https://photos.test/${raw}` : null) }));
vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '' }));

import { StoryListTab } from './StoryListTab';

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

it('narrows the list by category, then by Model, with the later Models under More', () => {
  const sofas = Array.from({ length: 14 }, (_, i) => ({ ...model(`Sofa ${String.fromCharCode(65 + i)}`, null), category: 'SOFA' }) as ProductModelRow);
  const { unmount } = render(<MemoryRouter><StoryListTab models={[model('Protector', null), ...sofas]} stories={[]} /></MemoryRouter>);
  const rows = () => screen.getAllByRole('listitem').length;
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  expect(rows()).toBe(15);
  press('Accessory');
  expect(rows()).toBe(1);
  press('Sofa');
  expect(rows()).toBe(14);
  fireEvent.click(screen.getByRole('button', { name: /^More/ }));
  fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'sofa n' } });
  press('Sofa N');
  expect(rows()).toBe(1);
  expect(screen.getByRole('button', { name: 'Sofa N' })).toHaveAttribute('aria-pressed', 'true');
  press('Bedframe');
  expect(screen.getByText('No bedframes yet.')).toBeInTheDocument();
  press('Sofa');
  unmount();
  render(<MemoryRouter><StoryListTab models={[model('Protector', null), ...sofas]} stories={[]} /></MemoryRouter>);
  expect(rows()).toBe(14);
});
