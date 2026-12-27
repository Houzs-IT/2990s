// The two sides of a PWP or promo rule, Buy and Get, as the phone's window chooses them
// (screen 35b). One kind of product on each side. What is saved is @2990s/shared/pos/promotions.
import type { PwpCategory, PwpRuleDraft } from '@2990s/shared/pos/promotions';
import { kindLabel, manyOf, onlyWords, type RuleThings } from './pwp-things';
import type { Things } from './ThingsStep';

export type SideName = 'buy' | 'get';

/** A Buy side that goes by combo is only made on the computer. Here it is named, and stays
 *  until sofas are chosen in its place. */
export const COMBO = 'COMBO';

const sold = (kind: string, things: RuleThings): string[] => (things.products[kind] ?? []).filter((t) => t.active).map((t) => t.id);
const buysByCombo = (d: PwpRuleDraft): boolean => d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'combo';

/** What a saved rule has on one side. Nothing chosen is every mattress or bedframe of today. */
export function sideOf(d: PwpRuleDraft, side: SideName, things: RuleThings): Things {
  const [kind, ids] = side === 'buy' ? [buysByCombo(d) ? COMBO : d.triggerCategory, d.triggerModelIds] : [d.rewardCategory, d.rewardModelIds];
  return { kind, ids: ids.length || kind === 'SOFA' || kind === COMBO ? ids : sold(kind, things) };
}

/** Every mattress or bedframe is saved as nothing chosen, so that new models join by themselves.
 *  A sofa has no such thing: every sofa is every one of today. */
function idsToSave({ kind, ids }: Things, was: readonly string[], things: RuleThings): string[] {
  const every = sold(kind, things);
  if (kind !== 'SOFA' && every.length > 0 && every.every((id) => ids.includes(id))) return [];
  return was.length === ids.length && was.every((id) => ids.includes(id)) ? [...was] : [...ids];
}

/** The rule with another choice on one side. Its sizes and modules stay as long as the kind does. */
export function withSide(d: PwpRuleDraft, side: SideName, choice: Things, things: RuleThings): PwpRuleDraft {
  const kind = choice.kind as PwpCategory;
  if (side === 'get') {
    return { ...d, rewardCategory: kind, rewardModelIds: idsToSave(choice, d.rewardModelIds, things), rewardSizeCodes: kind === d.rewardCategory ? d.rewardSizeCodes : [] };
  }
  const stays = kind === d.triggerCategory && !buysByCombo(d);
  return {
    ...d, triggerCategory: kind, triggerSofaMode: kind === 'SOFA' ? 'model' : d.triggerSofaMode, triggerModelIds: idsToSave(choice, d.triggerModelIds, things),
    triggerSizeCodes: stays ? d.triggerSizeCodes : [], triggerCompartments: stays ? d.triggerCompartments : [],
  };
}

export interface SideWords {
  kind: string;
  /** For the card: "14 models", "Any", or the names of one or two. */
  short: string;
  /** For the window: "14 mattresses", "Every bedframe", or the names. */
  long: string;
  names: string[];
  /** "King, Queen only", "Only with CNR", "By combo". */
  only: string;
}

export function sideWords(d: PwpRuleDraft, side: SideName, things: RuleThings): SideWords {
  const buy = side === 'buy';
  const kind = buy ? d.triggerCategory : d.rewardCategory;
  const ids = buy ? d.triggerModelIds : d.rewardModelIds;
  const byCombo = buy ? buysByCombo(d) : kind === 'SOFA';
  const names = ids.map((id) => (byCombo ? things.combos.find((c) => c.id === id)?.name ?? things.combo(id) : things.model(id)));
  const sizeCodes = kind === 'SOFA' ? [] : buy ? d.triggerSizeCodes : d.rewardSizeCodes;
  const compartments = buy && kind === 'SOFA' && !byCombo ? d.triggerCompartments : [];
  const few = ids.length > 0 && ids.length < 3 ? names.join(', ') : '';
  return {
    kind,
    short: few || (ids.length ? `${ids.length} ${byCombo ? 'combos' : 'models'}` : 'Any'),
    long: few || (ids.length ? `${ids.length} ${manyOf(byCombo ? COMBO : kind)}` : `Every ${kindLabel(kind).toLowerCase()}`),
    names,
    only: sizeCodes.length ? onlyWords({ scope: 'variant', sizeCodes }, things)
      : compartments.length ? onlyWords({ scope: 'compartment', compartments }, things)
        : buy && byCombo ? 'By combo' : '',
  };
}
