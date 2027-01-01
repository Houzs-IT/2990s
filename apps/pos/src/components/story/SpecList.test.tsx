import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../../lib/product-story-api', () => ({ mediaUrl: () => '' }));

import { LongPage } from './LongPage';
import { SalesScreen } from './SalesScreen';
import { emptyContent, type StoryView } from './story-model';

afterEach(cleanup);
const view = (over: Partial<StoryView> = {}): StoryView => ({
  modelName: 'BOOQIT', category: 'Sofa', series: 2, seriesName: 'Beyond', price: 3990, priceFrom: false,
  spec: [{ name: 'Frame', text: 'Solid wood' }, { name: 'Warranty', text: 'Ten years' }],
  content: { ...emptyContent(), items: [{ id: 'a', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null }] }, ...over,
});
const sales = (v: StoryView) => render(<SalesScreen view={v} onBack={vi.fn()} onPhoto={vi.fn()} onHomes={vi.fn()} onFull={vi.fn()} />);

it('stands in the sales view after the items, and opens like one', () => {
  sales(view());
  expect(screen.getAllByRole('button', { expanded: false }).map((b) => b.textContent)).toEqual(['Specifications']);
  fireEvent.click(screen.getByRole('button', { name: 'Specifications' }));
  expect(screen.getByRole('button', { name: 'Specifications' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getAllByRole('term').map((t) => t.textContent)).toEqual(['Frame', 'Warranty']);
});

it('is a part of the long page, which is also the customer\u2019s link', () => {
  render(<LongPage view={view()} phone />);
  expect(screen.getByRole('region', { name: 'Specifications' })).toHaveTextContent('FrameSolid woodWarrantyTen years');
});

it('is nowhere while a product has none', () => {
  sales(view({ spec: [] }));
  cleanup();
  const { container } = render(<LongPage view={view({ spec: [] })} />);
  expect(container).not.toHaveTextContent('Specifications');
});
