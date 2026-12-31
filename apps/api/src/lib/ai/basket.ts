// ----------------------------------------------------------------------------
// A basket for the AI Connector (owner 2026-12-25): the lines of a cart, with what the
// tablet's cart and handover add to them by themselves.
//   · the free gifts of a product                        (the POS's lib/free-gift-sync.ts)
//   · the PWP and promo vouchers an item earns, for another item here or for the customer's
//     next order                                         (lib/pwp-code-sync.ts)
//   · the delivery fee and its removal, a home voucher, order add-ons        (pages/Handover.tsx)
// The rules are the tablet's own, from packages/shared. Houzs works each of them out again
// when an order is saved.
// ----------------------------------------------------------------------------

import {
  ORDINARY_SOFA_TIER, buildFreeGiftTriggers, campaignsCoveringLine, computeDesiredFreeGifts, matchComboBuild, mergeDesiredFreeGifts, passesRefinementColumns, sofaModulePriceBookFromSkus,
  type DefaultFreeGift, type RuleTarget,
} from '@2990s/shared';
import { computeSoDeliveryFee } from '@2990s/shared/pricing';
import { MAX_LIFT_TIER_FLOOR } from '@2990s/shared/service-sku';
import { leadModuleValueCenti } from '@2990s/shared/voucher-sofa-cap';
import { accessoryOfKey, cartCategoryConflict, cartLineTitle, cartSummary, isFreeItemLine, isPwpReward, type CartConfig, type CartLine } from '@2990s/shared/pos/cart';
import { modelOf, sizeIdToMfgCode, type MfgCatalogApiRow } from '@2990s/shared/pos/catalogue';
import { planDeliveryFeeRemoval, removableDeliveryFee } from '@2990s/shared/pos/delivery-fee-removal';
import { computeAddonTotal, type AddonSelection } from '@2990s/shared/pos/handover-helpers';
import { modulePricesOf } from '@2990s/shared/pos/sofa-mixed-sizes';
import { buildDeliveryFeeCartInputs, cartLinesToSoItems, resolveItemCodes } from '@2990s/shared/pos/so-items';
import { planVoucher, type VoucherCartLine } from '@2990s/shared/pos/voucher-apply';
import { z } from 'zod';
import { baseOf, comboRows, comboVersions, openChoices, rowsOf, type ComboWire } from './catalogue';
import { codeVoucher, configure, itemShape, lineKey, sumOf, type Reward, type Voucher } from './configure';
import { Refusal, name, pick, ringgit, rm, same, sen, words, type Doing, type Kit, type Line } from './kit';
import { forward } from './layout';
import { deliveryFees, orderAddons } from './lists';
import { freeCampaign } from './orders';

/* ── what is asked for ────────────────────────────────────────────────────── */

export const lineShape = {
  ...itemShape,
  at_voucher_price: z.boolean().optional().describe('Buy it at its PWP or promo price, with the voucher another item in this same list earns'),
  free_under: words(120, 'Give it free under this free item campaign').optional(),
  houzs_price_rm: ringgit('Only after Houzs refused this item\'s price: the price for one unit that Houzs gave').optional(),
};
export const lineArg = z.object(lineShape).strict();
export type AskedLine = z.infer<typeof lineArg>;

/* ── what a line is, to the rules ─────────────────────────────────────────── */

type Loose = {
  modelId?: string | null; category?: string; sizeId?: string; cells?: Array<{ id?: string; moduleId?: string }>; accessories?: Array<{ id: string; modelId: string; cellId: string }>; isFreeGift?: boolean; pwpCode?: string;
  specialIds?: string[]; specialLabels?: string[]; specialChoices?: Record<string, string[]>; extraAddonNote?: string | null; extraAddonAmountRM?: number | null; remark?: string;
};
const loose = (c: CartConfig): Loose => c as Loose;
const codeOf = (l: CartLine): string => (isPwpReward(l.config) ? loose(l.config).pwpCode ?? '' : '');
const isGift = (l: CartLine): boolean => loose(l.config).isFreeGift === true;
const modulesOf = (l: CartLine): string[] => (loose(l.config).cells ?? []).map((c) => String(c.moduleId ?? '')).filter(Boolean);
const facts = (l: CartLine) => {
  const c = loose(l.config);
  const category = l.config.kind === 'sofa' ? 'SOFA' : c.category?.toUpperCase() || (l.config.kind === 'bedframe' ? 'BEDFRAME' : l.config.kind === 'size' ? 'MATTRESS' : 'ACCESSORY');
  return { category, modelId: c.modelId ?? null, sizeCode: sizeIdToMfgCode(c.sizeId), builtCompartments: l.config.kind === 'sofa' ? modulesOf(l) : [] };
};
const inList = (id: string | null | undefined, list: string[] | undefined): boolean => !list?.length || (!!id && list.includes(id));

