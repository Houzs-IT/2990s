import { create } from 'zustand';
import { buildVariantSummary, summarizeSofaCells, type DesiredFreeGift } from '@2990s/shared';
import {
  accessoryOfKey, cartCategoryConflict, isFreeItemLine, isPwpReward, sanitizeQty, sofaAccessoryLine,
  type CartConfig, type CartLine, type FlatConfigSnapshot,
} from '@2990s/shared/pos/cart';
import { clearHandoverFormSnapshot } from '../lib/handover-helpers';
import type { AccessoryLine } from '../lib/sofa-accessories';

/* What a line holds is @2990s/shared/pos/cart: the AI Connector prepares the same lines. */
export {
  accessoryOfKey, cartCategoryConflict, cartHasMainNonSofa, cartHasNonSofa, cartHasSofa, isStandaloneAccessory, sofaAccessoryConfig, sofaAccessoryLine,
} from '@2990s/shared/pos/cart';
export type {
  BedframeConfigSnapshot, CartConfig, CartLine, FlatConfigSnapshot, SizeConfigSnapshot, SofaConfigSnapshot,
} from '@2990s/shared/pos/cart';

interface CartState {
  lines: CartLine[];
  /** Set when the cart was loaded from a saved quote. The quote is consumed
   *  (deleted) only when the order is confirmed — NOT on load — so reviewing a
   *  quote never destroys the saved draft. Cleared on clear()/restore(). */
  sourceQuoteId: string | null;
  addConfigured: (config: CartConfig, opts?: { editingKey?: string; qty?: number }) => string;
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  /** Strip a redeemed PWP/Promo voucher from a line and restore its original
   *  price. Called when the same-cart trigger leaves the cart (its reserved
   *  code is freed) so a reward never lingers at the PWP price with a dead code. */
  revertPwp: (key: string) => void;
  /** 0170 — make the cart's free-gift lines match `desired` (add/update/remove). */
  reconcileFreeGifts(desired: DesiredFreeGift[], nameById: Map<string, string>): void;
  /** Replace a sofa line's Sofa Accessory lines with `lines` (one per accessory
   *  × fabric), placed right after the sofa. [] removes them. */
  setSofaAccessories(sofaKey: string, lines: AccessoryLine[]): void;
  /** Make a line free under an active campaign (mig 0176). Frees up to
   *  cap units; if qty > cap, splits a free line (qty=cap) off the paid one. */
  makeFree(key: string, campaign: { id: string; name: string; maxFreeQty: number }): void;
  /** Revert a made-free line to its original price + clear the marker. */
  revertFreeItem(key: string): void;
  /** Swap a reward line's voucher code in place (price unchanged). Used by the
   *  PWP reconciler when the server re-minted a trigger's codes (e.g. after a
   *  failed order burned + replaced them) and the line's snapshot went stale. */
  setPwpCode: (key: string, code: string) => void;
  /** Adopt the SERVER's per-unit price for a line after a `pricing_drift`
   *  reject — the 400 payload carries the server's own recompute
   *  (`server`, sen), which is the figure Houzs would persist anyway. Used by
   *  the handover's drift-fix flow when the tablet's catalog is missing module
   *  prices (62 sofa module SKUs carry none, so whole Models misprice
   *  client-side). No-op on PWP-reward / free-item lines: those are carved out
   *  of the drift gate server-side, so a drift error can never name them — a
   *  key that reaches here pointing at one is a bug, and silently repricing a
   *  granted line would corrupt the grant. */
  adoptServerPrice: (key: string, totalRM: number) => void;
  clear: () => void;
  restore: (lines: CartLine[], sourceQuoteId?: string | null) => void;
}

