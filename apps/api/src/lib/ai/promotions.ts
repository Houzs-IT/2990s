// ----------------------------------------------------------------------------
// Promotions, for the AI Connector: PWP and promo rules, free item campaigns and the free gifts
// a product comes with (Products › PWP & Promo). Home vouchers are in ./vouchers.ts. What is
// saved, and what may not be, is the form's own rule (@2990s/shared/pos/promotions).
// ----------------------------------------------------------------------------

import { buildComboLabel, type DefaultFreeGift, type FreeItemCampaign, type TargetRefinement } from '@2990s/shared';
import { POS_PICKABLE_SIZE_CODES } from '@2990s/shared/pos/catalogue';
import { cleanGifts, emptyPwpRule, mergeGifts, pwpRuleBody, pwpRuleDraft, pwpRuleProblem, type PwpCategory, type PwpRuleDraft } from '@2990s/shared/pos/promotions';
import {
  ACCESSORY_COMBO_TARGET_NOTICE, combosOfModel, finalizeRefinement, hasUnsupportedComboTargets, modelCompartments, modelSizeCodes, sizeLabel, supportsModuleOnlyComboTarget,
} from '@2990s/shared/pos/rule-targets';
import { z } from 'zod';
import { pwpRules, type PwpRule } from './basket';
import { comboRows, rowsOf, type ComboWire } from './catalogue';
import { modulesIn } from './layout';
import { MAINTAIN, Refusal, anyone, but, change, changed, filled, mustChange, name, onOff, opensMaintain, pick, read, same, words, type Kit, type Line, type Tool } from './kit';
import { comboCalled, onlyWith, pickModel, productModels, readTargets, sayTargets, targetArg, type Model } from './targets';

const NEW_ORDERS = 'It counts for new orders only.';
interface World { models: Model[]; combos: ComboWire[] }
const world = async (k: Kit): Promise<World> => { const [models, combos] = await Promise.all([productModels(k), comboRows(k)]); return { models, combos }; };
/** A combo with its sofa: a label often names the sofa already. */
const sayCombo = (c: ComboWire): string => { const called = comboCalled(c); return called.toUpperCase().startsWith(c.baseModel.toUpperCase()) ? called : `${c.baseModel} ${called}`; };

/* ── a PWP or promo rule ──────────────────────────────────────────────────── */

const KIND = { PWP: 'pwp', Promo: 'promo' } as const;
const CATEGORY = { Sofa: 'SOFA', Mattress: 'MATTRESS', Bedframe: 'BEDFRAME' } as const satisfies Record<string, PwpCategory>;
const SIZES = ['King', 'Queen', 'Single', 'Super Single'] as const;
const sizesArg = z.array(z.enum(SIZES)).min(1).max(4).optional();
const codeOf = (size: (typeof SIZES)[number]): string => [...POS_PICKABLE_SIZE_CODES].find((c) => sizeLabel(c) === size)!;
const side = {
  category: z.enum(['Sofa', 'Mattress', 'Bedframe']), products: z.array(name('A product, by its name or code')).min(1).max(100).optional().describe('Only these. Leave out for any mattress or bedframe'),
  sizes: sizesArg.describe('Mattress and bedframe: only these sizes'),
  combos: z.array(name('A combo, by its name')).min(1).max(100).optional().describe('Sofa: only built as one of these combos. ["all"] is every combo of the products named'),
};
const buyArg = z.object({ ...side, compartments: z.array(name('A compartment, e.g. CNR', 40)).min(1).max(30).optional().describe('Sofa, by product: only a layout with one of these') }).strict();
const getArg = z.object(side).strict();

