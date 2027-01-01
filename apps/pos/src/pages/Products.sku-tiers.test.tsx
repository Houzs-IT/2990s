import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/* Owner 2026-12-25 and 12-27: a sofa and a bedframe have a selling price of their
   own for each of Price 1-6, entered in SKU Master under one toggle, and a blank
   one is not sold. */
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
const KING = {
  ...sku('K', []), id: 'id-king', code: 'HILTON-(K)', name: 'HILTON KING', category: 'BEDFRAME', base_model: 'HILTON', model_name: 'Hilton', size_code: 'K', size_label: '6FT', seat_height_prices: null,
  base_price_sen: 80_000, sell_price_sen: 169_000, pwp_price_sen: 149_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 299_000 } },
};
const MODEL = { id: 'm', model_code: 'TANNAH', name: 'TANNAH', category: 'SOFA', active: true, photo_url: null, allowed_options: { sizes: ['24'], compartments: ['2A(LHF)', '2A(RHF)', '1NA'] } };
const SET = { id: 'c', baseModel: 'TANNAH', modules: [['1NA'], ['2A(LHF)', '2A(RHF)']], tier: 'PRICE_2', customerId: null, sellingPricesByHeight: {}, tierPrices: { PRICE_HTL: { sellingPricesByHeight: { 24: 480_000 }, pwpPricesByHeight: {} } }, label: 'Corner set', effectiveFrom: '2020-01-01', deletedAt: null };
/** What is sent to change, without what it was changed from (`was`, which has its own tests). */
const patches = () => api.fetch.mock.calls.flatMap(([path, init]) => (init?.method === 'PATCH' ? [[path, { ...JSON.parse(init.body), was: undefined }]] : []));
const row = (module: string) => screen.getByText(`TANNAH ${module}`).closest('tr')!;
/** The cell of a sofa's first seat size. */
const price = (name: string) => screen.getByText(name).closest('tr')!.cells[4]!;

beforeEach(() => {
  api.fetch.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/mfg-products')) { const rows = [...PRODUCTS, KING]; const asked = /category=(\w+)/.exec(path)?.[1]; return { products: rows.filter((p) => !asked || p.category === asked), ok: true }; }
    if (path.startsWith('/product-models')) return { models: [MODEL] };
    if (path.startsWith('/pos-pools/sofa-combos')) return { rules: [SET] };
    if (path.startsWith('/maintenance-config')) return { data: { sofaSizes: ['24', '28'] } };
    throw new Error(`unexpected read ${path}`);
  });
});
afterEach(cleanup);

const open = async (category = /^sofa$/i, name = 'TANNAH 2A(LHF)') => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SkuMasterTab mode="full" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: category }));
  await screen.findByText(name);
};

