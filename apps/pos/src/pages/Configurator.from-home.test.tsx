// Choose layout opened by "Start from this layout" (owner 2027-01-01), on the practice server.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { startQuery, type HomeSofa } from '@2990s/shared/pos/start-from-home';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubEnv('VITE_BACKEND_TARGET', 'houzs'); vi.stubEnv('VITE_HOUZS_API_URL', 'http://localhost/api/scm'); vi.stubEnv('VITE_API_URL', 'http://localhost/api'); });
vi.mock('../lib/supabase', () => ({ supabase: null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, loading: false }) }));
vi.mock('../components/Topbar', () => ({ Topbar: ({ centerSlot, rightSlot }: { centerSlot?: ReactNode; rightSlot?: ReactNode }) => <header>{centerSlot}{rightSlot}</header> }));

import { handleSimulationRequest, resetSimulation } from '../simulation/api';
import { useCart } from '../state/cart';
import type { SofaConfigSnapshot } from '../state/cart';
import { Configurator } from './Configurator';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('houzs-pos-token', 'practice');
  localStorage.setItem('houzs-pos-staff-id', 'demo-sales');
  resetSimulation();
  useCart.setState({ lines: [] });
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => handleSimulationRequest(url, init));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The Model's own answer comes in last, when the page has everything else. */
const modelLast = () => vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
  if (/mfg-catalog.*baseModel=/.test(String(url))) await new Promise((r) => setTimeout(r, 150));
  return handleSimulationRequest(url, init);
});
const open = (sofa: HomeSofa, sku = 'mfg-demo-norda-0', wrapper?: typeof StrictMode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouterProvider router={createMemoryRouter([{ path: '/configure/:productId', element: <Configurator /> }, { path: '*', element: null }], { initialEntries: [`/configure/${sku}?${startQuery(sofa)}`] })} />
  </QueryClientProvider>, wrapper && { wrapper },
);
const line = (text: RegExp) => screen.findByText(text, undefined, { timeout: 5_000 });
const size = () => screen.getAllByRole('tab', { selected: true }).map((t) => t.textContent).slice(0, 2);

it('opens with the sofa on the canvas in its size and fabric, ready to be sold at today’s price', async () => {
  open({ parts: ['2A(LHF)', 'L(RHF)'], seatSize: '30', fabricCode: 'CG-002', colour: 'CG-002 Sand' });
  expect(await line(/^From a customer’s home/)).toHaveTextContent('From a customer’s home: 2A + L, 30″, CG-002 Sand.');
  expect([size(), screen.getByText('2 modules')]).toEqual([['30"', 'Customize'], expect.anything()]);
  const add = screen.getAllByRole('button', { name: /add to cart/i })[0]!;
  await waitFor(() => expect(add).toBeEnabled());
  await act(async () => { fireEvent.click(add); });
  const config = useCart.getState().lines[0]!.config as SofaConfigSnapshot;
  expect(config).toMatchObject({ depth: '30', colourId: 'CG-002', colourLabel: 'CG-002 Sand', total: 4980 });
  expect(config.cells!.map((c) => c.moduleId)).toEqual(['2A(LHF)', 'L(RHF)']);
});

it('keeps the seat size of the home when the page is opened cold, and the Model is read last', async () => {
  modelLast();
  open({ parts: ['2A(LHF)', 'L(RHF)'], seatSize: '30', fabricCode: 'CG-002' });
  await line(/^From a customer’s home/);
  expect(size()).toEqual(['30"', 'Customize']);
  await waitFor(() => expect(screen.getAllByRole('button', { name: /add to cart/i })[0]).toBeEnabled());
});

it('puts the sofa down once, also where the canvas tidies it on opening', async () => {
  // Strict mode runs every effect twice: the tidying used to add its two modules again, at twice the price.
  open({ parts: ['2A(LHF)', '1A(RHF)'], seatSize: '28', fabricCode: 'LFL-01' }, 'mfg-demo-booqit-0', StrictMode);
  await line(/^From a customer’s home/);
  const add = screen.getAllByRole('button', { name: /add to cart/i })[0]!;
  await waitFor(() => expect(add).toBeEnabled());
  expect(screen.getByRole('heading', { name: '2 modules' })).toBeInTheDocument();
  await act(async () => { fireEvent.click(add); });
  expect(useCart.getState().lines.map((l) => l.config.total)).toEqual([6980]);
});

it('has nothing to tap until the sofa is on the canvas', async () => {
  modelLast();
  open({ parts: ['2A(LHF)', 'L(RHF)'], seatSize: '30', fabricCode: 'CG-002' });
  expect(await line(/^Putting the sofa on the canvas/)).toBeInTheDocument();
  expect([screen.queryByText('CG'), screen.queryByText('Modules')]).toEqual([null, null]);
  await line(/^From a customer’s home/);
  expect(screen.queryByText(/^Putting the sofa/)).toBeNull();
});

it('says what is on the canvas when that is not the layout of the home any more', async () => {
  // The canvas makes a 2A + 1A the 1A + 2A that the factory knows.
  open({ parts: ['2A(LHF)', '1A(RHF)'], seatSize: '28' }, 'mfg-demo-booqit-0');
  await waitFor(async () => expect(await line(/^From a customer’s home/)).toHaveTextContent('From a customer’s home: 2A + 1A, 28″. Now on the canvas: 1A + 2A.'));
});

it('opens as usual when today’s prices cannot be read', async () => {
  vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => (/sofa-combos/.test(String(url)) ? Response.json({ error: 'down' }, { status: 503 }) : handleSimulationRequest(url, init)));
  open({ parts: ['1A(LHF)', '2A(RHF)'], seatSize: '26', fabricCode: 'CG-001' });
  // A sofa that is sold only as a set is not "not sold" because the sets could not be read.
  expect(await line(/could not be put on the canvas/)).toHaveTextContent('1A + 2A, 26″, CG-001 could not be put on the canvas, because today’s prices could not be read.');
  expect(screen.queryByText(/Not sold now/)).toBeNull();
});

it('leaves the fabric open when it is not sold any more, and says so', async () => {
  open({ parts: ['2S'], seatSize: '30', fabricCode: 'EZ005', colour: 'EZ005 Clay' });
  expect(await line(/^From a customer’s home/)).toHaveTextContent('From a customer’s home: 2S, 30″. EZ005 Clay is not sold for NORDA now. Choose a fabric.');
  const add = screen.getAllByRole('button', { name: /add to cart/i })[0]!;
  await waitFor(() => expect(add).toBeEnabled());
  await act(async () => { fireEvent.click(add); });
  expect(useCart.getState().lines[0]!.config).toMatchObject({ depth: '30', total: 2790, fabricId: undefined });
});

it('opens as usual, with the reason, when it is not sold by then', async () => {
  open({ parts: ['2A(LHF)', 'L(RHF)'], seatSize: '36', fabricCode: 'CG-002' });
  expect(await line(/^Not sold now\./)).toHaveTextContent('36″ has no price for NORDA.');
  expect(size()[1]).toBe('Quick Pick');
});
