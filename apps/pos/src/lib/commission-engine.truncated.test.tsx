import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCommissionReport } from './commission-engine';
import type { CommissionRevenue } from './commission-revenue-queries';

/* rnd 2026-12-11 #2: a locked order the capped read did not reach was carried
   as `removed`, clawing its goods back from the salesperson, and Close stayed
   open. Every input but the two order reads is a settled stub. */
const ok = <T,>(data: T) => ({ data, isLoading: false, isFetching: false, error: null });
type Reads = { own: CommissionRevenue | null; locked: CommissionRevenue | null };
const reads = vi.hoisted((): Reads => ({ own: null, locked: null }));

vi.mock('./apiClient', () => ({ authedFetch: vi.fn(), bearerToken: vi.fn() }));
vi.mock('./commission-api', () => ({
  useCommissionConfig: () => ok({
    baseBps: 100, personalKpiThresholdCenti: 0, personalKpiBonusBps: 0, showroomKpiThresholdCenti: 0,
    showroomKpiBonusBps: 0, overrideBaseBps: 0, overrideKpiBonusBps: 0, overrideMode: 'showroom',
  }),
  useCommissionProfiles: () => ok([{
    id: 'p1', staffId: 's1', staffName: 'Ann', staffCode: 'A1', tier: 'sales',
    showroomId: 'r1', showroomName: 'R1', active: true, countsTowardGroup: true,
  }]),
  useCommissionKpiItems: () => ok([]),
  useCommissionOverrideLevels: () => ok([]),
  useShowroomTargets: () => ok([]),
  usePayoutPeriod: () => ok(null),
  useKpiOrderCredits: () => ok([]),
  useLockedState: () => ok({
    landsOn: '2026-12-16', locks: [{ from: '2026-11-16', to: '2026-12-15' }],
    readFrom: '2026-11-16', readTo: '2026-12-15',
    baselines: [{ docNo: 'SO-OLD', staffId: 's1', goodsCenti: 100_000, excludedCenti: 0, kpiUnits: {} }],
  }),
}));
vi.mock('./queries', () => ({
  useMfgCatalog: () => ok([]), useFabricLibrary: () => ok([]), useFabricTierAddonConfig: () => ok(null),
  useModelFabricTierOverrides: () => ok([]), useCompartmentFabricTierOverrides: () => ok([]),
  useSpecialAddons: () => ok([]),
}));
vi.mock('./kpi-rule-targets-queries', () => ({ useKpiTargets: () => ({ options: {}, ready: {} }) }));
vi.mock('./commission-revenue-queries', () => ({
  useCommissionRevenue: (from: string) => ok(from === '2026-11-16' ? reads.locked : reads.own),
}));

const revenue = (truncated: boolean): CommissionRevenue => ({ byStaff: new Map(), orders: [], truncated });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const open = () => renderHook(() => useCommissionReport('2026-12-16', '2027-01-15'), { wrapper }).result.current;

afterEach(cleanup);

describe('a read that stopped short', () => {
  it('stops the report when the locked periods could not all be read, instead of taking their orders back', () => {
    reads.own = revenue(false);
    reads.locked = revenue(true);
    const r = open();
    expect(r.report).toBeNull();
    expect(String(r.error)).toMatch(/order of the locked periods/);
  });

  it('stops the report when this period could not all be read', () => {
    reads.own = revenue(true);
    reads.locked = revenue(false);
    const r = open();
    expect(r.report).toBeNull();
    expect(String(r.error)).toMatch(/order in this range/);
  });

  it('still carries a locked order that a full read no longer finds', () => {
    reads.own = revenue(false);
    reads.locked = revenue(false);
    const r = open();
    expect(r.error).toBeNull();
    expect(r.report?.carry?.changes).toEqual([
      expect.objectContaining({ docNo: 'SO-OLD', kind: 'removed', goodsCenti: -100_000 }),
    ]);
  });
});
