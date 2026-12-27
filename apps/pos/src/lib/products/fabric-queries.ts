// TanStack Query hooks for Fabric Tracking. Mirrors the pattern in
// mfg-products-queries.ts.
//
// Note: 2990s does NOT live-aggregate fabric metrics from raw_materials +
// cost_ledger + active FAB_CUT job cards the way HOOKKA does (those tables
// aren't ported). All metrics come from the static fabric_trackings rows
// seeded from HOOKKA. Forward-port goal: when raw_materials lands, re-enable
// live aggregation in the API route.

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ORDINARY_SOFA_TIER, type SofaPriceTier } from '@2990s/shared';
import { authedFetch } from '../apiClient';

// Converter writes affect the display grouping as well as the selling library.
// Await the refresh so a successful save is visible when its editor closes.
const invalidateFabricCatalog = (qc: QueryClient) => Promise.all([
  qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
  qc.invalidateQueries({ queryKey: ['fabric-series-names'] }),
  qc.invalidateQueries({ queryKey: ['fabric-library'] }),
  qc.invalidateQueries({ queryKey: ['fabric-colours'] }),
]);

export type FabricCategoryValue = 'B.M-FABR' | 'S-FABR' | 'S.M-FABR' | 'LINING' | 'WEBBING';
export type FabricTier = SofaPriceTier;
export type FabricTierField = 'sofaPriceTier' | 'bedframePriceTier';

export type FabricTrackingRow = {
  id: string;
  fabric_code: string;
  fabric_description: string | null;
  fabric_category: FabricCategoryValue | null;
  price_tier: FabricTier | null;
  /** COST tier: what Houzs pays the supplier for a sofa in this fabric. */
  sofa_price_tier: FabricTier | null;
  /** The Price 1-4 a sofa in this fabric SELLS at (owner 2026-12-25). Unset =
   *  it follows the cost tier: fabricSofaTier. */
  pos_sofa_price_tier?: FabricTier | null;
  bedframe_price_tier: FabricTier | null;
  price_sen: number;
  soh_sen: number;
  po_outstanding_sen: number;
  last_month_usage_sen: number;
  one_week_usage_sen: number;
  two_weeks_usage_sen: number;
  one_month_usage_sen: number;
  shortage_sen: number;
  reorder_point_sen: number;
  supplier: string | null;
  supplier_code: string | null;
  lead_time_days: number;
  /* Migration 0063 — collection name (free text, e.g. "KOONA VELVET H2O"). */
  series: string | null;
  /* Migration 0167 — Fabric Converter ACTIVE toggle (owner spec 2026-06-12). */
  is_active?: boolean | null;
};

export function useFabricTrackings(opts?: {
  category?: FabricCategoryValue;
  search?: string;
}) {
  return useQuery({
    queryKey: ['fabric-tracking', opts?.category ?? 'all', opts?.search ?? ''],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (opts?.category) params.set('category', opts.category);
      if (opts?.search) params.set('search', opts.search);
      const res = await authedFetch<{ fabrics: FabricTrackingRow[] }>(
        `/fabric-tracking${params.toString() ? `?${params.toString()}` : ''}`,
      );
      return res.fabrics;
    },
    staleTime: 30_000,
    retry: 1,
    retryDelay: 800,
  });
}

/** The tier a sofa in this fabric sells at, as Houzs's order re-price reads it
 *  (its scm/lib/sofa-fabric-tiers.ts). */
export const fabricSofaTier = (row: Pick<FabricTrackingRow, 'sofa_price_tier' | 'pos_sofa_price_tier'>): SofaPriceTier =>
  row.pos_sofa_price_tier ?? row.sofa_price_tier ?? ORDINARY_SOFA_TIER;

/** Sets the Price 1-4 sofas in these fabrics sell at. Houzs's cost tier is a
 *  column of its own and stays as it is. */
