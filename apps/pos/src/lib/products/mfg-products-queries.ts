// ----------------------------------------------------------------------------
// TanStack Query hooks for the Products & Maintenance page.
// Calls /mfg-products and /maintenance-config on the Worker API.
//
// Conventions match the existing useProducts() in queries.ts:
//   - 30s staleTime
//   - error surfaced via .error so the page can render a Banner
//   - mutations invalidate the relevant cache keys
// ----------------------------------------------------------------------------

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { MaintPoolEntry, PosTierPrices, SofaPriceTier } from '@2990s/shared';
import type { SeatHeightPrice } from '@2990s/shared/pos/seat-height-selling';
import type { MaintenanceConfig, MaintenanceHistoryRow, PricedOption } from '@2990s/shared/pos/product-models';
import { authedFetch } from '../apiClient';
import { isLastAnswer, withLastAnswer } from '../last-answer';
import { bodyOf, skuAfter, undoOf, type SkuChange } from './sku-prices';

/* ────────────────────────── Types ────────────────────────────────────── */

/** Houzs's product category codes (its shared/product-categories.ts). The list
 *  grows on their side without a change here, so any other string is legal too:
 *  `string & {}` admits it while keeping the named codes' autocomplete. Labels
 *  and chip order: ./product-categories.ts. */
export type MfgCategory =
  | 'SOFA' | 'BEDFRAME' | 'ACCESSORY' | 'FABRIC_ACCESSORY' | 'MATTRESS'
  | 'BEDLINES' | 'DINING' | 'DIFFUSER' | 'CARPET' | 'SERVICE'
  | (string & {});

export type { SofaPriceTier };

export type { SeatHeightPrice };

export type MfgProductRow = {
  id: string;
  code: string;
  name: string;
  category: MfgCategory;
  description: string | null;
  base_model: string | null;
  /** The Model's live name (follows a rename); base_model stays the model code. */
  model_name?: string | null;
  /** PR — supplier_sku auto-suffix (Commander 2026-05-27). Surfaced on the
      wire for bedframe / mattress SKUs so the supplier-mapping bulk-create
      can derive a per-SKU suffix ("5539" → "5539-K") instead of writing the
      literal model-level code into every binding. NULL for sofa / accessory /
      service rows; helper falls back to parsing `code` after the first '-'. */
  size_code: string | null;
  size_label: string | null;
  base_price_sen: number | null;   // COST (Price 2) — 0109 cost/sell split
  price1_sen: number | null;       // COST (Price 1, cheaper tier)
  sell_price_sen: number | null;   // SELLING (POS customer-facing). Master Account edits this.
  pwp_price_sen: number | null;    // PWP (换购) SELLING base price (0128). Used instead of sell_price_sen on a valid PWP reward line.
  /** A bedframe's two prices at the levels besides Price 2, whose prices are the two above
   *  (owner 2026-12-27). A level that is not here has none, and is not sold. */
  pos_tier_prices?: PosTierPrices | null;
  unit_m3_milli: number;
  status: 'ACTIVE' | 'INACTIVE';   // COST/PO side — NOT showroom visibility (use pos_active)
  pos_active: boolean;             // D5 — selling-only POS catalog visibility (Master Account writes)
  included_addons: { addonId: string; qty: number }[]; // D7 — permanent free gifts (display-only)
  default_free_gifts: { giftProductId: string; qty: number; campaignName?: string | null }[]; // 0170 — accessory free gifts (auto-added at RM 0)
  sku_code: string | null;
  /** PR — supplier-mapping-by-model: optional FK to product_models.id so the
      supplier mapping picker can group SKUs by Model client-side. NULL for
      orphan SKUs that haven't been folded into a Model yet. */
  model_id: string | null;
  /* PR #104 — fabric_usage_centi / production_time_minutes / fabric_color
     dropped from the API response (2990's retail catalogue doesn't track
     them). Columns still exist on the DB; UI / CSV no longer expose. */
  /** Free-text brand label — mainly used for MATTRESS SKUs. */
  branding: string | null;
  barcode?: string | null;
  sub_assemblies: unknown;
  pieces: unknown;
  /** Sofa-only: flat array of `{ height, priceSen, tier? }` from seat_height_prices
      JSONB. A sofa SKU can carry up to (sizes × 6 tiers) entries. */
  seat_height_prices: SeatHeightPrice[] | null;
  default_variants: unknown;
  updated_at: string;
  /** Migration 0161 — one-shot SKU minted from a remark + extra charge. */
  one_shot?: boolean;
  /** Migration 0161 — source SO doc number that triggered minting (e.g. 'SO-3012'). */
  source_doc_no?: string | null;
};

