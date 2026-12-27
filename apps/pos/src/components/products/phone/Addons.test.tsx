// Screens 31 to 33b on the practice server: what a tap saves, what stays as it was, and Undo.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubEnv('VITE_API_URL', 'http://localhost/api'); });
const sent = vi.hoisted(() => [] as { method: string; path: string; body: any }[]);
vi.mock('../../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../../../simulation/api');
  const authedFetchRaw = (path: string, init: RequestInit = {}) => {
    if (init.method) sent.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return handleSimulationRequest(`http://localhost/api/scm${path}`, init);
  };
  return {
    ...(await original<object>()), authedFetchRaw,
    authedFetch: async (path: string, init?: RequestInit) => {
      const r = await authedFetchRaw(path, init);
      if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
      return r.status === 204 ? undefined : r.json();
    },
  };
});

import { handleSimulationRequest, resetSimulation } from '../../../simulation/api';
import { resetProductLists } from '../../../simulation/product-lists';
import { Addons } from './Addons';
import { startDays } from './fields';
import { Fabrics } from './Fabrics';
import { Maintenance } from './Maintenance';

const show = (page: ReactNode, at = '/') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouterProvider router={createMemoryRouter([{ path: '*', element: page }], { initialEntries: [at] })} />
  </QueryClientProvider>,
);
const ask = async (path: string, method = 'GET', body?: unknown) =>
  (await handleSimulationRequest(`http://localhost/api/scm${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })).json();
const tap = async (name: string | RegExp, inside: { getByRole: typeof screen.getByRole } = screen) => { await act(async () => { fireEvent.click(inside.getByRole('button', { name })); }); };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const said = (words: string | RegExp) => screen.findByText(words, { selector: '[role="status"] *' });
const lists = async (day = '') => (await ask(`/maintenance-config/resolved?scope=master${day && `&asOf=${day}`}`)).data;
const divan = (config: any, value: string) => config.divanHeights.find((d: { value: string }) => d.value === value);
const { today, tomorrow } = startDays();

beforeEach(() => { localStorage.clear(); resetSimulation(); resetProductLists(); sent.length = 0; });
afterEach(() => { cleanup(); resetProductLists(); });

describe('an option list', () => {
  const open = async (readonly = false) => {
    show(<Addons readonly={readonly} />, '/?list=divanHeights');
    return screen.findByRole('button', { name: /^Divan 10″/ });
  };

  it('is saved whole, with only that price changed, and put back with Undo', async () => {
    const before = await lists();
    fireEvent.click(await open());
    await tap('Add RM 100');
    await tap('Save');
    await said('Divan 10″ saved');
    const saves = sent.filter((s) => s.path === '/maintenance-config/changes');
    expect(saves).toHaveLength(1);
    const { sellingPriceSen, ...others } = divan(before, '10');
    expect(saves[0]!.body).toMatchObject({ scope: 'master', effectiveFrom: today });
    expect(saves[0]!.body.config).toEqual({ ...before, divanHeights: before.divanHeights.map((d: any) => (d.value === '10' ? { ...others, sellingPriceSen: sellingPriceSen + 10_000 } : d)) });
    await tap('Undo');
    await said('Put back as it was');
    expect(await lists()).toEqual(before);
  });

  it('starts a price on a later day, says so, and lets one cancel it', async () => {
    fireEvent.click(await open());
    await tap('Add RM 100');
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: tomorrow } });
    await tap('Save');
    await said(/^Divan 10″ changes on /);
    const planned = divan(await lists(tomorrow), '10').sellingPriceSen;
    expect(planned).toBe(divan(await lists(), '10').sellingPriceSen + 10_000);

    // Something else changed today is there tomorrow too, beside the planned price.
    await tap(/^Divan 8″/);
    type('Extra charge', '50');
    await tap('Save');
    await said('Divan 8″ saved');
    expect(divan(await lists(tomorrow), '8').sellingPriceSen).toBe(5_000);
    expect(divan(await lists(tomorrow), '10').sellingPriceSen).toBe(planned);

    await tap(/^A change starts on /);
    await tap('Cancel', within(screen.getByRole('dialog', { name: 'History' })));
    await tap('Stop the change');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^A change starts on / })).toBeNull());
    expect(divan(await lists(tomorrow), '10').sellingPriceSen).toBe(planned - 10_000);
    expect(divan(await lists(tomorrow), '8').sellingPriceSen).toBe(5_000);
  });

  it('gets a new entry at its end, and refuses one that is there', async () => {
    await open();
    await tap('New divan');
    type('Size', '10');
    await tap('Save');
    expect(await screen.findByText('10″ is already in the list.')).toBeInTheDocument();
    type('Size', '18"');
    await tap('Save');
    await said('Divan 18″ added');
    expect((await lists()).divanHeights.at(-1)).toMatchObject({ value: '18' });
  });

  it('is only to look at for someone who may not change it', async () => {
    const tile = await open(true);
    expect(screen.queryByRole('button', { name: 'New divan' })).toBeNull();
    fireEvent.click(tile);
    expect(screen.getByLabelText('Extra charge')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('Sofa Compartments', () => {
  it('shows why a code in use is not renamed, and saves nothing', async () => {
    show(<Maintenance readonly={false} />, '/?list=sofaCompartments');
    fireEvent.click(await screen.findByRole('button', { name: '1A(LHF)' }));
    type(/^Code/, '1C(LHF)');
    await tap('Save');
    expect(await screen.findByText(/^"1A\(LHF\)" is still used/)).toBeInTheDocument();
    expect(sent.filter((s) => s.path === '/maintenance-config/changes')).toEqual([]);
  });
});

describe('add-ons', () => {
  it('for a product: the price waits for its day, a new name does not', async () => {
    show(<Addons readonly={false} />, '/?list=product');
    fireEvent.click(await screen.findByRole('button', { name: /^Sofa Full Fabric/ }));
    await waitFor(() => expect(screen.getByLabelText('Starts')).toBeEnabled());
    await tap('More, With CNR');
    type('Name', 'Full Fabric');
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: tomorrow } });
    await tap('Save');
    await said(/^The price of Full Fabric changes on /);
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      ['POST', '/upgrade-prices', { kind: 'special', ref: 'SOFA-FULL', startsOn: tomorrow, changes: { compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 50_000 }] } }],
      ['PATCH', '/special-addons/demo-special-SOFA-FULL', { label: 'Full Fabric' }],
    ]);
  });

  it('for a product: a new one is for the tab it was made on, and its name is its code', async () => {
    show(<Addons readonly={false} />, '/?list=product');
    await screen.findByRole('button', { name: /^Sofa Full Fabric/ });
    fireEvent.click(screen.getByRole('tab', { name: 'Bedframe' }));
    await tap('New product add-on');
    type('Name', 'left drawer ');
    await tap('Save');
    expect(await screen.findByText('left drawer is already in the list.')).toBeInTheDocument();
    type('Name', 'Usb Port');
    await tap('Add RM 100');
    await tap('Save');
    await said('Usb Port added. Turn it on for a product in Modular');
    expect(sent).toEqual([{ method: 'POST', path: '/special-addons', body: {
      code: 'Usb Port', label: 'Usb Port', soDescription: '', categories: ['BEDFRAME'], sellingPriceSen: 9_000, costPriceSen: 0, optionGroups: [], compartmentPrices: [], active: true, sortOrder: 0,
    } }]);
  });

  it('are only to look at for someone who may not change them', async () => {
    show(<Addons readonly />, '/?list=order');
    expect(await screen.findByRole('switch', { name: 'Dispose old mattress' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'New order add-on' })).toBeNull();
    expect(screen.getByText('View only')).toBeInTheDocument();
  });

  it('for an order: the amount moves with how it is charged, and one switch turns both', async () => {
    show(<Addons readonly={false} />, '/?list=order');
    fireEvent.click(await screen.findByRole('button', { name: /^Dispose old mattress/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Per floor' }));
    await tap('Save');
    await said('Dispose old mattress saved');
    await tap('Undo');
    await said('Put back as it was');
    fireEvent.click(screen.getByRole('switch', { name: 'Dispose old mattress' }));
    await said('Dispose old mattress off');
    expect(sent.map((s) => s.body)).toEqual([
      { kind: 'floors_items', price: 0, perFloorItem: 100 },
      { kind: 'qty', price: 100, perFloorItem: null },
      { enabled: false, showAtHandover: false },
    ]);
  });

  it('for an order: a new one goes last under the general code, never at RM 0', async () => {
    show(<Addons readonly={false} />, '/?list=order');
    await screen.findByRole('button', { name: /^Dispose old mattress/ });
    await tap('New order add-on');
    type('Name', 'Dispose old wardrobe');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('Fee', '200');
    fireEvent.click(screen.getByRole('tab', { name: 'Once' }));
    await tap('Save');
    await said('Dispose old wardrobe added');
    expect(sent.at(-1)!.body).toEqual({
      id: 'dispose-old-wardrobe', label: 'Dispose old wardrobe', description: null, icon: 'package', category: null, kind: 'flat', price: 200, perFloorItem: null, unit: null, stock: null,
      enabled: true, showAtHandover: true, serviceSku: null, sortOrder: 3,
    });
  });
});

describe('fabrics', () => {
  it('sell at the tier chosen for all of a series, and each at its own again with Undo', async () => {
    const [first, second] = (await ask('/fabric-tracking')).fabrics;
    await ask('/fabric-tracking/pos-sofa-tier', 'PATCH', { ids: [second.id], tier: 'PRICE_4' });
    show(<Fabrics readonly={false} />, `/?series=${encodeURIComponent(first.series.toUpperCase())}`);
    fireEvent.click(await screen.findByRole('button', { name: /^All/ }));
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Sofa price of All' })).getByRole('tab', { name: 'Price 3 (HL)' }));
    await said('All, sofa: P3');
    await tap('Undo');
    await said('Put back as it was');
    const now = (await ask('/fabric-tracking')).fabrics;
    expect(now.slice(0, 2).map((f: any) => f.pos_sofa_price_tier)).toEqual([first.pos_sofa_price_tier, 'PRICE_4']);
  });

  it('are found by their code, name or series', async () => {
    const all = (await ask('/fabric-tracking')).fabrics;
    show(<Fabrics readonly={false} />, '/');
    await tap('Search a fabric');
    const { fabric_code: code, series } = all[0];
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: `${series} ${code}` } });
    expect((await screen.findAllByRole('button', { expanded: false })).map((b) => b.textContent)).toEqual([expect.stringContaining(code)]);
    await tap('Close search');
    expect(screen.getByRole('tab', { name: 'Fabric Add-on' })).toBeInTheDocument();
  });

  it('get a level for the whole series, also from a later day', async () => {
    show(<Fabrics readonly={false} />, '/?list=addon');
    fireEvent.click(await screen.findByRole('button', { name: /^CG, Sofa –/ }));
    await waitFor(() => expect(screen.getByLabelText('Starts')).toBeEnabled());
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Sofa' })).getByRole('tab', { name: 'B' }));
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: tomorrow } });
    await tap('Save');
    await said(/^CG changes on /);
    expect(sent).toEqual([{ method: 'POST', path: '/upgrade-prices', body: { kind: 'series', ref: 'CG', startsOn: tomorrow, changes: { sofaTier: 'PRICE_3' } } }]);
  });

  it('add only the amount that was changed', async () => {
    const { sofaTier3Delta } = await ask('/fabric-tier-addon');
    show(<Fabrics readonly={false} />, '/?list=addon');
    fireEvent.click(await screen.findByRole('button', { name: /^Sofa, A \+RM/ }));
    await tap('More, Add-on B');
    await tap('Save');
    await said('Sofa saved');
    expect(sent).toEqual([{ method: 'PATCH', path: '/fabric-tier-addon', body: { sofaTier3Delta: sofaTier3Delta + 100 } }]);
  });
});