export interface Basket {
  lines: CartLine[];
  /** The SKU behind each line, by its id. */
  rows: Map<string, MfgCatalogApiRow>;
  combos: ComboWire[];
  /** Vouchers these items earn that nothing here uses. */
  spare: Grant[];
  /** Whatever may earn one, for Houzs to say. */
  mayEarn: (l: CartLine) => boolean;
  /** Vouchers the customer brings from an earlier order. */
  brought: Set<string>;
  /** Items at a voucher's price whose voucher is gone, with no other to take its place. */
  lapsed: CartLine[];
  /** The lines of a cart or a quote there is already: the vouchers they earned are kept for it. */
  old: Set<string>;
}

/* ── PWP and promo vouchers ───────────────────────────────────────────────── */

export interface PwpRule {
  id: string; type: 'pwp' | 'promo'; active: boolean; qtyPerTrigger: number;
  triggerCategory: string; triggerEligibleModelIds: string[]; triggerComboIds: string[]; triggerSizeCodes: string[]; triggerCompartments: string[];
  rewardCategory: string; eligibleRewardModelIds: string[]; rewardComboIds: string[]; rewardSizeCodes: string[]; rewardCompartments: string[];
}
export const pwpRules = async (k: Kit): Promise<PwpRule[]> => (await k.houzs<{ rules?: PwpRule[] }>('/pwp-rules')).rules ?? [];
interface Grant { rule: PwpRule; by: string; left: number }
/** One voucher an item here earned and another here is bought with. */
interface Spent { rule: string; by: string; pays: string }
/** The vouchers Houzs holds for this person's carts and quotes. */
const heldCodes = async (k: Kit): Promise<Array<{ code: string; ruleId: string | null; cartLineKey: string | null }>> =>
  (await k.houzs<{ codes?: Array<{ code: string; ruleId: string | null; cartLineKey: string | null }> }>('/pwp-codes/mine')).codes ?? [];
/** The ones already on lines that exist: a cart, a quote. */
export async function spentOn(k: Kit, lines: CartLine[]): Promise<Spent[]> {
  const rewards = lines.filter(codeOf);
  if (!rewards.length) return [];
  const held = new Map((await heldCodes(k)).map((c) => [c.code, c]));
  const spent: Spent[] = [];
  for (const l of rewards) {
    const c = held.get(codeOf(l));
    // One voucher pays for one item.
    if (!c || !lines.some((x) => x.key === c.cartLineKey) || !held.delete(c.code)) continue;
    spent.push({ rule: c.ruleId ?? '', by: c.cartLineKey!, pays: l.key });
  }
  return spent;
}
/** What a line may be bought with a voucher as: a sofa, as each combo it is made of. */
const rewardsOf = (l: CartLine, combos: ComboWire[]): Reward[] => {
  const f = facts(l);
  return f.category !== 'SOFA' ? [{ rewardCategory: f.category, rewardModelId: f.modelId, sizeCode: f.sizeCode }]
    : combos.filter((c) => matchComboBuild({ modules: f.builtCompartments } as Parameters<typeof matchComboBuild>[0], c)).map((c) => ({ rewardCategory: 'SOFA', rewardComboId: c.id }));
};
/** Is this a voucher from an earlier order that still pays for the item? One held for a cart is not. */
async function brings(k: Kit, code: string, rewards: Reward[]): Promise<boolean> {
  if ((await heldCodes(k)).some((c) => c.code === code)) return false;
  for (const q of rewards) if ((await codeVoucher(k, code).covers(q)).valid) return true;
  return false;
}
const leftOf = (grants: Grant[], spent: Spent[]): Grant[] => grants.map((g) => ({ ...g, left: g.left - spent.filter((s) => s.rule === g.rule.id && s.by === g.by).length }));