/** One side of a rule as it is saved, from the words for it. */
function readSide(w: World, a: z.infer<typeof buyArg>, part: 'buy' | 'get'): { category: PwpCategory; ids: string[]; byCombo: boolean; sizes: string[]; compartments: string[] } {
  const category = CATEGORY[a.category];
  const kind = a.category.toLowerCase();
  const own = (a.products ?? []).map((p) => pickModel(w.models.filter((m) => m.category === category && m.active !== false), p, kind));
  if (category !== 'SOFA') {
    if (a.combos || a.compartments) throw new Refusal(`A ${kind} has no combos or compartments. Choose it by product and size.`);
    const sizes = (a.sizes ?? []).map(codeOf);
    const none = own.length ? sizes.find((s) => !own.some((m) => modelSizeCodes(m).includes(s))) : undefined;
    if (none) throw new Refusal(`${own.map((m) => m.name).join(', ')} ${own.length > 1 ? 'do' : 'does'} not come in ${sizeLabel(none)}.`);
    return { category, ids: [...new Set(own.map((m) => m.id))], byCombo: false, sizes, compartments: [] };
  }
  if (a.sizes) throw new Refusal('A sofa is not chosen by size. Choose it by product, compartment or combo.');
  if (a.combos && a.compartments) throw new Refusal('Choose the sofa by combo or by compartment, not both.');
  if (a.combos) {
    const from = own.length ? own.flatMap((m) => combosOfModel(m, w.combos)) : w.combos;
    const every = a.combos.length === 1 && same(a.combos[0]!, 'all');
    if (every && !own.length) throw new Refusal('Say which sofas every combo is of, in products.');
    const picked = every ? from.filter((c) => part === 'get' || supportsModuleOnlyComboTarget(c)) : a.combos.map((c) => pick(from, c, (x) => [sayCombo(x), comboCalled(x), buildComboLabel(x.modules), x.id], 'combo'));
    if (!picked.length) throw new Refusal(`${own.map((m) => m.name).join(', ')} has no combo yet.`);
    return { category, ids: [...new Set(picked.map((c) => c.id))], byCombo: true, sizes: [], compartments: [] };
  }
  if (part === 'get') throw new Refusal('A sofa is bought with a voucher as a combo only. Name the combos.');
  const offers = [...new Set(own.flatMap(modelCompartments))];
  const compartments = (a.compartments ?? []).map((c) => {
    const code = modulesIn(c)?.[0];
    const hit = offers.find((o) => same(o, c) || (!!code && modulesIn(o)?.[0] === code));
    if (!hit) throw new Refusal(`${own.map((m) => m.name).join(', ')} ${own.length > 1 ? 'are' : 'is'} not made with ${c}. There are: ${offers.join(', ')}.`);
    return hit;
  });
  return { category, ids: [...new Set(own.map((m) => m.id))], byCombo: false, sizes: [], compartments: [...new Set(compartments)] };
}
/** A rule with what was asked put in its place. */
function withAsked(w: World, d: PwpRuleDraft, a: { kind?: keyof typeof KIND; buy?: z.infer<typeof buyArg>; get?: z.infer<typeof getArg>; how_many?: number; on?: boolean }): PwpRuleDraft {
  const buy = a.buy && readSide(w, a.buy, 'buy');
  const get = a.get && readSide(w, a.get, 'get');
  const next: PwpRuleDraft = {
    ...d, type: a.kind ? KIND[a.kind] : d.type, qty: a.how_many ?? d.qty, active: a.on ?? d.active,
    ...(buy ? { triggerCategory: buy.category, triggerModelIds: buy.ids, triggerSofaMode: buy.byCombo ? 'combo' as const : 'model' as const, triggerSizeCodes: buy.sizes, triggerCompartments: buy.compartments } : {}),
    ...(get ? { rewardCategory: get.category, rewardModelIds: get.ids, rewardSizeCodes: get.sizes, rewardCompartments: [] } : {}),
  };
  const problem = pwpRuleProblem(next, w.combos);
  if (problem) throw new Refusal(problem);
  return next;
}

