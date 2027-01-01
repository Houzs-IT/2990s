import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router';

const mocks = vi.hoisted(() => ({ fromMarketing: false }));
const data = () => ({ stories: [], lists: {}, series: [], seriesOf: {}, fromMarketing: mocks.fromMarketing });
vi.mock('../lib/product-story-api', () => ({
  useStories: () => ({ data: data(), dataUpdatedAt: 0, refetch: async () => ({ data: data() }) }), usePublicStory: vi.fn(), mediaUrl: () => '',
}));
vi.mock('../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: [] }) }));
vi.mock('../lib/queries', () => ({ useMfgCatalog: vi.fn() }));
vi.mock('../lib/start-from-home', () => ({ useSofaToday: vi.fn() }));
vi.mock('../lib/houzs-perms', () => ({ useMarketingAccess: vi.fn() }));
vi.mock('../components/story/StoryEditor', () => ({ StoryEditor: () => <p>The editor</p> }));

import { ProductStoryEditor } from './ProductStory';

afterEach(cleanup);
const open = () => render(<MemoryRouter initialEntries={['/marketing/story/m1']}><Routes><Route path="/marketing/story/:modelId" element={<ProductStoryEditor />} /></Routes></MemoryRouter>);

it('opens the editor while stories are written here, and says where they are written once they are not', async () => {
  mocks.fromMarketing = false;
  const { rerender } = open();
  expect(await screen.findByText('The editor')).toBeInTheDocument();
  // It changes hands meanwhile: nobody's words go from under their hands.
  mocks.fromMarketing = true;
  rerender(<MemoryRouter initialEntries={['/marketing/story/m1']}><Routes><Route path="/marketing/story/:modelId" element={<ProductStoryEditor />} /></Routes></MemoryRouter>);
  expect(screen.getByText('The editor')).toBeInTheDocument();
  cleanup();
  open();
  expect(await screen.findByText(/Written in Marketing View now\./)).toBeInTheDocument();
  expect(screen.queryByText('The editor')).toBeNull();
});
