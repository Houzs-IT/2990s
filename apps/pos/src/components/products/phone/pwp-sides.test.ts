import { describe, expect, it, vi } from 'vitest';
import type { RuleTarget } from '@2990s/shared';
import { emptyPwpRule, pwpRuleBody, pwpRuleDraft, type PwpRuleSaved } from '@2990s/shared/pos/promotions';
import type { ProductModelRow } from '../../../lib/products/product-models-queries';
import type { SofaComboRule } from '../../../lib/products/sofa-combos-queries';

vi.mock('../../../lib/supabase', () => ({ supabase: {} })); // nothing here is fetched
import { COMBO, sideOf, sideWords, withSide } from './pwp-sides';
import { choices, comboChoices, ruleThings, targetWords, withChosen } from './pwp-things';

const model = (id: string, category: string, active = true) => ({ id, name: id.toUpperCase(), model_code: `${id}-code`, category, active }) as ProductModelRow;
const combo = (id: string, baseModel: string, label: string | null, modules: string[][]) => ({ id, baseModel, label, modules }) as SofaComboRule;
const things = ruleThings(
  [
    ...['akka', 'ketta', 'dew'].map((m) => model(m, 'MATTRESS')), model('old', 'MATTRESS', false), model('aria', 'BEDFRAME'), model('cody', 'BEDFRAME'),
    model('booqit', 'SOFA'), model('lotti', 'SOFA'), model('pillow', 'ACCESSORY'), model('chair', 'DINING'),
  ],
  [combo('c1', 'booqit-code', null, [['1B(LHF)'], ['CNR']]), combo('c2', 'lotti-code', 'Lotti set', [['1A(LHF)'], ['1A(RHF)']])],
);

const rule = (over: Partial<PwpRuleSaved> = {}): PwpRuleSaved => ({
  type: 'pwp', active: true, qtyPerTrigger: 1,
  triggerCategory: 'MATTRESS', triggerEligibleModelIds: ['akka', 'ketta'], triggerComboIds: [], triggerSizeCodes: [], triggerCompartments: [],
  rewardCategory: 'BEDFRAME', eligibleRewardModelIds: [], rewardComboIds: [], rewardSizeCodes: [], rewardCompartments: [], ...over,
});

describe('the two sides of a rule', () => {
  it('opens a side with nothing chosen as every one of today', () => {
    expect(sideOf(pwpRuleDraft(rule()), 'get', things)).toEqual({ kind: 'BEDFRAME', ids: ['aria', 'cody'] });
    expect(sideWords(pwpRuleDraft(rule()), 'get', things)).toMatchObject({ short: 'Any', long: 'Every bedframe', only: '' });
  });

  it('saves every mattress or bedframe as nothing chosen, so that new models join', () => {
    const d = withSide(pwpRuleDraft(rule()), 'buy', { kind: 'MATTRESS', ids: ['akka', 'ketta', 'dew'] }, things);
    expect(pwpRuleBody(d).triggerEligibleModelIds).toEqual([]);
    expect(sideWords(d, 'buy', things).long).toBe('Every mattress');
  });

  it('saves every sofa one by one, by Model', () => {
    const d = withSide(emptyPwpRule(), 'buy', { kind: 'SOFA', ids: ['booqit', 'lotti'] }, things);
    expect(pwpRuleBody(d)).toMatchObject({ triggerCategory: 'SOFA', triggerEligibleModelIds: ['booqit', 'lotti'], triggerComboIds: [] });
  });

  it('gives a sofa under Get by combo', () => {
    const d = withSide(pwpRuleDraft(rule()), 'get', { kind: 'SOFA', ids: ['c1'] }, things);
    expect(pwpRuleBody(d)).toMatchObject({ rewardCategory: 'SOFA', rewardComboIds: ['c1'], eligibleRewardModelIds: [] });
    expect(sideWords(d, 'get', things).long).toBe('BOOQIT 1B(LHF) + CNR');
  });

  it('keeps the sizes while the kind stays, and drops them with it', () => {
    const d = pwpRuleDraft(rule({ triggerSizeCodes: ['K', 'Q'], rewardSizeCodes: ['K'] }));
    expect(sideWords(d, 'buy', things).only).toBe('King, Queen only');
    expect(withSide(d, 'buy', { kind: 'MATTRESS', ids: ['dew'] }, things).triggerSizeCodes).toEqual(['K', 'Q']);
    expect(withSide(d, 'buy', { kind: 'BEDFRAME', ids: ['aria'] }, things).triggerSizeCodes).toEqual([]);
    expect(withSide(d, 'get', { kind: 'MATTRESS', ids: ['dew'] }, things).rewardSizeCodes).toEqual([]);
  });

  it('keeps a sofa narrowed to a module narrowed when another sofa joins', () => {
    const d = pwpRuleDraft(rule({ triggerCategory: 'SOFA', triggerEligibleModelIds: ['booqit'], triggerCompartments: ['CNR'] }));
    expect(sideWords(d, 'buy', things)).toMatchObject({ long: 'BOOQIT', only: 'Only with CNR' });
    expect(pwpRuleBody(withSide(d, 'buy', { kind: 'SOFA', ids: ['booqit', 'lotti'] }, things)).triggerCompartments).toEqual(['CNR']);
  });

  it('names a Buy side that goes by combo, and leaves it until sofas are chosen', () => {
    const d = pwpRuleDraft(rule({ triggerCategory: 'SOFA', triggerEligibleModelIds: [], triggerComboIds: ['c1', 'c2'] }));
    expect(sideOf(d, 'buy', things)).toEqual({ kind: COMBO, ids: ['c1', 'c2'] });
    expect(sideWords(d, 'buy', things)).toMatchObject({ long: 'BOOQIT 1B(LHF) + CNR, Lotti set', only: 'By combo' });
    expect(pwpRuleBody(withSide(d, 'get', { kind: 'BEDFRAME', ids: ['aria'] }, things)).triggerComboIds).toEqual(['c1', 'c2']);
    expect(pwpRuleBody(withSide(d, 'buy', { kind: 'SOFA', ids: ['lotti'] }, things))).toMatchObject({ triggerEligibleModelIds: ['lotti'], triggerComboIds: [] });
  });

  it('does not touch a choice that was put back as it was', () => {
    const d = pwpRuleDraft(rule());
    expect(withSide(d, 'buy', { kind: 'MATTRESS', ids: ['ketta', 'akka'] }, things).triggerModelIds).toEqual(['akka', 'ketta']);
  });
});

