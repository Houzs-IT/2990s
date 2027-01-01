import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';

const saveCartNow = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../lib/apiClient', () => ({ IS_HOUZS: true, houzsApiRoot: () => 'https://erp.test/api' }));
vi.mock('../lib/cart-sync', () => ({ saveCartNow }));
import { MaintenanceNotice } from './MaintenanceNotice';

const T0 = Date.parse('2030-01-08T14:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const closing = (startsAt: number, state: 'soon' | 'closed') => ({
  state, startsAt: iso(startsAt), serverClosesAt: iso(startsAt + 90_000), expectedEndAt: iso(startsAt + 30 * MIN), note: { en: '', zh: '' },
});
let answer: Record<string, unknown> | null;
let finish: () => void;

function Form() {
  const order = useMutation({ mutationFn: () => new Promise<void>((done) => { finish = done; }) });
  return <><input aria-label="Name" /><button onClick={() => order.mutate()}>Save order</button></>;
}
const open = (path = '/cart') => render(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[path]}><MaintenanceNotice /><Form /></MemoryRouter>
  </QueryClientProvider>,
);
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const covered = () => screen.queryByText('Under maintenance') !== null;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  saveCartNow.mockClear();
  answer = { state: 'open' };
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (!answer) throw new TypeError('offline');
    return Response.json({ ...answer, now: iso(Date.now()) });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the tablet while the Houzs ERP is under maintenance', () => {
  it('shows nothing while it is open, or before any answer', async () => {
    answer = null;
    open();
    await pass(31_000);
    expect(screen.queryByRole('status')).toBeNull();
    answer = { state: 'open' };
    await pass(31_000);
    expect(screen.queryByRole('status')).toBeNull();
    expect(covered()).toBe(false);
  });

  it('warns, covers, and opens by itself with what was typed', async () => {
    answer = closing(T0 + 5 * MIN, 'soon');
    open();
    await pass(1_000);
    expect(screen.getByRole('status')).toHaveTextContent('This system closes for maintenance at 22:05.');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'half a name' } });
    await pass(5 * MIN);
    expect(covered()).toBe(true);
    expect(screen.getByText(/Expected to reopen around 22:35/)).toBeInTheDocument();
    answer = null;
    await pass(31_000);
    expect(covered()).toBe(true);
    expect(saveCartNow).not.toHaveBeenCalled();
    answer = { state: 'open' };
    await pass(31_000);
    expect(covered()).toBe(false);
    expect(screen.getByLabelText('Name')).toHaveValue('half a name');
    expect(saveCartNow).toHaveBeenCalledTimes(1);
  });

  it('waits for an order that is being saved, and no longer than the ERP does', async () => {
    answer = closing(T0 + 10_000, 'soon');
    open();
    await pass(1_000);
    fireEvent.click(screen.getByText('Save order'));
    await pass(20_000);
    expect(covered()).toBe(false);
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(1_000); });
    expect(covered()).toBe(false);
    await pass(4_000);
    expect(covered()).toBe(true);
  });

  it('covers when the ERP closes even if a save never ends', async () => {
    answer = closing(T0 + 10_000, 'soon');
    open();
    await pass(1_000);
    fireEvent.click(screen.getByText('Save order'));
    await pass(100_000);
    expect(covered()).toBe(true);
  });

  it('says that typing is kept, but not on the sign-in page', async () => {
    answer = closing(T0 - MIN, 'closed');
    open();
    await pass(1_000);
    expect(screen.getByText(/What you typed is still here/)).toBeInTheDocument();
    cleanup();
    open('/login');
    await pass(1_000);
    expect(covered()).toBe(true);
    expect(screen.queryByText(/What you typed is still here/)).toBeNull();
  });

  it('leaves a customer\'s story link alone', async () => {
    answer = closing(T0 - MIN, 'closed');
    open('/story/abc');
    await pass(1_000);
    expect(covered()).toBe(false);
  });
});
