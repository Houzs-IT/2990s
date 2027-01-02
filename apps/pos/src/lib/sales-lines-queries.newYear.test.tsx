// Marketing › Sales analysis on a screen left on over New Year (owner 2027-01-02).
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));
vi.mock('./apiClient', async (original) => ({
  ...(await original<object>()),
  authedFetchRaw: async () => Response.json({ lines: [{ docNo: 'DEMO-1', category: 'SOFA', soDate: '2026-10-05', qty: 1, totalSen: 100 }] }),
}));

import { dnum, presets, rangeIn } from '../components/marketing/sales-model';
import { useSalesLines } from './sales-lines-queries';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T15:59:30Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const days = (r: { d0: number; d1: number }) => [r.d0, r.d1];

it('reaches 1 January, keeps a preset the preset it was, and any other range as picked', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSalesLines(false, true), { wrapper });
  await waitFor(() => expect(result.current.data?.d1).toBe(dnum(2026, 12, 31)));
  const was = result.current.data!;

  vi.setSystemTime(new Date('2026-12-31T16:01:00Z'));
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(() => expect(result.current.data?.d1).toBe(dnum(2027, 1, 1)));
  const now = result.current.data!;

  const thisMonth = presets(was).find((p) => p[0] === 'This month')!;
  expect(days(rangeIn(now, was, { d0: thisMonth[1], d1: thisMonth[2] }))).toEqual([dnum(2027, 1, 1), dnum(2027, 1, 1)]);
  expect(days(rangeIn(now, was, { d0: was.d0, d1: was.d1 }))).toEqual([now.d0, now.d1]);
  expect(days(rangeIn(now, was, { d0: dnum(2026, 10, 3), d1: dnum(2026, 10, 9) }))).toEqual([dnum(2026, 10, 3), dnum(2026, 10, 9)]);
});
