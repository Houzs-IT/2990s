// Screens 29 and 30 with the queries in place of the server, which keeps combos as Houzs does:
// a save adds a version, and the list holds the one that sells today.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { comboSlotsKey } from '@2990s/shared';
import type { SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { Combos } from './Combos';

const authedFetch = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/apiClient', () => ({ authedFetch, authedFetchRaw: vi.fn(), API_URL: 'x', IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({ resolvePhotoUrl: (url: string) => url }));

const PATH = '/pos-pools/sofa-combos';
const TODAY = '2026-12-27';
const sku = (module: string, sen: number | null) => ({
  id: module, code: `BOOQIT-${module}`, name: module, category: 'SOFA', base_model: 'BOOQIT', model_id: 'm', sell_price_sen: null, pos_active: true, status: 'ACTIVE',
  seat_height_prices: sen ? [{ height: '24', tier: 'PRICE_2', sellingPriceSen: sen, priceSen: 1 }, { height: '28', tier: 'PRICE_2', sellingPriceSen: sen, priceSen: 1 }] : null,
});
const model = (id: string, name: string, category: string, allowed_options: object) => ({ id, model_code: name.toUpperCase(), name, category, active: true, photo_url: null, allowed_options });
let versions: SofaComboRule[];
const combo = (id: string, over: Partial<SofaComboRule> = {}): SofaComboRule => ({
  id, baseModel: 'BOOQIT', modules: [['1A(LHF)'], ['1NA'], ['1A(RHF)']], accessories: [], tier: 'PRICE_2', customerId: null, pricesByHeight: { 24: 77_700 },
  sellingPricesByHeight: { 24: 349_000, 28: 379_000 }, pwpPricesByHeight: { 24: 299_000 },
  tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: {} } },
  label: 'Family set', notes: 'from the fair', effectiveFrom: '2026-12-01', createdAt: '2026-12-01T00:00:00Z', updatedAt: '', createdBy: null, deletedAt: null, ...over,
});
/** Every level by name, which is how a save goes: Houzs keeps the prices of one that is not named. */
const levels = (over: Record<string, unknown> = {}) => ({ ...Object.fromEntries(['PRICE_1', 'PRICE_3', 'PRICE_HTL', 'PRICE_4', 'PRICE_FTL'].map((t) => [t, { sellingPricesByHeight: {}, pwpPricesByHeight: {} }])), ...over });
const sent = (method: string) => authedFetch.mock.calls.filter(([, init]) => init?.method === method).map(([path, init]) => [path, init.body ? JSON.parse(init.body as string) : null]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T04:00:00Z`) });
  versions = [combo('one'), combo('gone', { baseModel: 'OLD SOFA', label: null, tierPrices: {} })];
  authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : null;
    const id = path.split('/').at(-1)!;
    if (init?.method === 'POST' || init?.method === 'PUT') {
      const from = versions.find((v) => v.id === id);
      const made = { ...combo(`saved-${versions.length}`, { createdAt: `${TODAY}T0${versions.length}:00:00Z` }), ...(from ? { baseModel: from.baseModel, modules: from.modules, accessories: from.accessories } : {}), ...body, id: `saved-${versions.length}` };
      versions = [...versions, made];
      return made;
    }
    if (init?.method === 'DELETE') { versions = versions.map((v) => (v.id === id ? { ...v, deletedAt: `${TODAY}T08:00:00Z` } : v)); return undefined; }
    if (path.startsWith(`${PATH}/history`)) {
      const asked = new URL(`http://x${path}`).searchParams;
      return { rules: versions.filter((v) => v.baseModel === asked.get('baseModel') && comboSlotsKey(v.modules) === comboSlotsKey(JSON.parse(asked.get('modules')!))) };
    }
    if (path.startsWith(PATH)) {
      const live = versions.filter((v) => !v.deletedAt && v.effectiveFrom <= TODAY).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt));
      const key = (v: SofaComboRule) => v.baseModel + comboSlotsKey(v.modules);
      return { rules: live.filter((v, i) => live.findIndex((x) => key(x) === key(v)) === i) };
    }
    if (path.startsWith('/mfg-products')) return { products: [sku('1A(LHF)', 149_000), sku('1A(RHF)', 149_000), sku('1NA', 99_000), sku('STOOL', null), { ...sku('SB01', 0), code: 'SB01', name: 'Sand back', category: 'FABRIC_ACCESSORY', base_model: 'SB01', model_id: 'sb', sell_price_sen: 19_900, seat_height_prices: null }] };
    if (path.startsWith('/product-models')) return { models: [model('m', 'Booqit', 'SOFA', { sizes: ['24', '28'], compartments: ['1A(LHF)', '1A(RHF)', '1NA'], sofa_accessories: ['sb'] }), model('sb', 'Sand back', 'FABRIC_ACCESSORY', { placement: { role: 'back-support' } })] };
    return { data: { sofaSizes: ['24', '28', 'Flat'] } };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const open = (address = '/products/combos?m=m', readonly = false) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><Combos readonly={readonly} /></MemoryRouter>
  </QueryClientProvider>,
);
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const more = (name: string) => fireEvent.click(screen.getByRole('button', { name: `More: ${name}` }));