const mayStart = (r: PwpRule, l: CartLine): boolean => r.active && !isGift(l) && r.triggerCategory === facts(l).category && !(isPwpReward(l.config) && r.type === 'promo');
async function earns(k: Kit, rules: PwpRule[], l: CartLine, row: MfgCatalogApiRow | undefined, combos: ComboWire[]): Promise<Grant[]> {
  const f = facts(l);
  const able = rules.filter((r) => mayStart(r, l));
  const byCombo = (r: PwpRule): boolean => f.category === 'SOFA' && r.triggerComboIds.length > 0;
  const built = able.some(byCombo) ? combos.filter((c) => (!row || c.baseModel === baseOf(row)) && !!matchComboBuild({ modules: f.builtCompartments } as Parameters<typeof matchComboBuild>[0], c)) : [];
  let made = built.map((c) => c.id);
  // A rule keeps the combo it was made with. Once the combo is saved again that is an earlier version, and Houzs still earns by it.
  if (able.some((r) => byCombo(r) && !r.triggerComboIds.some((id) => made.includes(id)))) made = (await Promise.all(built.map((c) => comboVersions(k, c)))).flat().filter((v) => !v.deletedAt).map((v) => v.id);
  const fits = (r: PwpRule): boolean => (byCombo(r) ? r.triggerComboIds.some((id) => made.includes(id))
    : (f.category !== 'SOFA' || r.triggerEligibleModelIds.length > 0) && inList(f.modelId, r.triggerEligibleModelIds) && passesRefinementColumns(f, r.triggerSizeCodes, r.triggerCompartments));
  return able.filter(fits).map((rule) => ({ rule, by: l.key, left: Math.max(1, Math.floor(rule.qtyPerTrigger || 1)) * l.qty }));
}
const pays = (r: PwpRule, q: Reward): boolean => r.rewardCategory === q.rewardCategory
  && (q.rewardCategory === 'SOFA' ? !!q.rewardComboId && r.rewardComboIds.includes(q.rewardComboId) : inList(q.rewardModelId, r.eligibleRewardModelIds) && inList(q.sizeCode, r.rewardSizeCodes));

/* ── putting it together ──────────────────────────────────────────────────── */

const rowsFor = async (k: Kit, ids: string[]): Promise<Map<string, MfgCatalogApiRow>> =>
  new Map((await Promise.all([...new Set(ids)].map(async (id) => (await rowsOf(k, { id }))[0]))).filter((r): r is MfgCatalogApiRow => !!r).map((r) => [r.id, r]));
const comboModules = (combos: ComboWire[]): Map<string, string[][]> => new Map(combos.map((c) => [c.id, c.modules]));

/** The gifts the products in a basket come with, in place of the ones it had. */
async function withGifts(k: Kit, lines: CartLine[], combos: ComboWire[]): Promise<CartLine[]> {
  const bought = lines.filter((l) => !isGift(l));
  const byModel = new Map((await k.houzs<Array<{ modelId: string; gifts: DefaultFreeGift[] }>>('/model-free-gifts')).map((g) => [g.modelId, g.gifts]));
  const desired = mergeDesiredFreeGifts(computeDesiredFreeGifts(buildFreeGiftTriggers(bought.map((l) => {
    const f = facts(l);
    return { triggerKey: l.key, buildKey: l.key, itemCode: l.config.productId, qty: l.qty, isFreeGift: false, ...f, gifts: (f.modelId && byModel.get(f.modelId)) || [] };
  }), comboModules(combos))));
  const rows = await rowsFor(k, desired.map((d) => d.giftProductId));
  return [...bought, ...desired.map((d): CartLine => ({
    key: d.key, qty: d.qty,
    config: {
      kind: 'flat', productId: d.giftProductId, productName: rows.get(d.giftProductId)?.name ?? d.giftProductId, category: 'ACCESSORY', isFreeGift: true, freeGiftTriggerKey: d.triggerKey, freeGiftCampaign: d.campaignName,
      total: 0, summary: 'Free gift',
    },
  }))];
}

