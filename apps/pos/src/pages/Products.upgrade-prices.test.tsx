import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { todayMY } from '@2990s/shared';

/* Owner 2026-12-15: a new upgrade price was set the evening before it started,
   and there was no start date to give it. A later day waits; today saves as before. */
const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('../lib/apiClient', () => ({
  authedFetch: api.read, authedFetchRaw: api.write,
  API_URL: 'https://example.test/api/scm', IS_HOUZS: true, HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://example.test/api', posApiBase: () => 'https://example.test/api/pos',
}));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { role: 'sales' } }) }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: true, isLoading: false }) }));

import { FabricPricingPanel, SpecialAddonsManager } from './Products';

const LATER = '2099-01-01';
const latex = (sellingPriceSen: number, cnr: number) => ({
  code: 'Latex Seat', sellingPriceSen, optionGroups: [], compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: cnr }],
});
const entry = (from: string, sofaTier2Delta: number, sofaTier: string, addon: ReturnType<typeof latex>) => ({
  from,
  addonConfig: { sofaTier2Delta, sofaTier3Delta: 200, bedframeTier2Delta: 0, bedframeTier3Delta: 0 },
  fabrics: [{ id: 'EM', sofaTier, bedframeTier: null }],
  modelOverrides: [], compartmentOverrides: [{ compartmentId: 'CNR', tier2Delta: 300, tier3Delta: null }], specialAddons: [addon],
});
const READS: Record<string, unknown> = {
  '/upgrade-prices': {
    prices: [entry('2000-01-01', 100, 'PRICE_1', latex(40_000, 80_000)), entry(LATER, 150, 'PRICE_2', latex(40_000, 90_000))],
    changes: [
      { id: 'w1', kind: 'amounts', ref: '', startsOn: LATER, waiting: true, was: { sofaTier2Delta: 100 }, now: { sofaTier2Delta: 150 } },
      { id: 'w2', kind: 'series', ref: 'EM', startsOn: LATER, waiting: true, was: { sofaTier: null }, now: { sofaTier: 'PRICE_2' } },
      { id: 'w3', kind: 'special', ref: 'Latex Seat', startsOn: LATER, waiting: true,
        was: { compartmentPrices: latex(0, 80_000).compartmentPrices }, now: { compartmentPrices: latex(0, 90_000).compartmentPrices } },
    ],
  },
  '/fabric-tier-addon': { sofaTier2Delta: 100, sofaTier3Delta: 200, bedframeTier2Delta: 0, bedframeTier3Delta: 0 },
  '/fabric-tier-addon/special': [],
  '/fabric-tier-addon/compartment-special': [{ compartmentId: 'CNR', tier2Delta: 300, tier3Delta: null }],
  '/fabric-library?priceLevels=6': { fabrics: [{ id: 'EM', label: 'EM', tier: '', defaultSurcharge: 0, active: true, sortOrder: 1, sofaTier: 'PRICE_1', bedframeTier: null }] },
  '/fabric-colours?priceLevels=6': { colours: [{ fabricId: 'EM', colourId: 'EM-01', label: 'Sand', swatchHex: null, active: true, sortOrder: 1 }] },
  '/fabric-tracking/lite': { fabrics: [{ fabric_code: 'EM-01', series: 'EMBRACE' }] },
  '/special-addons': { addons: [{
    ...latex(40_000, 80_000), id: 'a1', label: 'Latex Seat', soDescription: 'Latex', categories: ['SOFA'], costPriceSen: 0, active: true, sortOrder: 1,
  }] },
};

const show = (ui: React.ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
};
const pickLater = async () => {
  const box = await screen.findByLabelText('Prices start from');
  await waitFor(() => expect(box).toBeEnabled());
  fireEvent.change(box, { target: { value: LATER } });
};
const writes = () => api.write.mock.calls.map(([path, init]) => [init.method, path, init.body ? JSON.parse(init.body) : undefined]);

beforeEach(() => {
  api.read.mockReset().mockImplementation(async (path: string) => {
    if (path in READS) return READS[path];
    if (path.startsWith('/product-models')) return { models: [] };
    if (path.startsWith('/maintenance-config')) return { data: null };
    throw new Error(`unexpected read ${path}`);
  });
  api.write.mockReset().mockImplementation(async () => new Response('{}'));
});
afterEach(cleanup);

