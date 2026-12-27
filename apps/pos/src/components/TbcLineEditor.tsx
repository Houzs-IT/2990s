// TBC fill-in editor (Loo 2026-06-11) — completes a customer's deferred picks
// (fabric / leg height / gap / divan / special add-ons) on an EXISTING Sales
// Order line, from the My-orders drawer. Pricing is server-authoritative: the
// API's /tbc-update endpoint moves the line by the surcharge DELTA only, and
// rejects any change that would drop the bill below the original SO total
// (POS sales callers). The figures shown here are a preview from the same
// maintenance tables; the server's answer is final.
//
// A product swap (/tbc-swap) exchanges the line for a different non-sofa SKU,
// repriced from the SKU Master with every option reset to TBC — the same
// floor rule applies.

import { swapDepthOf } from '../lib/sofa-swap-seed';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { fmtRM, fabricTierAddon, resolveFabricTierOverride, type FabricTier } from '@2990s/shared';
import { authedFetch, authedFetchRaw } from '../lib/apiClient';
import { withSoLineLease } from '../lib/so-line-lease';
import {
  useFabricLibrary,
  useFabricColours,
  useModelAllowedFabricCodes,
  useModelAllowedSpecials,
  useBedframeCustomizerData,
  useSofaCombos,
  useSofaCustomizerData,
  useSofaLegHeights,
  useSpecialAddons,
  useFabricTierAddonConfig,
  useModelFabricTierOverrides,
  useCompartmentFabricTierOverrides,
  type ProductFabricRow,
  type BedframeOptionRow,
  type MfgCatalogApiRow,
} from '../lib/queries';
import { FabricColourPicker, type FabricSelection } from './FabricColourPicker';
import { OptionSelect } from './BedframeOptions';
import { bedframeTierOfFabric, sofaTierOfFabric } from '../lib/sofa-price-tiers';
import { orderedBedframePrices, orderedSofaPrices } from '../lib/sofa-fabric-change';
import { SpecialAddonsPicker, sofaBuildCompartments, specialSelSurchargeRM, specialSelsSurchargeFor, type SpecialSel } from './SpecialAddonsPicker';
import { Button } from '@2990s/design-system';
import styles from './TbcLineEditor.module.css';

export interface TbcEditTarget {
  itemId: string;
  itemCode: string;
  itemGroup: string; // 'sofa' | 'bedframe' | 'mattress' | 'accessory' | 'others'
  qty: number;
  unitPriceCenti: number;
  discountCenti: number;
  variants: Record<string, unknown>;
  isSofaBuild: boolean;
  /** PWP (换购) reward line — TBC picks are editable (the server's delta
   *  pricing never touches the granted base) but the product can't be
   *  swapped: the voucher binds to the reward SKU. */
  isPwp: boolean;
  /** Sofa exchange (Loo 2026-06-12) — the WHOLE build's combined total (the
   *  floor-rule baseline the configurator pre-checks against) and the build's
   *  current cells (seed the canvas on "Change to Same Model"). */
  buildTotalCenti: number;
  buildCells?: Array<{ moduleId: string; x: number; y: number; rot: number }>;
}

type LineProduct = Pick<MfgCatalogApiRow, 'id' | 'model_id' | 'category' | 'base_model' | 'name' | 'sell_price_sen' | 'pwp_price_sen' | 'pos_tier_prices'>;

/* Resolve the SO line's mfg product row by CODE — the SO stores item_code,
   while every configurator data hook keys on mfg_products.id ('mfg-…'). */
const useMfgProductByCode = (code: string) =>
  useQuery({
    enabled: !!code,
    queryKey: ['mfg-product-by-code', code],
    staleTime: 60_000,
    queryFn: async (): Promise<LineProduct | null> => {
      // Houzs GET /mfg-products?search= narrows the list; match the exact code.
      const { products } = await authedFetch<{ products: Array<LineProduct & { code: string }> }>(`/mfg-products?search=${encodeURIComponent(code)}`);
      const row = (products ?? []).find((p) => p.code === code);
      return row
        ? {
          id: row.id, model_id: row.model_id, category: row.category, base_model: row.base_model,
          name: row.name, sell_price_sen: row.sell_price_sen, pwp_price_sen: row.pwp_price_sen, pos_tier_prices: row.pos_tier_prices ?? null,
        }
        : null;
    },
  });

/* ── PWP swap ranges (Loo 2026-06-12) ───────────────────────────────────
   A line tied to a PWP (换购) promotion may only be exchanged WITHIN the
   promotion's own range. The server enforces the same rule (tbc-swap); this
   context just pre-filters the candidate search so sales never see an
   out-of-range item.
     reward  — the line IS a PWP reward → the code's snapshotted reward set.
     locked  — the reward range can't be determined (code missing) →
               coordinator only.
     free    — everything else. Trigger lines swap FREELY (Loo 2026-06-12):
               the server re-evaluates the promotion after the swap
               (reward reverts / voucher deletes / fresh vouchers mint)
               instead of restricting the candidates. */
type SwapCtx =
  | { kind: 'free' }
  | { kind: 'reward'; category: string; modelIds: string[]; promoType: string }
  | { kind: 'locked'; reason: string };

