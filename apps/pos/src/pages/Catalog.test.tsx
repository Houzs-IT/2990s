import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router';
import type { MfgCatalogRow } from '../lib/queries';

const mocks = vi.hoisted(() => ({
  catalog: { data: undefined as MfgCatalogRow[] | undefined, isLoading: true, error: null, dataUpdatedAt: 1 },
  categoriesLoading: false,
  marketing: vi.fn(() => ({ data: { requests: [{ status: 'pending' }] } })),
  addConfigured: vi.fn(),
  stories: undefined as unknown, storiesLoading: false,
  ai: undefined as { manager: boolean; level: string } | undefined,
}));

vi.mock('../lib/queries', () => ({
  useMfgCatalog: () => mocks.catalog,
  useMfgCatalogRealtime: () => undefined,
  useCategoriesAll: () => (mocks.categoriesLoading ? { isLoading: true } : { data: [
    { id: 'sofa', label: 'Sofas', tbc: false },
    { id: 'accessory', label: 'Accessories', tbc: false },
  ] }),
}));
vi.mock('../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: [] }) }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({}), isPosSalesRole: () => false }));
vi.mock('../lib/houzs-perms', () => ({
  useHrAccess: () => ({ canRead: false }),
  useMaintainAccess: () => ({ canMaintain: false }),
  useMarketingAccess: () => ({ canUseMarketing: true }),
}));
vi.mock('../lib/marketing-api', () => ({ useMarketingState: mocks.marketing }));
vi.mock('../lib/product-story-api', () => ({ useStories: () => ({ data: mocks.stories, isLoading: mocks.storiesLoading }) }));
vi.mock('../lib/ai-connector-api', () => ({ useAiMe: () => ({ data: mocks.ai }) }));
vi.mock('../lib/apiClient', () => ({ IS_HOUZS: true, authedFetchRaw: vi.fn() }));
vi.mock('../lib/last-answer', () => ({ isLastAnswer: (at: number) => at === 0 }));
vi.mock('../lib/configurator-route', () => ({ preloadConfiguratorRoute: vi.fn() }));
vi.mock('../components/Topbar', () => ({ Topbar: () => null }));
vi.mock('../components/CustomerOrderFab', () => ({ CustomerOrderFab: () => null }));
vi.mock('../state/cart', () => ({
  useCart: (selector: (state: unknown) => unknown) => selector({ lines: [], addConfigured: mocks.addConfigured }),
  cartHasSofa: () => false,
  cartHasMainNonSofa: () => false,
}));

import { Catalog } from './Catalog';

const row = (id: string, category: 'SOFA' | 'ACCESSORY' = 'SOFA'): MfgCatalogRow => ({
  id, code: `SKU-${id}`, name: id, modelId: id, modelName: id,
  category, categoryId: category === 'SOFA' ? 'sofa' : 'accessory',
  onSofa: false, description: null, branding: '2990', sizeLabel: null,
  basePriceSen: 10000, photoUrl: `/photos/${id}.jpg`,
});

const renderCatalog = () => render(<MemoryRouter><Catalog /></MemoryRouter>);

beforeEach(() => {
  mocks.catalog.data = undefined;
  mocks.catalog.isLoading = true;
  mocks.catalog.dataUpdatedAt = 1;
  mocks.categoriesLoading = false;
  mocks.stories = undefined;
  mocks.storiesLoading = false;
  mocks.ai = undefined;
  mocks.marketing.mockClear();
  mocks.addConfigured.mockClear();
});
afterEach(cleanup);

describe('Catalog loading', () => {
  it('waits for the selling catalog before fetching the marketing badge snapshot', () => {
    const view = renderCatalog();
    expect(screen.getByText('Loading catalog…')).toBeInTheDocument();
    expect(mocks.marketing).toHaveBeenLastCalledWith(false);

    mocks.catalog.data = [row('ADDA')];
    mocks.catalog.isLoading = false;
    view.rerender(<MemoryRouter><Catalog /></MemoryRouter>);

    expect(mocks.marketing).toHaveBeenLastCalledWith(true);
    expect(screen.getByText('ADDA')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Product launching\s*1/ })).toBeInTheDocument();
  });

  it('links to the AI Connector only for those it is open to', () => {
    mocks.catalog.data = [row('ADDA')];
    mocks.catalog.isLoading = false;
    const linked = (ai: typeof mocks.ai) => { mocks.ai = ai; cleanup(); renderCatalog(); return screen.queryByRole('link', { name: 'AI Connector' }) !== null; };
    expect([undefined, { manager: false, level: 'off' }, { manager: false, level: 'read' }, { manager: true, level: 'off' }].map(linked)).toEqual([false, false, true, true]);
  });

  it('prioritizes the first card photos and lets the browser defer the rest without changing the crop', () => {
    mocks.catalog.data = Array.from({ length: 24 }, (_, i) => row(`Sofa ${String(i).padStart(2, '0')}`));
    mocks.catalog.isLoading = false;
    const { container } = renderCatalog();
    const photos = [...container.querySelectorAll('img')];

    expect(photos).toHaveLength(24);
    expect(photos.filter((photo) => photo.getAttribute('loading') === 'eager')).toHaveLength(4);
    expect(photos.filter((photo) => photo.getAttribute('loading') === 'lazy')).toHaveLength(20);
    for (const photo of photos) {
      expect(photo).toHaveAttribute('decoding', 'async');
      expect(photo).toHaveAttribute('alt', '');
      expect(photo).toHaveStyle({ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover' });
    }
  });

  it('adds a View story row only to a product whose story is ready, and leaves the ordering card as it was', () => {
    mocks.catalog.data = [row('ADDA'), row('BELLA')];
    mocks.catalog.isLoading = false;
    const card = () => screen.getByText('ADDA').closest('a')!.outerHTML;
    const first = renderCatalog();
    const before = card();
    expect(screen.queryByRole('link', { name: /View story/ })).toBeNull();
    first.unmount();

    const item = (t: string) => ({ id: 'a', name: 'The name', h: '', t, f: '', two: false, b1: '', b2: '', m: null, p1: null });
    const story = (modelId: string, t: string) => ({ modelId, content: { photos: [], hero: null, items: [item(t)], sections: null, homesOn: true, homes: [] } });
    mocks.stories = { stories: [story('ADDA', 'Words'), story('BELLA', '')], series: [], seriesOf: {} };
    renderCatalog();
    expect(screen.getAllByRole('link', { name: /View story/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'View story, ADDA' })).toHaveAttribute('href', '/product-story/ADDA');
    expect(screen.getByRole('link', { name: 'Edit info, ADDA' })).toHaveAttribute('href', '/marketing/story/ADDA');

    // Written in Marketing View: the same card, with nothing to edit, and the specifications of one with no story.
    cleanup();
    mocks.stories = { ...(mocks.stories as object), fromMarketing: true, specs: { ADDA: [{ name: 'Frame', text: 'Steel' }], BELLA: [{ name: 'Foam', text: 'High density' }] } };
    renderCatalog();
    expect(screen.getByRole('link', { name: 'View story, ADDA' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit info/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Specifications, ADDA' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Specifications, BELLA' }));
    expect(screen.getByRole('dialog', { name: 'BELLA' })).toHaveTextContent('FoamHigh density');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Nothing is written of it, and there are customers' homes: those open, beside the specifications.
    cleanup();
    const homes = [{ id: 'h', no: 1, photo: { key: 'product-stories/1.jpg', kind: 'image' }, area: '', lay: '', say: '', ok: true, okBy: null, okAt: null }];
    mocks.stories = { ...(mocks.stories as object), stories: [{ modelId: 'BELLA', content: { photos: [], hero: null, items: [], sections: null, homesOn: true, homes } }] };
    renderCatalog();
    expect(screen.getByRole('link', { name: 'In real homes, BELLA' })).toHaveAttribute('href', '/product-story/BELLA');
    expect(screen.getByRole('button', { name: 'Specifications, BELLA' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /View story/ })).toBeNull();
    expect(card()).toBe(before);
  });

  it('badges a card with its series, or its brand when it is in none, and finds it by either', () => {
    mocks.catalog.data = [row('ADDA'), row('BELLA')];
    mocks.catalog.isLoading = false;
    const badge = (name: string) => within(screen.getByRole('link', { name: new RegExp(name) })).queryByText(/2990/);
    // Not in yet: no badge, rather than one that changes.
    mocks.storiesLoading = true;
    const first = renderCatalog();
    expect(badge('ADDA')).toBeNull();
    first.unmount();

    mocks.storiesLoading = false;
    mocks.stories = { stories: [], series: [{ series: 3, name: "2990's Atelier" }], seriesOf: { ADDA: 3, BELLA: 0 } };
    renderCatalog();
    expect(badge('ADDA')).toHaveTextContent("2990's Atelier");
    expect(badge('ADDA')).toHaveStyle({ background: '#1B0A0D' });
    expect(badge('BELLA')).toHaveTextContent(/^2990$/);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'atelier' } });
    expect(screen.queryByText('BELLA')).toBeNull();
    expect(screen.getByText('ADDA')).toBeInTheDocument();
  });

  it('waits for the categories too: without them no card is in one', () => {
    mocks.catalog.data = [row('ADDA')];
    mocks.catalog.isLoading = false;
    mocks.categoriesLoading = true;
    renderCatalog();
    expect(screen.getByText('Loading catalog…')).toBeInTheDocument();
    expect(screen.queryByText('No pieces match.')).toBeNull();
  });

  it('does not add an accessory at the price of the last visit: its page asks for today’s', () => {
    mocks.catalog.data = [row('Cushion', 'ACCESSORY')];
    mocks.catalog.isLoading = false;
    mocks.catalog.dataUpdatedAt = 0;
    const Where = () => <output>{useLocation().pathname}</output>;
    render(<MemoryRouter initialEntries={['/catalog']}><Catalog /><Where /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Cushion.*Add/ }));
    expect(mocks.addConfigured).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('/configure/Cushion');
  });

  it('preserves SKU search, category filtering and direct-add accessories', () => {
    mocks.catalog.data = [row('ADDA'), row('Cushion', 'ACCESSORY')];
    mocks.catalog.isLoading = false;
    renderCatalog();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SKU-ADDA' } });
    expect(screen.getByRole('link', { name: /ADDA/ })).toHaveAttribute('href', '/configure/ADDA');
    expect(screen.queryByText('Cushion')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Accessories\s*1/ }));
    expect(screen.queryByText('ADDA')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cushion.*Add/ }));
    expect(mocks.addConfigured).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'flat', productId: 'Cushion', total: 100,
    }), { qty: 1 });
  });
});