const KIND_SAID = { pwp: 'PWP: at the PWP price', promo: 'Promo: at the PWP price, or free where there is none' } as const;
const listed = (w: World, ids: string[], combos: boolean): string => ids.map((id) => {
  const c = combos && w.combos.find((x) => x.id === id);
  return c ? sayCombo(c) : (!combos && w.models.find((m) => m.id === id)?.name) || `a ${combos ? 'combo' : 'product'} that is gone`;
}).join(', ');
const saySide = (w: World, category: string, ids: string[], byCombo: boolean, sizes: string[], compartments: string[]): string => {
  const kind = byCombo ? 'sofa combo' : category.toLowerCase();
  const only = sizes.length ? ` (${sizes.map(sizeLabel).join(' or ')} only)` : compartments.length ? ` (only with ${compartments.join(' or ')})` : category === 'SOFA' && !byCombo ? ' (any layout)' : '';
  return `${ids.length ? `${kind} ${listed(w, ids, byCombo)}` : `any ${kind}`}${only}`;
};
const buys = (w: World, d: PwpRuleDraft): string => saySide(w, d.triggerCategory, d.triggerModelIds, d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'combo', d.triggerSizeCodes, d.triggerCompartments);
const gets = (w: World, d: PwpRuleDraft): string => `${d.qty} × ${saySide(w, d.rewardCategory, d.rewardModelIds, d.rewardCategory === 'SOFA', d.rewardSizeCodes, d.rewardCompartments)}`;
const ruleLines = (w: World, was: PwpRuleDraft | null, now: PwpRuleDraft): Line[] => [
  { what: 'Kind', from: was ? KIND_SAID[was.type] : '', to: KIND_SAID[now.type] }, { what: 'When a customer buys', from: was ? buys(w, was) : '', to: buys(w, now) },
  { what: 'For each one they may buy', from: was ? gets(w, was) : '', to: gets(w, now) }, { what: 'Switched', from: was ? onOff(was.active) : '', to: onOff(now.active) },
];
/** The rules, numbered within their kind as the screen lists them: "PWP 1", "Promo 1". */
function numbered(rules: PwpRule[]): Array<{ rule: PwpRule; called: string; draft: PwpRuleDraft }> {
  const seen = { pwp: 0, promo: 0 };
  return rules.map((rule) => { const type = rule.type === 'promo' ? 'promo' : 'pwp'; seen[type] += 1; return { rule, called: `${type === 'promo' ? 'Promo' : 'PWP'} ${seen[type]}`, draft: pwpRuleDraft(rule) }; });
}
/** A reward costs its PWP price, which is set in SKU Master. Say so when there is none yet. */
async function withoutPrice(k: Kit, w: World, d: PwpRuleDraft): Promise<string | undefined> {
  if (!d.rewardModelIds.length) return undefined;
  const some = (grid?: Record<string, number | null> | null): boolean => Object.values(grid ?? {}).some((v) => !!v);
  const rows = d.rewardCategory === 'SOFA' ? [] : await rowsOf(k);
  const bare = d.rewardCategory === 'SOFA'
    ? w.combos.filter((c) => d.rewardModelIds.includes(c.id) && !some(c.pwpPricesByHeight) && !Object.values(c.tierPrices ?? {}).some((t) => some((t as { pwpPricesByHeight?: Record<string, number | null> }).pwpPricesByHeight))).map(sayCombo)
    : w.models.filter((m) => {
      const own = rows.filter((r) => r.model_id === m.id && (!d.rewardSizeCodes.length || d.rewardSizeCodes.includes((r.size_code ?? '').toUpperCase())));
      return d.rewardModelIds.includes(m.id) && own.length > 0 && !own.some((r) => r.pwp_price_sen);
    }).map((m) => m.name);
  if (!bare.length) return undefined;
  const has = `${bare.join(', ')} ${bare.length > 1 ? 'have' : 'has'} no PWP price`;
  return d.type === 'promo' ? `${has}, so it is given free.` : `${has} yet, so it cannot be bought this way until one is set in SKU Master.`;
}

/* ── free item campaigns ──────────────────────────────────────────────────── */