/** Lines that exist already: a cart, a quote. */
export async function basketOf(k: Kit, lines: CartLine[], rules?: PwpRule[], spent?: Spent[], old = lines): Promise<Basket> {
  const [all, combos, used] = await Promise.all([rules ?? pwpRules(k), comboRows(k), spent ?? spentOn(k, lines)]);
  const filled = await withGifts(k, lines, combos);
  const rows = await rowsFor(k, filled.map((l) => l.config.productId));
  const earned = await Promise.all(filled.map((l) => earns(k, all, l, rows.get(l.config.productId), combos)));
  const spare = leftOf(earned.flat(), used).filter((g) => g.left > 0);
  const brought = new Set<string>();
  const lapsed: CartLine[] = [];
  for (const l of filled.filter((x) => isPwpReward(x.config) && !used.some((s) => s.pays === x.key))) {
    const [code, rewards] = [codeOf(l), rewardsOf(l, combos)];
    if (code && !brought.has(code) && await brings(k, code, rewards)) { brought.add(code); continue; }
    // Its voucher was used, given back, or is on another item. Another one earned here takes its place, as on the tablet.
    const g = spare.find((x) => x.left > 0 && rewards.some((q) => pays(x.rule, q)));
    if (g) g.left -= 1; else lapsed.push(l);
  }
  return { lines: filled, rows, combos, spare: spare.filter((g) => g.left > 0), mayEarn: (l) => all.some((r) => mayStart(r, l)), brought, lapsed, old: new Set(old.map((l) => l.key)) };
}
/** Nothing is sold at a voucher's price without the voucher. */
export function vouchersHold(b: Basket, fix: string): Basket {
  if (b.lapsed.length) throw new Refusal(`${b.lapsed.map((l) => titleOf(b, l)).join(', ')} ${b.lapsed.length === 1 ? 'is' : 'are'} at a voucher's price, and the voucher does not hold any more: it was used, given back, or is on another item. ${fix}`);
  return b;
}

/** Items chosen in words, after those already there. */
export async function fill(k: Kit, asked: AskedLine[], already: CartLine[] = []): Promise<Basket> {
  const [rules, combos] = await Promise.all([pwpRules(k), comboRows(k)]);
  const lines = already.filter((l) => !isGift(l));
  const spent = await spentOn(k, lines);
  const grants: Grant[] = [];
  for (const l of lines) grants.push(...leftOf(await earns(k, rules, l, (await rowsOf(k, { id: l.config.productId }))[0], combos), spent));

  const add = async (a: AskedLine): Promise<void> => {
    const { at_voucher_price, free_under, houzs_price_rm, ...rest } = a;
    if (at_voucher_price && rest.pwp_code) throw new Refusal('Give a voucher code, or say it is bought with a voucher from this same list, not both.');
    if (rest.pwp_code && lines.some((l) => same(codeOf(l), rest.pwp_code!))) throw new Refusal(`Voucher ${rest.pwp_code.toUpperCase()} is on another item here already. One voucher pays for one item.`);
    let hit: Grant | undefined;
    const own: Voucher | null = at_voucher_price ? {
      code: '', covers: async (q) => { hit = grants.find((g) => g.left > 0 && pays(g.rule, q)); return hit ? { valid: true, type: hit.rule.type } : { valid: false, reason: 'not_earned' }; },
    } : null;
    const item = own ? await configure(k, rest, own) : await configure(k, rest);
    const main = item.lines[0]!;
    if (hit) { hit.left -= 1; spent.push({ rule: hit.rule.id, by: hit.by, pays: main.key }); }
    const clash = cartCategoryConflict(lines, main.config);
    if (clash) throw new Refusal('A sofa goes on an order of its own: it cannot share one with a mattress or a bedframe. Make two orders.');
    if (houzs_price_rm !== undefined) {
      if (houzs_price_rm < main.config.total) throw new Refusal(`${item.card.name} is ${rm(sen(main.config.total))} here. The price Houzs gave can only be taken when it is higher.`);
      main.config = { ...main.config, total: houzs_price_rm };
    }
    lines.push(...(free_under ? await free(k, main, free_under, combos, rest.pwp_code || at_voucher_price ? 'pwp' : undefined) : [main]), ...item.lines.slice(1));
    grants.push(...await earns(k, rules, main, item.card.row, combos));
  };
  for (const a of asked.filter((x) => !x.at_voucher_price)) await add(a);
  // One voucher for each: two of them are two items.
  for (const a of asked.filter((x) => x.at_voucher_price)) for (let i = 0; i < (a.quantity ?? 1); i += 1) await add({ ...a, quantity: 1 });
  return basketOf(k, lines, rules, spent, already);
}

