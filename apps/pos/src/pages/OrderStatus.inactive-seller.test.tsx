// My orders › a salesperson who resigned (owner 2026-12-30): their account stays off, and they
// are in the picker for a period they have orders in.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ asked: [] as string[], thisMonth: '' }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, signOut: async () => {} }) }));
vi.mock('../lib/houzs-perms', async (original) => ({ ...(await original<object>()), useHasPerm: () => true, useCanViewAllSales: () => true }));
vi.mock('../lib/staff', async (original) => ({ ...(await original<object>()), useSalesStaff: () => ({ data: [{ id: 's-kris', name: 'Kris' }] }) }));
vi.mock('../lib/apiClient', async (original) => ({
  ...(await original<object>()),
  authedFetch: async (path: string) => {
    api.asked.push(path);
    if (path === '/staff') return { staff: [{ id: 's-kris', name: 'Kris', active: true }, { id: 's-scarlett', name: 'Scarlett', active: false }] };
    if (path.startsWith('/mfg-sales-orders?')) {
      const salesOrders = path.includes(`from=${api.thisMonth}`) ? [{ doc_no: 'A', salesperson_id: 's-scarlett', status: 'CONFIRMED', on_hold: false }] : [];
      return { salesOrders, total: salesOrders.length };
    }
    return { salesOrders: [] };
  },
  authedFetchRaw: async (path: string) => { api.asked.push(path); return Response.json({ salesOrders: [] }); },
}));

import { OrderStatus } from './OrderStatus';

beforeEach(() => {
  api.asked = [];
  api.thisMonth = `${new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7)}-01`;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  sessionStorage.setItem('pos-orders-unlocked-v2:demo-sales', '1');
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('lists a switched-off salesperson with orders in the period, and keeps them while picked', async () => {
  const router = createMemoryRouter([{ path: '/my-orders', element: <OrderStatus /> }], { initialEntries: ['/my-orders'] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole('option', { name: 'Scarlett (Inactive)' });
  const picker = screen.getByLabelText('Filter by salesperson');

  // Not picked: a month without their orders does not list them.
  fireEvent.click(screen.getByLabelText('Previous month'));
  await waitFor(() => expect(screen.queryByRole('option', { name: 'Scarlett (Inactive)' })).not.toBeInTheDocument());
  fireEvent.click(screen.getByLabelText('Next month'));
  await screen.findByRole('option', { name: 'Scarlett (Inactive)' });

  // Picked: the board is asked for theirs, and the pick stays in that month.
  fireEvent.change(picker, { target: { value: 's-scarlett' } });
  await waitFor(() => expect(api.asked.some((p) => p.startsWith('/mfg-sales-orders/mine') && p.includes('salesperson=s-scarlett'))).toBe(true));
  fireEvent.click(screen.getByLabelText('Previous month'));
  expect(picker).toHaveValue('s-scarlett');
  expect(screen.getAllByRole('option', { name: 'Scarlett (Inactive)' })).toHaveLength(1);

  // Someone else picked: gone again.
  fireEvent.change(picker, { target: { value: 'all' } });
  await waitFor(() => expect(screen.queryByRole('option', { name: 'Scarlett (Inactive)' })).not.toBeInTheDocument());
}, 20_000);