describe('what can be chosen', () => {
  it('lists what is sold, and what was chosen before and is not', () => {
    expect(choices(things.products.MATTRESS!, []).map((t) => t.name)).toEqual(['AKKA', 'DEW', 'KETTA']);
    expect(choices(things.products.MATTRESS!, ['old', 'gone']).map((t) => t.name)).toEqual(['AKKA', 'DEW', 'KETTA', 'OLD', 'A product no longer there']);
    // A combo gets a new id with every save.
    expect(comboChoices(things, ['c0']).map((t) => t.name)).toEqual(['BOOQIT 1B(LHF) + CNR', 'Lotti set', 'A combo changed or deleted since']);
  });
});

describe('the products of a fee or of free items', () => {
  const booqit: RuleTarget = { modelId: 'booqit', scope: 'compartment', compartments: ['CNR'] };
  const anySofa: RuleTarget = { modelId: '', scope: 'compartment', compartments: ['L(LHF)', 'L(RHF)'] };

  it('says them in words, and what they are narrowed to', () => {
    expect(targetWords([booqit], things)).toEqual({ who: 'BOOQIT', only: 'Only with CNR' });
    expect(targetWords([booqit, { ...booqit, modelId: 'lotti' }], things)).toEqual({ who: 'BOOQIT, LOTTI', only: 'Only with CNR' });
    expect(targetWords([{ modelId: 'akka', scope: 'variant', sizeCodes: ['K', 'SS'] }, { modelId: 'ketta', scope: 'model' }], things)).toEqual({ who: 'AKKA, KETTA', only: 'AKKA: King, Super Single only' });
    expect(targetWords([{ modelId: 'booqit', scope: 'combo', comboIds: ['c1', 'c0'] }], things).only).toBe('By combo: 1B(LHF) + CNR, A combo changed or deleted since');
    expect(targetWords([anySofa], things)).toEqual({ who: 'Any sofa', only: 'Only with L(LHF) or L(RHF)' });
    expect(targetWords(['akka', 'ketta', 'dew'].map((modelId) => ({ modelId, scope: 'model' })), things).who).toBe('3 mattresses');
    expect(targetWords(['akka', 'pillow', 'chair'].map((modelId) => ({ modelId, scope: 'model' })), things).who).toBe('3 products');
    expect(targetWords([], things)).toEqual({ who: '', only: '' });
  });

  it('keeps what a product is narrowed to, and the other kinds, when one more is chosen', () => {
    const was: RuleTarget[] = [booqit, { modelId: 'akka', scope: 'model' }, anySofa];
    const sofas = choices(things.products.SOFA!, ['booqit']);
    expect(withChosen(was, sofas, ['booqit', 'lotti'])).toEqual([...was, { modelId: 'lotti', scope: 'model' }]);
    expect(withChosen(was, sofas, [])).toEqual([{ modelId: 'akka', scope: 'model' }, anySofa]);
    expect(withChosen(was, sofas, ['booqit'])).toEqual(was);
  });
});
