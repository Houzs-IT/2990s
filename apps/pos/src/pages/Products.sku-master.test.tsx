import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/* Owner 2026-12-27: SKU Master and Modular were slow. The list is one download now, and a chip or
   a search is cut from it on the device; it opens with what the last visit was told. */
const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../lib/apiClient', () => ({
  authedFetch: api.fetch, authedFetchRaw: vi.fn(),
  API_URL: 'https://example.test/api/scm', IS_HOUZS: true, HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://example.test/api', posApiBase: () => 'https://example.test/api/pos',
}));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { role: 'sales' } }) }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: true, isLoading: false }) }));
const LAST_VISIT = Date.parse('2026-12-26T18:00:00+08:00');
vi.mock('../lib/last-answer', async (original) => ({ ...await original<typeof import('../lib/last-answer')>(), isLastAnswer: (at: number) => at === LAST_VISIT }));

import { SkuMasterTab } from './Products';

const sku = (id: string, category: string, patch: Record<string, unknown> = {}) => ({
  id, code: id.toUpperCase(), name: `The ${id}`, category, description: null, base_model: id, model_name: id,
  size_code: null, size_label: null, base_price_sen: null, sell_price_sen: 100_000, pwp_price_sen: null, unit_m3_milli: 0, status: 'ACTIVE', pos_active: true,
  model_id: null, branding: null, seat_height_prices: null, ...patch,
});
const annsa = sku('annsa', 'SOFA', { seat_height_prices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 199_000, priceSen: 80_000 }] });
const PRODUCTS = [annsa, sku('cody', 'BEDFRAME', { barcode: '955123' }), sku('akka', 'MATTRESS', { description: 'Firm support' })];

const asked = () => api.fetch.mock.calls.flatMap(([path, init]) => (init?.method ? [] : [path as string])).filter((p) => p.startsWith('/mfg-products'));
const patches = () => api.fetch.mock.calls.flatMap(([path, init]) => (init?.method === 'PATCH' ? [[path, JSON.parse(init.body)]] : []));
const names = () => screen.getAllByText(/^The /).map((e) => e.textContent);
let products: () => Promise<unknown>;
let patch: () => Promise<unknown>;
let seats: string[];

beforeEach(() => {
  products = async () => ({ products: PRODUCTS });
  patch = async () => ({ ok: true, changed: 1 });
  seats = ['24'];
  api.fetch.mockReset().mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'PATCH') return patch();
    if (path.startsWith('/mfg-products')) return products();
    if (path.startsWith('/product-models')) return { models: [] };
    if (path.startsWith('/maintenance-config')) return { data: { sofaSizes: seats } };
    throw new Error(`unexpected read ${path}`);
  });
});
afterEach(cleanup);

const open = (lastVisit?: unknown[]) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (lastVisit) qc.setQueryData(['mfg-products', 'all'], lastVisit, { updatedAt: LAST_VISIT });
  render(<QueryClientProvider client={qc}><SkuMasterTab mode="full" /></QueryClientProvider>);
};
const chip = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('SKU Master’s list', () => {
  it('is asked for once, whatever is pressed or typed', async () => {
    open();
    await screen.findByText('The annsa');
    expect(names()).toHaveLength(3);
    chip('Bedframe');
    expect(names()).toEqual(['The cody']);
    chip('All');
    for (const [typed, found] of [['955', 'cody'], ['FIRM', 'akka'], ['ann', 'annsa']] as const) {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: typed } });
      expect(names()).toEqual([`The ${found}`]);
    }
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } });
    expect(screen.getByText('No products yet.')).toBeInTheDocument();
    expect(asked()).toEqual(['/mfg-products']);
  });

  it('opens on what the last visit was told, and lets prices be changed only on today’s', async () => {
    let give: (body: unknown) => void = () => {};
    products = () => new Promise((r) => { give = r; });
    open([{ ...annsa, seat_height_prices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 150_000, priceSen: 80_000 }] }]);
    chip('Sofa');
    const row = () => screen.getByText('The annsa').closest('tr')!;
    expect(row()).toHaveTextContent('RM 1,500.00');
    chip('Edit Prices');
    expect(within(row()).queryByRole('spinbutton')).toBeNull();
    await act(async () => give({ products: PRODUCTS }));
    // Pressed once, it opens by itself, with the price someone changed since.
    const cell = await within(row()).findByRole('spinbutton');
    expect(cell).toHaveValue(1990);
  });

  it('shows a saved price in the list at once, before Houzs answers the list again', async () => {
    open();
    await screen.findByText('The cody');
    chip('Edit Prices');
    products = () => new Promise(() => {});
    const cell = () => within(screen.getByText('The cody').closest('tr')!).getAllByRole('spinbutton')[0]!;
    fireEvent.change(cell(), { target: { value: '2490' } });
    fireEvent.blur(cell());
    await waitFor(() => expect(patches()).toEqual([['/mfg-products/cody', { sellPriceSen: 249_000 }]]));
    // Out of the list and back in: the row starts afresh, from the list.
    await waitFor(() => { chip('Mattress'); chip('Bedframe'); expect(cell()).toHaveValue(2490); });
  });
});

