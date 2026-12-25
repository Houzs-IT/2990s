// ----------------------------------------------------------------------------
// What a selling rule is about: which products, narrowed by size, combo or compartment. Pure,
// so that the POS's picker (components/products/RuleTargetPicker.tsx) and the AI Connector
// (owner 2026-12-25) offer the same choices and save the same thing. The matcher is
// ../rule-target.ts.
// ----------------------------------------------------------------------------

import { normalizeComboAccessories, type RuleTarget, type TargetRefinement } from '../index';
import { POS_PICKABLE_SIZE_CODES } from './catalogue';

/** A product Model, as far as a rule about it needs to know it. */
export interface RuleModel {
  id: string; name: string; model_code: string; branding?: string | null; category?: string | null;
  allowed_options?: { sizes?: string[]; compartments?: string[] } | null;
}
interface RuleCombo { id: string; baseModel?: string | null; deletedAt?: string | null; accessories?: unknown }

/** mfg size_code → display label. Unknown codes fall through to the raw code. */
const SIZE_LABEL: Record<string, string> = {
  K: 'King', Q: 'Queen', S: 'Single', SS: 'Super Single', SK: 'Super King', SP: 'Special',
};
const FALLBACK_SIZE_CODES = ['Q', 'K', 'S', 'SS'];
export const sizeLabel = (code: string): string => SIZE_LABEL[code.toUpperCase()] ?? code;
export const ruleModelLabel = (m: RuleModel): string => [m.branding, m.name].filter(Boolean).join(' ') || m.model_code;

/** The size_codes a mattress/bedframe Model offers (allowed_options.sizes), or
 *  the 4 standard codes when the Model is unrestricted (empty pool). Filtered to
 *  POS-pickable codes so we never offer an SK/SP size that a cart line can't
 *  carry (it would be an un-matchable rule). */
export const modelSizeCodes = (m: Pick<RuleModel, 'allowed_options'>): string[] => {
  const pool = m.allowed_options?.sizes ?? [];
  if (pool.length === 0) return FALLBACK_SIZE_CODES;
  return pool.map((s) => s.toUpperCase()).filter((c) => POS_PICKABLE_SIZE_CODES.has(c));
};
/** The compartment codes a sofa Model offers (allowed_options.compartments). */
export const modelCompartments = (m: Pick<RuleModel, 'allowed_options'>): string[] =>
  (m.allowed_options?.compartments ?? []).map((c) => c.trim()).filter(Boolean);
/** The combos of one sofa Model that are still sold. */
export const combosOfModel = <C extends RuleCombo>(m: Pick<RuleModel, 'model_code'>, combos: readonly C[]): C[] =>
  combos.filter((c) => c.baseModel?.toUpperCase() === m.model_code.toUpperCase() && !c.deletedAt);

/** These offer paths validate module composition without attached pieces. */
export const supportsModuleOnlyComboTarget = (combo: { accessories?: unknown }): boolean =>
  normalizeComboAccessories(combo.accessories)?.length === 0;

export const ACCESSORY_COMBO_TARGET_NOTICE =
  'Combos with sofa accessories are not available for this rule yet. Choose a sofa-only combo or target the model instead.';

export function hasUnsupportedComboTargets(
  targets: readonly (TargetRefinement | null | undefined)[],
  combos: ReadonlyArray<{ id: string; accessories?: unknown }>,
): boolean {
  const unsupportedIds = new Set(combos.filter((combo) => !supportsModuleOnlyComboTarget(combo)).map((combo) => combo.id));
  return targets.some((target) => target?.scope === 'combo' && target.comboIds?.some((id) => unsupportedIds.has(id)));
}

/** Coerce draft targets to valid, persistable RuleTarget[]: an entry whose
 *  refinement list is empty collapses to scope 'model' (= any variant/build),
 *  so a half-finished "By size/combo/compartment" never ships an empty list
 *  (which the server Zod would reject). */
export function finalizeRuleTargets(targets: RuleTarget[]): RuleTarget[] {
  const out: RuleTarget[] = [];
  for (const t of targets) {
    if (!t.modelId) continue;
    if (t.scope === 'variant' && (t.sizeCodes?.length ?? 0) > 0) {
      out.push({ modelId: t.modelId, scope: 'variant', sizeCodes: t.sizeCodes });
    } else if (t.scope === 'combo' && (t.comboIds?.length ?? 0) > 0) {
      out.push({ modelId: t.modelId, scope: 'combo', comboIds: t.comboIds });
    } else if (t.scope === 'compartment' && (t.compartments?.length ?? 0) > 0) {
      out.push({ modelId: t.modelId, scope: 'compartment', compartments: t.compartments });
    } else {
      out.push({ modelId: t.modelId, scope: 'model' });
    }
  }
  return out;
}

/** Same idea for a single Free-Gifts condition (model fixed by the row). An
 *  empty/none-picked refinement returns null = whole Model (no condition). */
export function finalizeRefinement(ref: TargetRefinement | null | undefined): TargetRefinement | null {
  if (!ref) return null;
  if (ref.scope === 'variant' && (ref.sizeCodes?.length ?? 0) > 0) return { scope: 'variant', sizeCodes: ref.sizeCodes };
  if (ref.scope === 'compartment' && (ref.compartments?.length ?? 0) > 0) return { scope: 'compartment', compartments: ref.compartments };
  if (ref.scope === 'combo' && (ref.comboIds?.length ?? 0) > 0) return { scope: 'combo', comboIds: ref.comboIds };
  return null;
}