/* Owner spec 2026-06-12 — string-pool entries are either a plain string
 * (= active, historic shape) or { value, active } once toggled off on the
 * Backend Maintenance tab. Unwrap via maintValues / maintActiveValues from
 * @2990s/shared. */
export type { MaintPoolEntry } from '@2990s/shared';

export type { MaintenanceConfig, MaintenanceHistoryRow, PricedOption };

export type MaintenanceResolved = {
  data: MaintenanceConfig | null;
  effectiveFrom: string | null;
  hasPendingPriceChange: boolean;
  pendingEffectiveFrom: string | null;
};

/* ────────────────────────── Hooks ────────────────────────────────────── */

const skusQuery = {
  queryKey: ['mfg-products', 'all'],
  // It has the costs in it, so it stays on this device only while they are signed in.
  ...withLastAnswer(async (ask): Promise<MfgProductRow[]> => (await ask<{ products: MfgProductRow[] }>('/mfg-products')).products, { mine: true }),
};

/** The SKUs of a category that have this text in what Houzs's own search looks through. */
export function skusShown(skus: readonly MfgProductRow[], category?: MfgCategory, search = ''): MfgProductRow[] {
  const text = search.trim().toLowerCase();
  return skus.filter((s) => (!category || s.category === category)
    && (!text || [s.code, s.name, s.description, s.barcode].some((x) => x?.toLowerCase().includes(text))));
}

/** Every SKU is one download, and a category or a search is cut from it here. Asking Houzs for
 *  each chip and each letter typed made SKU Master wait for rows the tablet already had, up to
 *  two seconds a time (owner 2026-12-27). */
export function useMfgProducts(opts?: { category?: MfgCategory; search?: string; enabled?: boolean }) {
  const { data: all, dataUpdatedAt, isLoading, isSuccess, isError, error, refetch } = useQuery({
    ...skusQuery,
    enabled: opts?.enabled ?? true,
    staleTime: 30_000,
    // Surface schema-missing errors (HTTP 500 'relation does not exist')
    // immediately instead of cycling through 3 default retries + exponential
    // backoff (~7s of "Loading…" before the error banner shows).
    retry: 1,
    retryDelay: 800,
  });
  const { category, search } = opts ?? {};
  const data = useMemo(() => all && (category || search ? skusShown(all, category, search) : all), [all, category, search]);
  /** `old`: still what this device was told the last time. Not for saving from yet: a sofa's prices go back as a whole. */
  return { data, old: isLastAnswer(dataUpdatedAt), isLoading, isSuccess, isError, error, refetch };
}

