// ----------------------------------------------------------------------------
// TanStack Query hooks for product_models (PR #49).
// Sister file to mfg-products-queries.ts — same authedFetch + cache conventions.
// ----------------------------------------------------------------------------

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AllowedOptions, ProductModelRow } from '@2990s/shared/pos/product-models';
import type { MfgCategory } from './mfg-products-queries';
import { authedFetch } from '../apiClient';
import { withLastAnswer } from '../last-answer';

// Model metadata also appears on the selling catalogue and its cached raw
// response. Both need refreshing after a model or its cover photo changes.
const invalidateCatalog = (qc: QueryClient) => Promise.all([
  qc.invalidateQueries({ queryKey: ['mfg-catalog'] }),
  qc.invalidateQueries({ queryKey: ['mfg-catalog-request'] }),
]);

export type { AllowedOptions, ProductModelRow };

export type ModelSkuRow = {
  id: string;
  code: string;
  name: string;
  size_code: string | null;
  size_label: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  base_price_sen: number | null;
  price1_sen: number | null;
  cost_price_sen: number;
  unit_m3_milli: number;
  /** On the POS shelf — what Modular's "Show in POS" switches on a single-SKU
   *  Model (lib/products/show-in-pos.ts). */
  pos_active?: boolean;
  /** Minted for one order line; never on the shelf. */
  one_shot?: boolean;
};

const modelsQuery = {
  queryKey: ['product-models', 'all'],
  ...withLastAnswer(async (ask): Promise<ProductModelRow[]> => (await ask<{ models: ProductModelRow[] }>('/product-models')).models),
  staleTime: 30_000,
  retry: 1,
  retryDelay: 800,
};

/** Every Model is one download, and a category is cut from it here: asking Houzs for each
 *  one made a chip in Modular wait for an answer the tablet already had (owner 2026-12-27). */
export function useProductModels(opts?: {
  category?: MfgCategory;
  enabled?: boolean;
  refetchInterval?: number | false;
}) {
  const { data: all, isLoading, isSuccess, isError, error, refetch } = useQuery({
    ...modelsQuery, enabled: opts?.enabled, refetchInterval: opts?.refetchInterval,
  });
  const category = opts?.category;
  const data = useMemo(() => (category ? all?.filter((m) => m.category === category) : all), [all, category]);
  return { data, isLoading, isSuccess, isError, error, refetch };
}

/** One Model with every SKU it has (any status, one-shot included). */
export const fetchProductModel = (id: string) =>
  authedFetch<{ model: ProductModelRow; skus: ModelSkuRow[] }>(`/product-models/${id}`);

export function useProductModel(id: string | undefined) {
  return useQuery({
    queryKey: ['product-models', id],
    enabled: !!id,
    queryFn: () => fetchProductModel(id!),
    staleTime: 30_000,
  });
}

export function useCreateProductModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      branding?: string | null;
      modelCode: string;
      name: string;
      category: MfgCategory;
      description?: string | null;
      allowedOptions?: AllowedOptions;
    }) => {
      return authedFetch<{ model: ProductModelRow }>('/product-models', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['product-models'] }),
      invalidateCatalog(qc),
    ]),
  });
}

export type ProductModelPatch = {
  branding?: string | null;
  modelCode?: string;
  name?: string;
  description?: string | null;
  photoUrl?: string | null;
  allowedOptions?: AllowedOptions;
  active?: boolean;
};

/** PATCH /product-models/:id. Houzs answers the SKUs it created for newly
 *  ticked sofa compartments (Chairman 2026-06-02) — 2990's own API does not. */