/** A line given free, as the cart's Make free button does it: what is over the campaign's most stays paid for. */
async function free(k: Kit, line: CartLine, asked: string, combos: ComboWire[], pwp?: string): Promise<CartLine[]> {
  const c = await freeCampaign(k, asked, pwp);
  if (accessoryOfKey(line.config)) throw new Refusal('A piece on a sofa cannot be given free by itself.');
  const row = (await rowsOf(k, { id: line.config.productId }))[0];
  const f = facts(line);
  if (!campaignsCoveringLine({ category: row?.category ?? f.category, modelId: row?.model_id ?? null, sizeCode: f.sizeCode, builtModuleIds: f.builtCompartments }, [c], comboModules(combos)).length) {
    throw new Refusal(`${c.name} does not cover ${row?.name ?? line.config.productName}.`);
  }
  const most = Math.min(line.qty, Math.max(1, Math.floor(c.maxFreeQty)));
  const gift = { ...line.config, freeItemCampaignId: c.id, freeItemCampaign: c.name, freeItemOriginalTotal: line.config.total, total: 0 } as CartConfig;
  return most >= line.qty ? [{ ...line, config: gift }] : [{ ...line, qty: line.qty - most }, { key: lineKey(), qty: most, config: gift }];
}

/* ── in words ─────────────────────────────────────────────────────────────── */

export const titleOf = (b: Pick<Basket, 'rows'>, l: CartLine): string => {
  const row = b.rows.get(l.config.productId);
  return cartLineTitle(l.config, { modelName: l.config.kind === 'flat' ? row?.name : modelOf(row)?.name });
};
/** What an item other than a sofa carries beside its choices. The tablet's own line leaves these out, and they are part of what is agreed to. */
function extrasOf(l: CartLine): string[] {
  const c = loose(l.config);
  if (l.config.kind === 'sofa') return [];
  const addons = (c.specialLabels ?? []).filter((label) => !l.config.summary.includes(label)).map((label) => {
    const picked = (c.specialChoices?.[c.specialIds?.[c.specialLabels!.indexOf(label)] ?? ''] ?? []).filter(Boolean);
    return `${label}${picked.length ? ` (${picked.join(', ')})` : ''}`;
  });
  return [...addons, ...(c.extraAddonNote ? [`${c.extraAddonNote}${c.extraAddonAmountRM ? ` +RM ${c.extraAddonAmountRM}` : ''}`] : [])];
}
/** One line of a basket: the words of the tablet's cart, and what they leave out. */
export function sayLine(b: Pick<Basket, 'rows' | 'brought'>, l: CartLine): string {
  const c = l.config as Loose & { freeItemCampaign?: string | null; freeGiftCampaign?: string | null };
  const cost = isGift(l) ? `free gift${c.freeGiftCampaign ? ` (${c.freeGiftCampaign})` : ''}` : isFreeItemLine(l.config) ? `free under ${c.freeItemCampaign ?? 'a campaign'}`
    : (l.config as { accessoryIncludedInCombo?: boolean }).accessoryIncludedInCombo ? 'in the combo price' : rm(Math.round(l.config.total * 100) * l.qty);
  const detail = [
    isGift(l) || l.config.summary === 'Flat price' ? '' : cartSummary(l.config), ...extrasOf(l), l.config.kind === 'sofa' ? forward(l.config.cells ?? []) : '',
  ].filter(Boolean).join(', ');
  const remark = l.config.kind !== 'sofa' && c.remark ? `. Remark: ${c.remark}` : '';
  const pwp = isPwpReward(l.config) ? ` (PWP price${b.brought.has(codeOf(l)) ? `, with voucher ${codeOf(l)}` : ''})` : '';
  return `${l.qty} × ${titleOf(b, l)}${detail ? `, ${detail}` : ''}${pwp}${remark}: ${cost}`;
}
export const sayAll = (b: Basket): Line[] => b.lines.map((l, i) => ({ what: `Item ${i + 1}`, from: '', to: sayLine(b, l) }));
const CATEGORY: Record<string, string> = { SOFA: 'a sofa', MATTRESS: 'a mattress', BEDFRAME: 'a bedframe', ACCESSORY: 'an accessory' };
export const saySpare = (b: Basket): string[] => b.spare.map((g) => {
  const l = b.lines.find((x) => x.key === g.by);
  return `${l ? titleOf(b, l) : 'An item'} earns ${g.left} ${g.rule.type === 'promo' ? 'promo' : 'PWP'} voucher${g.left > 1 ? 's' : ''} for ${CATEGORY[g.rule.rewardCategory] ?? 'another item'}`;
});

