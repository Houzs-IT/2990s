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
