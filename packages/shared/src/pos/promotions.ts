// ----------------------------------------------------------------------------
// Promotions as they are saved: a PWP or promo rule, the free gifts of a product and the terms
// a new home voucher starts with. Pure, so that what Products › PWP & Promo and Campaign Promos
// save is what the AI Connector saves (owner 2026-12-25).
// ----------------------------------------------------------------------------

import type { DefaultFreeGift, TargetRefinement } from '../index';
import { ACCESSORY_COMBO_TARGET_NOTICE, finalizeRefinement, hasUnsupportedComboTargets } from './rule-targets';

/* ── a PWP or promo rule ──────────────────────────────────────────────────── */

export type PwpRuleType = 'pwp' | 'promo';
/** SOFA is matched by Combo; Mattress and Bedframe by Model. */
export type PwpCategory = 'MATTRESS' | 'BEDFRAME' | 'SOFA';
/** SOFA trigger match mode. A sofa reward is always 'combo' (by-Model sofa reward is
 *  out of scope — owner 2026-06-20); only the trigger side has the choice. */
export type SofaMode = 'combo' | 'model';

/** A rule as Houzs serves it, as far as the form needs it. */
export interface PwpRuleSaved {
  type?: string | null; active: boolean; qtyPerTrigger: number;
  triggerCategory: string; triggerEligibleModelIds: string[]; triggerComboIds: string[]; triggerSizeCodes?: string[] | null; triggerCompartments?: string[] | null;
  rewardCategory: string; eligibleRewardModelIds: string[]; rewardComboIds: string[]; rewardSizeCodes?: string[] | null; rewardCompartments?: string[] | null;
}

/** A rule as the form holds it. */
export interface PwpRuleDraft {
  type: PwpRuleType;
  triggerCategory: PwpCategory;
  /** Trigger selection — for a SOFA trigger these are combo ids (mode 'combo') OR
   *  sofa Model ids (mode 'model'); for mattress/bedframe these are Model ids. */
  triggerModelIds: string[];
  /** SOFA trigger match mode. Ignored for non-sofa triggers (always by Model). */
  triggerSofaMode: SofaMode;
  rewardCategory: PwpCategory;
  rewardModelIds: string[];   // models (mattress/bedframe) OR combo ids (sofa reward)
  /** Optional size/compartment refinement (0182). Size codes for a mattress/
   *  bedframe side; compartments for an any-build sofa trigger. [] = none. */
  triggerSizeCodes: string[];
  triggerCompartments: string[];
  rewardSizeCodes: string[];
  rewardCompartments: string[];
  qty: number;
  active: boolean;
}

export const emptyPwpRule = (type: PwpRuleType = 'pwp'): PwpRuleDraft => ({
  type,
  triggerCategory: 'MATTRESS',
  triggerModelIds: [],
  triggerSofaMode: 'combo',
  rewardCategory: type === 'promo' ? 'MATTRESS' : 'BEDFRAME',
  rewardModelIds: [],
  triggerSizeCodes: [],
  triggerCompartments: [],
  rewardSizeCodes: [],
  rewardCompartments: [],
  qty: 1,
  active: true,
});

/** A SOFA trigger is "by Model" when it carries Model ids but no combo ids — the
 *  derived discriminator (no match_mode column; mirrors the server's reserve +
 *  /pwp-rules logic). Non-sofa triggers are always by Model. */
export const sofaTriggerByModel = (r: Pick<PwpRuleSaved, 'triggerCategory' | 'triggerComboIds' | 'triggerEligibleModelIds'>): boolean =>
  r.triggerCategory === 'SOFA' && (r.triggerComboIds?.length ?? 0) === 0 && (r.triggerEligibleModelIds?.length ?? 0) > 0;

/** A saved rule, opened in the form. */
export const pwpRuleDraft = (r: PwpRuleSaved): PwpRuleDraft => {
  const triggerCategory = (r.triggerCategory as PwpCategory) ?? 'MATTRESS';
  const rewardCategory = (r.rewardCategory as PwpCategory) ?? 'BEDFRAME';
  const triggerSofaMode: SofaMode = sofaTriggerByModel(r) ? 'model' : 'combo';
  return {
    type: (r.type as PwpRuleType) ?? 'pwp',
    triggerCategory,
    // SOFA stores combo ids (by Combo) OR sofa Model ids (by Model); other
    // categories store model ids.
    triggerModelIds: triggerCategory === 'SOFA' && triggerSofaMode === 'combo' ? r.triggerComboIds : r.triggerEligibleModelIds,
    triggerSofaMode,
    rewardCategory,
    rewardModelIds: rewardCategory === 'SOFA' ? r.rewardComboIds : r.eligibleRewardModelIds,
    triggerSizeCodes: r.triggerSizeCodes ?? [],
    triggerCompartments: r.triggerCompartments ?? [],
    rewardSizeCodes: r.rewardSizeCodes ?? [],
    rewardCompartments: r.rewardCompartments ?? [],
    qty: r.qtyPerTrigger,
    active: r.active,
  };
};