/* Until 2026-12-27 a product without a price showed its cost there, looking like a price, and a tap
   in and out of the cell saved it as one. */
describe('a price in SKU Master', () => {
  const row = (name: string) => screen.getByText(`The ${name}`).closest('tr')!;
  const cells = (name: string) => within(row(name)).getAllByRole('spinbutton');
  const type = (cell: HTMLElement, value: string) => { fireEvent.focus(cell); fireEvent.change(cell, { target: { value } }); fireEvent.blur(cell); };
  const show = async (name: string, list: string, all: unknown[]) => {
    products = async () => ({ products: all });
    open();
    await screen.findByText(`The ${name}`);
    chip(list);
  };

  it.each([['MATTRESS', 'Mattress'], ['ACCESSORY', 'Accessory']])('is blank for a %s that has none, whatever it costs', async (category, list) => {
    await show('carres', list, [sku('carres', category, { sell_price_sen: null, base_price_sen: 140_000 })]);
    expect(row('carres')).not.toHaveTextContent('1,400');
    chip('Edit Prices');
    for (const cell of cells('carres')) {
      expect(cell).toHaveValue(null);
      fireEvent.focus(cell);
      fireEvent.blur(cell);
    }
    expect(patches()).toEqual([]);
    type(cells('carres')[0]!, '2990');
    await waitFor(() => expect(patches()).toEqual([['/mfg-products/carres', { sellPriceSen: 299_000 }]]));
  });

  it('is saved only when it was changed', async () => {
    await show('annsa', 'Sofa', [annsa]);
    chip('Edit Prices');
    fireEvent.focus(cells('annsa')[0]!);
    fireEvent.blur(cells('annsa')[0]!);
    type(cells('annsa')[0]!, '1990');
    expect(patches()).toEqual([]);
    type(cells('annsa')[0]!, '');
    await waitFor(() => expect(patches()).toEqual([
      ['/mfg-products/annsa', { seatHeightPrices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: null, priceSen: 80_000 }] }],
    ]));
  });

  it('of one seat size is saved together with the one typed just before it', async () => {
    seats = ['24', '30'];
    patch = () => new Promise(() => {});
    await show('annsa', 'Sofa', [annsa]);
    chip('Edit Prices');
    type(cells('annsa')[0]!, '2190');
    type(cells('annsa')[1]!, '2590');
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]![1].seatHeightPrices.map((p: { height: string; sellingPriceSen: number }) => [p.height, p.sellingPriceSen])).toEqual([['24', 219_000], ['30', 259_000]]);
    expect(cells('annsa').map((c) => (c as HTMLInputElement).value)).toEqual(['2190.00', '2590.00']);
  });

  it('of a bedframe is its own at each level, and with none there it is not sold', async () => {
    patch = () => new Promise(() => {});
    await show('cody', 'Bedframe', [sku('cody', 'BEDFRAME', { pwp_price_sen: 80_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 299_000 } } })]);
    const shown = () => cells('cody').map((c) => (c as HTMLInputElement).value);
    expect(row('cody')).toHaveTextContent('RM 1,000.00');
    chip('P4 (HTL)');
    expect(row('cody')).toHaveTextContent('No price, not sold');
    chip('Edit Prices');
    type(cells('cody')[0]!, '2490');
    type(cells('cody')[1]!, '1490');
    await waitFor(() => expect(patches()).toEqual([
      ['/mfg-products/cody', { posTierPrices: { PRICE_HTL: { sellingPriceSen: 249_000 } } }],
      ['/mfg-products/cody', { posTierPrices: { PRICE_HTL: { pwpPriceSen: 149_000 } } }],
    ]));
    // Both stand while they are on their way, and neither shows at another level.
    expect(shown()).toEqual(['2490.00', '1490.00']);
    chip('P5 (FL)');
    expect(shown()).toEqual(['2990.00', '']);
    chip('P2');
    expect(shown()).toEqual(['1000.00', '800.00']);
  });

  it('that Houzs refuses is not left standing in its cell', async () => {
    patch = async () => { throw new Error('403 forbidden'); };
    await show('cody', 'Bedframe', PRODUCTS);
    chip('Edit Prices');
    type(cells('cody')[0]!, '2490');
    await waitFor(() => expect(patches()).toHaveLength(1));
    await waitFor(() => expect(cells('cody')[0]).toHaveValue(1000));
  });
});
