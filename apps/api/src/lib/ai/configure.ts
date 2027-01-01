// ----------------------------------------------------------------------------
// One item, chosen in words, as the line the tablet would put in its cart (owner 2026-12-25).
//
// The product, its layout, fabric, sizes and add-ons are looked up in the live catalogue, and
// the price is worked out by the tablet's own rules (packages/shared: computeSofaPrice, the
// fabric add-on, Special Add-ons, combos and Price 1-6). Houzs works it out once more when an
// order is saved, and refuses one that differs.
//
// What the tablet would not let a salesperson add is refused here in the same way: a sofa that
// is not one closed sofa, a module nothing charges for, an accessory the Model needs, an option
// the Model does not allow.
// ----------------------------------------------------------------------------

import {
  analyzeSofa, computeSofaPrice, detectBundle, fabricTierAddon, groupSofas, orderSofaCellsLeftToRight, sofaCompartmentsFromPriceBook, sofaModulePriceBookFromSkus,
  summarizeSofaCells, comboAtPwpPrices, type Cell, type Depth, type FabricTier, type SofaComboRow, type SofaProductPricing,
} from '@2990s/shared';
import {
  sofaAccessoryConfig, sofaAccessoryLine, type BedframeConfigSnapshot, type CartConfig, type CartLine, type SizeConfigSnapshot, type SofaConfigSnapshot,
} from '@2990s/shared/pos/cart';
import { sizeAtLevel, sizeIdToMfgCode, type SpecialAddonRow } from '@2990s/shared/pos/catalogue';
import {
  accessoriesStillNeeded, accessoryLines, extraArmsOf, isPriced, nextSlotFor, orderHave, orderPiecesByModel, pruneAccessories, remapAccessories, unpricedAccessories, type PlacedAccessory, type SofaAccessoryOption,
} from '@2990s/shared/pos/sofa-accessories';
import { completeWithoutArms } from '@2990s/shared/pos/sofa-arms-optional';
import { canonicalConversion } from '@2990s/shared/pos/sofa-canonical';
import { comboName } from '@2990s/shared/pos/sofa-combo-rule';
import { describeUnsold, seatInches, sofaOffer, unsoldModules, whereSold } from '@2990s/shared/pos/sofa-offer';
import { bedframeTierOfFabric, sofaTierOfFabric } from '@2990s/shared/pos/sofa-price-tiers';
import { isMixed, sofaCodes, sofaSeatText } from '@2990s/shared/pos/sofa-mixed-sizes';
import { priceSofaQuickPickLayout, quickPickSize, resizeModules, resolveSofaQuickPickLayout, type SofaQuickPickLayout } from '@2990s/shared/pos/sofa-quick-pick-layout';
import { sofaBuildCompartments, specialSelSurchargeRM, specialSelsSurcharge, type SpecialSel } from '@2990s/shared/pos/special-addons';
import { z } from 'zod';
import { BED_SIZES, SIZE_NAME, fabricAddons, fabrics, overrideFor, pickCard, pickFabric, productOf, type Card, type Fabric, type Product } from './catalogue';
import { Refusal, name, pick, rm, same, words, type Kit } from './kit';
import { TURNS, flip, forward, labelOf, modulesIn, newId, standing, turnedArg, ways, type End } from './layout';

/* ── what is asked for ────────────────────────────────────────────────────── */

export const itemShape = {
  product: name('The product, by its name or code in the Catalog'),
  quantity: z.number().int().min(1).max(99).optional().describe('1 if left out'),
  layout: words(300, 'Sofa: a Quick Pick or a combo by its name, or its compartments from its left end to its right as one faces it, e.g. "1A(LHF) + 1NA + 2A(RHF)" or "2A(LHF) + CNR + 1A(RHF)"').optional(),
  mirrored: z.boolean().optional().describe('Sofa: true flips the layout left to right'), turned: turnedArg,
  seat_size: words(20, 'Sofa: the seat size, e.g. "28". Needed when the sofa comes in more than one').optional(),
  seat_sizes: z.array(words(20)).min(2).max(12).optional().describe('Sofa that can mix seat sizes, instead of seat_size: the size of each compartment from the left end to the right, e.g. ["36", "32"]'),
  sofa_accessories: z.array(z.object({ name: name('Its name or code'), quantity: z.number().int().min(1).max(30) }).strict()).max(12).optional()
    .describe('Sofa: how many cushions, pillows, back supports and extra arms are on it in all'),
  size: z.enum(BED_SIZES).optional().describe('Mattress and bedframe'),
  fabric: words(120, 'The fabric series, e.g. "EMBRACE". Leave out to confirm it later').optional(),
  colour: words(120, 'The colour, by its code or name. Leave out to confirm it later (KIV)').optional(),
  leg_height: words(40, 'Sofa and bedframe').optional(), gap: words(40, 'Bedframe: the mattress gap').optional(), divan_height: words(40, 'Bedframe').optional(),
  special_add_ons: z.array(z.object({ name: name('The add-on'), choices: z.array(words(120)).max(6).optional().describe('One answer for each of its questions, in order') }).strict()).max(12).optional(),
  remark: words(300, 'Printed on the order').optional(),
  extra_charge_rm: z.number().int().min(0).max(99_999).optional().describe('A special order charge for one unit, in whole RM'), extra_charge_note: words(300, 'What the extra charge is for').optional(),
  pwp_code: words(40, 'A PWP or promo voucher code this item is bought with').optional(),
};
export const itemArg = z.object(itemShape).strict();
export type Asked = z.infer<typeof itemArg>;

