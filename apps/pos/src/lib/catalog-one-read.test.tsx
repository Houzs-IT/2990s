// One whole-catalog download per screen, however many hooks ask for it.
// GET /pos-pools/mfg-catalog with no params is the POS's biggest Houzs read
// (460 calls = 209 MB in 10h, Cloudflare logs 16 Dec 2026), so a screen that
// mounts two hooks over the same list must not download it twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const { api, rawApi } = vi.hoisted(() => ({ api: vi.fn(), rawApi: vi.fn() }));
vi.mock('./apiClient', () => ({
  authedFetch: api,
  authedFetchRaw: rawApi,
  API_URL: 'https://example.test/api/scm',
  IS_HOUZS: true,
  HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://example.test/api',
  posApiBase: () => 'https://example.test/api/pos',
}));

import { useMfgCatalog, type MfgCatalogApiRow } from './queries';
import { useSofaModulePrices } from './sofa-module-prices';

const sofaSku = (patch: Partial<MfgCatalogApiRow> = {}): MfgCatalogApiRow => ({
  id: 'mfg-1na', code: 'UBORR-1NA', name: 'Uborr 1NA', category: 'SOFA',
  description: null, branding: null, size_label: null, size_code: null,
  sell_price_sen: null, pwp_price_sen: null,
  seat_height_prices: [{ height: '24', tier: 'PRICE_2', sellingPriceSen: 99000 }],
  included_addons: null, base_model: 'Uborr', model_id: 'model-uborr',
  retail_product_id: null, status: 'ACTIVE', pos_active: true,
  product_models: {
    id: 'model-uborr', name: 'Uborr', model_code: 'UBORR', photo_url: null,
    active: true, allowed_options: null,
  },
  ...patch,
});

const clients: QueryClient[] = [];
function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}

const wholeCatalogCalls = () =>
  api.mock.calls.filter(([path]) => path === '/pos-pools/mfg-catalog').length;

beforeEach(() => { api.mockReset(); rawApi.mockReset(); });
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((qc) => qc.clear());
});

describe('whole-catalog reads share one download', () => {
  it('serves the catalog list and the voucher cap from a single request', async () => {
    const { wrapper } = setup();
    api.mockResolvedValue({ products: [sofaSku()] });

    // What the Handover screen mounts: the cart's catalog index (useMfgCatalog,
    // via useMfgCatalogIndex) and the sofa module price map for the voucher cap.
    const catalog = renderHook(() => useMfgCatalog(), { wrapper });
    const prices = renderHook(() => useSofaModulePrices(), { wrapper });

    await waitFor(() => expect(catalog.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(prices.result.current.pricesFor('mfg-1na', '24')).not.toBeNull());
    expect(wholeCatalogCalls()).toBe(1);
  });

  it('keeps the module price map the voucher cap reads', async () => {
    const { wrapper } = setup();
    api.mockResolvedValue({ products: [sofaSku()] });

    const prices = renderHook(() => useSofaModulePrices(), { wrapper });
    await waitFor(() => expect(prices.result.current.pricesFor('mfg-1na', '24')).not.toBeNull());

    // 1NA at RM 990 — the same figure the shared builder derived from its own
    // fetch before the two reads were merged.
    expect(prices.result.current.pricesFor('mfg-1na', '24')).toEqual({ '1NA': 99000 });
    // An id the catalog does not carry stays null ("we don't know"), never 0.
    expect(prices.result.current.pricesFor('mfg-unknown', '24')).toBeNull();
  });

  it('still answers the voucher cap for a Model whose sofas carry no price', async () => {
    const { wrapper } = setup();
    api.mockResolvedValue({ products: [sofaSku({ seat_height_prices: null })] });

    const prices = renderHook(() => useSofaModulePrices(), { wrapper });
    await waitFor(() => expect(prices.result.current.pricesFor('mfg-1na', '24')).not.toBeNull());
    // Empty, not null: the Model is known and none of its modules is priced.
    expect(prices.result.current.pricesFor('mfg-1na', '24')).toEqual({});
  });
});