/** A SKU's code, description or branding. Its selling prices go through useSaveSkuPrice. */
export function useUpdateMfgProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; branding?: string | null; code?: string; name?: string }) =>
      authedFetch<{ ok: boolean; changed: number }>(`/mfg-products/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (_, { id, code, name, branding }) => {
      // The row shows what was saved from now on: scrolled out of sight and back, it is drawn
      // from the list again, which Houzs answers a moment later.
      qc.setQueryData<MfgProductRow[]>(skusQuery.queryKey, (all) => all?.map((r) => (r.id === id ? {
        ...r, ...(code !== undefined ? { code } : {}), ...(name !== undefined ? { name } : {}), ...(branding !== undefined ? { branding } : {}),
      } : r)));
      void qc.invalidateQueries({ queryKey: ['mfg-products'] });
    },
  });
}

/** Sends one change and shows it in the list at once. */
async function sendPrices(qc: QueryClient, change: SkuChange, sku: MfgProductRow): Promise<MfgProductRow> {
  const body = bodyOf(change, sku);
  await authedFetch<{ ok: boolean; changed: number }>(`/mfg-products/${sku.id}`, { method: 'PATCH', body: JSON.stringify(body) });
  const after = skuAfter(sku, body);
  qc.setQueryData<MfgProductRow[]>(skusQuery.queryKey, (old) => old?.map((r) => (r.id === sku.id ? after : r)));
  return after;
}

/** One selling price of an SKU, for the tablet's SKU Master. Those of the same SKU go one after the
 *  other: at the same time, the second would be refused for the price the first one just saved. */
export function useSaveSkuPrice(id: string) {
  const qc = useQueryClient();
  return useMutation({
    scope: { id: `sku-price-${id}` },
    mutationFn: async (change: SkuChange) => {
      const sku = qc.getQueryData<MfgProductRow[]>(skusQuery.queryKey)?.find((r) => r.id === id);
      if (!sku) throw new Error(`${change.name} is no longer in the list.`);
      await sendPrices(qc, change, sku);
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mfg-products'] }); },
  }).mutateAsync;
}

/**
 * Several selling prices in one go, for the phone's SKU Master and Import prices: one request
 * per SKU, one after the other, up to the first that is refused. The answer is what puts the
 * saved ones back, and the error that stopped it. When nothing was saved the error is thrown.
 * `onSaved`: how many SKUs are saved so far.
 *
 * The list is read again first. A sofa's prices go back whole, so a price someone else
 * changed meanwhile would otherwise be put back to what this phone still shows. What is being
 * changed is still held against what the person saw (`seen`), never against what was read here.
 */
export function useSaveSkuPrices(onSaved?: (done: number) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (changes: readonly SkuChange[]): Promise<{ undo: SkuChange[]; error: Error | null }> => {
      const rows = new Map((await qc.fetchQuery({ ...skusQuery, staleTime: 0 })).map((r) => [r.id, r]));
      const undo: SkuChange[] = [];
      try {
        for (const change of changes) {
          const sku = rows.get(change.id);
          if (!sku) throw new Error(`${change.name} is no longer in the list.`);
          rows.set(sku.id, await sendPrices(qc, change, sku));
          undo.push(undoOf(change, sku));
          onSaved?.(undo.length);
        }
        return { undo, error: null };
      } catch (error) {
        if (!undo.length) throw error;
        return { undo, error: error instanceof Error ? error : new Error(String(error)) };
      }
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['mfg-products'] }); },
  }).mutateAsync;
}

/* (Removed 2026-06-01) useUpdateMfgProductPosActive — the standalone per-SKU
   "Visible" toggle was retired so Master Admin's Modular ON/OFF (allowed_options)
   is the single source of truth. The server mirrors allowed_options.sizes onto
   pos_active (PATCH /product-models cascade). Modular stays the one place: its
   "Show in POS" switch on a single-SKU Model sets that Model's SKUs (below). */

/** Modular › "Show in POS" on a single-SKU Model: puts its SKUs on or off the
 *  POS shelf (pos_active — lib/products/show-in-pos.ts). One PATCH per SKU that
 *  changes; Houzs reads posActive for exactly this (its mfg-products PATCH). */
export async function setSkusOnPos(skuIds: readonly string[], on: boolean): Promise<void> {
  for (const id of skuIds) {
    await authedFetch<{ ok: boolean; changed: number }>(`/mfg-products/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ posActive: on }),
    });
  }
}

export function useSetSkusOnPos() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { skuIds: readonly string[]; on: boolean }) => setSkusOnPos(args.skuIds, args.on),
    // Settled, not success: a second SKU failing still leaves the first changed.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['product-models'] });
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
      qc.invalidateQueries({ queryKey: ['mfg-catalog'] });
    },
  });
}

/** D7 (Phase 3) — Master Account per-SKU permanent free gifts. Writes the
 *  selling-only `included_addons` ({addonId, qty}[]). The POS Configurator
 *  renders "× N INCLUDED". DISPLAY-ONLY — no inventory/cost deduction. */
