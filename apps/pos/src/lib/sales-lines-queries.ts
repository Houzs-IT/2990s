// ----------------------------------------------------------------------------
// Order LINES for the Marketing › Sales analysis tab, from Houzs.
//
// The design needs every sold line with its day, showroom, model, combo and the
// customer's race / age / gender / state — so the date picker can filter by
// day, the showroom picker by showroom, and Customer criteria by demographic.
// The older GET /sales-analysis (the page this tab replaced) cannot serve
// that: it returns month-level rollups, and it strips the demographics.
//
// So this reads GET /sales-analysis/lines (Houzs, added for this page —
// backend/src/scm/routes/sales-analysis.ts, live since Houzs #4541). Every
// failure is shown as one, a 404 included: a 404 here means Houzs no longer
// serves the route (it has deleted POS routes as "dead code" before — see
// CLAUDE.md), and invented numbers would hide exactly that. Only the local
// simulation build, which has no Houzs behind it, shows the design's sample
// data, under its "Sample data" label.
//
// MARGIN arrives only for Houzs's finance tier (`canViewScmFinance`, with the
// cost display switch on); for anyone else the key is absent, never zero, and
// the views draw no margin at all.
// ----------------------------------------------------------------------------

import { useQuery } from '@tanstack/react-query';
import { useToday } from '../hooks/useToday';
import { datasetFromWire, type WireLine } from '@2990s/shared/pos/sales-lines';
import { authedFetchRaw } from './apiClient';
import type { SalesDataset } from '../components/marketing/sales-model';
import { sampleDataset } from '../components/marketing/sample-sales';
import { IS_SIMULATION } from './simulation-mode';

export { datasetFromWire, todayMy, type WireLine } from '@2990s/shared/pos/sales-lines';

export async function fetchSalesLines(includeTest: boolean): Promise<SalesDataset> {
  const params = new URLSearchParams();
  if (includeTest) params.set('includeTest', 'true');
  const qs = params.toString();
  const res = await authedFetchRaw(`/sales-analysis/lines${qs ? `?${qs}` : ''}`);
  if (res.status === 404) {
    throw new Error('HouzsERP does not serve the sales lines this page reads (GET /sales-analysis/lines returned 404).');
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status}: ${text.slice(0, 200)}`);
  }
  const body = (await res.json()) as { lines?: WireLine[] };
  return datasetFromWire(body.lines ?? []);
}

export function useSalesLines(includeTest: boolean, enabled: boolean) {
  /* The day is in the key because the dataset ends on it: on a screen left on
     overnight the picker could not reach the new day. */
  const today = useToday();
  return useQuery<SalesDataset>({
    queryKey: ['marketing', 'sales-lines', includeTest, today],
    placeholderData: (was, query) => (query?.queryKey[2] === includeTest ? was : undefined),
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      if (IS_SIMULATION) {
        const { simulationPersona } = await import('../simulation/marketing');
        return sampleDataset(simulationPersona() === 'director');
      }
      return fetchSalesLines(includeTest);
    },
  });
}
