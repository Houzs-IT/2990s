// What a reload onto a new version must give back: the person who was signed in and their cart.
// Both are what lets the POS reload while someone is signed in.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const server = vi.hoisted(() => ({ cart: { lines: [] as unknown[], sourceQuoteId: null as string | null } }));
vi.mock('./apiClient', () => ({
  API_URL: 'https://erp.test',
  authedFetchRaw: vi.fn(async (_path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') server.cart = JSON.parse(String(init.body));
    return new Response(JSON.stringify(server.cart), { headers: { 'content-type': 'application/json' } });
  }),
}));
vi.mock('./supabase', () => ({ supabase: {} }));

/** One load of the page: fresh modules, so nothing is left in memory from the last. */
async function load() {
  vi.resetModules();
  const { AuthProvider, useAuth } = await import('./auth');
  const { CartSync, saveCartNow } = await import('./cart-sync');
  const { useCart } = await import('../state/cart');
  const Who = () => <p>{useAuth().user?.id ?? 'signed out'}</p>;
  await act(async () => { render(<AuthProvider><CartSync /><Who /></AuthProvider>); });
  return { useCart, saveCartNow };
}

beforeEach(() => {
  localStorage.clear();
  server.cart = { lines: [], sourceQuoteId: null };
  vi.stubEnv('VITE_BACKEND_TARGET', 'houzs');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('a reload of the POS', () => {
  it('keeps the salesperson signed in and the cart as it was a moment before', async () => {
    localStorage.setItem('houzs-pos-token', 'token-for-test');
    localStorage.setItem('houzs-pos-staff-id', 'staff-demo');
    const before = await load();
    const line = { key: 'cfg-demo', qty: 2, config: { kind: 'flat', productId: 'demo', name: 'Demo pillow', total: 10 } };
    act(() => { before.useCart.getState().restore([line as never]); });
    await act(async () => { expect(await before.saveCartNow()).toBe(true); });
    cleanup();

    const after = await load();
    expect(screen.getByText('staff-demo')).toBeInTheDocument();
    expect(after.useCart.getState().lines).toEqual([line]);
  });
});