const useSwapContext = (docNo: string, target: TbcEditTarget) =>
  useQuery({
    queryKey: ['tbc-swap-ctx', docNo, target.itemId, target.itemCode],
    staleTime: 30_000,
    queryFn: async (): Promise<SwapCtx> => {
      if (target.isPwp) {
        const code = String(target.variants.pwpCode ?? '').trim();
        if (!code) return { kind: 'locked', reason: 'This PWP reward carries no voucher code — the coordinator handles the exchange.' };
        // (P4.3) Ported to GET /pwp-codes/:code (validate). It now returns the
        // reward RANGE — rewardCategory + eligibleRewardModelIds + type — on EVERY
        // found-code response, including an already-USED code (this reward line's
        // voucher was consumed on the order being edited), so the range survives
        // even though validity is false. No query params → no eligibility filter.
        // A missing rewardCategory means the code wasn't found. The server
        // re-enforces the range on tbc-swap regardless.
        const res = await authedFetch<{
          valid: boolean; reason?: string;
          rewardCategory?: string; eligibleRewardModelIds?: string[]; type?: string;
        }>(`/pwp-codes/${encodeURIComponent(code)}`);
        if (!res || res.rewardCategory == null) return { kind: 'locked', reason: 'This PWP voucher could not be found — the coordinator handles the exchange.' };
        return { kind: 'reward', category: res.rewardCategory, modelIds: res.eligibleRewardModelIds ?? [], promoType: res.type ?? 'pwp' };
      }
      // Non-reward lines (including PWP triggers) swap freely — the server
      // re-evaluates the promotion after the swap (Loo 2026-06-12).
      return { kind: 'free' };
    },
  });

/* Swap-candidate search — active, POS-visible, non-sofa SKUs by code / name,
   narrowed to the PWP range when the context demands one. */
const useSwapCandidates = (q: string, ctx: SwapCtx | undefined) =>
  useQuery({
    enabled: q.trim().length >= 2 && ctx != null && ctx.kind !== 'locked',
    queryKey: ['tbc-swap-candidates', q, ctx],
    staleTime: 30_000,
    queryFn: async (): Promise<Array<{ code: string; name: string; category: string; sell_price_sen: number | null; pwp_price_sen: number | null }>> => {
      // Houzs GET /mfg-products?search= returns status=ACTIVE matches; the rest
      // of the original filters (pos_active, non-sofa, reward range) run
      // client-side to preserve the exact candidate set.
      const { products } = await authedFetch<{
        products: Array<{
          code: string; name: string; category: string;
          sell_price_sen: number | null; pwp_price_sen: number | null;
          model_id: string | null; pos_active: boolean | null; status: string;
        }>;
      }>(`/mfg-products?search=${encodeURIComponent(q.trim())}`);
      let rows = (products ?? []).filter(
        (p) => p.status === 'ACTIVE' && p.pos_active === true && p.category !== 'SOFA',
      );
      if (ctx?.kind === 'reward') {
        rows = rows.filter((p) => p.category === ctx.category);
        if (ctx.modelIds.length > 0) rows = rows.filter((p) => p.model_id != null && ctx.modelIds.includes(p.model_id));
        if (ctx.promoType !== 'promo') rows = rows.filter((p) => (p.pwp_price_sen ?? 0) > 0);
      }
      return rows
        .sort((a, b) => a.code.localeCompare(b.code))
        .slice(0, 8)
        .map((p) => ({
          code: p.code, name: p.name, category: p.category,
          sell_price_sen: p.sell_price_sen, pwp_price_sen: p.pwp_price_sen,
        }));
    },
  });

/* Sofa exchange (Loo 2026-06-12) — the Model chooser behind "Change product"
   on a sofa build. One entry per base_model (active, POS-visible), with a
   representative SKU id as the /configure/:id link target (any SKU of the
   Model resolves to the same configurator page). */