describe('Fabric Add-on', () => {
  it('saves at once when nothing is picked', async () => {
    show(<FabricPricingPanel />);
    const price2 = screen.getByLabelText('Sofa · Add-on A (+RM)');
    await waitFor(() => expect(price2).toHaveValue(100));
    fireEvent.change(price2, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save amounts' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await pickLater();
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Prices start from'), { target: { value: todayMY() } });
    fireEvent.click(await screen.findByRole('button', { name: 'EMBRACE sofa add-on: No add-on' }));
    await waitFor(() => expect(writes()).toEqual([
      ['PATCH', '/fabric-tier-addon', { sofaTier2Delta: 120, sofaTier3Delta: 200, bedframeTier2Delta: 0, bedframeTier3Delta: 0 }],
      ['PATCH', '/fabric-library/EM/tier', { field: 'sofaTier', tier: 'PRICE_2' }],
    ]));
  });

  it('shows a later day as it will be, keeps what was typed, and hands every change to that day', async () => {
    show(<FabricPricingPanel />);
    const price3 = screen.getByLabelText('Sofa · Add-on B (+RM)');
    await waitFor(() => expect(price3).toHaveValue(200));
    fireEvent.change(price3, { target: { value: '250' } });
    await pickLater();
    expect(screen.getByLabelText('Sofa · Add-on A (+RM)')).toHaveValue(150);
    expect(price3).toHaveValue(250);
    fireEvent.click(screen.getByRole('button', { name: 'Save amounts' }));
    expect(await screen.findByText('Saved. Starts on 01/01/2099.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'EMBRACE sofa add-on: Add-on A' }));
    await waitFor(() => expect(api.write).toHaveBeenCalledTimes(2));
    const clear = screen.getByRole('button', { name: 'Clear' });
    await waitFor(() => expect(clear).toBeEnabled());
    fireEvent.click(clear);
    await waitFor(() => expect(writes()).toEqual([
      { kind: 'amounts', ref: '', changes: { sofaTier2Delta: 150, sofaTier3Delta: 250, bedframeTier2Delta: 0, bedframeTier3Delta: 0 } },
      { kind: 'series', ref: 'EM', changes: { sofaTier: 'PRICE_3' } },
      { kind: 'compartment', ref: 'CNR', changes: { tier2Delta: null, tier3Delta: null } },
    ].map((change) => ['POST', '/upgrade-prices', { startsOn: LATER, ...change }])));
  });

  it('never hands on an earlier day, and drops it when the box is left', async () => {
    show(<FabricPricingPanel />);
    const box = await screen.findByLabelText<HTMLInputElement>('Prices start from');
    await waitFor(() => expect(box).toBeEnabled());
    const today = box.value;
    fireEvent.change(box, { target: { value: '2020-01-01' } });
    expect(screen.getByText(/今天起用/)).toBeInTheDocument();
    fireEvent.blur(box);
    expect(box.value).toBe(today);
  });

  it('lists what changes when, by series name, and cancels one that has not started', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show(<FabricPricingPanel />);
    const row = (await screen.findByText('EMBRACE (EM)')).closest('tr')!;
    expect(row).toHaveTextContent('01/01/2099');
    expect(row).toHaveTextContent('Sofa: No add-on → Add-on A');
    expect(screen.getByText('Sofa Add-on A: +RM 100 → +RM 150')).toBeInTheDocument();
    expect(screen.queryByText(/By compartment/)).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(writes()).toEqual([['DELETE', '/upgrade-prices/w2', undefined]]));
  });

  it('still saves at once when the dated prices cannot be read', async () => {
    api.read.mockImplementation(async (path: string) => {
      if (path === '/upgrade-prices') throw new Error('not there');
      return READS[path] ?? { models: [] };
    });
    show(<FabricPricingPanel />);
    expect(await screen.findByText(/a price saved now starts today: not there/)).toBeInTheDocument();
    expect(screen.getByLabelText('Prices start from')).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('Sofa · Add-on A (+RM)')).toHaveValue(100));
    fireEvent.click(screen.getByRole('button', { name: 'Save amounts' }));
    await waitFor(() => expect(writes()[0]?.slice(0, 2)).toEqual(['PATCH', '/fabric-tier-addon']));
  });
});

describe('Special add-ons', () => {
  const open = async () => {
    show(<SpecialAddonsManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  };

  it('on a later day saves the name now and only the prices then', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Base price (RM, can be −)'), { target: { value: '450' } });
    fireEvent.change(screen.getByPlaceholderText('Right pull-out drawer'), { target: { value: 'Latex cushion' } });
    await pickLater();
    // the corner price nobody typed over follows the day
    expect(screen.getByLabelText('Price (RM) with CNR')).toHaveValue(900);
    expect(screen.getByLabelText('Base price (RM, can be −)')).toHaveValue(450);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toEqual([
      ['POST', '/upgrade-prices', {
        kind: 'special', ref: 'Latex Seat', startsOn: LATER,
        changes: { sellingPriceSen: 45_000, optionGroups: [], compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 90_000 }] },
      }],
      ['PATCH', '/special-addons/a1', {
        code: 'Latex Seat', label: 'Latex Seat', soDescription: 'Latex cushion', categories: ['SOFA'], costPriceSen: 0, active: true, sortOrder: 1,
      }],
    ]));
  });

  it('today saves everything at once', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Base price (RM, can be −)'), { target: { value: '450' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.write).toHaveBeenCalledTimes(1));
    expect(writes()[0]).toMatchObject(['PATCH', '/special-addons/a1', { sellingPriceSen: 45_000, compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 80_000 }] }]);
  });

  it('lists the add-on changes only', async () => {
    show(<SpecialAddonsManager />);
    expect(await screen.findByText('By compartment: CNR +RM 800 → CNR +RM 900')).toBeInTheDocument();
    expect(screen.queryByText(/Sofa Add-on A/)).not.toBeInTheDocument();
  });
});
