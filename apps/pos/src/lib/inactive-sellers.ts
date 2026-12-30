import { useQuery } from '@tanstack/react-query';
import { readCommissionRevenue, type Read } from '@2990s/shared/pos/commission-orders';
import { authedFetch } from './apiClient';
import type { SalespersonOption } from './salesperson-picker';

/**
 * The salespeople whose account is switched off but who have an order dated in the
 * period, for My orders' picker (owner 2026-12-30: a salesperson resigned, and their
 * orders still have to be looked up). Only for looking: a new order's Salesperson list
 * stays active people.
 *
 * The orders are the Commission report's own read, so the two name the same people.
 * "Inactive", not "Resigned": /staff says only that the account is off, and some are
 * old duplicates of someone who still works here.
 */
export async function readInactiveSellers(read: Read, from: string | null, to: string | null): Promise<SalespersonOption[]> {
  const { staff } = await read<{ staff?: Array<{ id: string; name: string; active?: boolean }> }>('/staff');
  const off = (staff ?? []).filter((s) => s.active === false);
  if (off.length === 0) return [];
  const { orders } = await readCommissionRevenue(read, async () => [], from ?? '2000-01-01', to ?? '2099-12-31');
  const sold = new Set(orders.map((o) => o.salespersonId));
  return off.filter((s) => sold.has(s.id)).map((s) => ({ id: s.id, name: s.name, inactive: true }));
}

export function useInactiveSellers(period: { from: string | null; to: string | null }, enabled: boolean) {
  return useQuery<SalespersonOption[]>({
    queryKey: ['pos', 'inactive-sellers', period.from, period.to],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: () => readInactiveSellers(authedFetch, period.from, period.to),
  });
}