const campaigns = (k: Kit): Promise<FreeItemCampaign[]> => k.houzs<FreeItemCampaign[]>('/free-item-campaigns');
const coversArg = z.array(targetArg).min(1).max(100);
const mostArg = z.number().int().min(1).max(999).describe('How many of one item may be free, 1 if left out');
const campaignLines = async (k: Kit, was: FreeItemCampaign | null, now: Omit<FreeItemCampaign, 'id'>): Promise<Line[]> => [
  { what: 'Name', from: was?.name ?? '', to: now.name }, { what: 'May be given free', from: was ? await sayTargets(k, was.eligible) : '', to: await sayTargets(k, now.eligible) },
  { what: 'Most free of one item', from: was ? String(was.maxFreeQty) : '', to: String(now.maxFreeQty) }, { what: 'Switched', from: was ? onOff(was.active) : '', to: onOff(now.active) },
];

/* ── free gifts ───────────────────────────────────────────────────────────── */

const GIVES = ['Mattress', 'Bedframe', 'Sofa'] as const;
interface Gifts { modelId: string; gifts: DefaultFreeGift[] }
const giftRows = (k: Kit): Promise<Gifts[]> => k.houzs<Gifts[]>('/model-free-gifts');
interface Accessory { id: string; code: string; name: string }
const accessories = async (k: Kit): Promise<Accessory[]> => (await k.houzs<{ products?: Accessory[] }>('/mfg-products?category=ACCESSORY')).products ?? [];
const pickAccessory = (all: Accessory[], asked: string): string => pick(all, asked, (x) => [x.name, x.code, `${x.code} - ${x.name}`], 'accessory').id;
const giftShape = { accessory: name('The accessory given, by its name or code'), quantity: z.number().int().min(1).max(99).optional().describe('1 if left out'), campaign_name: words(120, 'Shown beside the gift').optional() };
const sayGifts = (w: World, all: Accessory[], gifts: DefaultFreeGift[]): string => gifts.map((g) => {
  const only = onlyWith(g.condition, (id) => listed(w, [id], true));
  return `${g.qty} × ${all.find((x) => x.id === g.giftProductId)?.name ?? 'an accessory that is gone'}${only ? `, only with ${only}` : ''}${g.campaignName ? ` (${g.campaignName})` : ''}`;
}).join('; ');

/* ── the tools ────────────────────────────────────────────────────────────── */

const promotionArg = name('As promotions names it, e.g. "PWP 1"', 300);

