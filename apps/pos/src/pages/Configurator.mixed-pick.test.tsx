// A Quick Pick saved in two seat sizes, on the practice server (owner 2027-01-01). 8213's is
// 1B 36" + L 32" at its combo price. At 32" the page priced it as a 32" sofa, by the piece, for more.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubEnv('VITE_BACKEND_TARGET', 'houzs'); vi.stubEnv('VITE_HOUZS_API_URL', 'http://localhost/api/scm'); vi.stubEnv('VITE_API_URL', 'http://localhost/api'); });
vi.mock('../lib/supabase', () => ({ supabase: null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, loading: false }) }));
vi.mock('../components/Topbar', () => ({ Topbar: ({ centerSlot, rightSlot }: { centerSlot?: ReactNode; rightSlot?: ReactNode }) => <header>{centerSlot}<div data-testid="total">{rightSlot}</div></header> }));

import { handleSimulationRequest, resetSimulation } from '../simulation/api';
import { useCart } from '../state/cart';
import { Configurator } from './Configurator';

const send = async (path: string, method = 'GET', body?: unknown) =>
  (await handleSimulationRequest(`http://localhost/api/scm${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })).json();

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem('houzs-pos-token', 'practice');
  localStorage.setItem('houzs-pos-staff-id', 'demo-sales');
  localStorage.setItem('2990:simulation:persona', 'director'); // who may save a pick for everyone
  resetSimulation();
  useCart.setState({ lines: [] });
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => handleSimulationRequest(url, init));
  const { model } = await send('/product-models/demo-model-booqit');
  await send('/product-models/demo-model-booqit', 'PATCH', { allowed_options: { ...model.allowed_options, mixed_seat_sizes: true } });
  await send('/pos-pools/sofa-combos', 'POST', { baseModel: 'BOOQIT', modules: [['1A(LHF)'], ['2A(RHF)']], tier: 'PRICE_2', sellingPricesByHeight: { '28_24': 250000 }, effectiveFrom: '2026-12-31' });
  await send('/sofa-quick-picks', 'POST', {
    baseModel: 'BOOQIT', modules: [['1A(LHF)'], ['2A(RHF)']], depth: '28', label: 'Two sizes',
    layout: { cells: [{ id: 'a', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 }, { id: 'b', moduleId: '2A(RHF)', x: 105, y: 0, rot: 0, depth: '24' }], accessories: [] },
  });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const tap = (e: HTMLElement) => act(async () => { fireEvent.click(e); });
const size = (d: string) => screen.getAllByRole('tab', { name: `${d}"` })[0]!; // a phone has its own row of them

it('has the one price of the sizes it was saved in, and another size puts it down', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={createMemoryRouter([{ path: '/configure/:productId', element: <Configurator /> }, { path: '*', element: null }], { initialEntries: ['/configure/mfg-demo-booqit-0'] })} />
    </QueryClientProvider>,
  );
  const card = await screen.findByRole('button', { name: 'Select Two sizes' }, { timeout: 15_000 });
  const total = screen.getByTestId('total');
  // The page opens at the smallest size, and the card says what it will cost.
  expect(size('24')).toHaveAttribute('aria-selected', 'true');
  await waitFor(() => expect(card).toHaveTextContent('RM2,500'));

  await tap(card);
  expect(size('28')).toHaveAttribute('aria-selected', 'true');
  expect(total).toHaveTextContent('RM2,500');

  await tap(size('24'));
  expect(card).toHaveTextContent('RM2,500');
  expect(card).toHaveAttribute('aria-pressed', 'false');
  expect(total).not.toHaveTextContent(/RM\d/);
  expect(screen.queryAllByRole('button', { name: '+ Add to Cart' }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);

  // A pick of one size still takes whatever size is chosen.
  await tap(screen.getAllByRole('button', { name: /^Select / }).find((b) => b !== card)!);
  await tap(size('24'));
  expect(total).toHaveTextContent('RM2,990');

  await tap(card);
  expect(total).toHaveTextContent('RM2,500');
}, 30_000);
