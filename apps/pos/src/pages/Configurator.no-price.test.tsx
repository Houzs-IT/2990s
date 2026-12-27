// A mattress size without a selling price, on the practice server. Until 2026-12-27 it read "RM 0"
// and went into the cart at that.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubEnv('VITE_BACKEND_TARGET', 'houzs'); vi.stubEnv('VITE_HOUZS_API_URL', 'http://localhost/api/scm'); vi.stubEnv('VITE_API_URL', 'http://localhost/api'); });
vi.mock('../lib/supabase', () => ({ supabase: null }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, loading: false }) }));
vi.mock('../components/Topbar', () => ({ Topbar: ({ rightSlot }: { rightSlot?: ReactNode }) => <header>{rightSlot}</header> }));

import { handleSimulationRequest, resetSimulation } from '../simulation/api';
import { useCart } from '../state/cart';
import { Configurator } from './Configurator';

const QUEEN = 'mfg-demo-akka-q';
const price = (sellPriceSen: number | null) => handleSimulationRequest(`http://localhost/api/scm/mfg-products/${QUEEN}`, { method: 'PATCH', body: JSON.stringify({ sellPriceSen }) });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('houzs-pos-token', 'practice');
  localStorage.setItem('houzs-pos-staff-id', 'demo-sales');
  resetSimulation();
  useCart.setState({ lines: [] });
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => handleSimulationRequest(url, init));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={createMemoryRouter([{ path: '/configure/:productId', element: <Configurator /> }, { path: '*', element: null }], { initialEntries: [`/configure/${QUEEN}`] })} />
    </QueryClientProvider>,
  );
  return { queen: await screen.findByRole('button', { name: /^Queen/ }, { timeout: 5_000 }), king: screen.getByRole('button', { name: /^King/ }) };
};
const add = () => screen.getAllByRole('button', { name: '+ Add to Cart' })[0]!;
const tap = (e: HTMLElement) => act(async () => { fireEvent.click(e); });

describe('a mattress size without a price', () => {
  it('says so and cannot be sold; one with a price is sold as before', async () => {
    await price(null);
    const { queen, king } = await open();
    expect(queen).toHaveTextContent('No price yet');
    await tap(queen);
    expect(screen.getByText(/Queen has no selling price yet, so it can’t be sold/)).toBeInTheDocument();
    expect(add()).toBeDisabled();
    await tap(king);
    expect(screen.queryByText(/has no selling price yet/)).toBeNull();
    expect(add()).toBeEnabled();
    await tap(add());
    expect(useCart.getState().lines.map((l) => l.config.total)).toEqual([2990]);
  });

  it('can still be given with a voucher that makes it free', async () => {
    await price(null);
    const { queen } = await open();
    await tap(queen);
    fireEvent.change(screen.getByLabelText('Insert PWP Code'), { target: { value: 'PROMO-DEMO-MATT' } });
    await tap(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(add()).toBeEnabled());
    expect(screen.queryByText(/has no selling price yet/)).toBeNull();
    await tap(add());
    expect(useCart.getState().lines.map((l) => [l.config.total, (l.config as { pwpCode?: string }).pwpCode])).toEqual([[0, 'PROMO-DEMO-MATT']]);
  });
});
