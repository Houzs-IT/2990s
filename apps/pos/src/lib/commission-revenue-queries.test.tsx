import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCommissionRevenue } from './commission-revenue-queries';

const api = vi.hoisted(() => ({ authedFetch: vi.fn() }));
const fees = vi.hoisted(() => ({ fetchDeliveryFeeDeductions: vi.fn() }));
vi.mock('./apiClient', () => api);
vi.mock('./commission-api', () => fees);

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const order = (n: number) => ({ doc_no: `SO-${n}`, salesperson_id: 's1', status: 'CONFIRMED', so_date: '2026-12-01' });
const read = async () => {
  const { result } = renderHook(() => useCommissionRevenue('2026-11-16', '2026-12-15'), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data!;
};

beforeEach(() => {
  api.authedFetch.mockReset();
  fees.fetchDeliveryFeeDeductions.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

/* Owner 2026-12-23: a delivery fee not collected on a listed old order comes off
   its product sales and counts as service revenue; the total does not move. */
describe('delivery fees not collected', () => {
  const sold = (doc: string, goods: number, over: object = {}) => ({
    doc_no: doc, salesperson_id: 's1', status: 'CONFIRMED', so_date: '2026-12-13',
    mattress_sofa_sen: goods, bedframe_sen: 0, accessories_sen: 0, others_sen: 0, total_revenue_sen: goods, ...over,
  });
  const owed = (docNo: string, amountCenti = 25_000) => ({ docNo, amountCenti, reason: 'Delivery fee not collected' });

  it('come off the listed order only, and off the person\'s goods, not their total', async () => {
    fees.fetchDeliveryFeeDeductions.mockResolvedValue([owed('SO-1'), owed('SO-3')]);
    api.authedFetch.mockResolvedValueOnce({
      salesOrders: [sold('SO-1', 378_000), sold('SO-2', 299_000), sold('SO-3', 499_000, { status: 'CANCELLED' })], total: 3,
    });
    const out = await read();
    expect(out.orders).toMatchObject([
      { docNo: 'SO-1', goodsCenti: 353_000, totalCenti: 378_000, deliveryFee: { centi: 25_000, reason: 'Delivery fee not collected' } },
      { docNo: 'SO-2', goodsCenti: 299_000, deliveryFee: null },
    ]);
    // A cancelled order counts nothing, its deduction included.
    expect(out.byStaff.get('s1')).toMatchObject({ goodsCenti: 652_000, totalCenti: 677_000, orders: 2 });
  });

  it('never take off more than the order sold', async () => {
    fees.fetchDeliveryFeeDeductions.mockResolvedValue([owed('SO-1')]);
    api.authedFetch.mockResolvedValueOnce({ salesOrders: [sold('SO-1', 10_000)], total: 1 });
    expect((await read()).orders[0]).toMatchObject({ goodsCenti: 0, deliveryFee: { centi: 10_000 } });
  });

  it('stop the read when the list cannot be loaded, instead of paying undeducted figures', async () => {
    fees.fetchDeliveryFeeDeductions.mockRejectedValue(new Error('list down'));
    api.authedFetch.mockResolvedValue({ salesOrders: [sold('SO-1', 378_000)], total: 1 });
    const { result } = renderHook(() => useCommissionRevenue('2026-11-16', '2026-12-15'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });
});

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