/** Why a rule cannot be saved as it is, or null. */
export function pwpRuleProblem(d: PwpRuleDraft, combos: ReadonlyArray<{ id: string; accessories?: unknown }>): string | null {
  if (!Number.isInteger(d.qty) || d.qty < 1) return 'Ratio must unlock at least 1 reward (1 : N, N ≥ 1).';
  // A sofa trigger needs an explicit selection — "any sofa" has no meaning
  // (by Combo needs combos; by Model needs Models — empty ≠ "every sofa").
  if (d.triggerCategory === 'SOFA' && d.triggerModelIds.length === 0) {
    return d.triggerSofaMode === 'model'
      ? 'Pick at least one trigger Model — any build of it will qualify.'
      : 'Pick at least one trigger combo for a sofa trigger.';
  }
  // Reward sofa is by Combo only (by-Model sofa reward is out of scope).
  if (d.rewardCategory === 'SOFA' && d.rewardModelIds.length === 0) return 'Pick at least one reward combo for a sofa reward.';
  if (d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'combo' && hasUnsupportedComboTargets([{ scope: 'combo', comboIds: d.triggerModelIds }], combos)) {
    return ACCESSORY_COMBO_TARGET_NOTICE;
  }
  return null;
}

const comesInSizes = (c: PwpCategory): boolean => c === 'MATTRESS' || c === 'BEDFRAME';
/** What is saved. Routes the selected ids to the right columns. SOFA trigger: by Combo →
 *  triggerComboIds; by Model → triggerEligibleModelIds (mutually exclusive, the
 *  server's reserve/recompute derive the mode from which array is populated).
 *  SOFA reward: always combos. Mattress/bedframe: model ids. */
export const pwpRuleBody = (d: PwpRuleDraft) => {
  const byModel = d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'model';
  const byCombo = d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'combo';
  return {
    triggerCategory: d.triggerCategory,
    triggerEligibleModelIds: byCombo ? [] : d.triggerModelIds,
    triggerComboIds: byCombo ? d.triggerModelIds : [],
    rewardCategory: d.rewardCategory,
    eligibleRewardModelIds: d.rewardCategory === 'SOFA' ? [] : d.rewardModelIds,
    rewardComboIds: d.rewardCategory === 'SOFA' ? d.rewardModelIds : [],
    // Refinement (0182), cleared on the dimension it doesn't apply to. Reward
    // sofa is by Combo, so a sofa reward never carries a compartment refinement.
    triggerSizeCodes: comesInSizes(d.triggerCategory) ? d.triggerSizeCodes : [],
    triggerCompartments: byModel ? d.triggerCompartments : [],
    rewardSizeCodes: comesInSizes(d.rewardCategory) ? d.rewardSizeCodes : [],
    rewardCompartments: [] as string[],
    qtyPerTrigger: d.qty,
    type: d.type,
    active: d.active,
  };
};

/* ── the free gifts of a product ──────────────────────────────────────────── */

/** Clean draft rows → storable entries (drop empty, floor qty, trim campaign,
 *  finalize the optional size/compartment condition — an empty refinement
 *  collapses to no condition = whole Model). */
export const cleanGifts = (rows: DefaultFreeGift[]): DefaultFreeGift[] =>
  rows
    .filter((g) => g.giftProductId)
    .map((g) => {
      const cond = finalizeRefinement(g.condition);
      return {
        giftProductId: g.giftProductId,
        qty: Math.max(1, Math.floor(g.qty)),
        campaignName: g.campaignName?.trim() || null,
        ...(cond ? { condition: cond } : {}),
      };
    });

/** Stable signature of a gift's size/compartment condition. Two same-product
 *  gifts with DIFFERENT conditions (e.g. a pillow for Queen vs for King) must NOT
 *  merge into one — keying gift dedupe on this keeps them as separate entries so
 *  adding the King batch never overwrites the Queen one (2026-06-20 fix). */
const giftCondKey = (c?: TargetRefinement | null): string => {
  if (!c || c.scope === 'model') return '';
  const norm = (a?: string[]): string => (a ?? []).map((x) => x.trim().toUpperCase()).sort().join('+');
  return `${c.scope}:${norm(c.sizeCodes)}/${norm(c.compartments)}/${norm(c.comboIds)}`;
};

/** Append `additions` to `existing`, keyed by (giftProductId, campaignName,
 *  size/compartment condition): a matching key updates its qty, a new key is
 *  appended — so one Model can carry several distinct gifts (e.g. 2 pillows + 1
 *  protector), AND the SAME product under different sizes (pillow for Queen vs
 *  for King) stays as separate entries instead of overwriting each other. */
export const mergeGifts = (existing: DefaultFreeGift[], additions: DefaultFreeGift[]): DefaultFreeGift[] => {
  const keyOf = (g: DefaultFreeGift) => `${g.giftProductId} ${g.campaignName ?? ''} ${giftCondKey(g.condition)}`;
  const out = existing.map((g) => ({ ...g }));
  const at = new Map(out.map((g, i) => [keyOf(g), i] as const));
  for (const a of additions) {
    const k = keyOf(a);
    const i = at.get(k);
    if (i != null) out[i] = { ...a };
    else { at.set(k, out.length); out.push({ ...a }); }
  }
  return out;
};

/* ── a home voucher ───────────────────────────────────────────────────────── */

export const DEFAULT_VOUCHER_TERMS = `1. You may apply this voucher as a deduction to an existing order or new order.
2. This voucher is eligible for all 2990's products.
3. The voucher is not redeemable for cash and cannot be refunded.
4. 2990's is not liable for any damages incurred during the purchase, redemption, or use of the voucher, loss of the voucher, or unauthorized use by individuals not approved by you.
5. 2990's reserves the right to modify, change, amend, terminate, or cancel these terms and conditions at its sole discretion without prior notice.`;
