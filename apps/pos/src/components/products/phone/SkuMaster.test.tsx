// Screens 24 to 26 with the queries in place of the server: what is sent, and what someone who may only look gets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { MfgProductRow } from '../../../lib/products/mfg-products-queries';
import { skuAfter } from '../../../lib/products/sku-prices';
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
let combos: object[];
const sent = () => authedFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([path, init]) => [path, JSON.parse(init.body as string)]);
/** What is sent to change, without what it was changed from (`was`, which has its own tests). */
const patches = () => sent().map(([path, body]) => [path, { ...body, was: undefined }]);
/** Houzs's answer to an SKU whose price someone else changed, as long as `was` is not the price there now. */
const refuseUnlessSeen = (id: string, now: number, clash: object, seen: (was: Record<string, unknown>) => number | null | undefined) => {
  const answer = authedFetch.getMockImplementation()!;
  authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH' && path.endsWith(`/${id}`) && seen(JSON.parse(init.body as string).was) !== now) {
      throw new Error(`409 : ${JSON.stringify({ error: 'price_changed', reason: `The price is now RM ${now / 100}. Nothing was saved for this product.`, clashes: [{ ...clash, current: now }] })}`);
    }
    return answer(path, init);
  });
};

beforeEach(() => {
  combos = [];
  rows = [
    sku('a', 'BOOQIT-1A(LHF)', 'SOFA', { base_model: 'BOOQIT', model_id: 'm', seat_height_prices: [cost('24', 149_000, 50_000), cost('28', 159_000, 60_000)] as never }),
    sku('b', 'BOOQIT-1A(RHF)', 'SOFA', { base_model: 'BOOQIT', model_id: 'm', seat_height_prices: [cost('24', 149_000, 51_000), cost('28', 159_000, 61_000)] as never }),
    sku('c', 'PILLOW', 'ACCESSORY', { sell_price_sen: 9_900, base_price_sen: 4_000 } as never),
    sku('k', 'HILTON-(K)', 'BEDFRAME', { base_model: 'HILTON', model_id: 'h', size_code: 'K', sell_price_sen: 169_000, pwp_price_sen: 149_000, pos_tier_prices: { PRICE_4: { sellingPriceSen: 299_000 } } }),
  ];
  authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string);
      rows = rows.map((r) => (path.endsWith(`/${r.id}`) ? skuAfter(r as never, body) as never : r));
      return { ok: true, changed: 1 };
    }
    if (path.startsWith('/mfg-products')) return { products: rows };
    if (path.startsWith('/product-models')) return { models: [{ id: 'm', model_code: 'BOOQIT', name: 'Booqit', category: 'SOFA', active: true, photo_url: null, allowed_options: { sizes: ['24', '28'], compartments: ['1A(LHF)', '1A(RHF)'] } }, { id: 'h', model_code: 'HILTON', name: 'Hilton', category: 'BEDFRAME', active: true, photo_url: null, allowed_options: { sizes: ['K'] } }] };
    if (path.startsWith('/maintenance-config')) return { data: { sofaSizes: ['24', '28'] } };
    if (path.startsWith('/pos-pools/sofa-combos')) return { rules: combos };
    return { rules: [], data: null };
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

  it('says a module with no price at a level is not sold there, or only in a set', async () => {
    combos = [{ id: 's', baseModel: 'BOOQIT', modules: [['1A(LHF)'], ['1A(RHF)']], tier: 'PRICE_2', customerId: null, sellingPricesByHeight: {}, tierPrices: { PRICE_HTL: { sellingPricesByHeight: { 24: 399_000 }, pwpPricesByHeight: {} } }, label: null, effectiveFrom: '2020-01-01', deletedAt: null }];
    open('/products/sku?m=m');
    fireEvent.click(await screen.findByRole('tab', { name: 'Price 5 (FL)' }));
    fireEvent.click(screen.getByRole('button', { name: '1A LHF + RHF, No price, not sold. Change price' }));
    expect(screen.getByText('No price: not sold in these fabrics')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Price 4 (HTL)' }));
    expect(await screen.findByRole('button', { name: '1A LHF + RHF, Only sold in a set. Change price' })).toBeInTheDocument();
  });

  it('has a bedframe’s two prices at each level, and saves only the one on the screen', async () => {
    open('/products/sku');
    // One size only, and still a page of its own: one window has no room for six levels.
    fireEvent.click(await screen.findByRole('button', { name: /^Hilton/ }));
    cleanup();
    open('/products/sku?m=h');
    expect(await screen.findByRole('button', { name: /price, RM 1,690\. Change/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Price 5 (FL)' }));
    expect(screen.getByRole('button', { name: /price, RM 2,990\. Change/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Price 6 (FTL)' }));
    expect(screen.getByText('No price, not sold')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^(?!.*PWP).*price, none yet\. Change/ }));
    expect(screen.getByText('No price: not sold in these fabrics')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Price' }), { target: { value: '3490' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save RM 3,490' }));
    await screen.findByText(/^Saved\. Hilton/);
    expect(patches()).toEqual([['/mfg-products/k', { posTierPrices: { PRICE_FTL: { sellingPriceSen: 349_000 } } }]]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Put back as it was');
    expect(patches()[1]).toEqual(['/mfg-products/k', { posTierPrices: { PRICE_FTL: { sellingPriceSen: null } } }]);
  });

  it('imports a price list: every change is shown before it is saved, and can be put back', async () => {
    open('/products/sku');
    await screen.findByText('PILLOW');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import prices (CSV)' }));
    const choose = (text: string) => fireEvent.change(screen.getByLabelText('Price list'), { target: { files: [Object.assign(new File([text], 'prices.csv'), { text: async () => text })] } });
    choose('Code,P4\nPILLOW,1');
    expect(await screen.findByRole('alert')).toHaveTextContent('The column “P4” is not in today’s price list');
    choose('Code,Seat size,Price,P2,P6 (FTL)\nPILLOW,,129,,\nHILTON-(K),,,0,3490\nBOOQIT-1A(LHF),24,,1490,\nGONE,,5,,');
    expect(await screen.findByText('3 prices on 2 SKUs will change.')).toBeInTheDocument();
    expect(screen.getByText('Line 5: there is no SKU GONE.')).toBeInTheDocument();
    expect(screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['PILLOW', 'RM 99', 'RM 129'], ['HILTON-(K) · P2', 'RM 1,690', 'No price, not sold'], ['HILTON-(K) · P6 (FTL)', '–', 'RM 3,490'],
    ]);
    expect(patches()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 prices' }));
    expect(await screen.findByText('Saved: 3 prices on 2 SKUs.')).toBeInTheDocument();
    expect(patches()).toEqual([['/mfg-products/c', { sellPriceSen: 12_900 }], ['/mfg-products/k', { sellPriceSen: null, posTierPrices: { PRICE_FTL: { sellingPriceSen: 349_000 } } }]]);
    fireEvent.click(screen.getByRole('button', { name: 'Put the old prices back' }));
    expect(await screen.findByText('Put back as they were.')).toBeInTheDocument();
    expect(rows.find((r) => r.id === 'k')).toMatchObject({ sell_price_sen: 169_000, pos_tier_prices: { PRICE_FTL: { sellingPriceSen: null } } });
  });

  it('says how far an import got when a price is refused', async () => {
    open('/products/sku');
    await screen.findByText('PILLOW');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import prices (CSV)' }));
    const text = 'Code,Price,P2\nPILLOW,129,\nHILTON-(K),,1790';
    fireEvent.change(screen.getByLabelText('Price list'), { target: { files: [Object.assign(new File([text], 'prices.csv'), { text: async () => text })] } });
    const answer = authedFetch.getMockImplementation()!;
    authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH' && path.endsWith('/k')) throw new Error('403 Forbidden: {"error":"forbidden","message":"You cannot change prices."}');
      return answer(path, init);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save 2 prices' }));
    expect(await screen.findByText('1 SKU of 2 saved. It stopped at HILTON-(K): You cannot change prices. Choose the same file again to go on: what is saved already is skipped.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Put the old prices back' })).toBeInTheDocument();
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

  it('tells the price someone else saved meanwhile, keeps what was typed, and saves it over that one only when asked again', async () => {
    open('/products/sku');
    fireEvent.click(await screen.findByRole('button', { name: /PILLOW/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Price' }), { target: { value: '129' } });
    rows = rows.map((r) => (r.id === 'c' ? { ...r, sell_price_sen: 11_900 } : r));
    refuseUnlessSeen('c', 11_900, { field: 'sellPriceSen' }, (was) => was.sellPriceSen as number);
    fireEvent.click(screen.getByRole('button', { name: 'Save RM 129' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The price is now RM 119. Nothing was saved for this product. Save again to use your price instead, or close this to keep that one.');
    expect(sent()).toEqual([['/mfg-products/c', { sellPriceSen: 12_900, was: { sellPriceSen: 9_900 } }]]);
    expect(screen.getByRole('textbox', { name: 'Price' })).toHaveValue('129');
    expect(screen.getByText(/^Was RM 119/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save RM 129' }));
    await screen.findByText('Saved. PILLOW sells at RM 129');
    expect(sent()[1]).toEqual(['/mfg-products/c', { sellPriceSen: 12_900, was: { sellPriceSen: 11_900 } }]);
  });

  it('can save the rest as well when one hand’s price was changed meanwhile, and put all of them back', async () => {
    open('/products/sku?m=m');
    fireEvent.click(await screen.findByRole('button', { name: /^1A LHF \+ RHF, RM 1,490/ }));
    rows = rows.map((r) => (r.id === 'b' ? { ...r, seat_height_prices: [cost('24', 179_000, 51_000), cost('28', 159_000, 61_000)] as never } : r));
    refuseUnlessSeen('b', 179_000, { field: 'seatHeightPrices', height: '24', tier: 'PRICE_2', part: 'sellingPriceSen' }, (was) => (was.seatHeightPrices as ReturnType<typeof cost>[])[0]!.sellingPriceSen);
    fireEvent.click(screen.getByRole('button', { name: 'Add RM 100' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 prices' }));
    const partly = await screen.findByRole('dialog', { name: 'Not every price was saved' });
    expect(partly).toHaveTextContent('Saved1A LHFNot saved1A RHF');
    expect(partly).toHaveTextContent('The price is now RM 1790.');
    expect(partly).toHaveTextContent('1A RHF, if you save the rest tooPrice 2 · seat 24″: RM 1,590');
    fireEvent.click(within(partly).getByRole('button', { name: 'Save the rest too' }));
    await screen.findByText('Saved. Booqit 1A sells at RM 1,590');
    expect(rows.slice(0, 2).map((r) => (r.seat_height_prices as never as ReturnType<typeof cost>[])[0]!.sellingPriceSen)).toEqual([159_000, 159_000]);
  });

  it('asks for the file again when a price in it was changed meanwhile, and then shows that one', async () => {
    open('/products/sku');
    await screen.findByText('PILLOW');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import prices (CSV)' }));
    const choose = () => fireEvent.change(screen.getByLabelText('Price list'), { target: { files: [Object.assign(new File(['x'], 'prices.csv'), { text: async () => 'Code,Price\nPILLOW,129' })] } });
    choose();
    await screen.findByText('1 price on 1 SKU will change.');
    rows = rows.map((r) => (r.id === 'c' ? { ...r, sell_price_sen: 11_900 } : r));
    refuseUnlessSeen('c', 11_900, { field: 'sellPriceSen' }, (was) => was.sellPriceSen as number);
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 price' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was saved. PILLOW: The price is now RM 119. Nothing was saved for this product. Choose the same file again to see its changes against the prices there now.');
    choose();
    expect(await screen.findByRole('cell', { name: 'RM 119' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 price' }));
    expect(await screen.findByText('Saved: 1 price on 1 SKU.')).toBeInTheDocument();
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