/** One item as the cart holds it: its own line, and one for each Sofa Accessory on it. `said`: what was chosen, in words. */
export interface Item { lines: CartLine[]; said: string[]; unit: number; total: number; open: string[]; card: Card }

/* ── the parts every product shares ───────────────────────────────────────── */

export const lineKey = (): string => `cfg-${newId()}`;

function specialsFor(asked: Asked['special_add_ons'], offered: SpecialAddonRow[], compartments: string[] | null): SpecialSel[] {
  return (asked ?? []).map((want) => {
    if (!offered.length) throw new Refusal('This product has no Special Add-ons.');
    const addon = pick(offered, want.name, (a) => [a.label, a.code], 'Special Add-on for this product');
    const choices = addon.optionGroups.map((g, i) => {
      const said = want.choices?.[i];
      if (said) return pick(g.choices, said, (c) => [c.label], `answer to "${g.label}" of ${addon.label}`).label;
      if (g.required) throw new Refusal(`${addon.label} asks "${g.label}": ${g.choices.map((c) => c.label).join(', ')}. Say which.`);
      return '';
    });
    return { id: addon.code, label: addon.label, choices, surcharge: specialSelSurchargeRM(addon, choices, compartments) };
  });
}
const specialFields = (sels: SpecialSel[]) => (sels.length ? {
  specialIds: sels.map((s) => s.id), specialLabels: sels.map((s) => s.label), specialChoices: Object.fromEntries(sels.map((s) => [s.id, s.choices ?? []])),
} : {});
const extraFields = (a: Asked) => {
  if (a.extra_charge_rm && !a.extra_charge_note) throw new Refusal('Say what the extra charge is for, in extra_charge_note.');
  return {
    ...(a.remark ? { remark: a.remark } : {}), ...(a.extra_charge_note ? { extraAddonNote: a.extra_charge_note } : {}), ...(a.extra_charge_rm ? { extraAddonAmountRM: a.extra_charge_rm } : {}),
  };
};
const fabricFields = (f: Fabric | null) => (f ? {
  fabricId: f.fabricId, fabricLabel: f.fabricLabel, ...(f.colourId ? { colourId: f.colourId, ...(f.colourLabel ? { colourLabel: f.colourLabel } : {}), ...(f.colourHex ? { colourHex: f.colourHex } : {}) } : {}),
} : {});
const fabricSaid = (f: Fabric | null): string => (f ? `${f.fabricLabel} / ${f.colourLabel ?? 'Colour KIV'}` : 'Fabric to confirm');
/** Each option that was asked for is one the product has. */
const only = (a: Asked, takes: Array<keyof Asked>, kind: string): void => {
  const always: Array<keyof Asked> = ['product', 'quantity', 'remark', 'pwp_code'];
  const odd = (Object.keys(a) as Array<keyof Asked>).filter((key) => a[key] !== undefined && !takes.includes(key) && !always.includes(key));
  if (odd.length) throw new Refusal(`${kind} does not take ${odd.map((o) => o.replace(/_/g, ' ')).join(', ')}.`);
};

/* ── PWP ──────────────────────────────────────────────────────────────────── */

export interface Reward { rewardCategory: string; rewardModelId?: string | null; rewardComboId?: string; sizeCode?: string | null }
export interface PwpCheck { valid: boolean; reason?: string; type?: string }
/** What lets an item be bought at its PWP or promo price. No `code` yet: another item in the same basket earns it (./basket.ts).
 *  `ifItFits`: where it does not cover the item, that is sold at its own price. */