/** What is still open on each item: the choices the customer confirms later. */
export async function openPicks(k: Kit, b: Basket): Promise<string[]> {
  const items = cartLinesToSoItems(b.lines, undefined, await resolveItemCodes(b.lines, (params) => rowsOf(k, { ...params })));
  return [...new Set(items.flatMap((it) => { const open = openChoices(it.itemGroup, it.variants); return open.length ? [`${it.description || it.itemCode}: ${open.join(', ')}`] : []; }))];
}

/* ── the bill ─────────────────────────────────────────────────────────────── */

export const addonArg = z.array(z.object({
  name: name('The add-on, as order_form_lists names it'), quantity: z.number().int().min(1).max(99).optional(),
  floors: z.number().int().min(0).max(MAX_LIFT_TIER_FLOOR).optional().describe('For carrying up the stairs: the floor it goes to'), items: z.number().int().min(0).max(99).optional().describe('For carrying up the stairs: how many items'),
}).strict()).max(12).optional().describe('Order add-ons, such as disposing of an old mattress');
export interface Extras {
  order_add_ons?: z.infer<typeof addonArg>; additional_delivery_fee_rm?: number; remove_delivery_fee?: boolean; home_voucher?: string;
  /** An earlier order of this customer that this one goes with: the delivery is charged at its lower rate. */
  followsOrder?: boolean;
}
export interface Campaign { id: string; name: string; valueCenti: number; remaining: number; minPurchaseQty: number; active: boolean }
export interface Bill {
  subtotal: number; addons: Array<{ id: string; label: string; selection: AddonSelection; said: string }>; addonTotal: number;
  fee: { total: number; removed: number }; voucher: { id: string; name: string; applied: number } | null; total: number;
  /** What comes off each line, in sen: the voucher's share and the delivery fee's. */
  discounts: Record<string, number>;
  said: Line[];
}

