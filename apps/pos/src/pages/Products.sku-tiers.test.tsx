import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/* Owner 2026-12-25: a sofa has a selling price of its own for each Price 1-4,
   entered in SKU Master under the tier toggle Houzs ERP has. */
const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../lib/apiClient', () => ({
  authedFetch: api.fetch, authedFetchRaw: vi.fn(),
  API_URL: 'https://example.test/api/scm', IS_HOUZS: true, HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://example.test/api', posApiBase: () => 'https://example.test/api/pos',
}));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { role: 'sales' } }) }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: true, isLoading: false }) }));

import { SkuMasterTab } from './Products';

const COST = { height: '24', tier: 'PRICE_4', priceSen: 111_100 };
const sku = (module: string, seat_height_prices: unknown[]) => ({
  id: `id-${module}`, code: `TANNAH-${module}`, name: `TANNAH ${module}`, category: 'SOFA', description: null, base_model: 'TANNAH', model_name: 'TANNAH',
  size_code: null, size_label: null, base_price_sen: null, sell_price_sen: null, pwp_price_sen: null, unit_m3_milli: 0, status: 'ACTIVE', pos_active: true,
  model_id: null, branding: null, seat_height_prices,
});
const PRODUCTS = [
  sku('2A(LHF)', [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 199_000 }, COST]),
  sku('1NA', [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 99_000 }, { height: '24', tier: 'PRICE_4', sellingPriceSen: 250_000 }]),
];
const patches = () => api.fetch.mock.calls.flatMap(([path, init]) => (init?.method === 'PATCH' ? [[path, JSON.parse(init.body)]] : []));
const row = (module: string) => screen.getByText(`TANNAH ${module}`).closest('tr')!;

beforeEach(() => {
  api.fetch.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/mfg-products')) return { products: PRODUCTS, ok: true };
    if (path.startsWith('/product-models')) return { models: [] };
    if (path.startsWith('/maintenance-config')) return { data: { sofaSizes: ['24'] } };
    throw new Error(`unexpected read ${path}`);
  });
});
afterEach(cleanup);

const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SkuMasterTab mode="full" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /^sofa$/i }));
  await screen.findByText('TANNAH 2A(LHF)');
};

describe('SKU Master sofa prices by fabric tier', () => {
  it('keeps the toggle on the Models’ row, and what the tier is for beside the count', async () => {
    const other = { ...sku('1NA', []), id: 'id-other', code: 'LOTTI-1NA', name: 'LOTTI 1NA', base_model: 'LOTTI', model_name: 'LOTTI' };
    const read = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string) => (path.startsWith('/mfg-products') ? { products: [...PRODUCTS, other] } : read(path)));
    await open();
    const toggle = screen.getByRole('group', { name: 'Price tier' });
    expect(toggle.parentElement).toContainElement(screen.getByRole('button', { name: 'All Models' }));
    const count = screen.getByText(/^3 products/).parentElement;
    expect(count).toHaveTextContent('Used for every fabric');
    fireEvent.click(screen.getByRole('button', { name: 'P3 (HL)' }));
    expect(count).toHaveTextContent('Used when the fabric is set to Price 3 (HL)');
  });

  it('shows the tier picked, with what a blank cell sells at instead', async () => {
    await open();
    const grey = { color: 'var(--fg-soft)' };
    // Opens on the ordinary fabrics' Price 2.
    expect(row('2A(LHF)')).toHaveTextContent('RM 1,990.00');
    expect(screen.getByRole('button', { name: 'P2' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'P4 (FL)' }));
    expect(row('1NA')).toHaveTextContent('RM 2,500.00');
    expect(within(row('2A(LHF)')).getByText('RM 1,990.00')).toHaveStyle(grey);
    expect(within(row('1NA')).getByText('RM 2,500.00')).not.toHaveStyle(grey);
    fireEvent.click(screen.getByRole('button', { name: 'P1' }));
    expect(within(row('1NA')).getByText('RM 990.00')).toHaveStyle(grey);
  });

  it('saves into the tier picked only, keeping its cost and the other tiers’ prices', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Prices' }));
    const cell = () => within(row('2A(LHF)')).getByRole('spinbutton');
    fireEvent.change(cell(), { target: { value: '2100' } });
    // Typed at Price 2 and left there: it must not follow the toggle to Price 4.
    fireEvent.click(screen.getByRole('button', { name: 'P4 (FL)' }));
    expect(cell()).toHaveValue(null);
    expect(cell()).toHaveAttribute('placeholder', '1990.00');
    fireEvent.blur(cell());
    expect(patches()).toEqual([]);
    fireEvent.change(cell(), { target: { value: '4990.50' } });
    fireEvent.blur(cell());
    await waitFor(() => expect(patches()).toEqual([['/mfg-products/id-2A(LHF)', {
      seatHeightPrices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 199_000 }, { ...COST, sellingPriceSen: 499_050 }],
    }]]));
  });
});