export function useUpdateMfgProductGifts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; includedAddons: { addonId: string; qty: number }[] }) => {
      const { id, includedAddons } = args;
      return authedFetch<{ ok: boolean; changed: number }>(`/mfg-products/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ includedAddons }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
    },
  });
}


export type MasterPriceHistoryRow = {
  id: string;
  /** LEGACY SPELLING — Houzs migration 0307 (their #2447) renamed this column
   *  to item_code. Nothing renders this row today; both are typed so a future
   *  reader picks the canonical one. */
  product_code?: string;
  item_code?: string;
  field: string;
  old_value_sen: number | null;
  new_value_sen: number | null;
  reason: string | null;
  changed_at: string;
  changed_by: string | null;
};

export function useMfgProductPriceHistory(id: string | null) {
  return useQuery({
    queryKey: ['mfg-product-price-history', id],
    queryFn: () => authedFetch<{ history: MasterPriceHistoryRow[] }>(`/mfg-products/${id}/price-history`),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

/* PR #38 — Suppliers carrying a given product (via supplier_material_bindings). */
export type ProductSupplierRow = {
  id: string;
  supplier_id: string;
  supplier_sku: string;
  /** LEGACY SPELLING — Houzs migration 0305 renamed this column to
   *  unit_price_sen. Read the pair with readMoney(row, 'unit_price'). */
  unit_price_centi?: number;
  unit_price_sen?: number;
  currency: string;
  lead_time_days: number;
  moq: number;
  is_main_supplier: boolean;
  notes: string | null;
  suppliers: {
    code: string;
    name: string;
    phone: string | null;
  } | null;
};
export function useMfgProductSuppliers(id: string | null) {
  return useQuery({
    queryKey: ['mfg-product-suppliers', id],
    queryFn: () => authedFetch<{
      product: { code: string; name: string; category: string };
      suppliers: ProductSupplierRow[];
    }>(`/mfg-products/${id}/suppliers`),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

/** Body shape for POST /mfg-products. id + status default server-side. */
export type NewMfgProductInput = {
  code: string;
  name: string;
  category: MfgCategory;
  description?: string;
  baseModel?: string;
  sizeCode?: string;
  sizeLabel?: string;
  basePriceSen?: number | null;
  price1Sen?: number | null;
  costPriceSen?: number | null;
  unitM3Milli?: number;
  fabricUsageCenti?: number;
  productionTimeMinutes?: number;
  branding?: string;
  fabricColor?: string;
};

export function useCreateMfgProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewMfgProductInput) =>
      authedFetch<{ id: string; code: string }>(`/mfg-products`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
    },
  });
}

/* PR #82 (Commander 2026-05-26) — DELETE /mfg-products/:id. SKU Master
   multi-select delete fans out N parallel mutateAsync calls; per-row 404
   / 409 surface as a failed-mutation rejection the caller handles.
   PR #94 — Optional `force` flag adds ?force=true which wipes
   inventory_stock_lots / inventory_movements / supplier_material_bindings
   rows that reference this SKU before dropping it. Front-end exposes
   force as a follow-up "Force delete" button after a normal delete fails
   so commander never destroys side data unintentionally. */
export function useDeleteMfgProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: string | { id: string; force?: boolean }) => {
      const id    = typeof args === 'string' ? args : args.id;
      const force = typeof args === 'string' ? false : !!args.force;
      const qs    = force ? '?force=true' : '';
      return authedFetch<void>(`/mfg-products/${encodeURIComponent(id)}${qs}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
    },
  });
}

/* Maintenance config */

/**
 * Maintenance config resolved at the given scope.
 *
 * PR #208 — accepts an `opts.enabled` flag so callers can defer the fetch
 * (e.g. PO pages waiting for the supplier id before scoping the query, or
 * the supplier-pricing tab fetching the master fallback only when the
 * supplier scope is empty). Defaults to enabled when `scope` is truthy.
 */
