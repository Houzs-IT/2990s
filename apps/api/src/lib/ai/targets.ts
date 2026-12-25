// ----------------------------------------------------------------------------
// What a selling rule is about, in words, for the AI Connector: the products of a delivery
// fee, a free item campaign or a promotion, narrowed by size, combo or compartment. The same
// choices, saved the same way, as the POS's picker (@2990s/shared/pos/rule-targets).
// ----------------------------------------------------------------------------

import { buildComboLabel, type RuleTarget, type TargetRefinement } from '@2990s/shared';
import {
  ACCESSORY_COMBO_TARGET_NOTICE, combosOfModel, finalizeRuleTargets, modelCompartments, modelSizeCodes, ruleModelLabel, sizeLabel, supportsModuleOnlyComboTarget, type RuleModel,
} from '@2990s/shared/pos/rule-targets';
import { z } from 'zod';
import { comboRows, type ComboWire } from './catalogue';
import { modulesIn } from './layout';
import { Refusal, name, pick, same, type Kit } from './kit';

/** Every product Model, on the POS or not: the POS's rules may name any of them. */
export type Model = RuleModel & { active?: boolean };
export const productModels = async (k: Kit): Promise<Model[]> => (await k.houzs<{ models?: Model[] }>('/product-models')).models ?? [];
export const pickModel = (models: Model[], asked: string, kind = 'product'): Model => pick(models, asked, (m) => [m.name, m.model_code, ruleModelLabel(m), m.id], kind);
/** One compartment as a person may write it, "cnr" or "1a lhf". Null when none is called that. */
export function compartmentIn(text: string, among: readonly string[] = []): string | null {
  const codes = modulesIn(text, among);
  return codes?.length === 1 ? codes[0]! : null;
}
type Named = Pick<ComboWire, 'label' | 'modules'>;
export const comboCalled = (c: Named): string => c.label || buildComboLabel(c.modules);
const compartmentsOf = (c: Named): string => buildComboLabel(c.modules);
/** What tells a combo from the sofa's others: its name, or what it is made of where two share one. */
export const comboAmong = <C extends Named>(combos: readonly C[], c: C, madeOf: (c: C) => string = compartmentsOf): string =>
  (combos.some((x) => x !== c && same(comboCalled(x), comboCalled(c))) ? madeOf(c) : comboCalled(c));
export function pickCombo<C extends Named>(combos: C[], asked: string, kind: string, madeOf: (c: C) => string = compartmentsOf): C {
  const shown = (c: C) => comboAmong(combos, c, madeOf);
  const one = [shown, madeOf].map((said) => combos.filter((c) => same(said(c), asked))).find((found) => found.length === 1);
  return one?.[0] ?? pick(combos, asked, (c) => [shown(c), comboCalled(c), madeOf(c), compartmentsOf(c)], kind);
}

/** What a rule about one product is narrowed to: "King or Queen", "CNR", a combo by its name. '' = nothing. */
export const onlyWith = (c: TargetRefinement | null | undefined, combo: (id: string) => string): string => (!c || c.scope === 'model' ? ''
  : (c.scope === 'variant' ? (c.sizeCodes ?? []).map(sizeLabel) : c.scope === 'compartment' ? c.compartments ?? [] : (c.comboIds ?? []).map(combo)).join(' or '));

export const targetArg = z.object({
  product: name('The product, by its name or code'),
  sizes: z.array(z.enum(['King', 'Queen', 'Single', 'Super Single'])).min(1).max(4).optional().describe('Mattress and bedframe: only these sizes. Every size if left out'),
  combos: z.array(name('A combo, by its name')).min(1).max(30).optional().describe('Sofa: only these combos of it'),
  compartments: z.array(name('A compartment, e.g. CNR', 40)).min(1).max(30).optional().describe('Sofa: only one built with any of these compartments'),
}).strict();
export type AskedTarget = z.infer<typeof targetArg>;

/** The products a rule is for, as it is saved. `among`: only products of these categories. */
export async function readTargets(k: Kit, asked: AskedTarget[], among?: readonly string[]): Promise<RuleTarget[]> {
  const [all, combos] = await Promise.all([productModels(k), comboRows(k)]);
  const models = among ? all.filter((m) => among.includes((m.category ?? '').toUpperCase())) : all;
  const targets = asked.map((a): RuleTarget => {
    const m = pickModel(models, a.product);
    const category = (m.category ?? '').toUpperCase();
    if ([a.sizes, a.combos, a.compartments].filter(Boolean).length > 1) throw new Refusal(`Narrow ${m.name} in one way only: by size, by combo or by compartment.`);
    if (a.sizes) {
      if (category !== 'MATTRESS' && category !== 'BEDFRAME') throw new Refusal(`${m.name} is not chosen by size.`);
      const offers = modelSizeCodes(m);
      return {
        modelId: m.id, scope: 'variant', sizeCodes: [...new Set(a.sizes.map((s) => {
          const code = offers.find((c) => sizeLabel(c) === s);
          if (!code) throw new Refusal(`${m.name} does not come in ${s}. It comes in ${offers.map(sizeLabel).join(', ')}.`);
          return code;
        }))],
      };
    }
    if ((a.combos || a.compartments) && category !== 'SOFA') throw new Refusal(`${m.name} is not a sofa, so it has no combos or compartments.`);
    if (a.combos) {
      const own = combosOfModel(m, combos);
      const picked = a.combos.map((c) => pickCombo(own, c, `combo of ${m.name}`));
      if (!picked.every(supportsModuleOnlyComboTarget)) throw new Refusal(ACCESSORY_COMBO_TARGET_NOTICE);
      return { modelId: m.id, scope: 'combo', comboIds: [...new Set(picked.map((c) => c.id))] };
    }
    if (a.compartments) {
      const offers = modelCompartments(m);
      return {
        modelId: m.id, scope: 'compartment', compartments: [...new Set(a.compartments.map((c) => {
          const code = compartmentIn(c);
          const own = offers.find((o) => o === c || (!!code && compartmentIn(o) === code));
          if (!own) throw new Refusal(`${m.name} is not made with ${c}. It is made with ${offers.join(', ')}.`);
          return own;
        }))],
      };
    }
    return { modelId: m.id, scope: 'model' };
  });
  const twice = targets.find((t, i) => targets.findIndex((x) => x.modelId === t.modelId) !== i);
  if (twice) throw new Refusal(`${models.find((m) => m.id === twice.modelId)!.name} is in the list twice. Put it in once, with all its sizes, combos or compartments.`);
  return finalizeRuleTargets(targets);
}

/** The products a rule is for, in words: "AKKA-FIRM (King, Queen); BOOQIT (with CNR)". */
export async function sayTargets(k: Kit, targets: readonly RuleTarget[]): Promise<string> {
  const [models, combos] = await Promise.all([productModels(k), comboRows(k)]);
  return targets.map((t) => {
    const only = t.scope === 'variant' ? (t.sizeCodes ?? []).map(sizeLabel).join(', ') : t.scope === 'compartment' ? `with ${(t.compartments ?? []).join(' or ')}`
      : t.scope === 'combo' ? (t.comboIds ?? []).map((id) => { const c = combos.find((x) => x.id === id); return c ? comboAmong(combos.filter((x) => x.baseModel === c.baseModel), c) : 'a combo that is gone'; }).join(', ') : '';
    return `${models.find((m) => m.id === t.modelId)?.name ?? 'a product that is gone'}${only ? ` (${only})` : ''}`;
  }).join('; ');
}
