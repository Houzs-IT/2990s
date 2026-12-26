// What a rule of screens 34 to 35d can be about, and how it is said in words. A rule may be
// narrower than these screens let one choose (some sizes, modules or combos only): that is
// named, and saved back untouched (owner 2026-12-27).
import { useMemo } from 'react';
import type { RuleTarget, TargetRefinement } from '@2990s/shared';
import { sizeLabel } from '@2990s/shared/pos/rule-targets';
import { comboName } from '@2990s/shared/pos/sofa-combo-rule';
import { productCategoryLabel } from '../../../lib/products/product-categories';
import { useProductModels, type ProductModelRow } from '../../../lib/products/product-models-queries';
import { useSofaCombos, type SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import type { ThingKind } from './ThingsStep';

/** Everything that is not a mattress, a bedframe or a sofa. */
export const OTHERS = 'OTHERS';
export const KINDS = ['MATTRESS', 'BEDFRAME', 'SOFA', OTHERS] as const;
export const kindLabel = (kind: string): string => (kind === OTHERS ? 'Others' : productCategoryLabel(kind));
const MANY: Record<string, string> = { MATTRESS: 'mattresses', BEDFRAME: 'bedframes', SOFA: 'sofas', COMBO: 'sofa combos' };
export const manyOf = (kind: string): string => MANY[kind] ?? 'products';

export interface Thing { id: string; name: string; /** Still sold. */ active: boolean }
export interface RuleThings {
  /** The products of a kind, by name. */
  products: Record<string, Thing[]>;
  /** Every combo that is sold, with its sofa. */
  combos: Thing[];
  /** The combos as they are, for the checks before a save. */
  comboRules: readonly SofaComboRule[];
  kindOf: (modelId: string) => string;
  model: (id: string) => string;
  /** A combo without its sofa. */
  combo: (id: string) => string;
}

const GONE = 'A product no longer there';
/** Every save of a combo gives it a new id, and a rule keeps the old one. */
const GONE_COMBO = 'A combo changed or deleted since';

export function ruleThings(models: readonly ProductModelRow[], combos: readonly SofaComboRule[]): RuleThings {
  const nameOf = (m: ProductModelRow) => m.name.trim() || m.model_code;
  const kind = (m: ProductModelRow) => (KINDS.find((k) => k === m.category.toUpperCase()) ?? OTHERS);
  const byId = new Map(models.map((m) => [m.id, m]));
  const byName = <T extends { name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const withSofa = (c: SofaComboRule) => {
    const called = comboName(c);
    const sofa = models.find((m) => m.model_code === c.baseModel);
    const names = [sofa ? nameOf(sofa) : c.baseModel, c.baseModel];
    return names.some((n) => called.toUpperCase().startsWith(n.toUpperCase())) ? called : `${names[0]} ${called}`;
  };
  return {
    products: Object.fromEntries(KINDS.map((k) => [k, byName(models.filter((m) => kind(m) === k).map((m) => ({ id: m.id, name: nameOf(m), active: m.active })))])),
    combos: byName(combos.map((c) => ({ id: c.id, name: withSofa(c), active: true }))),
    comboRules: combos,
    kindOf: (id) => { const m = byId.get(id); return m ? kind(m) : OTHERS; },
    model: (id) => { const m = byId.get(id); return m ? nameOf(m) : GONE; },
    combo: (id) => { const c = combos.find((x) => x.id === id); return c ? comboName(c) : GONE_COMBO; },
  };
}

export function useRuleThings(): { things: RuleThings | undefined; error: Error | null } {
  const models = useProductModels();
  const combos = useSofaCombos({ customerId: null });
  const things = useMemo(() => (models.data && combos.data ? ruleThings(models.data, combos.data) : undefined), [models.data, combos.data]);
  return { things, error: models.error ?? combos.error ?? null };
}

/** What can be chosen: what is sold, and what was chosen before and is not, so it can be taken off. */
export const choices = (all: readonly Thing[], chosen: readonly string[], gone = GONE): ThingKind['items'] => [
  ...all.filter((t) => t.active || chosen.includes(t.id)),
  ...chosen.filter((id) => !all.some((t) => t.id === id)).map((id) => ({ id, name: gone })),
];
export const comboChoices = (things: RuleThings, chosen: readonly string[]) => choices(things.combos, chosen, GONE_COMBO);

/** "King, Queen only", "Only with CNR", "By combo: …". '' = nothing narrows it. */
export function onlyWords(c: TargetRefinement | null | undefined, things: RuleThings): string {
  if (c?.scope === 'variant') return `${(c.sizeCodes ?? []).map(sizeLabel).join(', ')} only`;
  if (c?.scope === 'compartment') return `Only with ${(c.compartments ?? []).join(' or ')}`;
  if (c?.scope === 'combo') return `By combo: ${(c.comboIds ?? []).map(things.combo).join(', ')}`;
  return '';
}

/** The products of a fee or of free items, and what they are narrowed to: once when it is the
 *  same for all, else after each name. */
export function targetWords(targets: readonly RuleTarget[], things: RuleThings): { who: string; only: string } {
  const each = targets.map((t) => ({ name: t.modelId ? things.model(t.modelId) : 'Any sofa', only: onlyWords(t, things) }));
  const kinds = new Set(targets.map((t) => things.kindOf(t.modelId)));
  return {
    who: each.length > 2 ? `${each.length} ${kinds.size === 1 ? manyOf([...kinds][0]!) : 'products'}` : each.map((e) => e.name).join(', '),
    only: new Set(each.map((e) => e.only)).size === 1 ? each[0]!.only : each.filter((e) => e.only).map((e) => `${e.name}: ${e.only}`).join('. '),
  };
}

/** The targets once `ids` are the products chosen among `among`. One that stays keeps what it is
 *  narrowed to; a new one is for every size and layout. */
export function withChosen(targets: readonly RuleTarget[], among: readonly { id: string }[], ids: readonly string[]): RuleTarget[] {
  const offered = new Set(among.map((t) => t.id));
  return [
    ...targets.filter((t) => !offered.has(t.modelId) || ids.includes(t.modelId)),
    ...ids.filter((id) => !targets.some((t) => t.modelId === id)).map((modelId): RuleTarget => ({ modelId, scope: 'model' })),
  ];
}
