// Screens 27 and 28 with the queries in place of the server: what a save sends, and what it asks first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { Modular } from './Modular';

const authedFetch = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/apiClient', () => ({ authedFetch, authedFetchRaw: vi.fn(), API_URL: 'x', IS_HOUZS: true }));
vi.mock('../../../lib/queries', () => ({
  resolvePhotoUrl: (url: string) => url,
  useSpecialAddons: () => ({ data: [] }),
  useFabricLibrary: () => ({ data: [{ id: 'EM', label: 'EM' }] }),
  useFabricColours: () => ({ data: ['EM-01', 'EM-02'].map((id) => ({ fabricId: 'EM', colourId: id, label: `${id} Pearl`, cardName: null, swatchHex: null })) }),
}));

type Model = { id: string; model_code: string; name: string; category: string; active: boolean; photo_url: null; allowed_options: Record<string, unknown> };
const model = (id: string, name: string, category: string, allowed_options: Record<string, unknown> = {}): Model =>
  ({ id, model_code: name.toUpperCase(), name, category, active: true, photo_url: null, allowed_options });
const sku = (id: string, model_id: string, code: string, category: string, pos_active = true) =>
  ({ id, model_id, code, name: code, category, base_model: null, pos_active, status: 'ACTIVE', sell_price_sen: null, seat_height_prices: null });
let models: Model[];
let skus: ReturnType<typeof sku>[];
const patches = () => authedFetch.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([path, init]) => [path, JSON.parse(init.body as string)]);

beforeEach(() => {
  models = [
    model('b', 'Booqit', 'SOFA', { sizes: ['24'], compartments: ['1A(LHF)', '1NA'], leg_heights: [], fabrics: ['EM-01'], sofa_accessories: ['c'] }),
    model('c', 'Cushion', 'FABRIC_ACCESSORY', { placement: { role: 'back' } }),
    model('t', 'Throw', 'ACCESSORY'),
  ];
  skus = [
    sku('b1', 'b', 'BOOQIT-1A(LHF)', 'SOFA'), sku('b2', 'b', 'BOOQIT-1NA', 'SOFA'), sku('b3', 'b', 'BOOQIT-2A(LHF)', 'SOFA'),
    sku('c1', 'c', 'CUSHION', 'FABRIC_ACCESSORY', false), sku('t1', 't', 'THROW', 'ACCESSORY', false),
  ];
  authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const id = path.split('/').at(-1)!;
    if (init?.method === 'PATCH') {
      const body = JSON.parse(init.body as string);
      models = models.map((m) => (path === `/product-models/${m.id}` && body.allowedOptions ? { ...m, allowed_options: body.allowedOptions } : m));
      skus = skus.map((s) => (path === `/mfg-products/${s.id}` && 'posActive' in body ? { ...s, pos_active: body.posActive } : s));
      return { ok: true, changed: 1 };
    }
    if (path.startsWith('/mfg-products')) return { products: skus };
    if (path.startsWith('/product-models/')) return { model: models.find((m) => m.id === id), skus: skus.filter((s) => s.model_id === id) };
    if (path.startsWith('/product-models')) return { models };
    if (path.startsWith('/maintenance-config')) return { data: { sofaSizes: ['24', '28'], sofaCompartments: ['1A(LHF)', '1NA', '2A(LHF)', 'STOOL'], sofaLegHeights: [] } };
    return { rules: [], fabrics: [] };
  });
});
afterEach(cleanup);

const open = (address = '/products/modular?m=b', readonly = false) => {
  const router = createMemoryRouter([{ path: '*', element: <Modular readonly={readonly} /> }], { initialEntries: ['/products/modular', address] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
};
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('Modular on a phone', () => {
  it('saves what was changed on top of what someone else saved meanwhile, and Undo puts that back', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Modules/ }));
    tap('1NA');
    tap('Done');
    expect(screen.getByText('1 change')).toBeInTheDocument();
    models[0]!.allowed_options.sizes = ['24', '28'];
    tap('Save');
    await screen.findByText('Saved. Booqit: 1 option changed');
    expect(patches()).toEqual([
      ['/product-models/b', { allowedOptions: expect.objectContaining({ sizes: ['24', '28'], compartments: ['1A(LHF)'], sofa_accessories: ['c'] }) }],
      // The accessory it offers goes on the POS with it.
      ['/mfg-products/c1', { posActive: true }],
    ]);
    expect(screen.queryByText('1 change')).not.toBeInTheDocument();
    tap('Undo');
    await screen.findByText('Booqit is as it was');
    expect(models[0]!.allowed_options).toMatchObject({ sizes: ['24', '28'], compartments: ['1A(LHF)', '1NA'] });
    expect(skus.find((s) => s.id === 'c1')!.pos_active).toBe(false);
  });

  it('lists only modules with an SKU, and says how many have none', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Modules/ }));
    const window = within(screen.getByRole('dialog', { name: 'Modules' }));
    expect(window.getByText('2 of 3 on')).toBeInTheDocument();
    expect(window.queryByText('STOOL')).not.toBeInTheDocument();
    expect(window.getByText('1 other module has no SKU for Booqit yet. Make the SKU on the computer first.')).toBeInTheDocument();
  });

  it('lets a sofa be built in several seat sizes', async () => {
    models[0]!.allowed_options.sizes = ['24', '28'];
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Mix seat sizes' }));
    tap('Save');
    await screen.findByText('Saved. Booqit: 1 option changed');
    expect(models[0]!.allowed_options).toMatchObject({ mixed_seat_sizes: true, sizes: ['24', '28'] });
  });

  it('asks before what is not saved is left, and keeps it', async () => {
    const router = open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Complete without arms' }));
    tap('Back to the list');
    expect(await screen.findByText('What you changed on Booqit is not saved yet.')).toBeInTheDocument();
    tap('Keep editing');
    expect(screen.getByRole('switch', { name: 'Complete without arms' })).toBeChecked();
    tap('Back to the list');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard and leave' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(patches()).toEqual([]);
  });

  it('keeps what was changed, with the server’s words, when a save is refused', async () => {
    open();
    fireEvent.click(await screen.findByRole('switch', { name: 'Complete without arms' }));
    const answer = authedFetch.getMockImplementation()!;
    authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new Error('403 Forbidden: {"error":"forbidden","message":"You cannot change products."}');
      return answer(path, init);
    });
    tap('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. You cannot change products.');
    expect(screen.getByText('1 change')).toBeInTheDocument();
  });

  it('shows and hides a product that is sold in one form', async () => {
    open('/products/modular');
    fireEvent.click(await screen.findByRole('button', { name: /^Throw.*Hidden$/ }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show in POS' }));
    tap('Save');
    await screen.findByText('Saved. Throw is on the POS');
    expect(patches()).toEqual([['/mfg-products/t1', { posActive: true }]]);
    expect(await screen.findByRole('button', { name: /^Throw.*In POS$/ })).toBeInTheDocument();
  });

  it('is only to look at for someone who may not change products', async () => {
    open('/products/modular?m=b', true);
    expect(await screen.findByRole('switch', { name: 'Complete without arms' })).toBeDisabled();
    expect(screen.getByText('View only')).toBeInTheDocument();
    tap(/^Seat sizes/);
    expect(screen.getByRole('button', { name: '28″' })).toBeDisabled();
  });
});
