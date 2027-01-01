import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('./auth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('./apiClient', () => ({ authedFetchRaw: api, API_URL: 'https://example.test/api' }));

import { useCart, type CartLine } from '../state/cart';
import { saveCartNow, useCartSync } from './cart-sync';
import { openedAgain } from './houzs-opens';

const line = (key: string): CartLine => ({
  key, qty: 1,
  config: { kind: 'flat', productId: `mfg-${key}`, productName: key, category: 'ACCESSORY', total: 50, summary: key },
});
const add = (key: string) => useCart.setState({ lines: [...useCart.getState().lines, line(key)] });

/** What the server holds, and how it answers a save. */
let server: { lines: CartLine[]; save: () => Promise<number> | number };
const saves = () => api.mock.calls.filter(([, init]) => init?.method === 'PUT').length;
const keys = (lines: CartLine[]) => lines.map((l) => l.key);

const open = async (loads = true) => {
  const hook = renderHook(({ user }: { user: string | null }) => useCartSync(user), { initialProps: { user: 'ana' as string | null } });
  await waitFor(() => expect(api).toHaveBeenCalled());
  if (loads) await waitFor(() => expect(keys(useCart.getState().lines)).toEqual(keys(server.lines)));
  // The load marks the cart as saved one step after showing it.
  await Promise.resolve();
  return hook;
};

beforeEach(() => {
  useCart.getState().clear();
  server = { lines: [line('sofa')], save: () => 200 };
  api.mockReset().mockImplementation(async (_path: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return new Response(JSON.stringify({ lines: server.lines, sourceQuoteId: null }));
    const { lines } = JSON.parse(String(init.body)) as { lines: CartLine[] };
    const status = await server.save();
    if (status === 200) server.lines = lines;
    return new Response('{}', { status });
  });
});
afterEach(cleanup);

describe('saveCartNow: may the page reload without losing anything from the cart?', () => {
  it('sends an item added a moment ago, without waiting for the usual pause', async () => {
    await open();
    add('pillow');

    expect(await saveCartNow()).toBe(true);
    expect(keys(server.lines)).toEqual(['sofa', 'pillow']);
  });

  it('writes nothing when nothing changed here, so another tablet\'s newer cart stays', async () => {
    await open();
    server.lines = [line('sofa'), line('added-on-another-tablet')];

    expect(await saveCartNow()).toBe(true);
    expect(saves()).toBe(0);
  });

  it('says no while the server refuses the cart', async () => {
    await open();
    server.save = () => 409;
    add('pillow');

    expect(await saveCartNow()).toBe(false);
  });

  it('says no when the cart could not be sent at all', async () => {
    await open();
    server.save = () => { throw new TypeError('Failed to fetch'); };
    add('pillow');

    expect(await saveCartNow()).toBe(false);
  });

  it('after an order, waits for the emptied cart to land: a reload would bring the order\'s items back', async () => {
    await open();
    let land = (_status: number) => {};
    server.save = () => new Promise<number>((r) => { land = r; });
    useCart.getState().clear();

    const saved = saveCartNow();
    let done = false;
    void saved.then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);

    land(200);
    expect(await saved).toBe(true);
    expect(server.lines).toEqual([]);
    expect(saves()).toBe(1);
  });

  it('never lets an older cart that is still on its way land after a newer one', async () => {
    await open();
    const landed: string[][] = [];
    let slow = true;
    server.save = async () => {
      if (slow) { slow = false; await new Promise((r) => setTimeout(r, 60)); }
      landed.push(['saved']);
      return 200;
    };
    useCart.getState().clear(); // sent at once, and slow
    add('pillow');

    expect(await saveCartNow()).toBe(true);
    expect(landed).toHaveLength(2);
    expect(keys(server.lines)).toEqual(['pillow']);
  });

  it('an account whose cart the server never keeps is held only while there is something in it', async () => {
    server = { lines: [], save: () => 409 };
    await open();
    add('pillow');
    expect(await saveCartNow()).toBe(false);

    useCart.setState({ lines: [] });
    expect(await saveCartNow()).toBe(true);
  });

  it('before the saved cart has loaded it never writes, and holds items added meanwhile', async () => {
    api.mockImplementation(() => new Promise(() => {}));
    await open(false);
    expect(await saveCartNow()).toBe(true);

    add('pillow');
    expect(await saveCartNow()).toBe(false);
    expect(saves()).toBe(0);
  });

  it('with nobody signed in there is nothing to save', async () => {
    const hook = await open();
    hook.rerender({ user: null });

    expect(await saveCartNow()).toBe(true);
    expect(saves()).toBe(0);
  });
});

describe('the ERP opens again after maintenance', () => {
  it('loads the cart that could not be loaded while it was closed', async () => {
    api.mockImplementationOnce(async () => new Response('{}', { status: 503 }));
    await open(false);
    expect(useCart.getState().lines).toEqual([]);

    act(openedAgain);

    await waitFor(() => expect(keys(useCart.getState().lines)).toEqual(['sofa']));
  });

  it('keeps a cart begun here after the load failed', async () => {
    api.mockImplementationOnce(async () => new Response('{}', { status: 500 }));
    await open(false);
    add('pillow');

    act(openedAgain);
    await Promise.resolve();

    expect(keys(useCart.getState().lines)).toEqual(['pillow']);
  });

  it('keeps a loaded cart as it is here', async () => {
    await open();
    add('pillow');

    act(openedAgain);
    await Promise.resolve();

    expect(keys(useCart.getState().lines)).toEqual(['sofa', 'pillow']);
  });
});
