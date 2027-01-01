// ----------------------------------------------------------------------------
// Sofa Combo Pricing hooks. Commander 2026-05-28 — ported from HOOKKA's
// combo module spec. Used by the Combo Pricing tab on Products.tsx.
// ----------------------------------------------------------------------------

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ORDINARY_SOFA_TIER, todayMY, type SofaPriceTier } from '@2990s/shared';

import { authedFetch, IS_HOUZS } from '../apiClient';
import type { ComboTierPricesWire } from '../sofa-price-tiers';
import { comboSave, versionOn, type ComboPrices } from './combo-changes';

/* On Houzs the POS's combos live in their own table (scm.pos_sofa_combos) behind
   /pos-pools/sofa-combos, which only this POS writes. Owner 2026-09-26: Houzs's
   /sofa-combos is Houzs's cost combos; the two sets may differ and Houzs must not
   change these. 2990's own API (local dev) keeps the flat /sofa-combos. */
const COMBOS_PATH = IS_HOUZS ? '/pos-pools/sofa-combos' : '/sofa-combos';

export type SofaComboRule = {
  id: string;
  baseModel: string;
  /** OR-set per slot: ordered slots, each an array of alternative codes. */
  modules: string[][];
  accessories?: { modelId: string; qty: number }[];
  tier: SofaPriceTier | null;
  customerId: string | null;
  /** COST per height (backend / PO benchmark). NOT shown or edited on this page. */
  pricesByHeight: Record<string, number | null>;
  /** SELLING price per height — what the customer pays. This page shows + edits
   *  THIS (Chairman 2026-06-02: show 卖家 base + PWP; cost stays a backend word,
   *  kept separate / not linked). The API returns it via rowToWire. */
  sellingPricesByHeight: Record<string, number | null>;
  /** PWP (换购) selling price per height (Phase 2). {} = unset. POS-only. */
  pwpPricesByHeight?: Record<string, number | null>;
  /** The combo's prices for fabrics of other tiers than `tier` (owner 2026-12-25). */
  tierPrices?: ComboTierPricesWire;
  /** 0170 — accessory free gifts granted when this combo is the cart's sofa build (trigger by combo, D9). */
  defaultFreeGifts?: { giftProductId: string; qty: number; campaignName?: string | null }[];
  label: string | null;
  effectiveFrom: string;
  deletedAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
};

export type NewSofaCombo = {
  baseModel: string;
  /** OR-set per slot: ordered slots, each an array of alternative codes. */
  modules: string[][];
  accessories?: { modelId: string; qty: number }[];
  tier: SofaPriceTier | null;
  customerId: string | null;
  /** SELLING price per height. The page sends this; the server auto-detects COST
   *  (Σ module SKU costs) when pricesByHeight is omitted, so selling and cost stay
   *  decoupled (Chairman 2026-06-02). */
  sellingPricesByHeight: Record<string, number | null>;
  /** Optional COST override — normally omitted so the server auto-detects it. */
  pricesByHeight?: Record<string, number | null>;
  pwpPricesByHeight?: Record<string, number | null>;
  tierPrices?: ComboTierPricesWire;
  defaultFreeGifts?: { giftProductId: string; qty: number; campaignName?: string | null }[];
  label?: string | null;
  effectiveFrom: string;
  notes?: string | null;
};

export type ComboFilters = {
  baseModel?: string;
  customerId?: string | null;  // null = '__all__' scope; undefined = no filter
};

export function useSofaCombos(filters: ComboFilters = {}, { enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: ['sofa-combos', filters],
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters.baseModel) params.set('baseModel', filters.baseModel);
      if (filters.customerId === null) params.set('customerId', '__all__');
      else if (filters.customerId) params.set('customerId', filters.customerId);
      // Cached older POS builds cannot interpret accessory requirements, and take
      // a combo's usual price to be its Price 1.
      params.set('includeAccessories', '1');
      params.set('ordinaryTier', ORDINARY_SOFA_TIER);
      const qs = params.toString();
      return authedFetch<{ rules: SofaComboRule[] }>(
        `${COMBOS_PATH}${qs ? `?${qs}` : ''}`,
      ).then((r) => r.rules);
    },
    staleTime: 30_000,
  });
}

export type ComboSet = Pick<SofaComboRule, 'baseModel' | 'modules' | 'accessories' | 'tier' | 'customerId'>;

/** Every version of one combo: retired ones and ones not in force yet included. */
export const fetchComboVersions = (set: ComboSet): Promise<SofaComboRule[]> => {
  const params = new URLSearchParams();
  params.set('baseModel', set.baseModel);
  // OR-set slots are JSON-encoded; the API matches by canonical slot key.
  params.set('modules', JSON.stringify(set.modules));
  if (set.accessories?.length) params.set('accessories', JSON.stringify(set.accessories));
  if (set.tier) params.set('tier', set.tier);
  if (set.customerId) params.set('customerId', set.customerId);
  return authedFetch<{ rules: SofaComboRule[] }>(`${COMBOS_PATH}/history?${params.toString()}`).then((r) => r.rules);
};