/** What a basket comes to, in sen. */
export async function billOf(k: Kit, b: Basket, x: Extras): Promise<Bill> {
  const subtotal = sumOf(b.lines);
  const [offered, fees, special] = await Promise.all([orderAddons(k), deliveryFees(k), k.houzs<Array<{ target: RuleTarget[]; standaloneFee: number; crossCatFollowupFee: number }>>('/delivery-fees/special')]);
  const on = offered.filter((a) => a.enabled && a.showAtHandover);
  const addons = (x.order_add_ons ?? []).map((want) => {
    const a = pick(on, want.name, (o) => [o.label, o.id], 'order add-on');
    if (a.kind === 'floors_items' && (want.floors === undefined || want.items === undefined)) throw new Refusal(`${a.label} needs the floor and how many items: floors and items.`);
    const selection: AddonSelection = { selected: true, expanded: false, ...(a.kind === 'qty' ? { qty: want.quantity ?? 1 } : a.kind === 'floors_items' ? { floorsCount: want.floors, itemsCount: want.items } : {}) };
    return { id: a.id, label: a.label, selection, info: { kind: a.kind, price: a.price, perFloorItem: a.perFloorItem ?? 0 }, said: a.kind === 'qty' ? `${want.quantity ?? 1} × ${a.label}` : a.kind === 'floors_items' ? `${a.label}, ${want.items} items to floor ${want.floors}` : a.label };
  });
  const addonTotal = sen(computeAddonTotal(Object.fromEntries(addons.map((a) => [a.id, a.selection])), Object.fromEntries(addons.map((a) => [a.id, a.info]))));

  const { categoryIds, specialModels } = buildDeliveryFeeCartInputs(b.lines, new Map(), new Map([...b.rows].map(([id, r]) => [id, { category: r.category, modelId: r.model_id }])), special, comboModules(b.combos));
  const fee = computeSoDeliveryFee({ categoryIds, specialModels, isCrossCategoryFollowup: x.followsOrder === true, additionalFee: Math.floor(x.additional_delivery_fee_rm ?? 0) }, { baseFee: fees.baseFee, crossCategoryFee: fees.crossCategoryFee });

  const cart = await Promise.all(b.lines.map((l) => forVoucher(k, b, l)));
  let voucher: Bill['voucher'] = null;
  let shares: Record<string, number> = {};
  if (x.home_voucher) {
    const { campaigns } = await k.get<{ campaigns: Campaign[] }>('/campaign-promos');
    const c = pick(campaigns.filter((v) => v.active), x.home_voucher, (v) => [v.name], 'home voucher that is on');
    const plan = planVoucher(c, cart);
    if (!plan.ok) throw new Refusal(plan.message);
    voucher = { id: c.id, name: c.name, applied: plan.appliedCenti };
    shares = plan.discountByLineKey;
  }
  const removable = removableDeliveryFee(fee);
  const removal = x.remove_delivery_fee && removable > 0 ? planDeliveryFeeRemoval(removable, cart, shares) : null;
  if (x.remove_delivery_fee && removable > 0 && !removal) throw new Refusal('The products cost less than the delivery fee, so it cannot be removed.');
  const removed = sen(removal?.removedRM ?? 0);
  const total = Math.max(0, subtotal + addonTotal + sen(fee.total) - (voucher?.applied ?? 0) - removed);
  return {
    subtotal, addons: addons.map(({ info: _, ...a }) => a), addonTotal, fee: { total: sen(fee.total), removed }, voucher, total, discounts: removal?.discountByLineKey ?? shares,
    said: [
      { what: 'Products', from: '', to: rm(subtotal) }, ...(addons.length ? [{ what: 'Order add-ons', from: '', to: `${addons.map((a) => a.said).join(', ')}: ${rm(addonTotal)}` }] : []),
      { what: 'Delivery fee', from: '', to: `${rm(sen(fee.total))}${fee.additional ? `, ${rm(sen(fee.additional))} of it additional` : ''}${fee.isFollowup ? ', at the rate for a second order' : ''}${removed ? `, ${rm(removed)} of it removed and taken off the products` : ''}` },
      ...(voucher ? [{ what: 'Home voucher', from: '', to: `${voucher.name}: less ${rm(voucher.applied)}` }] : []), { what: 'Total', from: '', to: rm(total) },
    ],
  };
}
/** A line, as the home voucher is shared out over it. */
async function forVoucher(k: Kit, b: Basket, l: CartLine): Promise<VoucherCartLine> {
  const base = { key: l.key, qty: l.qty, lineTotalCenti: Math.round(l.qty * l.config.total * 100), isSofaBuild: l.config.kind === 'sofa' };
  if (l.config.kind !== 'sofa') return base;
  const row = b.rows.get(l.config.productId);
  const model = modelOf(row);
  const skus = model ? await rowsOf(k, { baseModel: model.model_code, category: 'SOFA' }) : [];
  const book = row && skus.length ? sofaModulePriceBookFromSkus(skus.map((s) => ({ code: s.code, sellPriceSen: s.sell_price_sen, seatHeightPrices: s.seat_height_prices as never })), baseOf(row), l.config.depth ?? '24') : null;
  const lead = leadModuleValueCenti({
    cells: l.config.cells, depth: l.config.depth ?? null, buildUnitPriceCenti: Math.round(l.config.total * 100), qty: l.qty, modulePrices: book && modulePricesOf(book, l.config.cells, l.config.depth ?? '24', ORDINARY_SOFA_TIER),
    evenSplitPrice: Number(l.config.extraAddonAmountRM ?? 0) > 0,
  });
  return { ...base, ...(lead == null ? {} : { sofaLeadModuleCenti: lead }) };
}
/** The first day a delivery can be promised for: the tablet's calendar starts there. */
export async function earliestDelivery(k: Kit, b: Basket, today: string): Promise<string> {
  const fees = await deliveryFees(k);
  const has = (c: string[]) => b.lines.some((l) => c.includes(facts(l).category));
  const days = Math.max(has(['SOFA']) ? fees.sofaLeadDays ?? 30 : 0, has(['MATTRESS', 'BEDFRAME']) ? fees.mattressBedframeLeadDays ?? 20 : 0);
  return new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
}

