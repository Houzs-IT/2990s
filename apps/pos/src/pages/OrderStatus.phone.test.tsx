// One order on a phone (owner 2026-12-27): a page of its own with four tabs. On the tablet
// it stays the window over the board.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'demo-sales' }, signOut: async () => {} }) }));
vi.mock('../lib/houzs-perms', async (original) => ({ ...(await original<object>()), useHasPerm: () => true }));
vi.mock('../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../simulation/api');
  const authedFetchRaw = async (path: string, init?: RequestInit) => {
    const res = await handleSimulationRequest(`http://localhost/api/scm${path}`, init);
    if (!path.startsWith('/mfg-sales-orders/mine')) return res;
    // As Houzs: a Processing Date puts the order in production, and taking it off brings it back.
    const { salesOrders } = (await res.json()) as { salesOrders: { status: string; processing_date: string | null }[] };
    return Response.json({ salesOrders: salesOrders.map((o) => ({ ...o, status: o.processing_date ? 'IN_PRODUCTION' : o.status })) });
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

import { authedFetch } from '../lib/apiClient';
import { getSimulationSnapshot, resetSimulation } from '../simulation/api';
import { OrderStatus } from './OrderStatus';

const NO = 'DEMO-SO-0000';
const order = () => getSimulationSnapshot().orders[0]!.salesOrder;

let phone = true;
beforeEach(() => {
  phone = true;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query === '(max-width: 767px)', addEventListener() {}, removeEventListener() {} }));
  sessionStorage.setItem('pos-orders-unlocked-v2:demo-sales', '1');
  resetSimulation();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const board = (at = '/my-orders') => {
  const router = createMemoryRouter(
    [{ path: '/catalog', element: <p>the catalogue</p> }, { path: '/my-orders', element: <OrderStatus /> }],
    { initialEntries: ['/catalog', at], initialIndex: 1 },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
};
const opened = () => screen.findByRole('dialog', { name: `Order ${NO}` });
const open = async () => {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(NO) }));
  return opened();
};
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('an order on a phone', () => {
  it('keeps what was typed when the tab changes, and saves all of it at once', async () => {
    board();
    await open();
    fireEvent.click(tab('Customer'));
    type('Full name *', 'Tan Mei Ling');
    fireEvent.click(tab('Delivery'));
    type('Address line 1 *', '8, Jalan Baru');
    fireEvent.click(tab('Customer'));
    expect(screen.getByLabelText('Full name *')).toHaveValue('Tan Mei Ling');

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(order()).toMatchObject({ debtor_name: 'Tan Mei Ling', address1: '8, Jalan Baru' });
  });

  it('says what is still needed and goes to the tab that has it', async () => {
    board();
    await open();
    expect(tab('Items')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tab('Customer'));
    type('Email *', '');
    expect(tab('Customer')).toHaveTextContent('Needs email');

    fireEvent.click(tab('Items'));
    fireEvent.click(screen.getByRole('button', { name: 'Still needs: Customer info, Delivery date, Processing date' }));
    expect(tab('Customer')).toHaveAttribute('aria-selected', 'true');
    type('Email *', 'meiling@example.com');
    expect(tab('Customer')).toHaveTextContent('Complete');

    fireEvent.click(screen.getByRole('button', { name: 'Still needs: Delivery date, Processing date' }));
    expect(tab('Delivery')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Delivery')).toHaveTextContent('Needs date');
    type('Delivery date', '2099-02-20');
    type('Processing date', '2099-01-20');
    expect(tab('Delivery')).toHaveTextContent('Set');
    expect(screen.queryByRole('button', { name: /Still needs/ })).not.toBeInTheDocument();

    // The dates go with it, and an order that is saved is not asked about.
    fireEvent.click(screen.getByRole('button', { name: /Move to Proceed/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(`${NO} moved to Proceed`)).toBeInTheDocument();
    expect(order()).toMatchObject({ customer_delivery_date: '2099-02-20', processing_date: '2099-01-20' });

    // Moved back from the end of Items: the dates wait in their fields, and leaving does not ask.
    fireEvent.click(screen.getByRole('tab', { name: /^Proceed/ }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Move to Order placed' }));
    expect(await screen.findByRole('button', { name: /Move to Proceed/ })).toBeEnabled();
    expect(order()).toMatchObject({ customer_delivery_date: null, processing_date: null });
    expect(screen.getByLabelText('Delivery date')).toHaveValue('2099-02-20');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  /* Owner 2026-12-27: the old dates stay in their fields after Move back, and the next Save changes
     sent them, which put the order straight back into production. */
  it.each([['a phone', true], ['a tablet', false]])('saves an order that was moved back without its old dates, on %s', async (_size, isPhone) => {
    phone = isPhone;
    await authedFetch(`/mfg-sales-orders/${NO}`, { method: 'PATCH', body: JSON.stringify({ customerDeliveryDate: '2099-02-20', processingDate: '2099-01-20', address2: null, version: 1 }) });
    const DATES = 'Moving back took these dates off the order. Move to Proceed puts them back.';
    const save = () => screen.getByRole('button', { name: 'Save changes' });
    board();
    if (isPhone) fireEvent.click(await screen.findByRole('tab', { name: /^Proceed/ }));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Move to Order placed' }));
    expect(await screen.findByText(DATES)).toBeInTheDocument();
    expect(save()).toBeDisabled();

    type('Full name *', 'Tan Mei Ling');
    fireEvent.click(save());
    await waitFor(() => expect(order().debtor_name).toBe('Tan Mei Ling'));
    await waitFor(() => expect(save()).toBeDisabled());
    expect(order()).toMatchObject({ customer_delivery_date: null, processing_date: null });
    expect(screen.getByLabelText('Processing date')).toHaveValue('2099-01-20');

    // A date changed by hand is saved again, and Move to Proceed sends both either way.
    type('Delivery date', '2099-03-01');
    expect(screen.queryByText(DATES)).not.toBeInTheDocument();
    expect(save()).toBeEnabled();
    type('Delivery date', '2099-02-20');
    fireEvent.click(screen.getByRole('button', { name: /Move to Proceed/ }));
    await waitFor(() => expect(order()).toMatchObject({ customer_delivery_date: '2099-02-20', processing_date: '2099-01-20' }));
  });

  it('closes with Back, and asks first when something is not saved', async () => {
    const router = board();
    await open();
    expect(router.state.location.search).toBe(`?order=${NO}`);
    await act(() => router.navigate(-1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/my-orders');

    await open();
    fireEvent.click(tab('Customer'));
    type('Full name *', 'Tan');
    await act(() => router.navigate(-1));
    const question = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Full name *')).toHaveValue('Tan');

    await act(() => router.navigate(-1));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Discard and leave' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(router.state.location.search).toBe('');
  });

  it('opens the order in the address, also one of another month', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-05T03:00:00Z') });
    resetSimulation();
    vi.useRealTimers();
    board(`/my-orders?order=${NO}`);
    expect(await opened()).toBeInTheDocument();
  });
});

describe('the date on a payment that is recorded', () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ['02:00 on the first of a month', '2025-12-31T18:00:00Z', '2026-01-01'],
    ['07:59', '2026-03-09T23:59:00Z', '2026-03-10'],
    ['08:00', '2026-03-10T00:00:00Z', '2026-03-10'],
    ['23:59', '2026-03-10T15:59:00Z', '2026-03-10'],
  ])('is the day in Malaysia at %s', async (_time, now, day) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    resetSimulation();
    const paid = () => getSimulationSnapshot().orders[0]!.payments as { paid_at: string }[];
    const before = paid().length;
    board(`/my-orders?order=${NO}`);
    const drawer = await opened();
    fireEvent.click(tab('Payment'));
    fireEvent.click(await within(drawer).findByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(paid()).toHaveLength(before + 1));
    expect(paid().at(-1)!.paid_at).toBe(day);
  });
});

it('stays a window over the board on the tablet: no address, no tabs, the whole checklist', async () => {
  phone = false;
  const router = board();
  const drawer = await open();
  expect(router.state.location.search).toBe('');
  expect(within(drawer).queryByRole('tab')).not.toBeInTheDocument();
  expect(within(drawer).getByText('Delivery address')).toBeInTheDocument();
  type('Full name *', 'Tan');
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
