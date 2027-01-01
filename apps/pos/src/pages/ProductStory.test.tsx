import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router';
import { emptyContent, type StoryContent, type StoryHome, type StoryItem } from '../components/story/story-model';

const mocks = vi.hoisted(() => ({ state: {} as Record<string, unknown>, link: {} as Record<string, unknown>, fresh: vi.fn() }));
vi.mock('../lib/product-story-api', () => ({
  useStories: () => mocks.state, usePublicStory: () => mocks.link, useStoriesKeptFresh: () => mocks.fresh(), mediaUrl: () => '', homePhotoUrl: (k: string) => k, shareStory: vi.fn(),
}));
vi.mock('../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: [{ id: 'm1', name: 'NORDA' }] }) }));
vi.mock('../lib/queries', () => ({ useMfgCatalog: () => ({ data: [{ id: 'sku-1', modelId: 'm1' }] }) }));
vi.mock('../lib/start-from-home', () => ({ useSofaToday: () => ({ today: null, failed: false }) }));
vi.mock('../lib/houzs-perms', () => ({ useMarketingAccess: () => ({ canUseMarketing: false }) }));
vi.mock('../components/story/StoryEditor', () => ({ StoryEditor: () => null }));

import { ProductStory, PublicStory } from './ProductStory';

const home: StoryHome = { id: 'h1', no: 1, photo: { key: 'a.jpg', kind: 'image' }, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null, facts: { layout: '2A + L' } };
const about: StoryItem = { id: 'a', name: 'About', h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null };
const told = (over: Partial<StoryContent>) => ({ stories: [{ id: 's1', modelId: 'm1', modelName: 'NORDA', category: 'Sofa', series: 0, content: { ...emptyContent(), ...over }, updatedAt: 'v1', updatedByName: null }], lists: {}, series: [], seriesOf: {} });
beforeEach(() => { Object.defineProperty(document.documentElement, 'clientWidth', { value: 1180, configurable: true }); mocks.fresh.mockClear(); });
afterEach(cleanup);
const page = () => (
  <MemoryRouter initialEntries={['/product-story/m1']}>
    <Routes><Route path="/product-story/:modelId" element={<ProductStory />} /><Route path="/catalog" element={<p>The Catalog</p>} /><Route path="/configure/:id" element={<p>Choose layout</p>} /></Routes>
  </MemoryRouter>
);
const here = () => screen.getAllByRole('region')[0]!.getAttribute('aria-label');

it('opens a product told by its photos alone straight on them, with a way to send them', () => {
  mocks.state = { data: told({ homes: [home] }) };
  render(page());
  expect(here()).toBe('NORDA, photo view');
  expect(screen.getByRole('region', { name: 'In real homes' })).toHaveTextContent('2A + L');
  expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('The Catalog')).toBeInTheDocument();
});

it('goes from the sales view to the homes, and back', () => {
  mocks.state = { data: told({ items: [about], homes: [home] }) };
  render(page());
  expect(here()).toBe('NORDA, sales view');
  fireEvent.click(screen.getByRole('button', { name: 'In real homes' }));
  expect(screen.getByRole('region', { name: 'In real homes' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(here()).toBe('NORDA, sales view');
});

it('keeps what is on the screen while it cannot be read again, and lets go of what was taken down', () => {
  mocks.state = { data: told({ homes: [home] }), error: new Error('no network') };
  const { rerender } = render(page());
  expect(here()).toBe('NORDA, photo view');
  expect(mocks.fresh).toHaveBeenCalled();
  mocks.state = { data: told({ homes: [] }) };
  rerender(page());
  expect(screen.getByRole('status')).toHaveTextContent('This product has no story yet.');
  mocks.state = { error: new Error('no network') };
  rerender(page());
  expect(screen.getByRole('status')).toHaveTextContent('Could not load this story: no network');
});

it('closes a customer’s page when its link is closed, and not when the network is gone', () => {
  const link = () => <MemoryRouter initialEntries={['/story/t']}><Routes><Route path="/story/:token" element={<PublicStory />} /></Routes></MemoryRouter>;
  const data = { modelName: 'NORDA', category: 'Sofa', series: 0, seriesName: '', price: null, priceFrom: false, spec: [], content: { ...emptyContent(), homes: [home] } };
  mocks.link = { data, error: new Error('no network') };
  const { rerender } = render(link());
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('NORDA');
  mocks.link = { data: null };
  rerender(link());
  expect(screen.getByRole('status')).toHaveTextContent('This link is no longer open.');
});