describe('SKU Master prices by fabric tier', () => {
  it('keeps the toggle on the Models’ row, and what the tier is for beside the count', async () => {
    const other = { ...sku('1NA', []), id: 'id-other', code: 'LOTTI-1NA', name: 'LOTTI 1NA', base_model: 'LOTTI', model_name: 'LOTTI' };
    const read = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string) => (path.startsWith('/mfg-products') ? { products: [...PRODUCTS, other] } : read(path)));
    await open();
    const toggle = screen.getByRole('group', { name: 'Price tier' });
    expect(toggle.parentElement).toContainElement(screen.getByRole('button', { name: 'All Models' }));
    const count = screen.getByText(/^3 products/).parentElement;
    expect(count).toHaveTextContent('Used when the fabric is set to Price 2 in Fabrics, and while a sofa has no fabric yet. No price here = not sold in those fabrics.');
    fireEvent.click(screen.getByRole('button', { name: 'P3 (HL)' }));
    expect(count).toHaveTextContent('Used when the fabric is set to Price 3 (HL)');
  });

  it('shows the prices of the tier picked, and says what a blank one means instead of another tier’s', async () => {
    await open();
    // Opens on the ordinary fabrics' Price 2.
    expect(screen.getByRole('button', { name: 'P2' })).toHaveAttribute('aria-pressed', 'true');
    expect(price('TANNAH 2A(LHF)')).toHaveTextContent('RM 1,990.00');
    // 28" is not on for this sofa: a price is not missing there.
    expect(row('2A(LHF)').cells[5]).toHaveTextContent('—');
    fireEvent.click(screen.getByRole('button', { name: 'P5 (FL)' }));
    expect(price('TANNAH 1NA')).toHaveTextContent('RM 2,500.00');
    expect(price('TANNAH 2A(LHF)')).toHaveTextContent('No price, not sold');
    fireEvent.click(screen.getByRole('button', { name: 'P4 (HTL)' }));
    expect(price('TANNAH 1NA')).toHaveTextContent('Only sold in a set');
    expect(within(price('TANNAH 1NA')).getByTitle('Priced as part of Corner set')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'P1' }));
    expect(price('TANNAH 1NA')).toHaveTextContent('No price, not sold');
  });

  it('saves into the tier picked only, keeping its cost and the other tiers’ prices', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Prices' }));
    const cell = () => within(price2()).getByRole('spinbutton');
    const price2 = () => row('2A(LHF)').cells[4]!;
    fireEvent.change(cell(), { target: { value: '2100' } });
    // Typed at Price 2 and left there: it must not follow the toggle to Price 5.
    fireEvent.click(screen.getByRole('button', { name: 'P5 (FL)' }));
    expect(cell()).toHaveValue(null);
    expect(cell()).not.toHaveAttribute('placeholder');
    fireEvent.blur(cell());
    expect(patches()).toEqual([]);
    fireEvent.change(cell(), { target: { value: '4990.50' } });
    fireEvent.blur(cell());
    await waitFor(() => expect(patches()).toEqual([['/mfg-products/id-2A(LHF)', {
      seatHeightPrices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 199_000 }, { ...COST, sellingPriceSen: 499_050 }],
    }]]));
  });

  it('has the same toggle for bedframes, whose usual price is Price 2', async () => {
    await open(/^bedframe$/i, 'HILTON KING');
    const cells = () => [...screen.getByText('HILTON KING').closest('tr')!.cells].slice(5, 7).map((c) => c.textContent);
    expect(cells()).toEqual(['RM 1,690.00', 'RM 1,490.00']);
    fireEvent.click(screen.getByRole('button', { name: 'P5 (FL)' }));
    expect(cells()).toEqual(['RM 2,990.00', '—']);
    fireEvent.click(screen.getByRole('button', { name: 'P6 (FTL)' }));
    expect(cells()).toEqual(['No price, not sold', '—']); // never its cost of RM 800

    fireEvent.click(screen.getByRole('button', { name: 'Edit Prices' }));
    const boxes = () => within(screen.getByText('HILTON KING').closest('tr')!).getAllByRole('spinbutton');
    fireEvent.change(boxes()[0]!, { target: { value: '3490' } });
    fireEvent.blur(boxes()[0]!);
    await waitFor(() => expect(patches()).toEqual([['/mfg-products/id-king', { posTierPrices: { PRICE_FTL: { sellingPriceSen: 349_000 } } }]]));
    fireEvent.click(screen.getByRole('button', { name: 'P2' }));
    expect(boxes()[0]).toHaveValue(1690);
    fireEvent.change(boxes()[1]!, { target: { value: '' } });
    fireEvent.blur(boxes()[1]!);
    await waitFor(() => expect(patches()[1]).toEqual(['/mfg-products/id-king', { pwpPriceSen: 0 }]));
  });

  it('keeps one price, and no toggle, for everything else', async () => {
    const read = api.fetch.getMockImplementation()!;
    api.fetch.mockImplementation(async (path: string) => (path.startsWith('/mfg-products') ? { products: [{ ...KING, id: 'id-matt', category: 'MATTRESS', name: 'AKKA KING', pos_tier_prices: {} }] } : read(path)));
    await open(/^mattress$/i, 'AKKA KING');
    expect(screen.queryByRole('group', { name: 'Price tier' })).not.toBeInTheDocument();
    expect(screen.getByText('AKKA KING').closest('tr')).toHaveTextContent('RM 1,690.00');
  });
});