export function useMaintenanceConfig(
  scope = 'master',
  opts?: { enabled?: boolean },
) {
  const enabled = opts?.enabled ?? Boolean(scope);
  return useQuery({
    queryKey: ['maintenance-config', 'resolved', scope],
    queryFn: () =>
      authedFetch<MaintenanceResolved>(`/maintenance-config/resolved?scope=${encodeURIComponent(scope)}`),
    enabled,
    staleTime: 60_000,
    // See useMfgProducts comment — settle errors fast for the migration-pending case.
    retry: 1,
    retryDelay: 800,
  });
}

export function useMaintenanceConfigHistory(scope = 'master') {
  return useQuery({
    queryKey: ['maintenance-config', 'history', scope],
    queryFn: () =>
      authedFetch<{ history: MaintenanceHistoryRow[] }>(
        `/maintenance-config/history?scope=${encodeURIComponent(scope)}`,
      ),
    staleTime: 30_000,
  });
}

/**
 * Rename a sofa compartment that nothing uses yet (owner 2026-10-02, 只准改没用过的).
 * Houzs refuses one that a SKU, an order, stock or a combo already has: the code is part
 * of every SKU's own. `apply` is what makes it rename: without it Houzs only answers what
 * it would do, and says ok. The POS did not send it until 2026-12-26, so its list took the
 * new code while the SKUs, Models and combos kept the old one.
 */
export function useRenameSofaCompartment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { from: string; to: string }) => {
      return authedFetch<{ ok: boolean; result: unknown }>(
        `/maintenance-config/sofa-compartments/rename`,
        { method: 'POST', body: JSON.stringify({ ...args, apply: true }) },
      );
    },
    onSuccess: () => {
      // It is renamed in the list, Models, combos and Quick Picks.
      qc.invalidateQueries({ queryKey: ['maintenance-config'] });
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
      qc.invalidateQueries({ queryKey: ['product-models'] });
      qc.invalidateQueries({ queryKey: ['sofa-combos'] });
    },
  });
}

export function useSaveMaintenanceConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      scope: string;
      config: MaintenanceConfig;
      effectiveFrom: string;
      notes?: string;
    }) => {
      return authedFetch<{
        id: string;
        scope: string;
        config: MaintenanceConfig;
        effectiveFrom: string;
        notes: string;
      }>(`/maintenance-config/changes`, {
        method: 'POST',
        body: JSON.stringify(args),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-config'] });
    },
  });
}

/* ─── Sofa Compartment photo upload / delete (PR — Commander 2026-05-28) ──
 *
 * Each compartment code (1A(LHF) / 1A(RHF) / 1NA / 2A(LHF) / …) gets its
 * own hero photo. The Worker stores the file in R2 under
 * `sofa-compartments/{code}/{uuid}.{ext}` and patches the master-scope
 * maintenance_config row's `sofaCompartmentMeta[code].imageKey`.
 *
 * Multipart POST — same posture as useUploadProductModelPhoto:
 *   - never set content-type by hand (fetch picks the boundary from FormData)
 *   - authedFetch only stamps content-type for string bodies, so FormData
 *     slips past it correctly.
 *
 * On success we invalidate the master maintenance-config caches so the
 * Backend Sofa Compartments list re-renders with the new imageKey, and the
 * POS catalog (which subscribes via Realtime to maintenance_config_history)
 * picks the new key up within ~300ms. */

export function useUploadSofaCompartmentPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ code, file }: { code: string; file: File }) => {
      const fd = new FormData();
      fd.append('file', file);
      return authedFetch<{ photoUrl: string; photoKey: string }>(
        `/maintenance-config/sofa-compartments/${encodeURIComponent(code)}/photo`,
        { method: 'POST', body: fd },
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-config'] });
    },
  });
}

export function useDeleteSofaCompartmentPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) => {
      return authedFetch<{ ok: true }>(
        `/maintenance-config/sofa-compartments/${encodeURIComponent(code)}/photo`,
        { method: 'DELETE' },
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-config'] });
    },
  });
}

export function useDeleteMaintenanceConfigRow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await authedFetch(`/maintenance-config/changes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['maintenance-config'] }),
  });
}
