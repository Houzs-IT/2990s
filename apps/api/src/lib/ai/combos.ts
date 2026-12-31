// ----------------------------------------------------------------------------
// Set prices and what is charged on top of a product, for the AI Connector: Products ›
// Combo Pricing, Special Add-ons, order add-ons and Delivery fees (owner 2026-12-25). Each
// save is the one the POS's own form makes.
//
// A combo is one row with a price for each seat size at each fabric price (Price 1 to 6). A
// save adds a version of it and never rewrites one, so deleting a combo retires every version,
// or the one before would sell again.
// ----------------------------------------------------------------------------

import {
  ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, buildComboLabel, canonicalizeComboModulesForStorage, comboSlotsKey, findDuplicateCombo, maintActiveValues, mirrorModules, mixedSizeKey, mixedSizesOf, normalizeCompartmentCode, parseRuleTargets, type RuleTarget, type SofaPriceTier,
} from '@2990s/shared';
import { comboAccessoryChoices, isPriced } from '@2990s/shared/pos/sofa-accessories';
import { byHeight, comboName, eitherWayRound, hasPrice, heightLabel, mixedLabel, ownTier, pricedTiers, pricesAt, storedSizeKey, withoutTier, type HeightPrices } from '@2990s/shared/pos/sofa-combo-rule';
import { readMixedSizes } from '@2990s/shared/pos/sofa-mixed-sizes';
import { seatInches } from '@2990s/shared/pos/sofa-offer';
import { orderAddonAmount as rateOf, orderAddonCharge } from '@2990s/shared/pos/order-addons';
import { SOFA_TIER_NAME, comboTierPricesToSave } from '@2990s/shared/pos/sofa-price-tiers';
import type { SpecialAddonRow } from '@2990s/shared/pos/catalogue';
import { z } from 'zod';
import { COMBOS, comboRows, comboVersions, maintenance, specialAddons, type ComboWire } from './catalogue';
import {
  MAINTAIN, NOTHING, Refusal, change, changed, day, dayOf, filled, mustChange, myr, name, onOff, opensMaintain, pick, read, ringgit, rm, same, sen, sent, today, words, type Kit, type Line, type Plan, type Tool,
} from './kit';
import { deliveryFees, orderAddons, type OrderAddon } from './lists';
import { comboAmong, compartmentIn, pickCombo, productModels, readTargets, sayTargets, targetArg, type Model } from './targets';

/* ── sofas and their combos ───────────────────────────────────────────────── */

interface Sku { id: string; code: string; name: string; base_model: string | null; model_id: string | null; status: string; sell_price_sen: number | null }
const skusOf = async (k: Kit, category: string): Promise<Sku[]> => (await k.houzs<{ products?: Sku[] }>(`/mfg-products?category=${category}`)).products ?? [];
interface Sofa { base: string; name: string; sizes: string[]; model: Model | undefined }
interface Combos { sofas: Sofa[]; skus: Sku[]; models: Model[]; combos: ComboWire[]; pieces: Sku[] }
async function combosOf(k: Kit): Promise<Combos> {
  const [skus, models, combos, pieces] = await Promise.all([skusOf(k, 'SOFA'), productModels(k), comboRows(k), skusOf(k, 'FABRIC_ACCESSORY')]);
  const bases = [...new Set([...skus.map((s) => s.base_model), ...combos.map((c) => c.baseModel)].filter((b): b is string => !!b))];
  const sofas = bases.map((base): Sofa => {
    const model = models.find((m) => m.id === skus.find((s) => s.base_model === base && s.model_id)?.model_id);
    return { base, name: model?.name ?? base, sizes: model?.allowed_options?.sizes ?? [], model };
  });
  return { sofas: sofas.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), skus, models, combos, pieces };
}
const pickSofa = (all: Combos, asked: string): Sofa => pick(all.sofas, asked, (s) => [s.name, s.base], 'sofa');
const seat = (h: string): string => (mixedSizesOf(h) ? heightLabel(h) : seatInches(h) ?? h);

type Pieces = Array<{ modelId: string; qty: number }>;
const madeOf = (all: Combos) => (c: ComboWire): string => [buildComboLabel(c.modules), sayPieces(all, c.accessories)].filter(Boolean).join(' with ');
/** One combo of a sofa, and what tells it from the others. */
function comboOf(all: Combos, sofa: Sofa, asked: string): { c: ComboWire; called: string } {
  const own = all.combos.filter((x) => x.baseModel === sofa.base);
  const c = pickCombo(own, asked, `combo of ${sofa.name}`, madeOf(all));
  return { c, called: comboAmong(own, c, madeOf(all)) };
}
/** Houzs saves none of these again: all its price goes to the one piece. */
function canBeSaved(c: ComboWire, called: string): void {
  if (c.modules.length === 1 && c.modules[0]!.length > 1) throw new Refusal(`The combo ${called} is one compartment, ${c.modules[0]!.join(' or ')}, so its whole price goes to either piece. Its prices cannot be changed: make the set that is meant with create_combo, then delete this one.`);
}
const sayPieces = (all: Combos, pieces: Pieces | undefined): string => (pieces ?? []).map((p) => `${p.qty} × ${all.pieces.find((s) => s.model_id === p.modelId)?.name ?? 'an accessory that is gone'}`).join(', ');
/** The name a combo is given by itself, as the POS writes it: "1A(LHF) + 2A(RHF) + BC01 × 2". Without accessories it has none, and shows its compartments. */
function ownLabel(all: Combos, modules: string[][], pieces: Pieces): string | null {
  const codes = pieces.map((p) => `${all.pieces.find((s) => s.model_id === p.modelId)?.code ?? 'accessory'} × ${p.qty}`).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return codes.length ? `${buildComboLabel(modules)} + ${codes.join(' · ')}` : null;
}

/* ── its prices ───────────────────────────────────────────────────────────── */

const LEVELS = SOFA_PRICE_TIERS.map((t) => SOFA_TIER_NAME[t]) as [string, ...string[]];
const levelCalled = (n: string | undefined): SofaPriceTier => SOFA_PRICE_TIERS.find((t) => SOFA_TIER_NAME[t] === n) ?? ORDINARY_SOFA_TIER;
const WHICH = 'Price 1 cheaper than ordinary fabrics, Price 2 ordinary fabrics, Price 3 half leather (HL), Price 4 half thick (HTL), Price 5 full (FL), Price 6 full thick leather (FTL)';
const levelArg = z.enum(LEVELS).optional().describe(`Which fabrics it is for: ${WHICH}. Price 2 if left out`);
const priceArg = z.object({
  seat_size: words(60, 'e.g. "28". Every size the sofa comes in if left out. For a sofa that can mix seat sizes, one for each compartment in the order they are listed: "36 + 32"').optional(), price_level: levelArg,
  price_rm: ringgit('The selling price of the set').min(1).optional(), pwp_price_rm: ringgit('Its price with a PWP voucher').optional(),
}).strict();
const blankArg = z.object({ seat_size: words(60, 'Every size if left out. A mix as "36 + 32"').optional(), price_level: levelArg, what: z.enum(['the price', 'the PWP price', 'both']) }).strict();