export interface Voucher { code: string; covers: (q: Reward) => Promise<PwpCheck>; ifItFits?: true }
/** A voucher the customer brings, by its code. */
export const codeVoucher = (k: Kit, code: string): Voucher => ({
  code: code.toUpperCase(),
  covers: (q) => k.houzs<PwpCheck>(`/pwp-codes/${encodeURIComponent(code.toUpperCase())}?${new URLSearchParams({
    rewardCategory: q.rewardCategory, ...(q.rewardModelId ? { rewardModelId: q.rewardModelId } : {}), ...(q.rewardComboId ? { rewardComboId: q.rewardComboId } : {}),
  })}`),
});
const NO_PWP: Record<string, string> = {
  not_earned: 'No other item here earns a voucher for it. See promotions for which product earns one.',
  not_found: 'There is no voucher under that code.', already_used: 'That voucher was used already.', not_redeemable: 'That voucher cannot be used.',
  reward_category_mismatch: 'That voucher is for another kind of product.', reward_model_ineligible: 'That voucher does not cover this product.', reward_combo_ineligible: 'That voucher does not cover this layout.',
};
const pwpNo = (reason?: string): string => (reason && NO_PWP[reason]) || 'That voucher cannot be used for this item.';
const voucherSaid = (v: Voucher | null): string[] => (v ? [v.code ? `At its PWP price, with voucher ${v.code}` : 'At its PWP price'] : []);

/* ── a sofa ───────────────────────────────────────────────────────────────── */

export type Sofa = Extract<Product, { kind: 'sofa' }>;
export const depthsOf = (p: Sofa): Depth[] => (p.model.sizes.length ? [...p.model.sizes].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)) : ['24']);
export const seatName = (d: string): string => seatInches(d) ?? (d === 'DEFAULT' ? 'one size' : d);
export const atSeat = (d: string): string => (d === 'DEFAULT' ? 'one size' : `seat ${seatName(d)}`);

