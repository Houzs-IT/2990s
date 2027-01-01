// @ts-expect-error tests run in Node, while this project's types are the browser's
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';

const saveCartNow = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../lib/apiClient', () => ({ IS_HOUZS: true, houzsApiRoot: () => 'https://erp.test/api' }));
vi.mock('../lib/cart-sync', () => ({ saveCartNow }));
import { noteRefusal } from '../lib/houzs-refused';
import { clearHouzsToken, setHouzsToken } from '../lib/houzsSession';
import { MaintenanceNotice } from './MaintenanceNotice';

const T0 = Date.parse('2030-01-08T14:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const closing = (startsAt: number, state: 'soon' | 'closed') => ({
  state, startsAt: iso(startsAt), serverClosesAt: iso(startsAt + 90_000), expectedEndAt: iso(startsAt + 30 * MIN), note: { en: 'Invented note.', zh: '' },
});
const line = () => screen.queryByRole('status')?.textContent?.replace(/\u00a0/g, ' ') ?? null;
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
  localStorage.clear();
  setHouzsToken('made-up');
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
    expect(line()).toBe('Save your work now. Maintenance starts at 10:05 pm.');
    expect(screen.getByText('5 min')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'half a name' } });
    await pass(5 * MIN);
    expect(covered()).toBe(true);
    expect(screen.getByText('10:35 pm')).toBeInTheDocument();
    expect(screen.getByText('Invented note.')).toBeInTheDocument();
    answer = null;
    await pass(31_000);
    expect(covered()).toBe(true);
    expect(saveCartNow).not.toHaveBeenCalled();
    answer = { state: 'open' };
    await pass(31_000);
    expect(covered()).toBe(false);
    expect(screen.getByLabelText('Name')).toHaveValue('half a name');
    expect(saveCartNow).toHaveBeenCalledTimes(1);
    expect(line()).toBe('The system is open again. Please save your work.');
    await pass(31_000);
    expect(line()).toBeNull();
  });

  it('stays under every sheet and drawer, and the headers sit below the last-minutes bar', async () => {
    answer = closing(T0 + 5 * MIN, 'soon');
    const { container } = open();
    await pass(1_000);
    expect(container.querySelector('[data-maintenance-soon]')).not.toBeNull();
    const css = (file: string) => readFileSync(`src/${file}`, 'utf8') as string;
    expect(css('main.css')).toMatch(/:root:has\(\[data-maintenance-soon\]\) \{ --top-line: calc\(68px/);
    for (const head of ['components/Topbar.module.css', 'components/phone/PhoneHeader.module.css']) expect(css(head)).toContain('top: var(--top-line);');
    const layer = Number(/\.bar \{[^}]*z-index: (\d+)/.exec(css('components/MaintenanceNotice.module.css'))?.[1]);
    const sheet = Number(/\.backdrop \{[^}]*z-index: (\d+)/.exec(css('components/CustomerOrderSheet.module.css'))?.[1]);
    expect(layer).toBeLessThan(sheet);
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

  it('says that typing is kept, but not to someone who is not signed in', async () => {
    answer = closing(T0 - MIN, 'closed');
    open();
    await pass(1_000);
    expect(screen.getByText(/What you typed is still here/)).toBeInTheDocument();
    cleanup();
    clearHouzsToken();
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

  it('tells staff days ahead; OK hides it until the next day, and a new time shows again', async () => {
    const DAY = 24 * 60 * MIN;
    const planned = (startsAt: number) => ({ state: 'open', planned: { startsAt: iso(startsAt), expectedEndAt: iso(startsAt + 180 * MIN) }, cancelled: null });
    answer = planned(T0 + 3 * DAY);
    open();
    await pass(1_000);
    expect(line()).toBe('Maintenance on Fri 11 Jan, 10:00 pm to 1:00 am. The system cannot be used then. Please finish your work before it starts.');
    fireEvent.click(screen.getByText('OK'));
    expect(line()).toBeNull();
    await pass(3 * 60 * MIN);
    expect(line()).toMatch(/^Maintenance on Fri 11 Jan/);
    fireEvent.click(screen.getByText('OK'));
    answer = planned(T0 + 2 * DAY);
    await pass(31_000);
    expect(line()).toMatch(/^Maintenance on Thu 10 Jan/);
    fireEvent.click(screen.getByText('OK'));
    answer = { state: 'open', planned: null, cancelled: { startsAt: iso(T0 + 2 * DAY), expectedEndAt: null } };
    await pass(31_000);
    expect(line()).toBe('Maintenance on Thu 10 Jan is cancelled. You can work as usual.');
  });

  it.each(['/login', '/set-password', '/product-story/abc', '/story/abc'])('keeps the line away from %s', async (path) => {
    answer = { state: 'open', planned: { startsAt: iso(T0 + 600 * MIN), expectedEndAt: null } };
    open(path);
    await pass(1_000);
    expect(line()).toBeNull();
  });

  it('says the last press was not accepted, but not when the cart was only saving itself', async () => {
    const refusal = () => Response.json({ code: 'SYSTEM_UPGRADE' }, { status: 503 });
    answer = closing(T0 - MIN, 'closed');
    open();
    await pass(1_000);
    await act(() => noteRefusal(refusal(), 'https://erp.test/api/scm/pos-cart', 'PUT'));
    await pass(1_000);
    expect(screen.queryByText(/last press was not accepted/)).toBeNull();
    await act(() => noteRefusal(refusal(), 'https://erp.test/api/scm/mfg-sales-orders', 'POST'));
    await pass(1_000);
    expect(screen.getByText(/last press was not accepted/)).toBeInTheDocument();
  });

  it('covers at once when a press is refused, without waiting for the next question', async () => {
    open();
    await pass(1_000);
    answer = closing(T0 - MIN, 'closed');
    await act(() => noteRefusal(Response.json({ code: 'SYSTEM_UPGRADE' }, { status: 503 }), 'https://erp.test/api/scm/x', 'POST'));
    await pass(1_000);
    expect(covered()).toBe(true);
  });
});
