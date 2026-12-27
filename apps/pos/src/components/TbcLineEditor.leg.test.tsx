import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

// Houzs keeps a sofa's leg as legHeight, whatever name the POS sent it under. The
// editor read only the POS's own name, so every sofa on a placed order showed its
// leg as still to confirm (found on live orders, 2026-12-26).
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../simulation/api');
  const authedFetchRaw = (path: string, init?: RequestInit) => handleSimulationRequest(`http://localhost/api/scm${path}`, init);
  return {
    ...(await original<object>()), authedFetchRaw,
    authedFetch: async (path: string, init?: RequestInit) => {
      const r = await authedFetchRaw(path, init);
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
  };
});

import { TbcLineEditor, type TbcEditTarget } from './TbcLineEditor';

afterEach(cleanup);

const sofa = (variants: Record<string, unknown>): TbcEditTarget => ({
  itemId: 'line-1', itemCode: 'BOOQIT-1A(LHF)', itemGroup: 'sofa', qty: 1, unitPriceCenti: 100_000, discountCenti: 0, variants: { buildKey: 'build-1', seatHeight: '28', ...variants },
  isSofaBuild: true, isPwp: false, buildTotalCenti: 200_000, buildCells: [{ moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 }, { moduleId: '1A(RHF)', x: 95, y: 0, rot: 0 }],
});

it.each([
  ['as Houzs keeps it', { legHeight: '6' }, '6'], ['as the POS sent it', { sofaLegHeight: '6' }, '6'], ['left to confirm', {}, ''],
])('shows the leg a sofa on an order has: %s', async (_how, variants, shown) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><TbcLineEditor docNo="DEMO-SO-0000" target={sofa(variants)} onSaved={() => {}} onClose={() => {}} /></MemoryRouter>
    </QueryClientProvider>,
  );
  const leg = await screen.findByLabelText<HTMLSelectElement>('Leg height');
  await waitFor(() => expect([...leg.options].map((o) => o.value)).toContain('6'));
  expect(leg.value).toBe(shown);
});
