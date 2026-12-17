import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCommissionRevenue } from './commission-revenue-queries';

const api = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('./apiClient', () => api);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const order = (n: number) => ({ doc_no: `SO-${n}`, salesperson_id: 's1', status: 'CONFIRMED', so_date: '2026-12-01' });
const read = async () => {
  const { result } = renderHook(() => useCommissionRevenue('2026-11-16', '2026-12-15'), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data!;
};

beforeEach(() => { api.authedFetch.mockReset(); });
afterEach(cleanup);

describe('walking the SO pages', () => {
  it('reads every page up to the count the server gives', async () => {
    api.authedFetch
      .mockResolvedValueOnce({ salesOrders: Array.from({ length: 100 }, (_, i) => order(i)), total: 150 })
      .mockResolvedValueOnce({ salesOrders: Array.from({ length: 50 }, (_, i) => order(100 + i)), total: 150 });
    const out = await read();
    expect(out.orders).toHaveLength(150);
    expect(out.truncated).toBe(false);
  });

  it('calls a read short when the server gives no count, since it cannot be shown complete', async () => {
    // 2990's legacy list: the newest 500 whatever the range, and no `total`.
    api.authedFetch.mockResolvedValueOnce({ salesOrders: Array.from({ length: 100 }, (_, i) => order(i)) });
    const out = await read();
    expect(out.truncated).toBe(true);
  });
});