const useSofaSwapModels = (enabled: boolean) =>
  useQuery({
    enabled,
    queryKey: ['tbc-sofa-swap-models'],
    staleTime: 60_000,
    queryFn: async (): Promise<Array<{ baseModel: string; configureId: string; name: string }>> => {
      // Houzs: GET /mfg-products (status=ACTIVE) → SOFA + pos_active SKUs;
      // GET /product-models → the Model name/active for each SKU's model_id.
      const [{ products }, { models }] = await Promise.all([
        authedFetch<{
          products: Array<{ id: string; code: string; base_model: string | null; category: string; pos_active: boolean | null; status: string; model_id: string | null }>;
        }>('/mfg-products'),
        authedFetch<{ models: Array<{ id: string; name: string; active: boolean }> }>('/product-models'),
      ]);
      const modelById = new Map((models ?? []).map((m) => [m.id, m]));
      const sofa = (products ?? [])
        .filter((p) => p.category === 'SOFA' && p.pos_active === true && p.status === 'ACTIVE')
        .sort((a, b) => (a.code ?? '').localeCompare(b.code ?? ''));
      const out = new Map<string, { baseModel: string; configureId: string; name: string }>();
      for (const r of sofa) {
        const base = (r.base_model ?? '').trim();
        if (!base || out.has(base)) continue;
        const m = r.model_id ? modelById.get(r.model_id) : undefined;
        if (m && m.active === false) continue;
        out.set(base, { baseModel: base, configureId: r.id, name: m?.name ?? base });
      }
      return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
  });

const friendlyError = (payload: Record<string, unknown>): string => {
  const err = String(payload.error ?? '');
  if (err === 'so_total_below_original') {
    return 'This change would bring the bill below the original sales order total — it can only stay equal or go up.';
  }
  if (err === 'variant_not_allowed') {
    return `This Model doesn't allow ${String(payload.field ?? 'that option')} "${String(payload.value ?? '')}".`;
  }
  if (err === 'pwp_line_locked') return 'This PWP line is handled by the coordinator.';
  if (err === 'pwp_swap_out_of_range') return 'A PWP reward can only be exchanged within the promotion\'s reward range.';
  if (err === 'pwp_trigger_cross_order') {
    return String(payload.reason ?? 'This item triggered a voucher already redeemed on another order — the coordinator handles the exchange.');
  }
  if (err === 'pwp_reward_sofa_revert_unsupported') {
    return 'The voucher this item triggered paid for a sofa reward — the coordinator handles the exchange.';
  }
  if (err === 'pwp_reward_unpriced') return 'That item has no PWP price yet — ask an admin to set it in the SKU Master.';
  if (err === 'sofa_set_not_priced_in_fabric') {
    return 'This sofa was sold as a set with its accessories, and the set has no price in this fabric. Ask an admin to set one in Combo Pricing, or choose a fabric of the same price.';
  }
  if (err === 'discount_exceeds_new_price') return 'The discount on this sofa is more than its price in this fabric — the coordinator handles this change.';
  if (err === 'product_unpriced') return 'That product has no selling price yet — ask an admin to price it first.';
  if (err === 'so_sofa_no_other_main') return 'A sofa cannot share a sales order with a bedframe or mattress.';
  if (err === 'so_has_children') return 'This order already has a delivery or invoice — lines are locked.';
  if (err === 'so_edit_lease_conflict') return String(payload.message ?? 'Someone else is saving this order. Wait a minute and try again.');
  const reason = payload.reason ?? payload.message;
  return reason ? String(reason) : (err || 'Save failed.');
};

export const TbcLineEditor = ({ docNo, target, onTouched, onSaved, onClose }: {
  docNo: string;
  target: TbcEditTarget;
  /** Something was picked here and is not saved yet. */
  onTouched?: (touched: boolean) => void;
  onSaved: () => void;
  onClose: () => void;
}) => {
  const qc = useQueryClient();
  const v = target.variants;
  const product = useMfgProductByCode(target.itemCode);
  const productId = product.data?.id;
  const category: 'SOFA' | 'BEDFRAME' | null =
    target.itemGroup === 'sofa' ? 'SOFA' : target.itemGroup === 'bedframe' ? 'BEDFRAME' : null;
  /* A Sofa Accessory line (owner 2026-10-16, lib/sofa-accessories.ts) — sold
     with its colour KIV, it needs it filled here: Houzs's tbc-update copies a
     sofa's confirmed colour to the sofa's own lines only, and an open colour on
     this line blocks the Processing Date. Fabric only, and no tier add-on —
     Houzs charges none on a Sofa Accessory (so `category` stays null for the
     price difference below). */
  const isAccessory = target.itemGroup === 'fabric_accessory';

  /* ── Fabric (sofa + bedframe) ─────────────────────────────────────── */
  const fabricLib = useFabricLibrary();
  const fabricColours = useFabricColours();
  const allowedFabricsQ = useModelAllowedFabricCodes(productId);
  const addonCfgQ = useFabricTierAddonConfig();
  // migration 0172 — per-Model Δ override for this line's Model (same for the
  // prev/next fabric in the difference; the Model doesn't change on a fill-in).
  const modelOverridesQ = useModelFabricTierOverrides();
  const baseModelOverride = useMemo(() => {
    const id = product.data?.model_id ?? null;
    if (!id) return null;
    const row = (modelOverridesQ.data ?? []).find((r) => r.modelId === id);
    return row ? { tier2Delta: row.tier2Delta, tier3Delta: row.tier3Delta } : null;
  }, [modelOverridesQ.data, product.data]);
  // migration 0184 — per-compartment Δ overrides. For a SOFA build the effective
  // Δ is the MAX over the SET special values (the Model override + every override
  // whose compartment code is in the build's cells), resolved by the shared
  // resolveFabricTierOverride so the fill-in difference matches the server.
  // Non-sofa lines carry no cells → resolve returns the Model override unchanged.
  const compartmentOverridesQ = useCompartmentFabricTierOverrides();
  const compartmentOverrideMap = useMemo(
    () => new Map((compartmentOverridesQ.data ?? []).map((r) => [r.compartmentId, { tier2Delta: r.tier2Delta, tier3Delta: r.tier3Delta }])),
    [compartmentOverridesQ.data],
  );
  const modelFabricOverride = useMemo(
    () => resolveFabricTierOverride((target.buildCells ?? []).map((c) => c.moduleId).filter(Boolean), baseModelOverride, compartmentOverrideMap),
    [target.buildCells, baseModelOverride, compartmentOverrideMap],
  );
  // A Sofa Accessory's own Model ticks no fabrics — to Houzs an empty pool is no
  // restriction — so it offers every active colour; its colour is its own.
  const allowedFabricCodes = useMemo(() => {
    const ticked = allowedFabricsQ.data ?? [];
    if (!isAccessory || ticked.length > 0) return ticked;
    return (fabricColours.data ?? []).filter((c) => c.active !== false).map((c) => c.colourId);
  }, [allowedFabricsQ.data, isAccessory, fabricColours.data]);
  // Series rows offered on this Model — same construction the Configurator
  // uses (allowed colour codes → their series, joined to the library).
  const fabricRows = useMemo<ProductFabricRow[]>(() => {
    if (!category && !isAccessory) return [];
    const enabled = new Set(allowedFabricCodes);
    const fabricIds = new Set(
      (fabricColours.data ?? []).filter((c) => enabled.has(c.colourId)).map((c) => c.fabricId),
    );
    return (fabricLib.data ?? [])
      .filter((f) => fabricIds.has(f.id))
      .map((f) => ({ fabricId: f.id, active: f.active, surcharge: f.defaultSurcharge }));
  }, [category, isAccessory, allowedFabricCodes, fabricColours.data, fabricLib.data]);

  // undefined = untouched (line keeps its stored pick); null = cleared.
  const [fabricSel, setFabricSel] = useState<FabricSelection | null | undefined>(undefined);
  const fabricTouched = fabricSel !== undefined;
  const shownFabricId = fabricTouched ? (fabricSel?.fabricId ?? null) : ((v.fabricId as string | undefined) ?? null);
  const shownFabricLabel = fabricTouched ? (fabricSel?.fabricLabel ?? null) : ((v.fabricLabel as string | undefined) ?? null);
  const shownColourId = fabricTouched ? (fabricSel?.colourId ?? null) : ((v.colourId as string | undefined) ?? null);
  const tierOf = (fabricId: string | null): FabricTier | null => {
    if (!fabricId || !category) return null;
    const row = (fabricLib.data ?? []).find((f) => f.id === fabricId);
    const t = category === 'SOFA' ? row?.sofaTier : row?.bedframeTier;
    return (t as FabricTier | undefined) ?? null;
  };
  const fabricDeltaRM = category && addonCfgQ.data && fabricTouched
    ? fabricTierAddon(category, tierOf(fabricSel?.fabricId ?? null), addonCfgQ.data, modelFabricOverride)
      - fabricTierAddon(category, tierOf((v.fabricId as string | undefined) ?? null), addonCfgQ.data, modelFabricOverride)
    : 0;
  // The sofa's or the bedframe's own price in the new fabric (owner 2026-12-25, bedframes
  // 2026-12-27), on top of the add-on's difference above.
  const sofaModelQ = useSofaCustomizerData(category === 'SOFA' ? productId : undefined);
  const sofaCombosQ = useSofaCombos(product.data?.base_model, { enabled: category === 'SOFA' && !!product.data?.base_model });
  const linePrices = useMemo(
    () => (category === 'SOFA' && sofaModelQ.data && sofaCombosQ.data
      ? orderedSofaPrices(
        { itemCode: target.itemCode, variants: v, isPwp: target.isPwp, ...(target.buildCells ? { buildCells: target.buildCells } : {}) },
        sofaModelQ.data, sofaCombosQ.data,
      )
      : category === 'BEDFRAME' && product.data ? orderedBedframePrices({ variants: v, isPwp: target.isPwp }, product.data)
        : null),
    [category, sofaModelQ.data, sofaCombosQ.data, product.data, target.itemCode, target.isPwp, target.buildCells, v],
  );
  const linePricesLoading = fabricTouched && (category === 'SOFA' ? sofaModelQ.isLoading || sofaCombosQ.isLoading : category === 'BEDFRAME' && product.isLoading);
  const levelOf = category === 'BEDFRAME' ? bedframeTierOfFabric : sofaTierOfFabric;
  const levelChange = fabricTouched && linePrices
    ? linePrices.change(
      levelOf({ fabricId: v.fabricId as string | undefined, colourId: v.colourId as string | undefined }, fabricLib.data, fabricColours.data),
      levelOf(fabricSel, fabricLib.data, fabricColours.data),
    )
    : { rm: 0 };

  /* ── Sofa leg height ──────────────────────────────────────────────── */
  const sofaLegOpts = useSofaLegHeights(target.itemGroup === 'sofa' ? productId : undefined);
  const sofaLegRows: BedframeOptionRow[] = useMemo(
    () => (sofaLegOpts.data ?? []).map((o, i) => ({ id: o.value, kind: 'leg_height', value: o.value, surcharge: o.surcharge, sortOrder: i })),
    [sofaLegOpts.data],
  );
  const [sofaLeg, setSofaLeg] = useState<string | null | undefined>(undefined);
  // The POS sends a sofa's leg as sofaLegHeight and Houzs keeps it as legHeight,
  // which is what the printed order and the PO read.
  const orderedSofaLeg = ((v.legHeight ?? v.sofaLegHeight) as string | undefined) ?? null;
  const shownSofaLeg = sofaLeg !== undefined ? sofaLeg : orderedSofaLeg;
  const legSurcharge = (rows: BedframeOptionRow[], value: string | null) =>
    rows.find((o) => o.value === value)?.surcharge ?? 0;
  const sofaLegDeltaRM = sofaLeg !== undefined
    ? legSurcharge(sofaLegRows, sofaLeg) - legSurcharge(sofaLegRows, orderedSofaLeg)
    : 0;

  /* ── Bedframe gap / leg / divan (variants store the human LABEL) ──── */
  const bfOpts = useBedframeCustomizerData(target.itemGroup === 'bedframe' ? productId : undefined);
  const bfByKind = useMemo(() => {
    const m: Record<string, BedframeOptionRow[]> = { gap: [], leg_height: [], divan_height: [] };
    for (const o of bfOpts.data ?? []) if (m[o.kind]) m[o.kind]!.push(o);
    return m;
  }, [bfOpts.data]);
  const [bfGap, setBfGap] = useState<string | null | undefined>(undefined);       // option VALUE (label)
  const [bfLeg, setBfLeg] = useState<string | null | undefined>(undefined);
  const [bfDivan, setBfDivan] = useState<string | null | undefined>(undefined);
  const shownGap = bfGap !== undefined ? bfGap : ((v.gap as string | undefined) ?? null);
  const shownBfLeg = bfLeg !== undefined ? bfLeg : ((v.legHeight as string | undefined) ?? null);
  const shownDivan = bfDivan !== undefined ? bfDivan : ((v.divanHeight as string | undefined) ?? null);
  const bfDeltaRM =
    (bfGap !== undefined ? legSurcharge(bfByKind.gap ?? [], bfGap) - legSurcharge(bfByKind.gap ?? [], (v.gap as string | undefined) ?? null) : 0)
    + (bfLeg !== undefined ? legSurcharge(bfByKind.leg_height ?? [], bfLeg) - legSurcharge(bfByKind.leg_height ?? [], (v.legHeight as string | undefined) ?? null) : 0)
    + (bfDivan !== undefined ? legSurcharge(bfByKind.divan_height ?? [], bfDivan) - legSurcharge(bfByKind.divan_height ?? [], (v.divanHeight as string | undefined) ?? null) : 0);

  /* ── Special add-ons (bedframe / mattress / sofa) ─────────────────── */
  const specialsQ = useSpecialAddons();
  const allowedSpecialsQ = useModelAllowedSpecials(productId);
  const specialAddons = useMemo(() => {
    const allowed = new Set(allowedSpecialsQ.data ?? []);
    const cat = (product.data?.category ?? '').toUpperCase();
    return (specialsQ.data ?? []).filter(
      (a) => a.active && allowed.has(a.code) && a.categories.map((x) => x.toUpperCase()).includes(cat),
    );
  }, [specialsQ.data, allowedSpecialsQ.data, product.data?.category]);
  // A sofa's compartments, read the way Houzs's tbc-update reads them: the
  // split build's module lines, else the cells a whole-unit line carries. They
  // price an add-on set by compartment; null off a sofa.
  const lineCompartments = useMemo(
    () => target.itemGroup === 'sofa'
      ? sofaBuildCompartments(target.buildCells ?? (Array.isArray(v.cells) ? (v.cells as Array<{ moduleId?: string }>) : []))
      : null,
    [target.itemGroup, target.buildCells, v],
  );
  const seededSpecials = useMemo<SpecialSel[]>(() => {
    const ids = (v.specialIds as string[] | undefined) ?? [];
    const labels = (v.specialLabels as string[] | undefined) ?? [];
    const choices = (v.specialChoices as Record<string, string[]> | undefined) ?? {};
    return ids.map((code, i) => {
      const addon = (specialsQ.data ?? []).find((a) => a.code === code);
      const ch = choices[code] ?? [];
      return {
        id: code,
        label: addon?.label ?? labels[i] ?? code,
        choices: ch,
        surcharge: addon ? specialSelSurchargeRM(addon, ch, lineCompartments) : 0,
      };
    });
  }, [v, specialsQ.data, lineCompartments]);
  const [specialSel, setSpecialSel] = useState<SpecialSel[] | undefined>(undefined);
  const shownSpecials = specialSel ?? seededSpecials;
  // Both sides re-priced on today's add-on list, as the server's delta is.
  const specialsDeltaRM = specialSel !== undefined
    ? specialSelsSurchargeFor(specialSel, specialsQ.data ?? [], lineCompartments)
      - specialSelsSurchargeFor(seededSpecials, specialsQ.data ?? [], lineCompartments)
    : 0;

  /* ── Custom / other (free-text special-order line) ────────────────────
     Mirrors the Houzs SpecialOrders component's Custom-order fields:
     variants.extraAddonNote (description) + variants.extraAddonAmountRM
     (surcharge RM). Configurator captures these at initial cart build;
     coordinators author them via Houzs desktop SpecialOrders. Before this,
     the drawer editor didn't render them, so a Houzs-authored Custom/other
     was invisible to the POS salesperson and couldn't be edited in place. */
  const seededExtraNote = (v.extraAddonNote as string | undefined) ?? '';
  const seededExtraAmountRM = Number(v.extraAddonAmountRM ?? 0) || 0;
  const [extraNote, setExtraNote] = useState<string | undefined>(undefined);
  const [extraAmountRM, setExtraAmountRM] = useState<number | undefined>(undefined);
  const shownExtraNote = extraNote !== undefined ? extraNote : seededExtraNote;
  const shownExtraAmountRM = extraAmountRM !== undefined ? extraAmountRM : seededExtraAmountRM;
  const extraTouched = extraNote !== undefined || extraAmountRM !== undefined;
  const extraDeltaRM = extraTouched ? shownExtraAmountRM - seededExtraAmountRM : 0;

  const touched = fabricTouched || sofaLeg !== undefined || bfGap !== undefined
    || bfLeg !== undefined || bfDivan !== undefined || specialSel !== undefined
    || extraTouched;
  useEffect(() => {
    onTouched?.(touched);
    return () => onTouched?.(false);
  }, [onTouched, touched]);
  const deltaRM = fabricDeltaRM + (levelChange.rm ?? 0) + sofaLegDeltaRM + bfDeltaRM + specialsDeltaRM + extraDeltaRM;
  const belowFloor = deltaRM < 0;

  /* ── Save (variants delta) ────────────────────────────────────────── */
  const [error, setError] = useState<string | null>(null);
  const authedPost = async (path: string, body: unknown) => {
    // Houzs refuses line writes without the edit lease (so_edit_lease_conflict).
    const res = await withSoLineLease(docNo, (leaseToken) => authedFetchRaw(path, {
      method: 'POST',
      headers: { 'X-SO-Edit-Lease': leaseToken },
      body: JSON.stringify(body),
    }));
    if (!res.ok) {
      let payload: Record<string, unknown> = { error: `http_${res.status}` };
      try { payload = (await res.json()) as Record<string, unknown>; } catch { /* keep http_NNN */ }
      throw new Error(friendlyError(payload));
    }
    return res.json();
  };

  const save = useMutation({
    mutationFn: async () => {
      const patch: Record<string, unknown> = {};
      if (fabricTouched) {
        if (fabricSel) {
          patch.fabricId = fabricSel.fabricId;
          patch.fabricLabel = fabricSel.fabricLabel;
          patch.colourId = fabricSel.colourId;
          patch.colourLabel = fabricSel.colourLabel;
          patch.colourHex = fabricSel.colourHex ?? null;
          // The colour code IS the procurement fabric_code (same mapping the
          // handover uses) — it satisfies the required-fabricCode axis.
          patch.fabricCode = fabricSel.colourId;
        } else {
          patch.fabricId = null; patch.fabricLabel = null; patch.colourId = null;
          patch.colourLabel = null; patch.colourHex = null; patch.fabricCode = null;
        }
      }
      if (sofaLeg !== undefined) patch.sofaLegHeight = sofaLeg;
      if (bfGap !== undefined) { patch.gap = bfGap; patch.gapLabel = bfGap; }
      if (bfLeg !== undefined) { patch.legHeight = bfLeg; patch.legHeightLabel = bfLeg; }
      if (bfDivan !== undefined) { patch.divanHeight = bfDivan; patch.divanHeightLabel = bfDivan; }
      if (specialSel !== undefined) {
        const codes = specialSel.map((s) => s.id);
        patch.specials = codes;
        patch.specialIds = codes;
        patch.specialLabels = specialSel.map((s) => s.label);
        patch.specialChoices = Object.fromEntries(specialSel.map((s) => [s.id, s.choices ?? []]));
      }
      if (extraTouched) {
        // Empty description clears both — matches Configurator's semantics + the
        // Houzs SpecialOrders "remove custom line" flow.
        const cleanNote = shownExtraNote.trim();
        if (cleanNote) {
          patch.extraAddonNote = cleanNote;
          patch.extraAddonAmountRM = Number.isFinite(shownExtraAmountRM) ? shownExtraAmountRM : 0;
        } else {
          patch.extraAddonNote = null;
          patch.extraAddonAmountRM = null;
        }
      }
      return authedPost(`/mfg-sales-orders/${docNo}/items/${target.itemId}/tbc-update`, { variants: patch });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['my-orders'] });
      onSaved();
    },
    onError: (e: Error) => setError(e.message),
  });

  /* ── Product swap ─────────────────────────────────────────────────── */
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapQuery, setSwapQuery] = useState('');
  const swapCtx = useSwapContext(docNo, target);
  const candidates = useSwapCandidates(swapQuery, swapCtx.data);
  const prevLineTotal = (target.qty * target.unitPriceCenti) - target.discountCenti;
  const swap = useMutation({
    mutationFn: async (code: string) =>
      authedPost(`/mfg-sales-orders/${docNo}/items/${target.itemId}/tbc-swap`, { itemCode: code }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['my-orders'] });
      onSaved();
    },
    onError: (e: Error) => setError(e.message),
  });

  const isSofa = target.itemGroup === 'sofa';
  const isBedframe = target.itemGroup === 'bedframe';

  /* ── Sofa exchange (Loo 2026-06-12) ─────────────────────────────────
     A sofa build is exchanged in the CONFIGURATOR, not by a one-line swap:
     "Change product" offers Same Model (canvas seeded with the current
     build) or Other Model (pick the target sofa Model), the configurator's
     primary button becomes "Confirm Change", and tbc-swap-sofa replaces the
     whole build server-side with the same floor rule. */
  const navigate = useNavigate();
  const isSofaLine = isSofa || target.isSofaBuild;
  const [sofaSwapOpen, setSofaSwapOpen] = useState(false);
  const sofaModels = useSofaSwapModels(isSofaLine && sofaSwapOpen);
  const currentBaseModel = (product.data?.base_model ?? '').trim();
  const sameModelEntry =
    (sofaModels.data ?? []).find((m) => m.baseModel === currentBaseModel)
    ?? (product.data ? { baseModel: currentBaseModel, configureId: product.data.id, name: currentBaseModel || target.itemCode } : null);
  const goConfigure = (configureId: string, sameModel: boolean) => {
    const qs = `swapDoc=${encodeURIComponent(docNo)}&swapItem=${encodeURIComponent(target.itemId)}&swapTotal=${target.buildTotalCenti}`;
    navigate(
      `/configure/${configureId}?${qs}`,
      sameModel && target.buildCells && target.buildCells.length > 0
        ? { state: { swapCells: target.buildCells, swapDepth: swapDepthOf(target.variants) } }
        : undefined,
    );
  };

  return (
    <div className={styles.editor}>
      {(category || isAccessory) && fabricRows.length > 0 && (
        <FabricColourPicker
          productFabrics={fabricRows}
          fabricId={shownFabricId}
          fabricLabel={shownFabricLabel}
          colourId={shownColourId}
          onChange={(next) => setFabricSel(next)}
          category={category ?? 'SOFA'}
          addonConfig={isAccessory ? null : addonCfgQ.data ?? null}
          modelOverride={isAccessory ? null : modelFabricOverride}
          {...(linePrices ? { levelExtraRM: linePrices.extraRM } : {})}
          enabledColourIds={allowedFabricCodes}
          optional
          onClear={() => setFabricSel(null)}
        />
      )}

      {isSofa && sofaLegRows.length > 0 && (
        <OptionSelect
          label="Leg height"
          opts={sofaLegRows}
          selectedId={shownSofaLeg}
          onPick={(o) => setSofaLeg(o.value)}
          onClear={() => setSofaLeg(null)}
        />
      )}

      {isBedframe && (
        <>
          {(bfByKind.gap ?? []).length > 0 && (
            <OptionSelect label="Mattress gap" opts={bfByKind.gap!}
              selectedId={(bfByKind.gap ?? []).find((o) => o.value === shownGap)?.id ?? null}
              onPick={(o) => setBfGap(o.value)} onClear={() => setBfGap(null)} />
          )}
          {(bfByKind.leg_height ?? []).length > 0 && (
            <OptionSelect label="Leg height" opts={bfByKind.leg_height!}
              selectedId={(bfByKind.leg_height ?? []).find((o) => o.value === shownBfLeg)?.id ?? null}
              onPick={(o) => setBfLeg(o.value)} onClear={() => setBfLeg(null)} />
          )}
          {(bfByKind.divan_height ?? []).length > 0 && (
            <OptionSelect label="Divan height" opts={bfByKind.divan_height!}
              selectedId={(bfByKind.divan_height ?? []).find((o) => o.value === shownDivan)?.id ?? null}
              onPick={(o) => setBfDivan(o.value)} onClear={() => setBfDivan(null)} />
          )}
        </>
      )}

      {specialAddons.length > 0 && (
        <SpecialAddonsPicker addons={specialAddons} value={shownSpecials} onChange={setSpecialSel} buildCompartments={lineCompartments} />
      )}

      {/* Custom / other — mirrors the Houzs SpecialOrders Custom-order fields.
          Shown always so a POS salesperson can (a) see anything a coordinator
          authored via Houzs desktop, (b) add or edit their own post-hoc. */}
      <div className={styles.specialsBlock}>
        <div className={styles.subheading}>Custom / other</div>
        <label className={styles.field}>
          <span>Description</span>
          <textarea
            rows={2}
            value={shownExtraNote}
            placeholder="Free-text (e.g. Extra arm padding)"
            onChange={(e) => setExtraNote(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span>Extra charge (RM)</span>
          <input
            type="number"
            min={0}
            step="0.01"
            value={shownExtraAmountRM}
            onChange={(e) => setExtraAmountRM(Number(e.target.value) || 0)}
          />
        </label>
      </div>

      {/* Price impact preview — the server recomputes the same delta and is
          authoritative; a negative delta can't be saved (floor rule). */}
      {touched && (
        <div className={`${styles.deltaNote} ${belowFloor || levelChange.no ? styles.deltaNoteBad : ''}`}>
          {linePricesLoading ? 'Working out the price…' : levelChange.no ? levelChange.no : deltaRM > 0
            ? `Adds ${fmtRM(deltaRM)}${target.qty > 1 ? ` × ${target.qty}` : ''} to the bill`
            : deltaRM === 0
              ? 'No price change'
              : `${fmtRM(Math.abs(deltaRM))} below the current line — the bill can't go below the original total`}
        </div>
      )}
      {error && <div className={styles.error}>{error}</div>}

      <div className={styles.actions}>
        {isSofaLine && (
          <Button variant="ghost" onClick={() => { setSofaSwapOpen((v) => !v); setError(null); }}>
            {sofaSwapOpen ? 'Keep this sofa' : 'Change product'}
          </Button>
        )}
        {/* PWP lines swap too (Loo 2026-06-12) — within the promotion's own
            range; useSwapContext narrows the search, the server re-enforces. */}
        {!isSofa && !target.isSofaBuild && swapCtx.data?.kind !== 'locked' && (
          <Button variant="ghost" onClick={() => { setSwapOpen((s) => !s); setError(null); }}>
            {swapOpen ? 'Keep this product' : 'Change product'}
          </Button>
        )}
        <span className={styles.actionsSpacer} />
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!touched || belowFloor || !!levelChange.no || linePricesLoading || save.isPending}
          onClick={() => { setError(null); save.mutate(); }}
        >
          {save.isPending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>

      {isSofaLine && sofaSwapOpen && (
        <div className={styles.swapBlock}>
          <div className={styles.swapEmpty}>
            Exchange this sofa in the configurator — rebuild it, then tap Confirm Change.
            The bill keeps the original total as its floor.
          </div>
          {target.isPwp && (
            <div className={styles.swapEmpty}>
              PWP reward — a build matching the voucher's reward combos keeps its
              PWP price; anything else prices normally and the voucher returns
              to the customer for a later redemption.
            </div>
          )}
          <button
            type="button"
            className={styles.swapRow}
            disabled={!sameModelEntry}
            onClick={() => sameModelEntry && goConfigure(sameModelEntry.configureId, true)}
          >
            <span className={styles.swapName}>Change to Same Model</span>
            <span className={styles.swapMeta}>
              {sameModelEntry ? `${sameModelEntry.name} — starts from the current build` : 'Loading…'}
            </span>
          </button>
          <div className={styles.swapEmpty}>Change to Other Model</div>
          {(sofaModels.data ?? []).filter((m) => m.baseModel !== currentBaseModel).map((m) => (
            <button
              key={m.baseModel}
              type="button"
              className={styles.swapRow}
              onClick={() => goConfigure(m.configureId, false)}
            >
              <span className={styles.swapName}>{m.name}</span>
              <span className={styles.swapMeta}>{m.baseModel}</span>
            </button>
          ))}
          {sofaSwapOpen && !sofaModels.isLoading && (sofaModels.data ?? []).filter((m) => m.baseModel !== currentBaseModel).length === 0 && (
            <div className={styles.swapEmpty}>No other sofa Models available.</div>
          )}
        </div>
      )}

      {swapOpen && (
        <div className={styles.swapBlock}>
          {swapCtx.data?.kind === 'reward' && (
            <div className={styles.swapEmpty}>
              PWP reward — showing items inside this promotion's reward range, at their PWP price.
            </div>
          )}
          <div className={styles.swapSearch}>
            <Search size={16} strokeWidth={1.75} aria-hidden />
            <input
              type="text"
              value={swapQuery}
              onChange={(e) => setSwapQuery(e.target.value)}
              placeholder="Search products by code or name…"
            />
          </div>
          {(candidates.data ?? []).map((p) => {
            // A reward swap charges the new SKU's PWP price; everything else
            // the catalog selling price — mirrors the server's tbc-swap.
            const isReward = swapCtx.data?.kind === 'reward';
            const priceSen = isReward
              ? Math.max(0, Math.round(Number(p.pwp_price_sen ?? 0)))
              : Math.max(0, Math.round(Number(p.sell_price_sen ?? 0)));
            const unpriced = isReward
              ? (swapCtx.data?.kind === 'reward' && swapCtx.data.promoType !== 'promo' && priceSen <= 0)
              : priceSen <= 0;
            const newTotal = (target.qty * priceSen) - target.discountCenti;
            const below = newTotal < prevLineTotal;
            return (
              <button
                key={p.code}
                type="button"
                className={styles.swapRow}
                disabled={unpriced || below || swap.isPending}
                onClick={() => { setError(null); swap.mutate(p.code); }}
              >
                <span className={styles.swapName}>{p.name}</span>
                <span className={styles.swapMeta}>
                  {p.code}
                  {unpriced
                    ? ' · unpriced'
                    : ` · ${fmtRM(Math.round(priceSen / 100))}${isReward ? ' PWP' : ''}`}
                  {below ? ' · below original total' : ''}
                </span>
              </button>
            );
          })}
          {swapQuery.trim().length >= 2 && (candidates.data ?? []).length === 0 && !candidates.isLoading && (
            <div className={styles.swapEmpty}>No matching products in this range.</div>
          )}
        </div>
      )}
    </div>
  );
};
