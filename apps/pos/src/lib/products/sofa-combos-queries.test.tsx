import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('../apiClient', () => ({ IS_HOUZS: true, authedFetch: mocks.authedFetch }));

import { useDeleteSofaCombo, type SofaComboRule } from './sofa-combos-queries';

/* An edit adds a version of a combo and a delete retires one, so deleting used to
   put the version before it back on sale: 8212's 7FT + 6FT took three deletes on
   2026-12-25, and a Price 1 deleted on its own would come back with the combo. */
const version = (id: string, over: Partial<SofaComboRule> = {}) => ({
  id, baseModel: '8212', modules: [['6FT'], ['7FT']], accessories: [{ modelId: 'sb03', qty: 3 }], tier: 'PRICE_1',
  customerId: null, effectiveFrom: '2026-12-17', deletedAt: null, ...over,
}) as SofaComboRule;
const live = version('live');
const remove = () => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useDeleteSofaCombo(), { wrapper }).result.current.mutateAsync(live);
};
const deleted = () => mocks.authedFetch.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([path]) => path.split('/').at(-1));

beforeEach(() => { mocks.authedFetch.mockReset(); });

describe('deleting a combo', () => {
  it('retires every version of that set, and the one on sale last', async () => {
    mocks.authedFetch.mockImplementation(async (path: string) => (path.includes('/history')
      ? { rules: [version('scheduled', { effectiveFrom: '2099-01-01' }), live, version('gone', { deletedAt: '2026-12-20' }), version('first')] }
      : undefined));
    await remove();
    const asked = new URL(`http://x${mocks.authedFetch.mock.calls[0]![0]}`);
    expect(asked.pathname).toBe('/pos-pools/sofa-combos/history');
    expect(JSON.parse(asked.searchParams.get('accessories')!)).toEqual(live.accessories); // this set, not the bare one
    expect(deleted()).toEqual(['scheduled', 'first', 'live']);
  });

  it('leaves the combo on sale when a version could not be retired', async () => {
    mocks.authedFetch.mockImplementation(async (path: string) => {
      if (path.includes('/history')) return { rules: [live, version('first')] };
      throw new Error('offline');
    });
    await expect(remove()).rejects.toThrow('offline');
    expect(deleted()).toEqual(['first']);
  });

  it('still retires the one on the card when the list no longer has it', async () => {
    mocks.authedFetch.mockImplementation(async (path: string) => (path.includes('/history') ? { rules: [] } : undefined));
    await remove();
    expect(deleted()).toEqual(['live']);
  });
});