export const PROMOTION_TOOLS: Tool[] = [
  read({
    name: 'promotions', title: 'See the promotions', area: 'Promotions and vouchers', who: but('those that are off', 'those who can open Maintain'), may: anyone,
    about: 'What is running now: which product earns a PWP or promo voucher and what it buys, which items may be given free, and the free gifts a product comes with.',
    hint: 'Home vouchers are in voucher_campaigns.',
    args: {},
    run: async (k) => {
      const all = opensMaintain(k.caller);
      const [w, rules, free, gifts, given, onPos] = await Promise.all([world(k), pwpRules(k), campaigns(k), giftRows(k), accessories(k), all ? [] : rowsOf(k)]);
      // Sales are told of what the POS shows them: nothing of a product that is not on it yet.
      const on = new Set(onPos.map((r) => r.model_id));
      const base = (id: string): string | undefined => { const c = w.combos.find((x) => x.id === id); return c && w.models.find((m) => same(m.model_code, c.baseModel))?.id; };
      const shown = (ids: string[], combos: boolean): string[] => (all ? ids : ids.filter((id) => on.has((combos ? base(id) : id) ?? null)));
      const visible = (d: PwpRuleDraft): PwpRuleDraft | null => {
        const [t, r] = [shown(d.triggerModelIds, d.triggerCategory === 'SOFA' && d.triggerSofaMode === 'combo'), shown(d.rewardModelIds, d.rewardCategory === 'SOFA')];
        return (d.triggerModelIds.length && !t.length) || (d.rewardModelIds.length && !r.length) ? null : { ...d, triggerModelIds: t, rewardModelIds: r };
      };
      const covered = (c: FreeItemCampaign) => c.eligible.filter((t) => shown([t.modelId], false).length);
      return {
        pwp_and_promo: numbered(rules).flatMap(({ rule, called, draft }) => {
          const d = all || rule.active ? visible(draft) : null;
          return d ? [filled({ promotion: called, when_a_customer_buys: buys(w, d), for_each_one_they_may_buy: `${gets(w, d)} ${d.type === 'promo' ? 'at its PWP price, or free where it has none' : 'at its PWP price'}`, switched: all ? onOff(rule.active) : '' })] : [];
        }),
        free_item_campaigns: await Promise.all(free.filter((c) => all || (c.active && covered(c).length)).map(async (c) => filled({ name: c.name, may_be_given_free: await sayTargets(k, covered(c)) || 'nothing yet', most_free_of_one_item: c.maxFreeQty, switched: all ? onOff(c.active) : '' }))),
        free_gifts: gifts.filter((g) => g.gifts.length && shown([g.modelId], false).length).map((g) => ({ product: listed(w, [g.modelId], false), comes_with: sayGifts(w, given, g.gifts) })),
      };
    },
  }),
  change({
    name: 'create_promotion', title: 'Create a PWP or promo rule', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Sets up a rule: a customer who buys one thing may buy another at its PWP price (PWP), or get it free (Promo).',
    hint: 'What the second thing costs is its PWP price in SKU Master. It is on at once unless on is false.',
    args: {
      kind: z.enum(['PWP', 'Promo']), buy: buyArg.describe('What the customer buys to earn the voucher'), get: getArg.describe('What the voucher may be used on. A sofa only as a combo'),
      how_many: z.number().int().min(1).max(99).optional().describe('Vouchers for each one bought. 1 if left out'), on: z.boolean().optional().describe('true if left out'),
    },
    plan: async (k, a) => {
      const [w, rules] = await Promise.all([world(k), pwpRules(k)]);
      const d = withAsked(w, emptyPwpRule(KIND[a.kind]), a);
      const twin = numbered(rules).find((r) => r.draft.type === d.type && buys(w, r.draft) === buys(w, d) && gets(w, r.draft) === gets(w, d));
      if (twin) throw new Refusal(`${twin.called} says the same already${twin.rule.active ? '' : '. It is switched off: switch it on with edit_promotion'}.`);
      return { title: `Create a ${a.kind} rule`, lines: changed(ruleLines(w, null, d)), note: [await withoutPrice(k, w, d), NEW_ORDERS].filter(Boolean).join(' '), calls: [{ to: 'houzs', method: 'POST', path: '/pwp-rules', body: pwpRuleBody(d) }] };
    },
  }),
  change({
    name: 'edit_promotion', title: 'Edit a PWP or promo rule', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Changes what earns a PWP or promo voucher, what it may be used on or how many it earns, or switches the rule on or off.',
    hint: 'Send only what changes. buy and get are each replaced whole.',
    args: { promotion: promotionArg, kind: z.enum(['PWP', 'Promo']).optional(), buy: buyArg.optional(), get: getArg.optional(), how_many: z.number().int().min(1).max(99).optional().describe('Vouchers for each one bought'), on: z.boolean().optional() },
    plan: async (k, a) => {
      const [w, rules] = await Promise.all([world(k), pwpRules(k)]);
      const r = pick(numbered(rules), a.promotion, (x) => [x.called, buys(w, x.draft)], 'PWP or promo rule');
      const d = withAsked(w, r.draft, a);
      const lines = mustChange(ruleLines(w, r.draft, d));
      return {
        title: `Edit ${r.called}: ${buys(w, r.draft)}`, lines, note: [a.get || a.kind ? await withoutPrice(k, w, d) : '', NEW_ORDERS, r.rule.active && !d.active ? 'Vouchers customers already have can still be used.' : ''].filter(Boolean).join(' '),
        calls: [{ to: 'houzs', method: 'PATCH', path: `/pwp-rules/${encodeURIComponent(r.rule.id)}`, body: pwpRuleBody(d) }],
      };
    },
  }),
  change({
    name: 'create_free_item_campaign', title: 'Create a free item campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Sets up a campaign under which a salesperson may give an item free, with nothing to buy for it. It is off unless on is true.',
    args: { name: name('What salespeople see', 120), covers: coversArg.describe('The products that may be given free'), most_free: mostArg.optional(), on: z.boolean().optional() },
    plan: async (k, a) => {
      if ((await campaigns(k)).some((c) => same(c.name, a.name))) throw new Refusal(`There is already a free item campaign called ${a.name}.`);
      const body = { name: a.name, active: a.on ?? false, maxFreeQty: a.most_free ?? 1, eligible: await readTargets(k, a.covers) };
      return { title: `Create the free item campaign ${a.name}`, lines: changed(await campaignLines(k, null, body)), note: body.active ? `Salespeople can use it at once. ${NEW_ORDERS}` : 'It is saved switched off. Switch it on with edit_free_item_campaign.', calls: [{ to: 'houzs', method: 'POST', path: '/free-item-campaigns', body }] };
    },
  }),
  change({
    name: 'edit_free_item_campaign', title: 'Edit a free item campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Renames a free item campaign, changes what it covers or how many may be free, or switches it on or off.',
    args: { campaign: name('The campaign as it is now', 120), new_name: name('What salespeople see', 120).optional(), covers: coversArg.optional().describe('The full new list of products that may be given free'), most_free: mostArg.optional(), on: z.boolean().optional() },
    plan: async (k, a) => {
      const all = await campaigns(k);
      const { id, ...was } = pick(all, a.campaign, (c) => [c.name], 'free item campaign');
      if (a.new_name && all.some((c) => c.id !== id && same(c.name, a.new_name!))) throw new Refusal(`There is already a free item campaign called ${a.new_name}.`);
      const body = { name: a.new_name ?? was.name, active: a.on ?? was.active, maxFreeQty: a.most_free ?? was.maxFreeQty, eligible: a.covers ? await readTargets(k, a.covers) : was.eligible };
      if (hasUnsupportedComboTargets(body.eligible, await comboRows(k))) throw new Refusal(ACCESSORY_COMBO_TARGET_NOTICE);
      return { title: `Edit the free item campaign ${was.name}`, lines: mustChange(await campaignLines(k, { id, ...was }, body)), note: NEW_ORDERS, calls: [{ to: 'houzs', method: 'PATCH', path: `/free-item-campaigns/${encodeURIComponent(id)}`, body }] };
    },
  }),
  change({
    name: 'delete_promotion', title: 'Delete a promotion', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Deletes a PWP or promo rule, or a free item campaign, for good. To stop one for now, switch it off instead.',
    args: { promotion: name('As promotions names it: "PWP 1", "Promo 1", or a free item campaign by its name', 300) },
    plan: async (k, a) => {
      const [w, rules, free] = await Promise.all([world(k), pwpRules(k), campaigns(k)]);
      const p = pick([
        ...numbered(rules).map((r) => ({ called: r.called, says: `When a customer buys ${buys(w, r.draft)}, for each one they may buy ${gets(w, r.draft)}`, path: `/pwp-rules/${encodeURIComponent(r.rule.id)}`, after: 'Vouchers customers already have can still be used.' })),
        ...free.map((c) => ({ called: c.name, says: `Free item campaign ${c.name}`, path: `/free-item-campaigns/${encodeURIComponent(c.id)}`, after: 'Items already given free stay free.' })),
      ], a.promotion, (x) => [x.called, x.says], 'promotion');
      return { title: `Delete ${p.called}`, lines: [{ what: p.called, from: p.says, to: '' }], note: p.after, calls: [{ to: 'houzs', method: 'DELETE', path: p.path }] };
    },
  }),
  change({
    name: 'add_free_gift', title: 'Add a free gift to products', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Adds a free accessory to one or more sofas, mattresses or bedframes: it comes with every one sold.',
    hint: 'Gifts a product has already stay. For the same gift again, the new quantity counts. To change or take off a gift use set_free_gifts.',
    args: {
      products: z.array(name('A product, by its name or code')).min(1).max(100).optional(), every: z.array(z.enum(GIVES)).min(1).max(3).optional().describe('Or every product of these kinds'),
      gifts: z.array(z.object(giftShape).strict()).min(1).max(10), sizes: sizesArg.describe('Mattress and bedframe: only with these sizes'),
    },
    plan: async (k, a) => {
      if (!a.products && !a.every) throw new Refusal('Say which products it comes with.');
      const [w, had, given] = await Promise.all([world(k), giftRows(k), accessories(k)]);
      const takes = w.models.filter((m) => m.active !== false && GIVES.some((g) => CATEGORY[g] === m.category));
      const chosen = [...new Map([...(a.products ?? []).map((p) => pickModel(takes, p)), ...takes.filter((m) => a.every?.some((g) => CATEGORY[g] === m.category))].map((m) => [m.id, m])).values()];
      const sizes = a.sizes?.map(codeOf);
      const odd = sizes && chosen.find((m) => m.category === 'SOFA' || !sizes.some((s) => modelSizeCodes(m).includes(s)));
      if (odd) throw new Refusal(odd.category === 'SOFA' ? `${odd.name} is a sofa, so it has no such size. Add its gift on its own.` : `${odd.name} does not come in ${a.sizes!.join(' or ')}.`);
      const more = cleanGifts(a.gifts.map((g) => ({ giftProductId: pickAccessory(given, g.accessory), qty: g.quantity ?? 1, campaignName: g.campaign_name ?? null, ...(sizes ? { condition: { scope: 'variant' as const, sizeCodes: sizes } } : {}) })));
      const plans = chosen.map((m) => {
        const was = had.find((g) => g.modelId === m.id)?.gifts ?? [];
        const gifts = mergeGifts(was, more);
        return { line: { what: `Free gifts of ${m.name}`, from: sayGifts(w, given, was), to: sayGifts(w, given, gifts) }, body: { modelId: m.id, gifts } };
      }).filter((p) => p.line.from !== p.line.to);
      return {
        title: `Add a free gift to ${plans.length === 1 ? plans[0]!.line.what.replace('Free gifts of ', '') : `${plans.length} products`}`, lines: mustChange(plans.map((p) => p.line)), note: NEW_ORDERS,
        calls: plans.map((p) => ({ to: 'houzs' as const, method: 'PUT' as const, path: '/model-free-gifts', body: p.body })),
      };
    },
  }),
  change({
    name: 'set_free_gifts', title: 'Set the free gifts of a product', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Replaces the free gifts one sofa, mattress or bedframe comes with, or takes them all off.',
    hint: 'Read promotions first. gifts is the full new list; send [] for none.',
    args: {
      product: name('The product, by its name or code'),
      gifts: z.array(z.object({ ...giftShape, only_with: z.object({ sizes: targetArg.shape.sizes, combos: targetArg.shape.combos, compartments: targetArg.shape.compartments }).strict().optional().describe('Only when it is bought like this') }).strict()).max(20),
    },
    plan: async (k, a) => {
      const [w, had, given] = await Promise.all([world(k), giftRows(k), accessories(k)]);
      const giftsOf = (id: string): DefaultFreeGift[] => had.find((g) => g.modelId === id)?.gifts ?? [];
      const m = pickModel(w.models.filter((x) => GIVES.some((g) => CATEGORY[g] === x.category) && (x.active !== false || giftsOf(x.id).length)), a.product);
      const was = giftsOf(m.id);
      const gifts = cleanGifts(await Promise.all(a.gifts.map(async (g) => ({
        giftProductId: pickAccessory(given, g.accessory), qty: g.quantity ?? 1, campaignName: g.campaign_name ?? null, condition: g.only_with && Object.keys(g.only_with).length ? finalizeRefinement((await readTargets(k, [{ product: m.id, ...g.only_with }]))[0]) ?? undefined : undefined,
      }))));
      return {
        title: `${gifts.length ? 'Set' : 'Take off'} the free gifts of ${m.name}`, lines: mustChange([{ what: `Free gifts of ${m.name}`, from: sayGifts(w, given, was), to: sayGifts(w, given, gifts) }]), note: NEW_ORDERS,
        calls: [gifts.length ? { to: 'houzs', method: 'PUT', path: '/model-free-gifts', body: { modelId: m.id, gifts } } : { to: 'houzs', method: 'DELETE', path: `/model-free-gifts/${encodeURIComponent(m.id)}` }],
      };
    },
  }),
];