export function useSofaComboHistory(args: ComboSet | null) {
  return useQuery({
    queryKey: ['sofa-combos-history', args],
    enabled: !!args,
    queryFn: () => (args ? fetchComboVersions(args) : Promise.resolve([] as SofaComboRule[])),
    staleTime: 5_000,
  });
}

export function useCreateSofaCombo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewSofaCombo) => {
      // 2990's own API would drop the pieces and save the bare set at the price
      // meant for the set with them (same guard: useCreateSofaCombo, ../queries).
      if (!IS_HOUZS && body.accessories?.length) throw new Error('Accessory combos require the Houzs POS pricing service.');
      return authedFetch<SofaComboRule>(COMBOS_PATH, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sofa-combos'] });
      qc.invalidateQueries({ queryKey: ['sofa-combos-history'] });
    },
  });
}

export function useUpdateSofaCombo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id, pricesByHeight, sellingPricesByHeight, pwpPricesByHeight, tierPrices, defaultFreeGifts, label, effectiveFrom, notes,
    }: {
      id: string;
      /** Existing COST, passed back UNCHANGED (the PUT requires the field) so an
       *  edit of the selling price never touches cost — they stay decoupled. */
      pricesByHeight: Record<string, number | null>;
      sellingPricesByHeight?: Record<string, number | null>;
      pwpPricesByHeight?: Record<string, number | null>;
      /** Omitted = the saved ones stay. */
      tierPrices?: ComboTierPricesWire;
      defaultFreeGifts?: { giftProductId: string; qty: number; campaignName?: string | null }[];
      label?: string | null;
      effectiveFrom: string;
      notes?: string | null;
    }) =>
      authedFetch<SofaComboRule>(`${COMBOS_PATH}/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          pricesByHeight, label, effectiveFrom, notes,
          ...(sellingPricesByHeight !== undefined ? { sellingPricesByHeight } : {}),
          ...(pwpPricesByHeight !== undefined ? { pwpPricesByHeight } : {}),
          ...(tierPrices !== undefined ? { tierPrices } : {}),
          ...(defaultFreeGifts !== undefined ? { defaultFreeGifts } : {}),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sofa-combos'] });
      qc.invalidateQueries({ queryKey: ['sofa-combos-history'] });
    },
  });
}

/**
 * For the phone's Combo Pricing, which changes one price at a time. The combo's versions are
 * read again first and the new one is made from the one that sells on that day, so that it
 * keeps what someone else saved meanwhile, and prices already saved for the same later day.
 * `day` left out = the day that version started. It answers once the list is read again: the
 * saved combo has a new id.
 */
export function useChangeSofaCombo() {
  const qc = useQueryClient();
  const update = useUpdateSofaCombo();
  return async (set: ComboSet, change: (now: SofaComboRule) => ComboPrices, day?: string): Promise<void> => {
    const now = versionOn(await fetchComboVersions(set), day ?? todayMY());
    if (!now) throw new Error('Someone deleted this combo in the meantime.');
    await update.mutateAsync(comboSave(now, change(now), day));
    await qc.refetchQueries({ queryKey: ['sofa-combos'] }, { cancelRefetch: false });
  };
}

const retireVersion = (id: string) => authedFetch<void>(`${COMBOS_PATH}/${id}`, { method: 'DELETE' });

/** Takes back prices that wait for their day. The combo goes on selling as it does. */
export function useCancelComboVersion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: retireVersion,
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ['sofa-combos'] }),
      qc.invalidateQueries({ queryKey: ['sofa-combos-history'] }),
    ]),
  });
}

/** Takes a combo off sale: the version on its card and every other one. The API
 *  retires one version at a time, and the one before it then went back on sale
 *  (owner 2026-12-25: 8212 took three deletes). The one on the card goes last, so
 *  if a request fails the combo still sells as it did. */
export function useDeleteSofaCombo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rule: SofaComboRule) => {
      const others = (await fetchComboVersions(rule)).filter((v) => !v.deletedAt && v.id !== rule.id);
      for (const { id } of [...others, rule]) await retireVersion(id);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['sofa-combos'] });
      qc.invalidateQueries({ queryKey: ['sofa-combos-history'] });
    },
  });
}

// Customer hooks removed 2026-05-28 — commander dropped customer scoping
// for 2990's B2C model. The DB column stays but the UI no longer writes
// to it; useCopyCombosToCustomer + useCustomersLite were used only here.