// In-memory store. Persistence moved off localStorage to the DB (pos_carts,
// WS1 2026-05-31) via useCartSync (lib/cart-sync.ts), so the cart follows the
// salesperson across devices and never bleeds to the next person on a shared
// tablet. The store API is unchanged — only the backing store moved.
export const useCart = create<CartState>()((set, get) => ({
  lines: [],
  sourceQuoteId: null,

  addConfigured(config, opts) {
    const editingKey = opts?.editingKey;
    if (editingKey && get().lines.some((l) => l.key === editingKey)) {
      set({
        lines: get().lines.map((l) =>
          l.key === editingKey ? { ...l, config, qty: sanitizeQty(config, opts?.qty, l.qty) } : l,
        ),
      });
      return editingKey;
    }
    // Sofa-exclusivity defense — the catalog disables conflicting cards so
    // this is rarely reached (only via a deep link to a configurator). It
    // is the single source of truth that guarantees the cart never holds a
    // sofa mixed with non-sofa products. No-op (don't add) on conflict.
    if (cartCategoryConflict(get().lines, config)) {
      return '';
    }
    const key = `cfg-${Math.random().toString(36).slice(2, 9)}`;
    set({ lines: [...get().lines, { key, qty: sanitizeQty(config, opts?.qty), config }] });
    return key;
  },

  setQty(key, qty) {
    const line = get().lines.find((l) => l.key === key);
    if (line && isFreeItemLine(line.config)) return;   // free-item qty is fixed (the freed quantity)
    if (line && accessoryOfKey(line.config)) return;    // follows its sofa
    if (qty < 1) { get().remove(key); return; }
    set({
      lines: get().lines.map((l) => {
        if (l.key === key) return { ...l, qty: sanitizeQty(l.config, qty) };
        // A sofa's accessories come in the same number of sets as the sofa.
        if (accessoryOfKey(l.config) === key) {
          const per = (l.config as FlatConfigSnapshot).accessoryPerSofa ?? 1;
          return { ...l, qty: per * Math.max(1, Math.floor(qty)) };
        }
        return l;
      }),
    });
  },

  remove(key) {
    // A sofa takes its accessory lines with it.
    set({ lines: get().lines.filter((l) => l.key !== key && accessoryOfKey(l.config) !== key) });
  },

  setSofaAccessories(sofaKey, accLines) {
    const lines = get().lines;
    const rest = lines.filter((l) => accessoryOfKey(l.config) !== sofaKey);
    const at = rest.findIndex((l) => l.key === sofaKey);
    if (at === -1) {
      if (rest.length !== lines.length) set({ lines: rest });
      return;
    }
    const mine = accLines.map((a) => sofaAccessoryLine(sofaKey, rest[at]!.qty, a));
    if (mine.length === 0 && rest.length === lines.length) return;
    set({ lines: [...rest.slice(0, at + 1), ...mine, ...rest.slice(at + 1)] });
  },

  adoptServerPrice(key, totalRM) {
    if (!Number.isFinite(totalRM) || totalRM <= 0) return;
    set({
      lines: get().lines.map((l) => {
        if (l.key !== key) return l;
        // Guarded lines never drift (server carve-outs), so never reprice them.
        if (isPwpReward(l.config) || isFreeItemLine(l.config)) return l;
        return { ...l, config: { ...l.config, total: totalRM } };
      }),
    });
  },

  revertPwp(key) {
    set({
      lines: get().lines.map((l) => {
        if (l.key !== key) return l;
        const c = l.config as CartConfig & {
          pwp?: boolean; pwpCode?: string; pwpTriggerLabel?: string | null; pwpOriginalTotal?: number;
        };
        if (!c.pwp && !c.pwpCode) return l;
        const next = { ...c };
        if (typeof c.pwpOriginalTotal === 'number') next.total = c.pwpOriginalTotal;
        delete next.pwp;
        delete next.pwpCode;
        delete next.pwpTriggerLabel;
        delete next.pwpOriginalTotal;
        return { ...l, config: next as CartConfig };
      }),
    });
  },

  makeFree(key, campaign) {
    const lines = get().lines;
    const idx = lines.findIndex((l) => l.key === key);
    if (idx === -1) return;
    const line = lines[idx]!;
    // Already free — no-op. Guards against a double-call capturing
    // freeItemOriginalTotal: 0 (total is already 0), which would make a
    // later revert restore the price to RM0 instead of the real original.
    if (isFreeItemLine(line.config)) return;
    // A Sofa Accessory line is rebuilt from its sofa on every edit; a split-off
    // free copy would be orphaned by that, so it is never made free here.
    if (accessoryOfKey(line.config)) return;
    const cap = Math.max(1, Math.floor(campaign.maxFreeQty));
    const freeQty = Math.min(line.qty, cap);
    const original = line.config.total;
    const freeConfig = {
      ...line.config,
      freeItemCampaignId: campaign.id,
      freeItemCampaign: campaign.name,
      freeItemOriginalTotal: original,
      total: 0,
    } as CartConfig;
    if (freeQty >= line.qty) {
      // whole line free
      set({ lines: lines.map((l) => (l.key === key ? { ...l, config: freeConfig } : l)) });
      return;
    }
    // split: paid remainder keeps the original line; a new free line carries the cap
    const freeLine: CartLine = {
      key: `cfg-${Math.random().toString(36).slice(2, 9)}`,
      qty: freeQty,
      config: freeConfig,
    };
    const paidLine: CartLine = { key: line.key, config: line.config, qty: line.qty - freeQty };
    const next = [...lines];
    next.splice(idx, 1, paidLine, freeLine);
    set({ lines: next });
  },

  revertFreeItem(key) {
    set({
      lines: get().lines.map((l) => {
        if (l.key !== key) return l;
        const c = l.config as CartConfig & { freeItemCampaignId?: string | null; freeItemCampaign?: string | null; freeItemOriginalTotal?: number };
        if (!c.freeItemCampaignId) return l;
        const next = { ...c };
        if (typeof c.freeItemOriginalTotal === 'number') next.total = c.freeItemOriginalTotal;
        delete next.freeItemCampaignId;
        delete next.freeItemCampaign;
        delete next.freeItemOriginalTotal;
        return { ...l, config: next as CartConfig };
      }),
    });
  },

  reconcileFreeGifts(desired, nameById) {
    const want = new Map(desired.map((d) => [d.key, d]));
    const current = get().lines;
    const isGift = (l: CartLine): boolean =>
      (l.config as { isFreeGift?: boolean }).isFreeGift === true;

    let changed = false;

    // Keep non-gift lines untouched (same reference); update gift lines still
    // wanted only when their derived values differ; drop gift lines no longer
    // wanted.
    const kept = current.flatMap((l) => {
      if (!isGift(l)) return [l];
      const d = want.get(l.key);
      if (!d) { changed = true; return []; }       // trigger gone → remove
      want.delete(l.key);                          // mark as satisfied
      const cfg = l.config as FlatConfigSnapshot;
      const name = nameById.get(d.giftProductId) ?? cfg.productName;
      if (l.qty === d.qty && cfg.total === 0 && cfg.freeGiftCampaign === d.campaignName && cfg.productName === name) {
        return [l];                                // unchanged → keep same object
      }
      changed = true;
      return [{ ...l, qty: d.qty, config: { ...cfg, productName: name, freeGiftCampaign: d.campaignName, total: 0 } }];
    });

    // Add any still-wanted gift lines that weren't already present.
    const added = [...want.values()].map((d) => ({
      key: d.key,
      qty: d.qty,
      config: {
        kind: 'flat' as const,
        productId: d.giftProductId,
        productName: nameById.get(d.giftProductId) ?? d.giftProductId,
        category: 'ACCESSORY',
        isFreeGift: true,
        freeGiftTriggerKey: d.triggerKey,
        freeGiftCampaign: d.campaignName,
        total: 0,
        summary: 'Free gift',
      } satisfies FlatConfigSnapshot,
    }));
    if (added.length > 0) changed = true;

    if (!changed) return;                          // idempotent — no reference churn, no effect loop
    set({ lines: [...kept, ...added] });
  },

  setPwpCode(key, code) {
    set({
      lines: get().lines.map((l) => {
        if (l.key !== key) return l;
        const c = l.config as CartConfig & { pwp?: boolean; pwpCode?: string };
        if (!c.pwp) return l;  // only a redeemed reward line carries a code
        return { ...l, config: { ...c, pwpCode: code } as CartConfig };
      }),
    });
  },

  clear() {
    set({ lines: [], sourceQuoteId: null });
    // Next customer starts with a clean handover form — never leak the
    // previous customer's details into a new order (Loo 2026-06-05).
    clearHandoverFormSnapshot();
  },

  restore(lines, sourceQuoteId = null) {
    set({ lines: lines.map((l) => ({ ...l })), sourceQuoteId });
  },
}));