/* ── vouchers, once the person has said yes ───────────────────────────────── */

interface Code { code: string; type: 'pwp' | 'promo'; rewardCategory: string; eligibleRewardModelIds: string[]; rewardComboIds?: string[] }
const reservePath = (key: string): string => `/pwp-codes/reserve?cartLineKey=${encodeURIComponent(key)}`;
export const giveBack = async (d: Doing, lines: CartLine[]): Promise<void> => {
  for (const l of lines) await d.send({ to: 'houzs', method: 'DELETE', path: reservePath(l.key) }).catch(() => undefined);
};
/** The items that earn vouchers and are not from a cart or a quote: only theirs are given back when nothing comes of it. */
export const newOnes = (b: Basket): CartLine[] => b.lines.filter((l) => b.mayEarn(l) && !b.old.has(l.key));
/** Have Houzs hand out the vouchers these items earn, and put them on the items bought with one. */
export async function withCodes(k: Kit, d: Doing, b: Basket): Promise<CartLine[]> {
  const starters = b.lines.filter(b.mayEarn);
  const codes: Code[] = [];
  for (const l of starters) {
    const c = loose(l.config);
    const sofa = l.config.kind === 'sofa';
    const row = b.rows.get(l.config.productId);
    // The SKU of the size bought: a rule can be for one size only.
    const sized = c.sizeId && row?.model_id ? (await rowsOf(k, { modelId: row.model_id })).find((r) => (r.size_code ?? '').toUpperCase() === sizeIdToMfgCode(c.sizeId)) : undefined;
    const r = await d.send<{ codes?: Code[] }>({
      to: 'houzs', method: 'POST', path: '/pwp-codes/reserve',
      body: {
        cartLineKey: l.key, productId: sized?.id ?? l.config.productId, qty: l.qty, rewardLine: isPwpReward(l.config),
        ...(sofa ? { sofaModules: modulesOf(l), sofaCellIds: (c.cells ?? []).map((x) => x.id ?? ''), sofaAccessories: (c.accessories ?? []).map(({ id, modelId, cellId }) => ({ id, modelId, cellId })) } : {}),
      },
    });
    codes.push(...(r.codes ?? []));
  }
  const fits = (c: Code, l: CartLine): boolean => rewardsOf(l, b.combos).some((q) => c.rewardCategory.toUpperCase() === q.rewardCategory
    && (q.rewardCategory === 'SOFA' ? !!c.rewardComboIds?.includes(q.rewardComboId!) : inList(q.rewardModelId, c.eligibleRewardModelIds)));
  // A voucher that still holds stays where it is. One that Houzs gave away meanwhile gives its place to another.
  const taken = new Set<string>();
  const holds = new Set(b.lines.filter((l) => {
    const code = codeOf(l);
    if (!code || taken.has(code) || !(b.brought.has(code) || codes.some((c) => c.code === code && fits(c, l)))) return false;
    return !!taken.add(code);
  }).map((l) => l.key));
  const out = b.lines.map((l) => {
    if (!isPwpReward(l.config) || holds.has(l.key)) return l;
    const hit = codes.find((c) => !taken.has(c.code) && fits(c, l));
    if (hit) taken.add(hit.code);
    return { ...l, config: { ...l.config, pwpCode: hit?.code ?? '' } as CartConfig };
  });
  const without = out.find((l) => isPwpReward(l.config) && !codeOf(l));
  if (without) {
    await giveBack(d, newOnes(b));
    throw new Refusal(`Houzs gave no voucher that covers ${titleOf(b, without)}, so nothing was saved.`);
  }
  return out;
}