describe('Combo Pricing on a phone', () => {
  it('lists the sofas with their lowest price, and one that is no longer in the list', async () => {
    open('/products/combos');
    expect(await screen.findByRole('button', { name: /^Booqit.*from RM 3,490$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^OLD SOFA.*from RM 3,490$/ })).toBeInTheDocument();
    expect(screen.queryByText('Sand back')).not.toBeInTheDocument();
  });

  it('saves one price as a new version, and sends back what is not on the screen', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '1A LHF + 1NA + 1A RHF, seat 24″, RM 3,490, saves RM 480. Change price' }));
    tap('Add RM 100');
    tap('Save RM 3,590');
    await screen.findByText('Saved. 1A LHF + 1NA + 1A RHF sells at RM 3,590');
    expect(sent('PUT')).toEqual([[`${PATH}/one`, {
      pricesByHeight: { 24: 77_700 }, label: 'Family set', notes: 'from the fair', effectiveFrom: TODAY,
      sellingPricesByHeight: { 24: 359_000, 28: 379_000 }, pwpPricesByHeight: { 24: 299_000 }, tierPrices: levels({ PRICE_4: { sellingPricesByHeight: { 24: 599_000 }, pwpPricesByHeight: {} } }),
    }]]);
    // What it changes next is the version that was just made.
    tap(/seat 24″, RM 3,590/);
    tap('Add RM 100');
    tap('Save RM 3,690');
    await screen.findByText('Saved. 1A LHF + 1NA + 1A RHF sells at RM 3,690');
    expect(sent('PUT')[1]![0]).toBe(`${PATH}/saved-2`);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('puts a price for tomorrow on top of what is already saved for tomorrow', async () => {
    versions.push(combo('waits', { effectiveFrom: '2026-12-28', sellingPricesByHeight: { 24: 399_000, 28: 429_000 } }));
    open();
    await screen.findByText('New price from 28 Dec');
    tap(/seat 24″, RM 3,490/);
    tap('Tomorrow');
    expect(screen.getByText('Now RM 3,990')).toBeInTheDocument();
    tap('Add RM 100');
    tap('Save RM 4,090');
    await screen.findByText('Saved. 1A LHF + 1NA + 1A RHF sells at RM 4,090 from tomorrow');
    expect(sent('PUT')).toEqual([[`${PATH}/waits`, expect.objectContaining({ effectiveFrom: '2026-12-28', sellingPricesByHeight: { 24: 409_000, 28: 429_000 } })]]);
  });

  it('gives one price to every seat size that is ticked, and leaves their voucher prices alone', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: /seat 28″, RM 3,790/ }));
    tap('24″');
    expect(screen.getByText('Now RM 3,490 to 3,790')).toBeInTheDocument();
    tap('Save RM 3,790');
    await screen.findByText('Saved. 1A LHF + 1NA + 1A RHF sells at RM 3,790');
    expect(sent('PUT')).toEqual([[`${PATH}/one`, expect.objectContaining({ sellingPricesByHeight: { 24: 379_000, 28: 379_000 }, pwpPricesByHeight: { 24: 299_000 } })]]);
  });

  it('says a set with no price at a level is not sold there, and what its pieces come to', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Price 4 (HTL)' }));
    expect(screen.getByText('Not sold at Price 4 (HTL): P2, P5 (FL) only')).toBeInTheDocument();
    tap('1A LHF + 1NA + 1A RHF, seat 24″, No price, not sold. Change price');
    expect(screen.getByText('No price: not sold as a set. Not every piece has a price of its own')).toBeInTheDocument();
    tap('Close');
    fireEvent.click(screen.getByRole('tab', { name: 'Price 2' }));
    tap(/seat 24″, RM 3,490/);
    tap('Leave it blank');
    expect(screen.getByText('No price: not sold as a set. Its pieces are RM 3,970 one by one')).toBeInTheDocument();
  });

  it('will not leave a combo without any price', async () => {
    versions = [combo('one', { sellingPricesByHeight: { 24: 349_000 }, pwpPricesByHeight: {}, tierPrices: {} })];
    open();
    fireEvent.click(await screen.findByRole('button', { name: /seat 24″, RM 3,490/ }));
    tap('Leave it blank');
    tap('Save as blank');
    expect(await screen.findByRole('alert')).toHaveTextContent('That is the only price this combo has. To stop selling it, delete the combo.');
    expect(sent('PUT')).toEqual([]);
  });

  it('deletes the price on the screen, or the combo with every version of it', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Price 5 (FL)' }));
    tap(/^More about/);
    tap('Delete this combo');
    expect(screen.getByRole('dialog')).toHaveTextContent('Its Price 2 stays. Price 5 (FL) fabrics then pay for each piece on its own.');
    tap('Delete Price 5 (FL) only');
    await screen.findByText('Deleted Price 5 (FL) of 1A LHF + 1NA + 1A RHF');
    expect(sent('PUT')).toEqual([[`${PATH}/one`, expect.objectContaining({ tierPrices: levels(), sellingPricesByHeight: { 24: 349_000, 28: 379_000 } })]]);
    tap(/^More about/);
    tap('Delete this combo');
    tap('Delete the combo');
    await screen.findByText('1A LHF + 1NA + 1A RHF deleted');
    expect(sent('DELETE').map(([path]) => path)).toEqual([`${PATH}/one`, `${PATH}/saved-2`]);
    expect(screen.getByText(/No combo for Booqit yet/)).toBeInTheDocument();
  });

  it('makes a new combo that sells either way round, with its prices at each seat size', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New combo' }));
    expect(screen.getByRole('button', { name: 'Set prices' })).toBeDisabled();
    more('1A');
    more('1NA');
    more('Sand back');
    const window = within(screen.getByRole('dialog'));
    expect(window.getByRole('switch', { name: 'Mirror' })).toBeChecked();
    expect(window.getByText('RM 2,679')).toBeInTheDocument();
    tap('Set prices');
    fireEvent.change(screen.getByRole('textbox', { name: 'Seat 24″, Price 2, RM' }), { target: { value: '2290' } });
    expect(screen.getByText('saves 389')).toBeInTheDocument();
    // A level left blank takes no other level's price.
    expect(screen.getByRole('textbox', { name: 'Seat 24″, Price 3 (HL), RM' })).toHaveAttribute('placeholder', '–');
    expect(screen.getByRole('textbox', { name: 'Seat 24″, Price 6 (FTL), RM' })).toHaveValue('');
    tap('Copy 24″ to every seat');
    tap('Save combo · 2 prices');
    await screen.findByText('Saved. New combo 1A + 1NA + Sand back × 1, 2 prices');
    expect(sent('POST')).toEqual([[PATH, {
      baseModel: 'BOOQIT', modules: [['1A(LHF)', '1A(RHF)'], ['1NA']], accessories: [{ modelId: 'sb', qty: 1 }], tier: 'PRICE_2', customerId: null,
      sellingPricesByHeight: { 24: 229_000, 28: 229_000 }, tierPrices: levels(), label: '1A(LHF) / 1A(RHF) + 1NA + SB01 × 1', effectiveFrom: TODAY, notes: null,
    }]]);
  });

  it('prices a mix of seat sizes, one a module, where the sofa may be built so', async () => {
    const answer = authedFetch.getMockImplementation()!;
    authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      const got = await answer(path, init);
      return path.startsWith('/product-models') ? { models: got.models.map((m: { id: string; allowed_options: object }) => (m.id === 'm' ? { ...m, allowed_options: { ...m.allowed_options, mixed_seat_sizes: true } } : m)) } : got;
    });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New combo' }));
    more('1A'); more('1NA');
    tap('Set prices');
    expect(screen.getByRole('button', { name: 'Add this mix' })).toBeDisabled();
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Seat size of 1NA' })).getByText('28″'));
    tap('Add this mix');
    fireEvent.change(screen.getByRole('textbox', { name: 'Seat 24″ + 28″, Price 2, RM' }), { target: { value: '2350' } });
    tap('Save combo · 1 price');
    await screen.findByText(/^Saved\./);
    expect(sent('POST')[0]![1].sellingPricesByHeight).toEqual({ '24_28': 235_000 });
  });

  it('refuses a set that is there already, and one that waits for its day', async () => {
    versions.push(combo('waits', { modules: [['1NA'], ['1NA']], effectiveFrom: '2027-01-01' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New combo' }));
    more('1A'); more('1A'); more('1NA');
    // The mirrored sofa is this set too.
    expect(screen.queryByRole('switch', { name: 'Mirror' })).not.toBeInTheDocument();
    tap('Set prices');
    expect(screen.getByRole('alert')).toHaveTextContent('A combo for these modules already exists on Booqit: Family set.');
    fireEvent.click(screen.getByRole('button', { name: 'Fewer: 1A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fewer: 1A' }));
    more('1NA');
    tap('Set prices');
    fireEvent.change(screen.getByRole('textbox', { name: 'Seat 24″, Price 2, RM' }), { target: { value: '1500' } });
    tap('Save combo · 1 price');
    expect(await screen.findByRole('alert')).toHaveTextContent('This combo is saved already. It starts on 1 Jan and shows here from that day.');
    expect(sent('POST')).toEqual([]);
  });

  it('is only to look at for someone who may not change prices', async () => {
    open('/products/combos?m=m', true);
    expect(await screen.findByText('RM 3,490')).toBeInTheDocument();
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change price|New combo|More about/ })).not.toBeInTheDocument();
    tap(/^History of/);
    expect(within(await screen.findByRole('dialog', { name: 'History' })).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });
});