export function depthOf(p: Sofa, asked?: string): Depth {
  const all = depthsOf(p);
  if (!asked) {
    if (all.length === 1) return all[0]!;
    throw new Refusal(`${p.card.name} comes in seat sizes ${all.map(seatName).join(', ')}. Say which.`);
  }
  const plain = (s: string) => s.replace(/["″\s]|inch(es)?|in$/gi, '').toUpperCase();
  const hit = all.find((d) => plain(d) === plain(asked) || same(seatName(d), asked));
  if (!hit) throw new Refusal(`${p.card.name} does not come in seat size ${asked}. It comes in ${all.map(seatName).join(', ')}.`);
  return hit;
}

/** What the engine prices a sofa of this Model with, at one seat size and in one fabric. `comboIds`: those a voucher pays for, at their PWP price. */
export function pricingOf(p: Sofa, depth: Depth, tier: SofaProductPricing['fabricTier'], comboIds: string[] = []): SofaProductPricing {
  const book = sofaModulePriceBookFromSkus(p.model.sellingRows, p.model.modelCode, depth);
  return {
    compartments: sofaCompartmentsFromPriceBook(book), compartmentsAt: (size) => sofaCompartmentsFromPriceBook(book.at!(size)), bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, seatUpgradeFootrest: true,
    combos: p.combos.map((c) => (comboIds.includes(c.id) ? comboAtPwpPrices(c) : c)), fabricTier: tier, comboHeight: depth, baseModel: '',
  };
}

type Options = ReadonlyMap<string, SofaAccessoryOption>;
/** Put so many of one accessory on a sofa, each in the next place it can go. */
function putOn(placed: PlacedAccessory[], o: SofaAccessoryOption, count: number, cells: Cell[], options: Options, depth: Depth): PlacedAccessory[] {
  let on = placed;
  for (let i = 0; i < count; i += 1) {
    const slot = nextSlotFor(o, cells, on, options, depth);
    if (!slot) throw new Refusal(`There is no place left on this sofa for ${i ? `${i + 1} of ` : ''}${o.name}.`);
    on = pruneAccessories([...on, { id: newId(), modelId: o.modelId, ...slot }], cells, options, depth);
  }
  return on;
}
/** The pieces on a sofa. A quantity is how many there are in all: what a combo or a Quick Pick has on it already is part of that. */
export function withPieces(layout: SofaQuickPickLayout, a: Pick<Asked, 'sofa_accessories'>, options: Options, depth: Depth, product: string): PlacedAccessory[] {
  let on = [...layout.accessories];
  for (const want of a.sofa_accessories ?? []) {
    if (!options.size) throw new Refusal(`${product} takes no Sofa Accessories.`);
    const o = pick([...options.values()], want.name, (x) => [x.name, x.code], `Sofa Accessory for ${product}`);
    const has = on.filter((x) => x.modelId === o.modelId);
    const over = has.slice(want.quantity);
    on = over.length ? pruneAccessories(on.filter((x) => !over.includes(x)), layout.cells, options, depth) : putOn(on, o, want.quantity - has.length, layout.cells, options, depth);
  }
  return on;
}

/** Is it one sofa that can be sold? The words of the custom build when it is not. */
function whyNotWhole(p: Sofa, cells: Cell[], pieces: PlacedAccessory[], options: ReadonlyMap<string, SofaAccessoryOption>, depth: Depth): { why: string | null; waived: boolean } {
  const groups = groupSofas(cells, depth);
  if (groups.length > 1) return { why: 'These compartments do not join into one sofa.', waived: false };
  const a = { group: cells, ...analyzeSofa(cells, depth, { extraArms: extraArmsOf(pieces, cells, options) }) };
  if (a.closed) return { why: null, waived: false };
  if (p.model.armsOptional && completeWithoutArms(a)) return { why: null, waived: true };
  return { why: `This sofa is not complete: ${a.reason ?? 'its ends do not match'}.`, waived: false };
}

const NO_PIECES: Options = new Map();
/** The ways these compartments make one whole sofa of this Model. */
export const waysOf = (p: Sofa, slots: readonly (readonly string[])[], depth: Depth, turned?: End, most?: number): string[][] =>
  ways(slots, (codes) => { const cells = standing(codes, depth, turned); return !!cells && !whyNotWhole(p, cells, [], NO_PIECES, depth).why; }, most);

/** What a combo comes with, in words. */
export const comesWith = (c: Pick<SofaComboRow, 'accessories'>, options: Options): string[] => (c.accessories ?? []).map((x) => `${x.qty} × ${options.get(x.modelId)?.name ?? 'an accessory this sofa does not take now'}`);
/** A combo standing one way, with all that its price includes. */
export function comboLaid(c: Pick<SofaComboRow, 'accessories'>, codes: string[], depth: Depth, options: Options, turned?: End): SofaQuickPickLayout {
  const cells = standing(codes, depth, turned)!;
  const accessories = (c.accessories ?? []).reduce<PlacedAccessory[]>((on, x) => { const o = options.get(x.modelId); return o ? putOn(on, o, x.qty, cells, options, depth) : on; }, []);
  return { cells, accessories };
}

interface Picked { layout: SofaQuickPickLayout; label: string; saved: boolean }
/** Compartments as they were written. */
function written(p: Sofa, codes: string[], a: Asked, depth: Depth): Picked {
  const as = (list: string[]): Picked => {
    const [now, end] = a.mirrored ? flip(list, a.turned) : [list, a.turned];
    return { layout: { cells: standing(now, depth, end)!, accessories: [] }, label: now.join(' + '), saved: false };
  };
  const cells = standing(codes, depth, a.turned);
  if (!cells) throw new Refusal(TURNS);
  const { why } = whyNotWhole(p, cells, [], NO_PIECES, depth);
  if (!why) return as(codes);
  // Written in another order than they stand in: if they make one sofa only, that is the one meant.
  const all = waysOf(p, codes.map((c) => [c]), depth, a.turned);
  if (all.length === 1) return as(all[0]!);
  if (all.length) throw new Refusal(`${why} These compartments can stand as ${all.map((w) => w.join(' + ')).join(', or ')}. Say which.`);
  // Whether the extra arms asked for make it whole is seen once they are on it.
  return as(codes);
}
/** A combo by its name. It is kept as a set, so the way it stands may have to be asked. */
function comboCalled(p: Sofa, c: SofaComboRow, a: Asked, depth: Depth, options: Options): Picked {
  const all = waysOf(p, c.modules as string[][], depth, a.turned);
  const said = comboName(c);
  const extra = comesWith(c, options);
  const pieces = extra.length ? `, with ${extra.join(' and ')} in sofa_accessories` : '';
  if (!all.length) throw new Refusal(`The combo ${said} cannot be laid out by its name. Write its compartments from left to right in layout${pieces}.`);
  const list = all.map((w) => w.join(' + '));
  const either = all.length === 2 && flip(all[0]!)[0].join(' + ') === list[1] && !a.turned;
  if (either && a.mirrored === undefined) throw new Refusal(`The combo ${said} is made either way round: ${list[0]}, or ${list[1]}. Ask which, then send mirrored: false for the first or true for the second.`);
  if (all.length > 1 && !either) throw new Refusal(`The combo ${said} can stand as ${list.join(', or ')}. Ask which, then write that in layout${pieces}.`);
  const [codes, end] = a.mirrored ? flip(all[0]!, a.turned) : [all[0]!, a.turned];
  return { layout: comboLaid(c, codes, depth, options, end), label: c.label || codes.join(' + '), saved: true };
}
/** The sofa asked for: a saved layout by its name, or compartments from its left end to its right. */
function layoutOf(p: Sofa, a: Asked, depth: Depth, options: Options): Picked {
  const has = p.model.compartments.map((c) => c.normalizedCode);
  // Of two by the same name the first is meant: a Quick Pick everyone sees, then one's own, then a combo.
  const saved = [...p.quickPicks.map((q) => ({ name: q.label ?? labelOf(q.modules), modules: q.modules, q, c: null })), ...p.combos.map((c) => ({ name: comboName(c), modules: c.modules as string[][], q: null, c }))]
    .filter((x, i, list) => list.findIndex((y) => same(y.name, x.name)) === i);
  if (!a.layout) throw new Refusal(`Say which layout of ${p.card.name}: ${saved.length ? `${[...new Set(saved.map((x) => x.name))].slice(0, 12).join('; ')}, or ` : ''}its compartments from left to right (${has.join(', ')}).`);
  const codes = saved.some((x) => same(x.name, a.layout!)) ? null : modulesIn(a.layout, has);
  if (codes) {
    const not = codes.filter((c) => !has.includes(c));
    if (not.length) throw new Refusal(`${p.card.name} is not made with ${[...new Set(not)].join(', ')}. It is made with ${has.join(', ')}.`);
    return written(p, codes, a, depth);
  }
  const { q, c, name: called } = pick(saved, a.layout, (x) => [x.name, labelOf(x.modules)], `Quick Pick or combo of ${p.card.name}`);
  if (c) return comboCalled(p, c, a, depth, options);
  if (a.turned) throw new Refusal('A Quick Pick stands as it was saved. To turn an end, write the layout as its compartments.');
  const own = quickPickSize(q!, depth);
  if (own !== depth && !a.seat_sizes) throw new Refusal(`The Quick Pick ${called} is sold only as it was saved, ${sofaSeatText(q!.layout!.cells, own)}. For that, say seat_size ${seatName(own)}.`);
  const layout = resolveSofaQuickPickLayout(q!.modules, q!.layout, depth, a.mirrored === true, options, q!.depth as Depth | undefined);
  return { layout, label: a.mirrored ? labelOf(layout.cells.map((x) => [x.moduleId])) : called, saved: true };
}

/** The same layout with a seat size for each compartment, from its left end to its right. */
function inSizes(p: Sofa, { cells: laid, accessories }: SofaQuickPickLayout, asked: string[], depth: Depth): SofaQuickPickLayout {
  if (!p.model.mixedSizes) throw new Refusal(`${p.card.name} is one seat size throughout. Mix seat sizes is off in its options.`);
  const row = orderSofaCellsLeftToRight(laid, depth);
  if (row.length !== asked.length) throw new Refusal(`This sofa has ${row.length} compartments, ${row.map((c) => c.moduleId).join(' + ')}, and seat_sizes has ${asked.length} sizes. Give one for each, from left to right.`);
  const cells = row.reduce<Cell[]>((now, c, i) => resizeModules(now, new Set([c.id!]), depthOf(p, asked[i]), depth), laid);
  return { cells, accessories };
}

/** The sofa asked for, laid out: one whole sofa, with its pieces on it. */
export function laidOut(p: Sofa, a: Asked) {
  if (a.seat_size && a.seat_sizes) throw new Refusal('Give seat_size for a sofa of one size, or seat_sizes for one of several. Not both.');
  const depth = depthOf(p, a.seat_sizes?.[0] ?? a.seat_size);
  const options: Options = new Map(p.model.accessories.map((o) => [o.modelId, o]));
  const plain = layoutOf(p, a, depth, options);
  const picked = a.seat_sizes ? { ...plain, layout: inSizes(p, plain.layout, a.seat_sizes, depth) } : plain;
  const layout = { ...picked.layout, accessories: withPieces(picked.layout, a, options, depth, p.card.name) };
  const { why, waived } = whyNotWhole(p, layout.cells, layout.accessories, options, depth);
  if (why) throw new Refusal(why);
  return { depth, options, picked, layout, waived };
}

/** `onOrder`: the accessory pieces an order already has beside this sofa, where the sofa takes the place of another. */
export async function sofaItem(k: Kit, p: Sofa, a: Asked, onOrder?: Array<{ code: string; description: string; qty: number }>, voucher: Voucher | null = null): Promise<Item> {
  only(a, ['layout', 'mirrored', 'turned', 'seat_size', 'seat_sizes', 'sofa_accessories', 'fabric', 'colour', 'leg_height', 'special_add_ons', 'extra_charge_rm', 'extra_charge_note'], 'A sofa');
  const { depth, options, picked, waived, layout: laid } = laidOut(p, a);
  let layout = laid;
  const fabric = pickFabric(p.series, a);
  const [all, addons] = await Promise.all([fabrics(k), fabricAddons(k)]);
  const tier = sofaTierOfFabric(fabric, all.library, all.colours);

  let pricing = pricingOf(p, depth, tier);
  if (!picked.saved && !waived && !isMixed(layout.cells, depth)) {
    // The custom build writes a known sofa in its standard compartments, where that is the same sofa.
    const bundle = detectBundle(layout.cells.map((c) => c.moduleId));
    const cells = bundle && canonicalConversion(layout.cells, bundle, depth, newId);
    if (cells && !computeSofaPrice(cells, depth, pricing).unpricedCellIds.length) layout = { cells, accessories: remapAccessories(layout.accessories, layout.cells, cells, options, depth) };
  }
  let price = priceSofaQuickPickLayout(layout, depth, pricing, options);
  let pwp = false;
  if (voucher) {
    const covered = price.sofaPrice.groups.flatMap((g) => g.comboIds ?? []);
    let reason: string | undefined;
    for (const rewardComboId of covered) {
      const r = await voucher.covers({ rewardCategory: 'SOFA', rewardComboId });
      if (r.valid) { pwp = true; pricing = pricingOf(p, depth, tier, [rewardComboId]); price = priceSofaQuickPickLayout(layout, depth, pricing, options); break; }
      reason = r.reason;
    }
    if (!pwp && !voucher.ifItFits) throw new Refusal(covered.length ? pwpNo(reason) : 'A PWP voucher pays for a combo, and this layout is not one.');
  }
  if (price.unsold.length) {
    const offer = sofaOffer(p.model.compartments.map((c) => c.normalizedCode), depth, pricing, (id) => { const o = options.get(id); return !!o && isPriced(o); });
    const unsold = unsoldModules(price.sofaPrice, layout.cells, offer, layout.accessories, (id) => options.get(id)?.code ?? id, depth);
    throw new Refusal(describeUnsold(unsold, depth, tier)?.full ?? 'Part of this sofa has no price.');
  }
  const unpriced = unpricedAccessories(layout.accessories, options);
  if (unpriced.length) throw new Refusal(`${unpriced.map((o) => o.name).join(', ')} ${unpriced.length === 1 ? 'has' : 'have'} no selling price yet.`);
  const needed = p.model.accessoriesNeeded;
  if (needed.length) {
    const ends = analyzeSofa(layout.cells, depth, { extraArms: extraArmsOf(layout.accessories, layout.cells, options) });
    const have = orderHave(needed, onOrder ? orderPiecesByModel(onOrder, p.model.accessories) : null);
    const missing = accessoriesStillNeeded(needed, {
      armEachEnd: (ends.leftArm && ends.rightArm) || have.arms >= 2, pieces: new Set([...have.pieces, ...layout.accessories.map((x) => x.modelId)]),
    });
    if (missing) throw new Refusal(`${p.card.name}: ${missing.full}. Add it in sofa_accessories${onOrder ? ', on the order, first' : ''}.`);
  }

  const modules = layout.cells.map((c) => c.moduleId);
  const delta = fabricTierAddon('SOFA', (fabric?.sofaTier ?? null) as FabricTier | null, addons.config, overrideFor(addons, p.model.modelId, modules));
  const leg = a.leg_height ? pick(p.legs, a.leg_height, (l) => [l.value], `leg height of ${p.card.name}`) : null;
  const specials = specialsFor(a.special_add_ons, p.specials, sofaBuildCompartments(layout.cells));
  const total = price.sofaPrice.total / 100 + (fabric ? delta : 0) + specialSelsSurcharge(specials) + (leg?.surcharge ?? 0) + (a.extra_charge_rm ?? 0);
  const label = picked.saved ? picked.label : summarizeSofaCells(layout.cells, depth, null).split(' · ')[0] ?? picked.label;
  const config: SofaConfigSnapshot = {
    kind: 'sofa', productId: p.card.row.id, productName: p.card.row.name, modelId: p.model.modelId, cells: layout.cells, depth, seatUpgradeLabel: null, seatUpgradeFootrest: true,
    ...fabricFields(fabric), fabricTierDelta: fabric ? delta : 0, ...(pwp ? { pwp: true, pwpCode: voucher!.code } : {}),
    ...specialFields(specials), ...(leg ? { sofaLegHeight: leg.value } : {}), ...extraFields(a), ...(layout.accessories.length ? { accessories: layout.accessories } : {}),
    total, summary: `${picked.saved ? label : summarizeSofaCells(layout.cells, depth, null)}${picked.saved ? ` · ${sofaSeatText(layout.cells, depth)}` : ''}${fabric ? ` · ${fabric.fabricLabel}/${fabric.colourLabel ?? 'Colour KIV'}` : ''}`,
  };
  const key = lineKey();
  const qty = pwp ? 1 : a.quantity ?? 1;
  const pieces = accessoryLines(layout.accessories, options, fabric, price.includedAccessoryIds);
  const lines: CartLine[] = [{ key, qty, config }, ...pieces.map((x) => sofaAccessoryLine(key, qty, x))];
  return {
    card: p.card, lines, unit: total * 100, total: sumOf(lines),
    open: [...(fabric ? (fabric.colourId ? [] : ['colour']) : ['fabric and colour']), ...(p.legs.length && !leg ? ['leg height'] : [])],
    said: [
      [sofaCodes(layout.cells, depth).join(' + '), forward(layout.cells), isMixed(layout.cells, depth) ? '' : atSeat(depth)].filter(Boolean).join(', '), fabricSaid(fabric), ...(leg ? [`Leg ${leg.value}`] : []),
      ...pieces.map((x) => `${x.qtyPerSofa} × ${x.name}${x.includedInCombo ? ' (in the combo price)' : ` at ${rm(x.unitPriceSen)}`}`), ...saidSpecials(specials), ...saidExtra(a), ...voucherSaid(pwp ? voucher : null),
    ],
  };
}
const saidSpecials = (s: SpecialSel[]): string[] => s.map((x) => `${x.label}${x.choices?.filter(Boolean).length ? ` (${x.choices.filter(Boolean).join(', ')})` : ''}`);
const saidExtra = (a: Asked): string[] => [...(a.extra_charge_note ? [`${a.extra_charge_note}${a.extra_charge_rm ? ` +RM ${a.extra_charge_rm}` : ''}`] : []), ...(a.remark ? [`Remark: ${a.remark}`] : [])];
/** What the lines come to, in sen. */
export const sumOf = (lines: CartLine[]): number => lines.reduce((n, l) => n + Math.round(l.config.total * 100) * l.qty, 0);

/* ── a mattress, a bedframe, an accessory ─────────────────────────────────── */

async function sizedItem(k: Kit, p: Extract<Product, { kind: 'mattress' | 'bedframe' }>, a: Asked, voucher: Voucher | null): Promise<Item> {
  const bed = p.kind === 'bedframe' ? p : null;
  only(a, ['size', 'special_add_ons', 'extra_charge_rm', 'extra_charge_note', ...(bed ? ['fabric', 'colour', 'leg_height', 'gap', 'divan_height'] as const : [])], bed ? 'A bedframe' : 'A mattress');
  const sold = p.sizes.filter((s) => s.active);
  const names = sold.map((s) => SIZE_NAME[s.sizeId]!).join(', ');
  if (!sold.length) throw new Refusal(`${p.card.name} has no size on sale.`);
  if (!a.size && sold.length > 1) throw new Refusal(`${p.card.name} comes in ${names}. Say which size.`);
  const found = a.size ? sold.find((s) => SIZE_NAME[s.sizeId] === a.size) : sold[0];
  if (!found) throw new Refusal(`${p.card.name} does not come in ${a.size}. It comes in ${names}.`);
  const sizeLabel = SIZE_NAME[found.sizeId]!;
  // A bedframe sells at the price of the fabric it is made in, and has none of its own there: not sold.
  const fabric = bed ? pickFabric(bed.series, a) : null;
  const all = fabric ? await fabrics(k) : null;
  const tier = bedframeTierOfFabric(fabric, all?.library, all?.colours);
  const size = bed ? sizeAtLevel(found, tier) : found;
  if (bed && !size.price && found.price) throw new Refusal(`${p.card.name} ${sizeLabel} has no price${whereSold('', tier)}, so it is not sold in it. Choose another fabric, or set the price in SKU Master.`);
  let base = size.price;
  let pwp: PwpCheck | null = null;
  if (voucher) {
    pwp = await voucher.covers({ rewardCategory: p.card.category, rewardModelId: p.card.modelId, sizeCode: sizeIdToMfgCode(size.sizeId) });
    const why = !pwp.valid ? pwpNo(pwp.reason) : !size.pwpPrice && pwp.type !== 'promo' ? `${p.card.name} ${sizeLabel} has no PWP price yet${bed ? whereSold('', tier) : ''}. Set it in SKU Master first.` : '';
    if (why && !voucher.ifItFits) throw new Refusal(why);
    if (why) pwp = null; else base = size.pwpPrice ?? 0;
  }
  // The product's own price is whole ringgit on the tablet, as it is here.
  if (!base && !pwp) throw new Refusal(`${p.card.name} ${sizeLabel} has no selling price yet.`);
  const specials = specialsFor(a.special_add_ons, p.specials, null);
  let delta = 0;
  if (fabric) { const f = await fabricAddons(k); delta = fabricTierAddon('BEDFRAME', fabric.bedframeTier as FabricTier | null, f.config, overrideFor(f, p.card.modelId, [])); }
  const option = (kind: string, asked: string | undefined, what: string) => (bed && asked ? pick(bed.options.filter((o) => o.kind === kind), asked, (o) => [o.value], `${what} of ${p.card.name}`) : null);
  const [gap, leg, divan] = [option('gap', a.gap, 'mattress gap'), option('leg_height', a.leg_height, 'leg height'), option('divan_height', a.divan_height, 'divan height')];
  const more = specialSelsSurcharge(specials) + (a.extra_charge_rm ?? 0) + delta + (leg?.surcharge ?? 0) + (divan?.surcharge ?? 0) + (gap?.surcharge ?? 0);
  const total = base + more;
  const pwpFields = pwp ? { pwp: true as const, pwpCode: voucher!.code, pwpTriggerLabel: null, pwpOriginalTotal: size.price + more } : {};
  const shared = { productId: p.card.row.id, productName: p.card.row.name, sizeId: size.sizeId, modelId: p.card.modelId, category: p.card.category, ...pwpFields, ...extraFields(a), ...specialFields(specials), total };
  const said = [sizeLabel, ...(bed ? [fabricSaid(fabric)] : []), ...(gap ? [`Gap ${gap.value}`] : []), ...(leg ? [`Leg ${leg.value}`] : []), ...(divan ? [`Divan ${divan.value}`] : []), ...saidSpecials(specials)];
  const config: CartConfig = bed ? {
    kind: 'bedframe', ...shared, ...fabricFields(fabric), fabricTierDelta: delta,
    ...(gap ? { gapId: gap.id, gapLabel: gap.value } : {}), ...(leg ? { legHeightId: leg.id, legHeightLabel: leg.value } : {}), ...(divan ? { divanHeightId: divan.id, divanHeightLabel: divan.value } : {}),
    summary: said.join(' · '),
  } satisfies BedframeConfigSnapshot : { kind: 'size', ...shared, summary: sizeLabel } satisfies SizeConfigSnapshot;
  const lines: CartLine[] = [{ key: lineKey(), qty: pwp ? 1 : a.quantity ?? 1, config }];
  const has = (kind: string) => bed?.options.some((o) => o.kind === kind);
  return {
    card: p.card, lines, unit: total * 100, total: sumOf(lines), said: [...said, ...saidExtra(a), ...voucherSaid(pwp && voucher)],
    open: bed ? [...(fabric ? (fabric.colourId ? [] : ['colour']) : bed.series.length ? ['fabric and colour'] : []), ...(has('gap') && !gap ? ['mattress gap'] : []), ...(has('leg_height') && !leg ? ['leg height'] : []), ...(has('divan_height') && !divan ? ['divan height'] : [])] : [],
  };
}

function plainItem(p: Extract<Product, { kind: 'flat' | 'accessory' }>, a: Asked, voucher: Voucher | null): Item {
  only(a, p.kind === 'accessory' ? ['fabric', 'colour'] : [], p.card.name);
  if (a.remark) throw new Refusal(`The tablet has no remark for ${p.card.name}. Put it in the note of the order.`);
  if (voucher && !voucher.ifItFits) throw new Refusal('A PWP voucher pays for a sofa, a mattress or a bedframe.');
  if (!p.priceSen) throw new Refusal(`${p.card.name} has no selling price yet.`);
  const fabric = p.kind === 'accessory' ? pickFabric(p.series, a) : null;
  const config: CartConfig = p.kind === 'accessory'
    ? sofaAccessoryConfig({ modelId: p.card.modelId, productId: p.card.row.id, name: p.card.row.name, unitPriceSen: p.priceSen!, fabric })
    : { kind: 'flat', productId: p.card.row.id, productName: p.card.row.name, category: p.card.category, total: Math.round((p.priceSen ?? 0) / 100), summary: 'Flat price' };
  const lines: CartLine[] = [{ key: lineKey(), qty: a.quantity ?? 1, config }];
  return { card: p.card, lines, unit: config.total * 100, total: sumOf(lines), said: p.kind === 'accessory' ? [fabricSaid(fabric)] : [], open: p.kind === 'accessory' && !fabric?.colourId ? ['fabric and colour'] : [] };
}

/** The item a person describes, at today's price. */
export async function configure(k: Kit, a: Asked, voucher: Voucher | null = a.pwp_code ? codeVoucher(k, a.pwp_code) : null): Promise<Item> {
  if (voucher && !voucher.ifItFits && (a.quantity ?? 1) > 1) throw new Refusal('A voucher pays for one item. Give the others as items of their own, without it.');
  const p = await productOf(k, await pickCard(k, a.product));
  if (p.kind === 'sofa') return sofaItem(k, p, a, undefined, voucher);
  if (p.kind === 'mattress' || p.kind === 'bedframe') return sizedItem(k, p, a, voucher);
  return plainItem(p, a, voucher);
}