export const patchProductModel = (id: string, body: ProductModelPatch) =>
  authedFetch<{ model: ProductModelRow; autoCreatedSkus?: string[]; autoCreateFailed?: string[] }>(
    `/product-models/${id}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );

/** Everything a Model's save can change on screen — its card, the catalogue,
 *  SKU Master and the configurator's option pools. */
export const invalidateAfterModelSave = (qc: QueryClient, id?: string) => Promise.all([
  qc.invalidateQueries({ queryKey: ['product-models'] }),
  ...(id ? [qc.invalidateQueries({ queryKey: ['product-models', id] })] : []),
  invalidateCatalog(qc),
  // Activating a sofa compartment may auto-create its SKU server-side
  // (Chairman 2026-06-02) — refresh SKU Master so the new SKU shows up.
  qc.invalidateQueries({ queryKey: ['mfg-products'] }),
  // allowed_options drives the POS configurator's per-SKU option pools
  // (legs / sizes / compartments / fabrics / specials). Those queries are
  // keyed by SKU id, NOT model id, so the model invalidations above don't
  // touch them — without this, deactivating e.g. a leg height in the
  // Allowed Options drawer never reaches the configurator until the 30s
  // staleTime lapses or the app reloads ("save did nothing", 2026-06-16).
  // Invalidate by key PREFIX so every affected SKU of this Model refetches.
  qc.invalidateQueries({ queryKey: ['sofa-leg-heights'] }),
  qc.invalidateQueries({ queryKey: ['bedframe-customizer-data'] }),
  qc.invalidateQueries({ queryKey: ['sofa-customizer-data'] }),
  qc.invalidateQueries({ queryKey: ['model-allowed-fabrics'] }),
  qc.invalidateQueries({ queryKey: ['model-allowed-specials'] }),
  qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'product' && q.queryKey[2] === 'sizes' }),
]);

/** Drop the cached copy of each Model (GET /product-models/:id), so the next
 *  card to open them reads them afresh. For writes made with no card open:
 *  invalidating would leave the old copy to be shown first, and a card's
 *  draft starts from the first data it sees. */
export const forgetProductModels = (qc: QueryClient, ids: readonly string[]) => {
  for (const id of ids) qc.removeQueries({ queryKey: ['product-models', id], exact: true });
};

export function useUpdateProductModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string } & ProductModelPatch) => {
      const { id, ...body } = args;
      return patchProductModel(id, body);
    },
    onSuccess: (_, vars) => invalidateAfterModelSave(qc, vars.id),
  });
}

/** PR #49 / #51 / #69 — Generator. Two modes:
 *    - `rows: [{code, name, size_code?, size_label?}]` — client supplies the
 *      exact rows to materialise (computed from local allowed_options state).
 *      Bypasses the DB's saved allowed_options so commander doesn't have to
 *      click "Save changes" before "Add codes".
 *    - `codes: string[]` — server materialises the cartesian product from the
 *      saved allowed_options, then INSERTs only the listed codes.
 *    - neither — server materialises everything from saved allowed_options.
 */
export function useGenerateModelSkus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: {
      id: string;
      rows?:  Array<{ code: string; name: string; size_code?: string | null; size_label?: string | null }>;
      codes?: string[];
    }) => {
      const body: Record<string, unknown> = {};
      if (args.rows && args.rows.length > 0) body.rows = args.rows;
      else if (args.codes && args.codes.length > 0) body.codes = args.codes;
      return authedFetch<{ generated: number; skipped: number; codes: string[] }>(
        `/product-models/${args.id}/generate-skus`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['product-models', vars.id] });
      qc.invalidateQueries({ queryKey: ['mfg-products'] });
    },
  });
}

export function useDeleteProductModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      return authedFetch<{ ok: true }>(`/product-models/${id}`, { method: 'DELETE' });
    },
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['product-models'] }),
      invalidateCatalog(qc),
    ]),
  });
}

/* ─── Photo upload / delete (PR — Commander 2026-05-27) ─────────────────
 *
 * Multipart POST sends the file body straight to the Worker, which
 * uploads to R2 (SO_ITEM_PHOTOS bucket, `product-models/{id}/...`
 * prefix) and patches product_models.photo_url with the proxy URL.
 *
 * Don't set content-type here — fetch() needs to set the multipart
 * boundary itself from the FormData. The shared authedFetch helper
 * stamps content-type only when init.body is a string, so a FormData
 * body slips past it correctly.
 * ─────────────────────────────────────────────────────────────────────── */

export function useUploadProductModelPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      const fd = new FormData();
      fd.append('file', file);
      return authedFetch<{ photoUrl: string; photoKey: string }>(
        `/product-models/${id}/photo`,
        { method: 'POST', body: fd },
      );
    },
    onSuccess: (_, vars) => Promise.all([
      qc.invalidateQueries({ queryKey: ['product-models'] }),
      qc.invalidateQueries({ queryKey: ['product-models', vars.id] }),
      invalidateCatalog(qc),
    ]),
  });
}

export function useDeleteProductModelPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      return authedFetch<{ ok: true }>(`/product-models/${id}/photo`, { method: 'DELETE' });
    },
    onSuccess: (_, id) => Promise.all([
      qc.invalidateQueries({ queryKey: ['product-models'] }),
      qc.invalidateQueries({ queryKey: ['product-models', id] }),
      invalidateCatalog(qc),
    ]),
  });
}