export function useSetFabricSofaTier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { ids: string[]; tier: SofaPriceTier }) =>
      authedFetch<{ ok: true; updated: number }>('/fabric-tracking/pos-sofa-tier', {
        method: 'PATCH',
        body: JSON.stringify(args),
      }),
    onSuccess: () => invalidateFabricCatalog(qc),
  });
}

export function useUpdateFabricTier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; field: FabricTierField; tier: FabricTier }) => {
      return authedFetch<{ ok: true; affectedProducts: number; fabricCode: string | null }>(
        `/fabric-tracking/${args.id}/tier`,
        {
          method: 'PATCH',
          body: JSON.stringify({ field: args.field, tier: args.tier }),
        },
      );
    },
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['fabric-tracking'] });
      qc.invalidateQueries({ queryKey: ['mfg-products'] });  // price display might shift
      if (res.affectedProducts > 0) {
        const tierLabel = vars.tier.replace('PRICE_', 'P');
        const fieldLabel = vars.field === 'bedframePriceTier' ? 'bedframe' : 'sofa';
        // Light-touch toast — for now use alert since 2990s has no toast system.
        // eslint-disable-next-line no-alert
        alert(
          `Tier updated → ${tierLabel}. ${res.affectedProducts} ${fieldLabel} product${res.affectedProducts === 1 ? '' : 's'} ` +
          `tagged with fabric ${res.fabricCode ?? ''} now reflect the new tier when read.`,
        );
      }
    },
  });
}

export function useUpdateFabricSupplierCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; supplierCode: string | null }) => {
      return authedFetch<{ ok: true; supplierCode: string | null }>(
        `/fabric-tracking/${args.id}/supplier-code`,
        {
          method: 'PATCH',
          body: JSON.stringify({ supplierCode: args.supplierCode }),
        },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
  });
}

/* Migration 0063 — Inline-edit Series cell from the Fabric Converter table. */
export function useUpdateFabricSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; series: string | null }) => {
      return authedFetch<{ ok: true; series: string | null }>(
        `/fabric-tracking/${args.id}/series`,
        {
          method: 'PATCH',
          body: JSON.stringify({ series: args.series }),
        },
      );
    },
    onSuccess: () => invalidateFabricCatalog(qc),
  });
}

/* PR #38 — Make fabric description editable from the converter table. */
export function useUpdateFabricDescription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; description: string | null }) => {
      return authedFetch<{ ok: true; description: string | null }>(
        `/fabric-tracking/${args.id}/description`,
        {
          method: 'PATCH',
          body: JSON.stringify({ description: args.description }),
        },
      );
    },
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['fabric-tracking'] }),
      qc.invalidateQueries({ queryKey: ['fabric-colours'] }),
    ]),
  });
}

/* PR #43 — Create new fabric (Commander 2026-05-26) */
export type NewFabric = {
  id?: string;
  fabricCode: string;
  fabricDescription?: string;
  fabricCategory?: FabricCategoryValue;
  sofaPriceTier?: FabricTier;
  bedframePriceTier?: FabricTier;
  supplierCode?: string;
  series?: string;
  priceCenti?: number;
};
export function useCreateFabric() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewFabric) =>
      authedFetch<{ fabric: FabricTrackingRow }>(`/fabric-tracking`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateFabricCatalog(qc),
  });
}

/* Commander 2026-05-26 — Bulk upsert for CSV Import. One HTTP call to the
   server's /bulk-upsert endpoint (which does a single Postgres upsert).
   `rows` is the camelCase shape parsed from CSV — see fabric-csv.parseCsv. */
export type BulkUpsertResult = {
  upserted: number;
  errors:   Array<{ index: number; reason: string }>;
};
export function useBulkUpsertFabrics() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rows: Array<Record<string, unknown>>) =>
      authedFetch<BulkUpsertResult>(`/fabric-tracking/bulk-upsert`, {
        method: 'POST',
        body: JSON.stringify({ rows }),
      }),
    onSuccess: () => invalidateFabricCatalog(qc),
  });
}

export function useDeleteFabric() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<void>(`/fabric-tracking/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateFabricCatalog(qc),
  });
}
