// Screens 24 to 26 with the queries in place of the server: what is sent, and what someone who may only look gets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { MfgProductRow } from '../../../lib/products/mfg-products-queries';
import { SkuMaster } from './SkuMaster';

const authedFetch = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/apiClient', () => ({ authedFetch, authedFetchRaw: vi.fn(), API_URL: 'x', IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({ useAllAddons: () => ({ data: [] }), resolvePhotoUrl: (url: string) => url }));

const sku = (id: string, code: string, category: string, more: Partial<MfgProductRow>) => ({
  id, code, name: code, category, base_model: null, model_id: null, size_code: null, size_label: null, sell_price_sen: null, pwp_price_sen: null,
  pos_active: true, branding: null, seat_height_prices: null, ...more,
});
const cost = (height: string, sellingPriceSen: number, priceSen: number) => ({ height, tier: 'PRICE_2', priceSen, sellingPriceSen });
let rows: ReturnType<typeof sku>[];
const patches = () => authedFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([path, init]) => [path, JSON.parse(init.body as string)]);

beforeEach(() => {
  rows = [
    sku('a', 'BOOQIT-1A(LHF)', 'SOFA', { base_model: 'BOOQIT', model_id: 'm', seat_height_prices: [cost('24', 149_000, 50_000), cost('28', 159_000, 60_000)] as never }),
    sku('b', 'BOOQIT-1A(RHF)', 'SOFA', { base_model: 'BOOQIT', model_id: 'm', seat_height_prices: [cost('24', 149_000, 51_000), cost('28', 159_000, 61_000)] as never }),
    sku('c', 'PILLOW', 'ACCESSORY', { sell_price_sen: 9_900, base_price_sen: 4_000 } as never),
  ];
  authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string);
      rows = rows.map((r) => (path.endsWith(`/${r.id}`) ? { ...r, ...('seatHeightPrices' in body ? { seat_height_prices: body.seatHeightPrices } : {}), ...('sellPriceSen' in body ? { sell_price_sen: body.sellPriceSen } : {}) } : r));
      return { ok: true, changed: 1 };
    }
    if (path.startsWith('/mfg-products')) return { products: rows };
    if (path.startsWith('/product-models')) return { models: [{ id: 'm', model_code: 'BOOQIT', name: 'Booqit', category: 'SOFA', active: true, photo_url: null, allowed_options: { sizes: ['24', '28'], compartments: ['1A(LHF)', '1A(RHF)'] } }] };
    return { combos: [], data: null };
  });
});
afterEach(cleanup);

const open = (address: string, readonly = false) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><SkuMaster readonly={readonly} /></MemoryRouter>
  </QueryClientProvider>,
);

describe('SKU Master on a phone', () => {
  it('sends a sofa’s whole price list for each hand, its costs untouched, and puts it back with Undo', async () => {
    open('/products/sku?m=m');
    fireEvent.click(await screen.findByRole('button', { name: /^1A LHF \+ RHF, RM 1,490/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add RM 100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 prices' }));
    await screen.findByText('Saved. Booqit 1A sells at RM 1,590');
    expect(patches()).toEqual([
      ['/mfg-products/a', { seatHeightPrices: [cost('24', 159_000, 50_000), cost('28', 159_000, 60_000)] }],
      ['/mfg-products/b', { seatHeightPrices: [cost('24', 159_000, 51_000), cost('28', 159_000, 61_000)] }],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Put back as it was');
    expect(rows.slice(0, 2).map((r) => r.seat_height_prices)).toEqual([
      [cost('24', 149_000, 50_000), cost('28', 159_000, 60_000)], [cost('24', 149_000, 51_000), cost('28', 159_000, 61_000)],
    ]);
  });

  it('changes every price with one request for each SKU', async () => {
    open('/products/sku?m=m');
    fireEvent.click(await screen.findByRole('button', { name: 'Change all' }));
    const all = screen.getByRole('dialog', { name: 'Change all prices' });
    fireEvent.click(within(all).getByRole('button', { name: 'More' }));
    fireEvent.click(within(all).getByRole('button', { name: 'Change 4 prices' }));
    await screen.findByText('Saved. 4 Booqit prices changed');
    expect(patches()).toEqual([
      ['/mfg-products/a', { seatHeightPrices: [cost('24', 159_000, 50_000), cost('28', 169_000, 60_000)] }],
      ['/mfg-products/b', { seatHeightPrices: [cost('24', 159_000, 51_000), cost('28', 169_000, 61_000)] }],
    ]);
  });

  it('starts from the prices as they are by then, so a price someone else changed stays', async () => {
    open('/products/sku?m=m');
    fireEvent.click(await screen.findByRole('button', { name: /^1A LHF \+ RHF, RM 1,490/ }));
    rows = rows.map((r) => (r.id === 'a' ? { ...r, seat_height_prices: [cost('24', 149_000, 50_000), cost('28', 199_000, 60_000)] as never } : r));
    fireEvent.click(screen.getByRole('button', { name: 'Add RM 100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 prices' }));
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[0]).toEqual(['/mfg-products/a', { seatHeightPrices: [cost('24', 159_000, 50_000), cost('28', 199_000, 60_000)] }]);
  });

  it('sends only the selling price of a product that is not a sofa', async () => {
    open('/products/sku');
    fireEvent.click(await screen.findByRole('button', { name: /PILLOW/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Price' }), { target: { value: '129.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save RM 129.50' }));
    await screen.findByText('Saved. PILLOW sells at RM 129.50');
    expect(patches()).toEqual([['/mfg-products/c', { sellPriceSen: 12_950 }]]);
  });

  it('keeps the window open with the server’s words when nothing was saved', async () => {
    open('/products/sku');
    fireEvent.click(await screen.findByRole('button', { name: /PILLOW/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add RM 100' }));
    const answer = authedFetch.getMockImplementation()!;
    authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new Error('403 Forbidden: {"error":"forbidden","message":"You cannot change prices."}');
      return answer(path, init);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save RM 199' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You cannot change prices.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('is only to look at for someone who may not change prices', async () => {
    open('/products/sku', true);
    expect(await screen.findByText('PILLOW')).toBeInTheDocument();
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /PILLOW/ })).not.toBeInTheDocument();
    cleanup();
    open('/products/sku?m=m', true);
    expect(await screen.findByText('RM 1,490')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change/ })).not.toBeInTheDocument();
  });
});