type Grid = Record<SofaPriceTier, { selling: HeightPrices; pwp: HeightPrices }>;
const gridOf = (c?: ComboWire): Grid => Object.fromEntries(SOFA_PRICE_TIERS.map((t) => { const at = pricesAt(c, t); return [t, { selling: { ...at.selling }, pwp: { ...at.pwp } }]; })) as Grid;
/** The seat sizes meant, among those the sofa comes in or the combo has a price at. A price at any other never sells. */
function sizesMeant(sofa: Sofa, asked: string | undefined, grid: Grid, modules: readonly string[][]): string[] {
  const each = asked?.split(/[+,_]/).map((s) => s.trim()).filter(Boolean) ?? [];
  if (each.length > 1) {
    const keys = each.map((s) => sizesMeant(sofa, s, grid, modules)[0]!);
    if (keys.length !== modules.length) throw new Refusal(`${asked} names ${keys.length} seat sizes and the combo has ${modules.length} compartments: ${buildComboLabel(modules as string[][])}. Give one for each, in that order.`);
    if (new Set(keys).size === 1) return [keys[0]!];
    if (!readMixedSizes(sofa.model?.allowed_options)) throw new Refusal(`${sofa.name} is one seat size throughout. Turn mix_seat_sizes on in its options first.`);
    return [storedSizeKey(modules, mixedSizeKey(keys))];
  }
  const priced = SOFA_PRICE_TIERS.flatMap((t) => [...Object.entries(grid[t].selling), ...Object.entries(grid[t].pwp)]).flatMap(([h, v]) => (v == null ? [] : [h]));
  const offers = [...new Set([...sofa.sizes, ...priced.filter((h) => !mixedSizesOf(h))])].sort(byHeight);
  if (!asked) {
    if (sofa.sizes.length) return sofa.sizes;
    throw new Refusal(`${sofa.name} has no seat size switched on. Say which seat size the price is for.`);
  }
  const plain = (s: string) => s.replace(/["″\s]|inch(es)?|in$/gi, '').toUpperCase();
  const hit = offers.find((h) => plain(h) === plain(asked));
  if (!hit && offers.length) throw new Refusal(`${sofa.name} does not come in seat size ${asked}. It comes in ${offers.map(seat).join(', ')}.`);
  return [hit ?? asked];
}
function setPrices(sofa: Sofa, grid: Grid, asked: Array<z.infer<typeof priceArg>>, modules: readonly string[][]): void {
  for (const p of asked) {
    if (p.price_rm === undefined && p.pwp_price_rm === undefined) throw new Refusal('Each entry of prices needs a price_rm, a pwp_price_rm, or both.');
    const at = grid[levelCalled(p.price_level)];
    for (const h of sizesMeant(sofa, p.seat_size, grid, modules)) {
      if (p.price_rm !== undefined) at.selling[h] = sen(p.price_rm);
      if (p.pwp_price_rm !== undefined) at.pwp[h] = sen(p.pwp_price_rm);
    }
  }
}
/** `modules`: as Houzs keeps them, which is the order a mix of sizes is in. */
const sayPrices = (prices: HeightPrices | undefined, modules?: readonly string[][]): string => Object.entries(prices ?? {}).filter(([, v]) => v != null).sort(([a], [b]) => byHeight(a, b))
  .map(([h, v]) => `${(modules && mixedLabel(canonicalizeComboModulesForStorage(modules) ?? [], h)) ?? seat(h)} ${rm(v)}`).join(', ');
const priceLines = (was: Grid | null, now: Grid, modules: readonly string[][]): Line[] => SOFA_PRICE_TIERS.flatMap((t) => [
  { what: SOFA_TIER_NAME[t], from: sayPrices(was?.[t].selling, modules), to: sayPrices(now[t].selling, modules) }, { what: `${SOFA_TIER_NAME[t]}, with a PWP voucher`, from: sayPrices(was?.[t].pwp, modules), to: sayPrices(now[t].pwp, modules) },
]);
/** Prices as a save sends them: the row's own tier by itself, the others beside it. */
const priceBody = (own: SofaPriceTier, g: Grid) => ({
  sellingPricesByHeight: g[own].selling, pwpPricesByHeight: g[own].pwp,
  tierPrices: comboTierPricesToSave(Object.fromEntries(SOFA_PRICE_TIERS.map((t) => [t, { sellingPricesByHeight: g[t].selling, pwpPricesByHeight: g[t].pwp }])), own),
});
const sellsAnywhere = (g: Grid): boolean => SOFA_PRICE_TIERS.some((t) => hasPrice(g[t].selling));

/** A combo's facts for a person: its prices, and the fabrics it is not sold in as a set. */
function comboFacts(all: Combos, c: ComboWire): Record<string, unknown> {
  const grid = (of: 'selling' | 'pwp') => filled(Object.fromEntries(pricedTiers(c).map((t) => [SOFA_TIER_NAME[t], sayPrices(pricesAt(c, t)[of], c.modules)])));
  const pwp = grid('pwp');
  return filled({
    name: comboName(c), compartments: comboName(c) === buildComboLabel(c.modules) ? '' : buildComboLabel(c.modules), includes: sayPieces(all, c.accessories), prices: grid('selling'),
    prices_with_a_pwp_voucher: Object.keys(pwp).length ? pwp : '', no_price_so_not_sold_as_a_set_at: SOFA_PRICE_TIERS.filter((t) => !hasPrice(pricesAt(c, t).selling)).map((t) => SOFA_TIER_NAME[t]).join(', '), starts_on: c.effectiveFrom, notes: c.notes,
  });
}
/** Rules that name a combo hold on to the version it had: they stop covering it once it is saved again or deleted. */
async function rulesNaming(k: Kit, c: ComboWire): Promise<string[]> {
  const lists = await Promise.all([['a PWP & Promo rule', '/pwp-rules'], ['a delivery fee rule', '/delivery-fees/special'], ['a free item campaign', '/free-item-campaigns'], ['a default free gift', '/model-free-gifts']]
    .map(async ([what, path]) => (JSON.stringify(await k.houzs<unknown>(path!)).includes(c.id) ? what! : null)));
  return lists.filter((x): x is string => !!x);
}
const nameItAgain = (rules: string[]): string => (rules.length ? `${rules.join(' and ')} names this combo. Choose the combo there again afterwards, or it no longer counts there.`.replace(/^./, (x) => x.toUpperCase()) : '');
const notes = (...said: Array<string | false | null | undefined>): string | undefined => said.filter(Boolean).join(' ') || undefined;
const LATER = 'It does not show in Combo Pricing before that day.';

const SETS: Tool[] = [
  read({
    name: 'combo_prices', title: 'See combo prices', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'The sofa combos: what each is made of and its price at each seat size, for each kind of fabric (Price 1 to 6) and with a PWP voucher.',
    hint: 'In fabrics it has no price for, a combo is not a set: each piece is charged by itself. Name one combo too for its history.',
    args: { product: name('Only this sofa').optional(), combo: name('Only this combo, by its name').optional() },
    run: async (k, a) => {
      const all = await combosOf(k);
      if (a.combo && !a.product) throw new Refusal('Say which sofa the combo is of.');
      const sofa = a.product ? pickSofa(all, a.product) : null;
      if (sofa && a.combo) {
        const { c } = comboOf(all, sofa, a.combo);
        const versions = await comboVersions(k, c);
        return {
          sofa: sofa.name, ...comboFacts(all, c),
          history: versions.map((v) => filled({ starts_on: v.effectiveFrom, saved_on: v.createdAt && dayOf(v.createdAt), deleted: v.deletedAt ? 'Deleted' : '', ...Object.fromEntries(pricedTiers(v).map((t) => [SOFA_TIER_NAME[t], sayPrices(pricesAt(v, t).selling, v.modules)])), notes: v.notes })),
        };
      }
      return {
        total: all.combos.filter((c) => !sofa || c.baseModel === sofa.base).length,
        sofas: (sofa ? [sofa] : all.sofas).map((s) => ({ sofa: s.name, combos: all.combos.filter((c) => c.baseModel === s.base).map((c) => comboFacts(all, c)) })).filter((s) => sofa || s.combos.length),
      };
    },
  }),
  change({
    name: 'create_combo', title: 'Create a combo', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Gives a set of compartments of one sofa a fixed price, with or without Sofa Accessories in it.',
    hint: 'Its compartments and accessories cannot be changed later: a new combo is made and the old one deleted. Never make up a price.',
    args: {
      product: name('The sofa, by its name'), layout: name('Its compartments, e.g. "1A(LHF) + 2A(RHF)". Where either of two will do, "1A(LHF) / 1B(LHF) + 2A(RHF)"', 400),
      either_way_round: z.boolean().optional().describe('true: the mirrored sofa sells at this price too'),
      includes: z.array(z.object({ name: name('The Sofa Accessory'), quantity: z.number().int().min(1).max(30) }).strict()).max(12).optional().describe('Sofa Accessories the price covers'),
      prices: z.array(priceArg).min(1).max(60), name: words(200, 'What to call it. Its compartments if left out').optional(), notes: words(2000).optional(), starts_on: day('The first day it sells. Today if left out').optional(),
    },
    plan: async (k, a) => {
      const all = await combosOf(k);
      const sofa = pickSofa(all, a.product);
      const made = [...new Set((sofa.model?.allowed_options?.compartments ?? []).map((c) => normalizeCompartmentCode(c)))];
      const said = a.layout.split(/\s*[+,]\s*/).filter(Boolean).map((slot) => [...new Set(slot.split(/\s*\/\s*|\s+or\s+/i).filter(Boolean).map((code) => {
        const module = compartmentIn(code, made);
        if (!module) throw new Refusal(`${code} is not a compartment. Write them as 1A(LHF), 2NA or CNR, with + between.`);
        return module;
      }))]);
      const modules = a.either_way_round ? eitherWayRound(said) : said;
      if (!modules.length) throw new Refusal('Say which compartments it is made of.');
      if (modules.length === 1 && modules[0]!.length > 1) throw new Refusal(`A combo of one compartment is one compartment only${a.either_way_round ? ', so it cannot be for either way round' : ''}: with a choice of two, the whole price would go to either piece.`);
      const choices = comboAccessoryChoices(sofa.model?.allowed_options, all.models.map((m) => ({ id: m.id, active: m.active !== false, allowed_options: m.allowed_options })), all.pieces);
      if (a.includes?.length && !choices.length) throw new Refusal(`No Sofa Accessories are ticked for ${sofa.name}. Tick them in its options first.`);
      const pieces = (a.includes ?? []).map((w) => ({ ...pick(choices, w.name, (c) => [c.name, c.code], `Sofa Accessory of ${sofa.name}`), qty: w.quantity }));
      const again = pieces.find((p, i) => pieces.findIndex((x) => x.modelId === p.modelId) !== i);
      if (again) throw new Refusal(`${again.name} is listed twice. Give how many there are in all, once.`);
      const accessories: Pieces = pieces.map((p) => ({ modelId: p.modelId, qty: p.qty }));
      const twin = findDuplicateCombo(sofa.base, modules, all.combos, accessories);
      if (twin) throw new Refusal(`${sofa.name} already has a combo that sells this: ${comboName(twin)}. Change its prices with edit_combo.`);
      const coming = (await comboVersions(k, { baseModel: sofa.base, modules, accessories })).find((v) => !v.deletedAt);
      if (coming) throw new Refusal(`${sofa.name} already has this combo. It starts to sell on ${coming.effectiveFrom} and shows in Combo Pricing from that day.`);
      const grid = gridOf();
      setPrices(sofa, grid, a.prices, modules);
      if (!sellsAnywhere(grid)) throw new Refusal('Give a selling price for at least one seat size.');
      const from = a.starts_on ?? today();
      const not = [...new Set(modules.flat())].filter((c) => !made.includes(c));
      const unpriced = pieces.filter((p) => !isPriced(p)).map((p) => p.name);
      const oneSided = !a.either_way_round && modules.length > 1 && comboSlotsKey(mirrorModules(modules)) !== comboSlotsKey(modules);
      return {
        title: `Create a combo of ${sofa.name}`,
        lines: changed([
          { what: 'Made of', from: '', to: buildComboLabel(modules) }, { what: 'Includes', from: '', to: sayPieces(all, accessories) }, ...priceLines(null, grid, modules), { what: 'Name', from: '', to: a.name ?? '' },
          { what: 'Notes', from: '', to: a.notes ?? '' }, { what: 'Sells from', from: '', to: from },
        ]),
        note: notes(
          oneSided && 'It is for this way round only: the mirrored sofa pays its usual prices.', not.length > 0 && `${sofa.name} is not made with ${not.join(', ')} yet, so the combo sells nothing until that is switched on.`,
          unpriced.length > 0 && `${unpriced.join(', ')} ${unpriced.length > 1 ? 'have' : 'has'} no selling price yet, and the combo waits for one.`, from > today() && LATER,
        ),
        calls: [{
          to: 'houzs', method: 'POST', path: COMBOS,
          body: { baseModel: sofa.base, modules, ...(accessories.length ? { accessories } : {}), tier: ORDINARY_SOFA_TIER, customerId: null, ...priceBody(ORDINARY_SOFA_TIER, grid), label: a.name || ownLabel(all, modules, accessories), effectiveFrom: from, notes: a.notes || null },
        }],
      };
    },
  }),
  change({
    name: 'edit_combo', title: 'Change a combo\'s prices', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Changes a combo\'s prices, name, notes or the day it starts. What is not named stays as it is.',
    hint: 'In fabrics it has no price for, a combo is not sold as a set: see combo_prices.',
    args: {
      product: name('The sofa, by its name'), combo: name('The combo, by its name'), prices: z.array(priceArg).max(60).optional(), take_off: z.array(blankArg).max(60).optional().describe('Prices to leave blank'),
      new_name: words(200, 'Send "" for its compartments').optional(), notes: words(2000).optional(), starts_on: day('The first day these prices sell').optional(),
    },
    plan: async (k, a) => {
      const all = await combosOf(k);
      const sofa = pickSofa(all, a.product);
      const { c, called } = comboOf(all, sofa, a.combo);
      canBeSaved(c, called);
      const was = gridOf(c);
      const now = gridOf(c);
      for (const b of a.take_off ?? []) {
        const at = now[levelCalled(b.price_level)];
        const sizes = b.seat_size ? sizesMeant(sofa, b.seat_size, was, c.modules) : [...new Set([...Object.keys(at.selling), ...Object.keys(at.pwp)])];
        for (const h of sizes) { if (b.what !== 'the PWP price') at.selling[h] = null; if (b.what !== 'the price') at.pwp[h] = null; }
      }
      setPrices(sofa, now, a.prices ?? [], c.modules);
      if (!sellsAnywhere(now)) throw new Refusal('That would leave the combo without a price. To stop selling it, use delete_combo.');
      const label = (a.new_name ?? c.label) || ownLabel(all, c.modules, c.accessories ?? []);
      const from = a.starts_on ?? c.effectiveFrom;
      if (from < c.effectiveFrom) throw new Refusal(`Its prices now started on ${c.effectiveFrom}, and the latest day counts: ones that start before it would never sell. Leave starts_on out to change them at once.`);
      const lines = mustChange([
        ...priceLines(was, now, c.modules), { what: 'Name', from: comboName(c), to: comboName({ label, modules: c.modules }) }, { what: 'Notes', from: c.notes ?? '', to: a.notes ?? c.notes ?? '' }, { what: 'Sells from', from: c.effectiveFrom, to: from },
      ]);
      const [next, rules] = await Promise.all([comingAfter(k, c, from), rulesNaming(k, c)]);
      return {
        title: `Change the combo ${called} of ${sofa.name}`, lines,
        note: notes(from > today() && 'Until then it sells as it does now, and Combo Pricing does not show the change.', next, nameItAgain(rules)),
        calls: [{ to: 'houzs', method: 'PUT', path: `${COMBOS}/${c.id}`, body: { pricesByHeight: c.pricesByHeight ?? {}, ...priceBody(ownTier(c), now), label, effectiveFrom: from, notes: (a.notes ?? c.notes) || null } }],
      };
    },
  }),
  change({
    name: 'delete_combo', title: 'Delete a combo or one of its prices', area: 'Prices', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Stops selling a combo, or takes away only its price for one kind of fabric, or takes back the prices set to start on a later day.',
    args: {
      product: name('The sofa, by its name'), combo: name('The combo, by its name'), only_price_level: levelArg.describe(`Take away only this price: ${WHICH}. The whole combo if left out`),
      only_prices_from: day('Take back only the prices set to start on this later day. The combo goes on selling as it does now').optional(),
    },
    plan: async (k, a) => {
      const all = await combosOf(k);
      const sofa = pickSofa(all, a.product);
      const { c, called } = comboOf(all, sofa, a.combo);
      const tiers = pricedTiers(c);
      const tier = a.only_price_level && levelCalled(a.only_price_level);
      const says = (t: SofaPriceTier, of = c): string => [sayPrices(pricesAt(of, t).selling, of.modules), sayPrices(pricesAt(of, t).pwp) && `with a PWP voucher ${sayPrices(pricesAt(of, t).pwp, of.modules)}`].filter(Boolean).join('; ');
      if (a.only_prices_from) {
        if (tier) throw new Refusal('Prices that wait for a later day are taken back whole. Leave only_price_level out.');
        const coming = (await comboVersions(k, c)).filter((v) => !v.deletedAt && v.effectiveFrom > today());
        const back = coming.filter((v) => v.effectiveFrom === a.only_prices_from);
        // Saved more than once for that day, the last one counts.
        const [counts] = back;
        if (!counts) throw new Refusal(coming.length ? `${called} has prices set to start on ${[...new Set(coming.map((v) => v.effectiveFrom))].join(', ')}.` : `${called} has no prices set to start on a later day.`);
        return {
          title: `Take back the prices of the combo ${called} of ${sofa.name} for ${a.only_prices_from}`, lines: pricedTiers(counts).map((t) => ({ what: `${SOFA_TIER_NAME[t]}, from ${a.only_prices_from}`, from: says(t, counts), to: '' })),
          note: 'It goes on selling as it does now.', calls: [...back].reverse().map((v) => ({ to: 'houzs', method: 'DELETE', path: `${COMBOS}/${v.id}` })),
        };
      }
      if (tier && !tiers.includes(tier)) throw new Refusal(`${called} has no price of its own at ${SOFA_TIER_NAME[tier]}. It has ${tiers.map((t) => SOFA_TIER_NAME[t]).join(', ')}.`);
      const rules = nameItAgain(await rulesNaming(k, c));
      if (tier && tiers.length > 1) {
        canBeSaved(c, called);
        const left = withoutTier(c, tier);
        if (!tiers.some((t) => t !== tier && hasPrice(pricesAt(left, t).selling))) throw new Refusal(`${SOFA_TIER_NAME[tier]} is the only price it sells at, so the combo goes with it. Leave only_price_level out to delete the combo.`);
        return {
          title: `Delete a price of the combo ${called} of ${sofa.name}`, lines: [{ what: SOFA_TIER_NAME[tier], from: says(tier), to: '' }],
          note: notes(`Its ${tiers.filter((t) => t !== tier).map((t) => SOFA_TIER_NAME[t]).join(' and ')} ${tiers.length > 2 ? 'stay' : 'stays'}.`, `${SOFA_TIER_NAME[tier]} fabrics then pay for each piece by itself${tier === ORDINARY_SOFA_TIER ? ', and so does a sofa with no fabric chosen yet' : ''}. A piece with no price there is then not sold.`, await comingAfter(k, c, c.effectiveFrom), rules),
          calls: [{ to: 'houzs', method: 'PUT', path: `${COMBOS}/${c.id}`, body: { pricesByHeight: c.pricesByHeight ?? {}, sellingPricesByHeight: left.sellingPricesByHeight, pwpPricesByHeight: left.pwpPricesByHeight ?? {}, tierPrices: comboTierPricesToSave(left.tierPrices, c.tier), label: c.label, effectiveFrom: c.effectiveFrom, notes: c.notes || null } }],
        };
      }
      return {
        title: `Delete the combo ${called} of ${sofa.name}`, lines: tiers.map((t) => ({ what: SOFA_TIER_NAME[t], from: says(t), to: '' })), note: notes('Its compartments then sell at their own prices.', rules),
        run: async (d) => {
          const others = (await comboVersions(k, c)).filter((v) => !v.deletedAt && v.id !== c.id);
          // The version on sale goes last, so that a delete cut short leaves the combo as it is.
          for (const { id } of [...others, c]) await d.send({ to: 'houzs', method: 'DELETE', path: `${COMBOS}/${id}` });
        },
      };
    },
  }),
];
/** Prices set for a later day replace the ones saved now, that day. */
async function comingAfter(k: Kit, c: ComboWire, from: string): Promise<string | undefined> {
  const next = (await comboVersions(k, c)).filter((v) => !v.deletedAt && v.effectiveFrom > from).at(-1);
  return next && `The prices already set to start on ${next.effectiveFrom} take over that day.`;
}

/* ── Special Add-ons ──────────────────────────────────────────────────────── */

const FOR = { Sofa: 'SOFA', Mattress: 'MATTRESS', Bedframe: 'BEDFRAME' } as const;
const plus = (v: number): string => `${v < 0 ? '−' : '+'}${rm(Math.abs(v))}`;
type Special = Pick<SpecialAddonRow, 'sellingPriceSen' | 'optionGroups' | 'compartmentPrices'>;
const sayFor = (categories: string[]): string => Object.entries(FOR).filter(([, c]) => categories.includes(c)).map(([n]) => n).join(', ');
const sayCompartments = (rows: Special['compartmentPrices']): string => rows.map((r) => `${r.compartment} ${plus(r.sellingPriceSen)}`).join(', ');
const sayQuestions = (groups: Special['optionGroups']): string => groups.map((g) => `${g.label}${g.required ? '' : ' (may be left blank)'}: ${g.choices.map((c) => `${c.label}${c.extraSen ? ` ${plus(c.extraSen)}` : ''}`).join(', ')}`).join('; ');
const specialLines = (was: Special | null, now: Special): Line[] => [
  { what: 'Price', from: was ? plus(was.sellingPriceSen) : '', to: plus(now.sellingPriceSen) }, { what: 'Price with a compartment', from: was ? sayCompartments(was.compartmentPrices) : '', to: sayCompartments(now.compartmentPrices) },
  { what: 'Questions', from: was ? sayQuestions(was.optionGroups) : '', to: sayQuestions(now.optionGroups) },
];
interface PriceChange { id: string; kind: string; ref: string; startsOn: string; waiting: boolean; was: Partial<Special>; now: Partial<Special> }
interface Dated { from: string; specialAddons: Array<Special & { code: string }> }
const dated = (k: Kit): Promise<{ prices?: Dated[]; changes?: PriceChange[] }> => k.houzs('/upgrade-prices');
const signed = (about: string) => z.number().min(-100_000).max(100_000).describe(about);

/* ── order add-ons ────────────────────────────────────────────────────────── */

type Service = OrderAddon & { serviceSku?: string | null };
const CHARGED = { 'for each piece': 'qty', once: 'flat', 'for each item and floor': 'floors_items' } as const;
const chargedAs = (a: Pick<OrderAddon, 'kind'>): string => Object.entries(CHARGED).find(([, v]) => v === a.kind)![0];
const GENERAL_CODE = 'SVC-ADDON';
const codeArg = z.string().trim().toUpperCase().regex(/^(SVC-[A-Z0-9-]+)?$/, 'looks like SVC-DISPOSE-WARDROBE').optional().describe(`Books it on its own line in reports, e.g. SVC-DISPOSE-WARDROBE. ${GENERAL_CODE} if left out or ""`);

/* ── delivery fees ────────────────────────────────────────────────────────── */

interface FeeRule { id: string; target: unknown; standaloneFee: number; crossCatFollowupFee: number; label: string | null }
const feeRules = async (k: Kit): Promise<Array<FeeRule & { targets: RuleTarget[]; said: string }>> => Promise.all((await k.houzs<FeeRule[]>('/delivery-fees/special')).map(async (r) => { const targets = parseRuleTargets(r.target); return { ...r, targets, said: await sayTargets(k, targets) }; }));
const pickRule = async (k: Kit, asked: string) => pick(await feeRules(k), asked, (r) => [r.label, r.said], 'delivery fee rule');
const wholeRm = (about: string) => z.number().int().min(0).max(100_000).optional().describe(`${about}, in whole RM`);
const days = (about: string) => z.number().int().min(0).max(365).optional().describe(about);

const ON_TOP: Tool[] = [
  read({
    name: 'add_ons_and_fees', title: 'See add-ons and delivery fees', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Special Add-ons on a product and order add-ons on a whole order, with their prices and whether they are on; the delivery fees, and the products that have fees of their own.',
    args: { only: z.enum(['Special Add-ons', 'Order add-ons', 'Delivery fees']).optional() },
    run: async (k, a) => {
      const wants = (what: string) => !a.only || a.only === what;
      const special = async () => {
        const [rows, changes] = await Promise.all([specialAddons(k), dated(k).then((d) => (d.changes ?? []).filter((c) => c.kind === 'special').reverse(), () => null)]);
        return {
          special_add_ons: rows.map((r) => filled({ name: r.label, printed_on_the_order: r.soDescription === r.label ? '' : r.soDescription, for: sayFor(r.categories), price: plus(r.sellingPriceSen), price_with_a_compartment: sayCompartments(r.compartmentPrices), questions: sayQuestions(r.optionGroups), off: r.active ? '' : 'Off' })),
          ...(changes && !changes.length ? {} : { price_changes: changes ? changes.map((c) => filled({ add_on: rows.find((r) => r.code === c.ref)?.label ?? c.ref, starts_on: c.startsOn, not_started_yet: c.waiting ? 'Yes' : '', ...Object.fromEntries(saidChange(c).map((l) => [l.what.toLowerCase().replace(/ /g, '_'), `${l.from || 'none'} → ${l.to || 'none'}`])) })) : 'They could not be read just now.' }),
        };
      };
      const order = async () => ({ order_add_ons: (await orderAddons(k) as Service[]).sort((x, y) => x.sortOrder - y.sortOrder).map((r) => filled({ name: r.label, about: r.description, price: myr(rateOf(r)), charged: chargedAs(r), unit: r.unit, service_code: r.serviceSku ?? GENERAL_CODE, off: r.enabled ? '' : 'Off' })) });
      const delivery = async () => {
        const [f, rules] = await Promise.all([deliveryFees(k), feeRules(k)]);
        return {
          delivery: { fee: myr(f.baseFee), sofa_together_with_a_mattress_or_bedframe: `+${myr(f.crossCategoryFee)}`, days_needed_for_a_sofa: f.sofaLeadDays, days_needed_for_a_mattress_or_bedframe: f.mattressBedframeLeadDays },
          products_with_a_delivery_fee_of_their_own: rules.map((r) => filled({ name: r.label, products: r.said, fee: myr(r.standaloneFee), fee_when_it_goes_with_an_earlier_order: myr(r.crossCatFollowupFee) })),
        };
      };
      return { ...(wants('Special Add-ons') ? await special() : {}), ...(wants('Order add-ons') ? await order() : {}), ...(wants('Delivery fees') ? await delivery() : {}) };
    },
  }),
  change({
    name: 'set_special_add_on', title: 'Create or change a Special Add-on', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Makes a new Special Add-on, or changes one: its name, price, questions, which products it can be for, on or off. Its price can also change on a later day.',
    hint: 'questions and compartment_prices are the whole new list; send [] for none. Which Models offer it is set in each Model\'s options. A price still to start is cancelled with cancel_price_change.',
    args: {
      add_on: name('The one to change, by its name. Leave out to make a new one').optional(), name: name('What people see', 120).optional(), printed_as: words(300, 'What the order says under the product').optional(),
      for: z.array(z.enum(['Sofa', 'Mattress', 'Bedframe'])).min(1).max(3).optional(), price_rm: signed('Added to the product, in RM. Below 0 takes off').optional(),
      compartment_prices: z.array(z.object({ compartment: name('A sofa compartment, e.g. CNR', 40), price_rm: signed('The price instead, when the sofa has it') }).strict()).max(40).optional().describe('Sofa: another price when the sofa has a compartment. With several, the highest counts'),
      questions: z.array(z.object({
        question: name('e.g. Thickness', 120), must_be_answered: z.boolean().optional().describe('true if left out'), choices: z.array(z.object({ name: name('The choice', 120), extra_rm: signed('Added to the price').optional() }).strict()).min(1).max(30),
      }).strict()).max(10).optional(),
      on: z.boolean().optional(), prices_start_on: day('For the price, questions and compartment prices only. At once if left out').optional(),
    },
    plan: async (k, a) => {
      const all = await specialAddons(k);
      const row = a.add_on ? pick(all, a.add_on, (x) => [x.label, x.code], 'Special Add-on') : null;
      if (!row && !a.name) throw new Refusal('Give the new Special Add-on a name, or say which one to change in add_on.');
      if (!row && !a.for) throw new Refusal('Say what it is for: Sofa, Mattress, Bedframe.');
      if (!row && a.prices_start_on) throw new Refusal('A new add-on sells at once. To hold it back, make it with on set to false.');
      const twin = all.find((x) => x !== row && a.name && (same(x.label, a.name) || (!row && same(x.code, a.name))));
      if (twin) throw new Refusal(`There is already a Special Add-on called ${twin.label}.`);
      const later = a.prices_start_on && a.prices_start_on > today() ? a.prices_start_on : null;
      if (a.prices_start_on && a.prices_start_on < today()) throw new Refusal('That day has passed. Prices can start today or later.');
      // What is planned already by that day is what this changes, as the POS's form shows it.
      const then = later && row ? ((await dated(k)).prices ?? []).filter((d) => d.from <= later).at(-1)?.specialAddons.find((x) => x.code === row.code) : undefined;
      const was: Special = then ?? row ?? { sellingPriceSen: 0, optionGroups: [], compartmentPrices: [] };
      const categories = a.for ? a.for.map((f) => FOR[f]) : row?.categories ?? [];
      const compartmentPrices = !categories.includes('SOFA') ? [] : a.compartment_prices ? await compartmentsOf(k, a.compartment_prices) : was.compartmentPrices;
      if (a.compartment_prices?.length && !categories.includes('SOFA')) throw new Refusal('Only an add-on for sofas can have a price by compartment.');
      const now: Special = {
        sellingPriceSen: a.price_rm === undefined ? was.sellingPriceSen : sen(a.price_rm), compartmentPrices,
        optionGroups: a.questions ? a.questions.map((q) => ({ label: q.question, required: q.must_be_answered ?? true, choices: q.choices.map((c) => ({ label: c.name, extraSen: sen(c.extra_rm ?? 0) })) })) : was.optionGroups,
      };
      const next = { label: a.name ?? row?.label ?? '', soDescription: a.printed_as ?? row?.soDescription ?? '', categories, active: a.on ?? row?.active ?? true };
      const words_ = [
        { what: 'Name', from: row?.label ?? '', to: next.label }, { what: 'Printed on the order', from: row?.soDescription ?? '', to: next.soDescription }, { what: 'For', from: row ? sayFor(row.categories) : '', to: sayFor(categories) },
        { what: 'Switched', from: row ? onOff(row.active) : '', to: onOff(next.active) },
      ];
      if (!row) {
        return {
          title: `Create the Special Add-on ${next.label}`, lines: changed([...words_, ...specialLines(null, now)]), note: 'No product offers it until it is ticked in that Model\'s options.',
          calls: [{ to: 'houzs', method: 'POST', path: '/special-addons', body: { code: next.label, ...next, ...now, costPriceSen: 0, sortOrder: 0 } }],
        };
      }
      const priced = changed(specialLines(was, now));
      const said = changed(words_);
      if (!priced.length && !said.length) throw new Refusal(NOTHING);
      const about = sent({ label: next.label === row.label ? undefined : next.label, soDescription: next.soDescription === row.soDescription ? undefined : next.soDescription, categories: a.for ? categories : undefined, active: next.active === row.active ? undefined : next.active });
      const changes = later ? { ...now } : sent({
        sellingPriceSen: now.sellingPriceSen === was.sellingPriceSen ? undefined : now.sellingPriceSen, optionGroups: a.questions ? now.optionGroups : undefined, compartmentPrices: a.compartment_prices || a.for ? now.compartmentPrices : undefined,
      });
      const patch = { to: 'houzs' as const, method: 'PATCH' as const, path: `/special-addons/${row.id}` };
      return {
        title: `Change the Special Add-on ${row.label}`, lines: [...said, ...priced.map((l) => (later ? { ...l, what: `${l.what} from ${later}` } : l))],
        note: later && priced.length ? `Orders before ${later} keep the price of their day.` : undefined,
        run: async (d) => {
          if (later && priced.length) { await d.send({ to: 'houzs', method: 'POST', path: '/upgrade-prices', body: { kind: 'special', ref: row.code, startsOn: later, changes } }); d.did(`The price of ${row.label} changes on ${later}.`); }
          const body = later ? about : { ...about, ...changes };
          if (Object.keys(body).length) await d.send({ ...patch, body });
        },
      };
    },
  }),
  change({
    name: 'set_order_add_on', title: 'Create or change an order add-on', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Makes a new fee for a whole order, such as disposing of an old wardrobe, or changes the name, price, way of charging or service code of one, or switches it on or off.',
    hint: 'One that is no longer used is switched off.',
    args: {
      add_on: name('The one to change, by its name. Leave out to make a new one').optional(), name: name('What people see. Needed for a new one', 120).optional(), about: words(300, 'New: a short line under the name').optional(),
      charged: z.enum(['for each piece', 'once', 'for each item and floor']).optional().describe('A new one is "for each piece" if left out. "for each item and floor" is for carrying up the stairs, with the first two floors free'), unit: words(40, 'New: what is counted, e.g. wardrobe').optional(),
      icon: z.enum(['recycle', 'arrow-up-from-line', 'wrench', 'package', 'sparkles']).optional().describe('New: the picture beside it'), price_rm: z.number().int().min(1).max(100_000).optional().describe('In whole RM'), service_code: codeArg, on: z.boolean().optional(),
    },
    plan: async (k, a) => {
      const all = await orderAddons(k) as Service[];
      const listed = (code: string | null): string | undefined => (code ? `${code} goes into the product list as a service, if it is not there yet.` : undefined);
      const mint = (code: string, label: string) => ({ to: 'houzs' as const, method: 'POST' as const, path: '/mfg-products', body: { code, name: label, category: 'SERVICE' } });
      const saved = (code: string | null, label: string, call: NonNullable<Plan['calls']>[number]): Plan['run'] => async (d) => {
        // The code is a service in the product list first. One that is there already is used as it is.
        if (code) await d.send(mint(code, label)).catch((e) => { if (!(e instanceof Refusal && e.code === 'duplicate_code')) throw e; });
        await d.send(call);
      };
      if (a.add_on) {
        const r = pick(all, a.add_on, (x) => [x.label, x.id], 'order add-on');
        if (a.about || a.unit || a.icon) throw new Refusal(`The line under its name, what is counted and its picture cannot be changed. Switch ${r.label} off and make a new one.`);
        const label = a.name ?? r.label;
        const twin = all.find((x) => x.id !== r.id && same(x.label, label));
        if (twin) throw new Refusal(`There is already an order add-on called ${twin.label}.`);
        const code = a.service_code === undefined ? r.serviceSku ?? null : a.service_code || null;
        const [kind, rate] = [a.charged ? CHARGED[a.charged] : r.kind, a.price_rm ?? rateOf(r)];
        // At RM 0 nothing would go on the order, without a word.
        if (kind !== r.kind && !rate) throw new Refusal('Say its price, in whole RM.');
        const charge = kind === r.kind && rate === rateOf(r) ? {} : orderAddonCharge(kind, rate);
        const lines = mustChange([
          { what: 'Name', from: r.label, to: label }, { what: 'Price', from: myr(rateOf(r)), to: myr(rate) }, { what: 'Charged', from: chargedAs(r), to: chargedAs({ kind }) }, { what: 'What is counted', from: r.unit ?? '', to: 'unit' in charge ? '' : r.unit ?? '' },
          { what: 'Service code', from: r.serviceSku ?? GENERAL_CODE, to: code ?? GENERAL_CODE }, { what: 'Switched', from: onOff(r.enabled), to: onOff(a.on ?? r.enabled) },
        ]);
        const moved = code !== (r.serviceSku ?? null);
        return {
          title: `Change the order add-on ${r.label}`, lines, note: listed(moved ? code : null),
          run: saved(moved ? code : null, label, { to: 'houzs', method: 'PATCH', path: `/addons/${encodeURIComponent(r.id)}`, body: { ...(label === r.label ? {} : { label }), ...charge, ...(moved ? { serviceSku: code } : {}), ...(a.on === undefined || a.on === r.enabled ? {} : { enabled: a.on, showAtHandover: a.on }) } }),
        };
      }
      if (!a.name) throw new Refusal('Give the new add-on a name, or say which one to change in add_on.');
      if (!a.price_rm) throw new Refusal('Say its price, in whole RM.');
      const id = a.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
      const twin = all.find((x) => x.id === id || same(x.label, a.name!));
      if (twin) throw new Refusal(`There is already an order add-on called ${twin.label}${twin.enabled ? '' : '. It is switched off'}.`);
      if (!id) throw new Refusal('Its name needs letters or digits.');
      const kind = CHARGED[a.charged ?? 'for each piece'];
      const code = a.service_code || null;
      return {
        title: `Create the order add-on ${a.name}`, note: listed(code),
        lines: changed([{ what: 'Name', from: '', to: a.name }, { what: 'About', from: '', to: a.about ?? '' }, { what: 'Price', from: '', to: `${myr(a.price_rm)} ${a.charged ?? 'for each piece'}${a.unit && kind !== 'flat' ? ` (${a.unit})` : ''}` }, { what: 'Service code', from: '', to: code ?? GENERAL_CODE }, { what: 'Switched', from: '', to: onOff(a.on ?? true) }]),
        run: saved(code, a.name, {
          to: 'houzs', method: 'POST', path: '/addons',
          body: {
            id, label: a.name, description: a.about || null, icon: a.icon ?? 'package', category: null, unit: a.unit || null, ...orderAddonCharge(kind, a.price_rm),
            stock: null, enabled: a.on ?? true, showAtHandover: a.on ?? true, serviceSku: code, sortOrder: all.reduce((n, x) => Math.max(n, x.sortOrder), 0) + 1,
          },
        }),
      };
    },
  }),
  change({
    name: 'set_delivery_fees', title: 'Change the delivery fees', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Changes the delivery fee of every order, the extra for a second kind of product, and how many days ahead a delivery can be promised.',
    hint: 'For products with a fee of their own use set_delivery_rule. Orders already placed keep their fee.',
    args: {
      fee_rm: wholeRm('Charged on every order'), second_category_rm: wholeRm('When a sofa goes with a mattress or a bedframe, or with an earlier order of the other kind'),
      days_for_a_sofa: days('The fewest days before a sofa can be delivered'), days_for_a_mattress_or_bedframe: days('The fewest days before a mattress or bedframe can be delivered'),
    },
    plan: async (k, a) => {
      const f = await deliveryFees(k);
      return {
        title: 'Change the delivery fees',
        lines: mustChange([
          { what: 'Delivery fee', from: myr(f.baseFee), to: myr(a.fee_rm ?? f.baseFee) }, { what: 'For a second kind of product', from: myr(f.crossCategoryFee), to: myr(a.second_category_rm ?? f.crossCategoryFee) },
          { what: 'Days needed for a sofa', from: String(f.sofaLeadDays), to: String(a.days_for_a_sofa ?? f.sofaLeadDays) }, { what: 'Days needed for a mattress or bedframe', from: String(f.mattressBedframeLeadDays), to: String(a.days_for_a_mattress_or_bedframe ?? f.mattressBedframeLeadDays) },
        ]),
        calls: [{ to: 'houzs', method: 'PATCH', path: '/delivery-fees', body: sent({ baseFee: a.fee_rm, crossCategoryFee: a.second_category_rm, sofaLeadDays: a.days_for_a_sofa, mattressBedframeLeadDays: a.days_for_a_mattress_or_bedframe }) }],
      };
    },
  }),
  change({
    name: 'set_delivery_rule', title: 'Give products a delivery fee of their own', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Makes a rule that charges some products, sizes, combos or compartments a delivery fee of their own, or changes one.',
    hint: 'products is the whole new list.',
    args: {
      rule: name('The rule to change, by its name or its products. Leave out to make a new one').optional(), products: z.array(targetArg).min(1).max(60).optional(), fee_rm: wholeRm('The delivery fee of an order with one of them'),
      with_an_earlier_order_rm: wholeRm('The fee when the order goes with an earlier one for another kind of product'), name: words(120, 'What to call the rule').optional(),
    },
    plan: async (k, a) => {
      const r = a.rule ? await pickRule(k, a.rule) : null;
      if (!r && (!a.products || a.fee_rm === undefined || a.with_an_earlier_order_rm === undefined)) throw new Refusal('A new rule needs its products, fee_rm and with_an_earlier_order_rm. The fee can be 0.');
      const target = a.products ? await readTargets(k, a.products) : r!.targets;
      const next = { standaloneFee: a.fee_rm ?? r!.standaloneFee, crossCatFollowupFee: a.with_an_earlier_order_rm ?? r!.crossCatFollowupFee, label: a.name ?? r?.label ?? '' };
      return {
        title: r ? `Change the delivery fee rule ${r.label ?? r.said}` : 'Make a delivery fee rule',
        lines: mustChange([
          { what: 'Products', from: r?.said ?? '', to: a.products ? await sayTargets(k, target) : r!.said }, { what: 'Delivery fee', from: r ? myr(r.standaloneFee) : '', to: myr(next.standaloneFee) },
          { what: 'Fee with an earlier order', from: r ? myr(r.crossCatFollowupFee) : '', to: myr(next.crossCatFollowupFee) }, { what: 'Name', from: r?.label ?? '', to: next.label },
        ]),
        note: next.standaloneFee && next.crossCatFollowupFee ? undefined : 'A fee of RM 0 means the usual one is charged. It does not make the delivery free.',
        calls: [{ to: 'houzs', method: 'PUT', path: '/delivery-fees/special', body: { ...(r ? { id: r.id } : {}), target, standaloneFee: next.standaloneFee, crossCatFollowupFee: next.crossCatFollowupFee, ...(next.label ? { label: next.label } : {}) } }],
      };
    },
  }),
  change({
    name: 'delete_add_on', title: 'Delete an add-on or a fee rule', area: 'Prices', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Deletes a Special Add-on, an order add-on or a delivery fee rule for good.',
    hint: 'To stop using an add-on for now, switch it off instead. Orders keep what they were placed with.',
    args: { what: z.enum(['Special Add-on', 'order add-on', 'delivery fee rule']), name: name('Its name') },
    plan: async (k, a) => {
      if (a.what === 'Special Add-on') {
        const r = pick(await specialAddons(k), a.name, (x) => [x.label, x.code], 'Special Add-on');
        return { title: `Delete the Special Add-on ${r.label}`, lines: [{ what: `For ${sayFor(r.categories)}`, from: `${r.label} ${plus(r.sellingPriceSen)}`, to: '' }], note: 'Orders already placed with it keep it.', calls: [{ to: 'houzs', method: 'DELETE', path: `/special-addons/${r.id}` }] };
      }
      if (a.what === 'order add-on') {
        const r = pick(await orderAddons(k), a.name, (x) => [x.label, x.id], 'order add-on');
        return { title: `Delete the order add-on ${r.label}`, lines: [{ what: 'Order add-on', from: `${r.label}, ${myr(rateOf(r))} ${chargedAs(r)}`, to: '' }], note: 'One that an order has cannot be deleted: switch it off instead.', calls: [{ to: 'houzs', method: 'DELETE', path: `/addons/${encodeURIComponent(r.id)}` }] };
      }
      const r = await pickRule(k, a.name);
      return {
        title: `Delete the delivery fee rule ${r.label ?? r.said}`, lines: [{ what: r.said, from: `${myr(r.standaloneFee)}, or ${myr(r.crossCatFollowupFee)} with an earlier order`, to: '' }], note: 'These products then pay the usual delivery fee.',
        calls: [{ to: 'houzs', method: 'DELETE', path: `/delivery-fees/special/${encodeURIComponent(r.id)}` }],
      };
    },
  }),
];

/** What a dated price change does, in words. */
const saidChange = (c: PriceChange): Line[] => {
  const full = (x: Partial<Special>): Special => ({ sellingPriceSen: x.sellingPriceSen ?? 0, optionGroups: x.optionGroups ?? [], compartmentPrices: x.compartmentPrices ?? [] });
  return changed(specialLines(full(c.was), full({ ...c.was, ...c.now })));
};
/** Compartments as Maintenance lists them, each with one price. */
async function compartmentsOf(k: Kit, asked: Array<{ compartment: string; price_rm: number }>): Promise<Special['compartmentPrices']> {
  const pool = [...new Set(maintActiveValues((await maintenance(k)).sofaCompartments as Parameters<typeof maintActiveValues>[0]).map((c) => normalizeCompartmentCode(c)))];
  const rows = asked.map((x) => {
    const code = compartmentIn(x.compartment, pool) ?? pool.find((c) => same(c, x.compartment));
    if (!code || (pool.length && !pool.includes(code))) throw new Refusal(`${x.compartment} is not a sofa compartment. There are: ${pool.join(', ')}.`);
    return { compartment: code, sellingPriceSen: sen(x.price_rm) };
  });
  const twice = rows.find((r, i) => rows.findIndex((x) => x.compartment === r.compartment) !== i);
  if (twice) throw new Refusal(`${twice.compartment} is listed twice. Keep one price for each compartment.`);
  return rows;
}

export const COMBO_TOOLS: Tool[] = [...SETS, ...ON_TOP];