export const cartSubtotal = (lines: CartLine[]): number =>
  lines.reduce((sum, l) => sum + l.qty * l.config.total, 0);

export const cartItemCount = (lines: CartLine[]): number =>
  lines.reduce((sum, l) => sum + l.qty, 0);

/**
 * Display summary for a cart line. For Custom Build sofas (cells present) we
 * re-derive the label at render time so naming changes — e.g., dropping the
 * "(1A+1A)" composition jargon from bundle-matched lines — apply to items
 * already in the cart, not just newly added ones. The selected sofa variants
 * come from their typed snapshot fields so re-deriving the build label never
 * drops the fabric, seat depth, legs or special options. Legacy bundle labels
 * retain their facing direction; other product kinds keep their summary.
 */
export const cartSummary = (config: CartConfig): string => {
  if (config.kind !== 'sofa') return config.summary;

  const fabric = config.fabricLabel?.trim() ?? '';
  const colour = config.colourLabel?.trim() || config.colourId?.trim() || '';
  // Old bundle summaries already include these exact fragments. Replace only
  // the known variant fragments, keeping the bundle name and facing direction.
  const storedFabric = fabric ? `${fabric}/${config.colourLabel ?? 'Colour KIV'}` : '';
  const build = config.cells?.length && config.depth
    ? summarizeSofaCells(config.cells, config.depth, config.seatUpgradeLabel)
    : config.summary.split(' · ').filter((part) =>
      part !== (config.depth ? `${config.depth}"` : '') && part !== storedFabric,
    ).join(' · ');
  const specialIds = config.specialIds ?? [];
  const specials = specialIds.length
    ? specialIds.map((id, index) => config.specialLabels?.[index]?.trim() || id)
    : config.specialLabels ?? [];
  const specialChoices = Object.fromEntries(specials.map((label, index) => [
    label, config.specialChoices?.[specialIds[index] ?? label] ?? [],
  ]));
  const variants = buildVariantSummary('sofa', {
    // A selected colour must never become COLOUR KIV just because an older
    // snapshot lacks its display label. No selection stays unspecified.
    fabricCode: colour ? [fabric, colour].filter(Boolean).join(' / ') : undefined,
    fabricLabel: fabric || undefined,
    seatHeight: config.depth ? `${config.depth}"` : undefined,
    sofaLegHeight: config.sofaLegHeight,
    specials,
    specialChoices,
    extraAddonNote: config.extraAddonNote,
    extraAddonAmountRM: config.extraAddonAmountRM,
  });
  const remark = config.remark?.trim();
  return [build, variants, remark ? `Remark: ${remark}` : ''].filter(Boolean).join(' · ');
};
