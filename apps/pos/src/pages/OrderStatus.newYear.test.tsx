// A showroom tablet left on over the end of the year (owner 2027-01-02: "next month"
// could not be pressed to reach today).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, signOut: async () => {} }) }));
vi.mock('../lib/houzs-perms', async (original) => ({ ...(await original<object>()), useHasPerm: () => true }));
const asked: string[] = [];
vi.mock('../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../simulation/api');
  const authedFetchRaw = (path: string, init?: RequestInit) => {
    asked.push(path);
    return handleSimulationRequest(`http://localhost/api/scm${path}`, init);
  };
  return {
    ...(await original<object>()), authedFetchRaw,
    authedFetch: async (path: string, init?: RequestInit) => {
      const r = await authedFetchRaw(path, init);
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
  };
});

import { DAY_CHECK_MS } from '../hooks/useToday';
import { getSimulationSnapshot, resetSimulation } from '../simulation/api';
import { OrderStatus } from './OrderStatus';

const LAST_MINUTE_OF_2026 = new Date('2026-12-31T15:59:30Z');

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(LAST_MINUTE_OF_2026);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  sessionStorage.setItem('pos-orders-unlocked-v2:demo-sales', '1');
  resetSimulation();
  const router = createMemoryRouter([{ path: '/my-orders', element: <OrderStatus /> }], { initialEntries: ['/my-orders'] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const next = () => screen.getByRole('button', { name: 'Next month' });
const month = () => next().previousElementSibling;
const midnight = () => act(async () => { vi.advanceTimersByTime(30_000 + DAY_CHECK_MS); });

describe('My orders left on over New Year', () => {
  it('moves on to January by itself, and asks for January', async () => {
    await screen.findByRole('button', { name: 'Next month' });
    expect(month()).toHaveTextContent('December 2026');
    expect(next()).toBeDisabled();
    await midnight();
    expect(month()).toHaveTextContent('January 2027');
    expect(asked.some((p) => p.startsWith('/mfg-sales-orders/mine') && p.includes('from=2027-01-01'))).toBe(true);
  });

  it('goes from an older month up to January, and no further', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Previous month' }));
    expect(month()).toHaveTextContent('November 2026');
    await midnight();
    expect(month()).toHaveTextContent('November 2026');
    fireEvent.click(next());
    expect(month()).toHaveTextContent('December 2026');
    fireEvent.click(next());
    expect(month()).toHaveTextContent('January 2027');
    expect(next()).toBeDisabled();
  });

  it('keeps an order that was left open up to date, though it is not in the new month', async () => {
    const no = String(getSimulationSnapshot().orders[0]!.salesOrder.doc_no);
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(no) }));
    const drawer = await screen.findByRole('dialog', { name: `Order ${no}` });
    await midnight();
    await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(no) })).not.toBeInTheDocument());
    // The whole balance is paid: once the order is read again there is nothing left to collect.
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(within(drawer).queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument());
    expect(within(drawer).getByText('100% collected')).toBeInTheDocument();
  });
});
