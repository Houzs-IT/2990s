// ----------------------------------------------------------------------------
// Prices, for the AI Connector: the POS's Products › SKU Master, Fabrics and Fabric Add-on.
//
// These are 2990's SELLING prices. Houzs keeps its cost on the same SKU and the same fabric;
// nothing here touches it, but for "bedframe cost", a column of the Fabrics screen too. A sofa's
// prices are one list on each SKU, a slot for each seat size at each Price 1-6, and the whole
// list is what is saved: @2990s/shared/pos/seat-height-selling says why. A bedframe has a price
// at each Price 1-6 too, saved one level at a time.
//
// A Price 1-6 left blank is not sold (owner 2026-12-27), so a look-up always says what a blank
// one means: not sold, sold only in a set, or sold at its other hand's price.
// ----------------------------------------------------------------------------

import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, bedframePriceAt, maintActiveValues, maintValues, moduleCodeFromSku, normalizeCompartmentCode, type FabricTier, type MaintPoolEntry, type PosTierPrices, type SofaPriceTier } from '@2990s/shared';
import { MFG_SIZE_CODE_TO_LIB, type FabricLibraryRow } from '@2990s/shared/pos/catalogue';
import { groupFabricPricingSeries, type FabricPricingSeries } from '@2990s/shared/pos/fabric-series-groups';
import { readMoney } from '@2990s/shared/pos/houzs-money-keys';
import { productCategoryLabel } from '@2990s/shared/pos/product-categories';
import { sellingForHeightTier, upsertHeightTierSelling, type SeatHeightPrice } from '@2990s/shared/pos/seat-height-selling';
import { FABRIC_ADDON_LEVEL, FABRIC_USES, SOFA_TIER_NAME, SOFA_TIER_SHORT, fabricLevel, hasLevels, type FabricLevels } from '@2990s/shared/pos/sofa-price-tiers';
import { whenBlank, type ComboPriceRow } from '@2990s/shared/pos/sofa-tier-charges';
import { upgradePricesOn, type DatedUpgradePrices } from '@2990s/shared/pos/upgrade-price-days';
import { z } from 'zod';
import { SIZE_NAME, comboRows, fabrics as fabricLists, maintenance, specialAddons } from './catalogue';
import { atSeat, seatName } from './configure';
import { MAINTAIN, Refusal, change, changed, day, filled, mustChange, myr, name, opensMaintain, pick, read, ringgit, rm, rmOr, same, sen, sent, today, words, type Call, type Doing, type Kit, type Line, type Tool } from './kit';

/* ── the SKUs ─────────────────────────────────────────────────────────────── */

interface Sku {
  id: string; code: string; name: string; category: string; base_model: string | null; model_id: string | null; size_code: string | null; size_label: string | null;
  sell_price_sen: number | null; pwp_price_sen: number | null; pos_tier_prices?: PosTierPrices | null; pos_active: boolean; branding: string | null; seat_height_prices: SeatHeightPrice[] | null;
}
interface Model { id: string; model_code: string; name: string; category: string; allowed_options: { sizes?: string[] } | null }
const skusOf = async (k: Kit): Promise<Sku[]> => (await k.houzs<{ products?: Sku[] }>('/mfg-products')).products ?? [];
const modelsOf = async (k: Kit): Promise<Model[]> => (await k.houzs<{ models?: Model[] }>('/product-models')).models ?? [];

type Blank = ReturnType<typeof whenBlank>;
interface Shop { skus: Sku[]; modelOf: (s: Sku) => Model | undefined; seats: string[]; combos: ComboPriceRow[]; blank: Blank }
async function shop(k: Kit): Promise<Shop> {
  const [skus, models, config, rules] = await Promise.all([skusOf(k), modelsOf(k), maintenance(k), comboRows(k)]);
  const combos = rules as ComboPriceRow[];
  const [byId, byCode] = [new Map(models.map((m) => [m.id, m])), new Map(models.map((m) => [m.model_code, m]))];
  return { skus, modelOf: (s) => (s.model_id ? byId.get(s.model_id) : undefined) ?? byCode.get(s.base_model ?? ''), seats: maintValues(config.sofaSizes as MaintPoolEntry[] | undefined), combos, blank: whenBlank(skus, combos) };
}
const isSofa = (s: Sku): boolean => s.category === 'SOFA';
const moduleOf = (s: Sku): string => normalizeCompartmentCode(moduleCodeFromSku(s.code, s.base_model));
const sizeOf = (s: Sku): string => SIZE_NAME[MFG_SIZE_CODE_TO_LIB[(s.size_code ?? '').toUpperCase()] ?? ''] ?? s.size_label ?? s.size_code ?? '';
const modelName = (sh: Shop, s: Sku): string => sh.modelOf(s)?.name ?? s.base_model ?? s.name;
/** A SKU as a person says it: "BOOQIT 1A(LHF)", "AKKA-FIRM King", "Contour pillow". */
const called = (sh: Shop, s: Sku): string => (isSofa(s) ? `${modelName(sh, s)} ${moduleOf(s)}` : s.size_code && sh.modelOf(s) ? `${modelName(sh, s)} ${sizeOf(s)}` : s.name);
const seatsSold = (sh: Shop, s: Sku): string[] => sh.modelOf(s)?.allowed_options?.sizes ?? [];

/* ── Price 1-6 ────────────────────────────────────────────────────────────── */

const TIER_NAMES = SOFA_PRICE_TIERS.map((t) => SOFA_TIER_NAME[t]) as [string, ...string[]];
const tierCalled = (n: string): SofaPriceTier => SOFA_PRICE_TIERS.find((t) => SOFA_TIER_NAME[t] === n)!;
const TIER = 'Price 1 is for fabrics cheaper than the ordinary, Price 2 ordinary fabrics, Price 3 half leather (HL), Price 4 half thick (HTL), Price 5 full (FL), Price 6 full thick leather (FTL). A blank price is not sold in those fabrics';
const NOT_SOLD = 'no price, not sold';
/** What a blank price of the sofa grid means there. */
function blankSays(s: Sku, seat: string, tier: SofaPriceTier, blank: Blank): string {
  const at = blank(s, seat, tier);
  return !at ? NOT_SOLD : 'sets' in at ? 'no price, only sold in a set' : `blank, sells at ${rm(at.sen)} (its other hand's price)`;
}
/** One price of the sofa grid. */
function cell(s: Sku, seat: string, tier: SofaPriceTier, blank: Blank): string {
  const own = sellingForHeightTier(s.seat_height_prices, seat, tier);
  return own ? rm(own) : blankSays(s, seat, tier, blank);
}
/** A SKU at one seat size, at each Price 1-6: its own prices, then what the blank ones mean. */
function seatLine(s: Sku, seat: string, tiers: readonly SofaPriceTier[], blank: Blank): string {
  const own = tiers.filter((t) => sellingForHeightTier(s.seat_height_prices, seat, t));
  const others = new Map<string, string[]>();
  for (const t of tiers.filter((x) => !own.includes(x))) { const says = blankSays(s, seat, t, blank); others.set(says, [...(others.get(says) ?? []), SOFA_TIER_SHORT[t]]); }
  if (!own.length && others.size === 1 && others.has(NOT_SOLD)) return NOT_SOLD;
  return [
    ...own.map((t) => `${SOFA_TIER_SHORT[t]} ${rm(sellingForHeightTier(s.seat_height_prices, seat, t))}`),
    ...[...others].map(([says, ts]) => `${ts.join(', ')} ${says}`),
  ].join('; ');
}
/** The price and the PWP price of a bedframe, or of a product that has one price, which is Price 2's. */
const bedPrices = (s: Sku, tiers: readonly SofaPriceTier[]): Record<string, string> => Object.fromEntries(tiers.map((t) => {
  const { sellSen, pwpSen } = bedframePriceAt(s, t);
  return [SOFA_TIER_NAME[t], sellSen ? `${rm(sellSen)}${pwpSen ? `, with a PWP voucher ${rm(pwpSen)}` : ''}` : NOT_SOLD];
}));

/* ── which SKUs are meant ─────────────────────────────────────────────────── */

const SIZES = ['King', 'Queen', 'Single', 'Super Single', 'All sizes'] as const;
const skuShape = {
  sku: name('The SKU by its code, or the product by its name'), size: z.enum(SIZES).optional().describe('Mattress and bedframe'),
  compartment: words(40, 'Sofa: the compartment, e.g. "1A(LHF)". "1A" is both hands').optional(),
};
/** One SKU by its code or name, or a product's in the size, or the compartment, asked for. */
function meant(sh: Shop, a: { sku: string; size?: string; compartment?: string }): Sku[] {
  const one = sh.skus.filter((s) => same(s.code, a.sku) || same(s.name, a.sku));
  if (one.length === 1 && !a.compartment && (!a.size || sizeOf(one[0]!) === a.size)) return one;
  const groups = new Map<string, Sku[]>();
  for (const s of sh.skus) { const key = isSofa(s) || s.size_code ? sh.modelOf(s)?.id ?? s.base_model ?? s.id : s.id; groups.set(key, [...(groups.get(key) ?? []), s]); }
  const group = pick([...groups.values()], a.sku, (g) => [g.length > 1 || isSofa(g[0]!) ? modelName(sh, g[0]!) : g[0]!.name, g[0]!.base_model, ...g.map((s) => s.code)], 'product in SKU Master');
  const product = modelName(sh, group[0]!);
  if (isSofa(group[0]!)) {
    const modules = [...new Set(group.map(moduleOf))];
    if (!a.compartment) throw new Refusal(`Say which compartment of ${product}: ${modules.join(', ')}.`);
    const plain = (x: string): string => x.toUpperCase().replace(/[\s()_-]/g, '');
    const want = plain(a.compartment);
    const hit = group.filter((s) => plain(moduleOf(s)) === want || plain(moduleOf(s).replace(/\((LHF|RHF)\)$/i, '')) === want);
    if (!hit.length) throw new Refusal(`${product} has no compartment ${a.compartment}. It has ${modules.join(', ')}.`);
    return hit;
  }
  if (a.compartment) throw new Refusal(`${product} is not a sofa, so it has no compartments.`);
  if (group.length === 1 || a.size === 'All sizes') return group;
  const sizes = [...new Set(group.map(sizeOf))].filter(Boolean).join(', ');
  const hit = a.size ? group.filter((s) => sizeOf(s) === a.size) : [];
  if (!hit.length) throw new Refusal(a.size ? `${product} has no ${a.size}. It has ${sizes}.` : `${product} comes in ${sizes}. Say which size, or "All sizes".`);
  return hit;
}
/** The seat sizes a price is for. */
function seatsMeant(sh: Shop, s: Sku, asked: string | undefined): string[] {
  const sold = seatsSold(sh, s);
  if (!asked && sold.length === 1) return sold;
  const plain = (x: string): string => x.replace(/["″\s]|inch(es)?$/gi, '').toUpperCase();
  if (!asked) throw new Refusal(`Say which seat size of ${modelName(sh, s)}: ${(sold.length ? sold : sh.seats).map(seatName).join(', ')}, or "all".`);
  if (/^all/i.test(asked)) { if (sold.length) return sold; throw new Refusal(`${modelName(sh, s)} has no seat size switched on in Modular yet. Name the seat size.`); }
  const seat = [...new Set([...sold, ...sh.seats])].find((x) => plain(x) === plain(asked));
  if (!seat) throw new Refusal(`There is no seat size ${asked}. There are ${sh.seats.map(seatName).join(', ')}.`);
  return [seat];
}

/* ── fabrics ──────────────────────────────────────────────────────────────── */

interface FabricRow extends FabricLevels { id: string; fabric_code: string; fabric_description: string | null; series: string | null; supplier_code: string | null; price_tier: SofaPriceTier | null; bedframe_price_tier: SofaPriceTier | null }
const fabricRows = async (k: Kit): Promise<FabricRow[]> => (await k.houzs<{ fabrics?: FabricRow[] }>('/fabric-tracking')).fabrics ?? [];
/** What the level of each is asked for and shown as. */
const SELL_AT = { SOFA: 'sofas_sell_at', BEDFRAME: 'bedframes_sell_at' } as const;
const costTier = (f: FabricRow): string => { const t = f.bedframe_price_tier ?? f.price_tier; return t ? `Price ${t.replace('PRICE_', '')}` : ''; };
const NO_SERIES = 'No series';
/** "Price 2", or "Price 2 (10), Price 3 (HL) (3)" when they differ. */
function counted(all: string[]): string {
  const n = new Map<string, number>();
  for (const x of all) n.set(x || 'none', (n.get(x || 'none') ?? 0) + 1);
  return n.size === 1 ? [...n.keys()][0]! : [...n].map(([x, c]) => `${x} (${c})`).join(', ');
}

/* ── the Fabric Add-on ────────────────────────────────────────────────────── */

const LEVELS = Object.values(FABRIC_ADDON_LEVEL) as [string, ...string[]];
const levelOf = (n: string): FabricTier => (Object.keys(FABRIC_ADDON_LEVEL) as FabricTier[]).find((t) => FABRIC_ADDON_LEVEL[t] === n)!;
const levelName = (t: unknown): string => FABRIC_ADDON_LEVEL[(t ?? 'PRICE_1') as FabricTier] ?? String(t);
interface Amounts { sofaTier2Delta: number; sofaTier3Delta: number; bedframeTier2Delta: number; bedframeTier3Delta: number }
interface Own { tier2Delta: number | null; tier3Delta: number | null }
interface ModelOwn extends Own { modelId: string; modelName?: string }
interface CompartmentOwn extends Own { compartmentId: string }
type Kind = 'amounts' | 'series' | 'model' | 'compartment' | 'special';
interface Dated { id: string; kind: Kind; ref: string; startsOn: string; waiting: boolean; was: Record<string, unknown>; now: Record<string, unknown> }
const datedPrices = (k: Kit): Promise<{ prices?: DatedUpgradePrices[]; changes?: Dated[] }> => k.houzs('/upgrade-prices');
const amountsNow = (k: Kit): Promise<Amounts> => k.houzs<Amounts>('/fabric-tier-addon');
const modelsWithOwn = (k: Kit): Promise<ModelOwn[]> => k.houzs<ModelOwn[]>('/fabric-tier-addon/special');
const compartmentsWithOwn = (k: Kit): Promise<CompartmentOwn[]> => k.houzs<CompartmentOwn[]>('/fabric-tier-addon/compartment-special');
/** The series as the add-on is set on them: two that share a fabric are one. */
async function addonSeries(k: Kit): Promise<Array<FabricPricingSeries<FabricLibraryRow>>> {
  const { library, colours, names } = await fabricLists(k);
  return groupFabricPricingSeries(library, colours, names);
}
const AMOUNT: Record<keyof Amounts, string> = { sofaTier2Delta: 'Sofa, Add-on A', sofaTier3Delta: 'Sofa, Add-on B', bedframeTier2Delta: 'Bedframe, Add-on A', bedframeTier3Delta: 'Bedframe, Add-on B' };
const ownAmount = (v: number | null | undefined): string => (v == null ? 'the standard amount' : `+${myr(v)}`);

const signed = (v: unknown): string => `${Number(v ?? 0) < 0 ? '−' : '+'}${rm(Math.abs(Number(v ?? 0)))}`;
/** What a dated change moves, as the Price changes list says it. */
const FIELD: Record<string, [string, (v: unknown) => string]> = {
  ...Object.fromEntries(Object.entries(AMOUNT).map(([key, label]) => [key, [label, (v: unknown) => `+${myr(v)}`]])),
  sofaTier: ['Sofa', levelName], bedframeTier: ['Bedframe', levelName], tier2Delta: ['Add-on A', (v) => ownAmount(v as number | null)], tier3Delta: ['Add-on B', (v) => ownAmount(v as number | null)], sellingPriceSen: ['Price', signed],
  compartmentPrices: ['By compartment', (v) => ((v ?? []) as Array<{ compartment: string; sellingPriceSen: number }>).map((p) => `${p.compartment} ${signed(p.sellingPriceSen)}`).join(', ') || 'none'],
  optionGroups: ['Answers', (v) => ((v ?? []) as Array<{ choices: Array<{ label: string; extraSen: number }> }>).flatMap((g) => g.choices.map((c) => `${c.label} ${signed(c.extraSen)}`)).join(', ') || 'none'],
};
const moves = (c: Dated): string => Object.keys(c.now).map((f) => { const [label, say] = FIELD[f] ?? [f, String]; return `${label}: ${say(c.was[f])} → ${say(c.now[f])}`; }).join('; ');
interface NamedChange { name: string; startsOn: string; ids: string[]; what: string; waiting: boolean }
/** The dated changes, newest first; those of one series on one day are one. */
async function namedChanges(k: Kit): Promise<NamedChange[]> {
  const [{ changes }, series, models, specials] = await Promise.all([datedPrices(k), addonSeries(k), modelsOf(k), specialAddons(k)]);
  const seriesOf = new Map(series.flatMap((g) => g.fabrics.map((f) => [f.id, g.label])));
  const nameOf = (c: Dated): string => ({
    amounts: 'Standard amounts', model: models.find((m) => m.id === c.ref)?.name, series: seriesOf.get(c.ref), special: specials.find((s) => s.code === c.ref)?.label, compartment: c.ref,
  })[c.kind] ?? c.ref;
  const out = new Map<string, NamedChange>();
  for (const c of [...(changes ?? [])].reverse()) {
    const [n, what] = [nameOf(c), moves(c)];
    const was = out.get(`${n}|${c.startsOn}`);
    if (was) { was.ids.push(c.id); if (!was.what.includes(what)) was.what += `; ${what}`; } else out.set(`${n}|${c.startsOn}`, { name: n, startsOn: c.startsOn, ids: [c.id], what, waiting: c.waiting });
  }
  return [...out.values()];
}

/* ── saving ───────────────────────────────────────────────────────────────── */

/** Delete what can be, and say why the rest cannot. */
async function deleteAll(d: Doing, list: Array<{ called: string; path: string }>): Promise<string | void> {
  const kept: string[] = [];
  for (const x of list) {
    try { await d.send({ to: 'houzs', method: 'DELETE', path: x.path }); d.did(`${x.called} is deleted`); } catch (e) { if (!(e instanceof Refusal)) throw e; kept.push(`${x.called}: ${e.message}`); }
  }
  if (kept.length === list.length) throw new Refusal(kept.join(' '));
  if (kept.length) return `Not deleted: ${kept.join(' ')}`;
}
const PAGE = 60;
const pageArg = z.number().int().min(1).max(500).optional().describe(`A long list comes ${PAGE} at a time: which page. The first if left out`);
/** One page of a long list, and how to get on. */
function paged<T>(list: T[], page = 1): { on: T[]; note?: string } {
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  if (page > pages) throw new Refusal(`There ${pages === 1 ? 'is one page' : `are ${pages} pages`} only.`);
  return { on: list.slice((page - 1) * PAGE, page * PAGE), ...(pages > 1 ? { note: `Page ${page} of ${pages}.${page < pages ? ` For the rest, ask for page ${page + 1}, or narrow it down.` : ''}` } : {}) };
}

/* ── the tools ────────────────────────────────────────────────────────────── */

export const PRICE_TOOLS: Tool[] = [
  read({
    name: 'sku_prices', title: 'See SKU prices', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'SKU Master: every SKU with its selling price, PWP price, branding and whether it is on the POS. A sofa has a price for each seat size at Price 1 to 6, a bedframe one at each; a blank one is not sold in those fabrics.',
    hint: `${TIER}. To export them all, read every page.`,
    args: {
      search: words(100, 'Part of a code, a name or a product').optional(), category: words(40, 'e.g. Sofa, Mattress, Accessory').optional(), seat_size: words(20, 'Sofa: only this seat size').optional(), fabric_price: z.enum(TIER_NAMES).optional().describe('Sofa and bedframe: only this one'),
      without_price: z.boolean().optional().describe('true: only SKUs with nothing to sell at'), suppliers: z.boolean().optional().describe('true: also who supplies each, for five SKUs or fewer'), page: pageArg,
    },
    run: async (k, a) => {
      const sh = await shop(k);
      const q = a.search?.toLowerCase();
      const category = a.category ? pick([...new Set(sh.skus.map((s) => s.category))], a.category, (c) => [productCategoryLabel(c)], 'category') : null;
      const tiers = a.fabric_price ? [tierCalled(a.fabric_price)] : SOFA_PRICE_TIERS;
      const seatsOf = (s: Sku): string[] => {
        const priced = (s.seat_height_prices ?? []).filter((p) => p.sellingPriceSen).map((p) => p.height);
        const all = [...new Set([...seatsSold(sh, s), ...sh.seats.filter((x) => priced.includes(x)), ...priced])];
        return a.seat_size ? all.filter((x) => seatsMeant(sh, s, a.seat_size).includes(x)) : all;
      };
      const sellsAtNothing = (s: Sku): boolean => {
        const tier = a.fabric_price ? tiers[0]! : ORDINARY_SOFA_TIER;
        return isSofa(s) ? seatsOf(s).some((seat) => !sh.blank(s, seat, tier)) : !bedframePriceAt(s, hasLevels(s.category) ? tier : ORDINARY_SOFA_TIER).sellSen;
      };
      const found = sh.skus.filter((s) => (!q || `${s.code} ${s.name} ${modelName(sh, s)}`.toLowerCase().includes(q)) && (!category || s.category === category) && (!a.without_price || sellsAtNothing(s)));
      if (a.suppliers && found.length > 5) throw new Refusal(`That is ${found.length} SKUs. Ask for the suppliers of five or fewer.`);
      const { on: shown, note } = paged(found, a.page);
      const who = a.suppliers ? new Map(await Promise.all(shown.map(async (s) => [s.id, (await k.houzs<{ suppliers?: Array<Record<string, unknown> & { suppliers?: { name?: string; phone?: string | null } | null }> }>(`/mfg-products/${encodeURIComponent(s.id)}/suppliers`)).suppliers ?? []] as const))) : null;
      return filled({
        total: found.length, note,
        skus: shown.map((s) => {
          const sold = seatsSold(sh, s);
          return filled({
            code: s.code, name: s.name, category: productCategoryLabel(s.category), size: isSofa(s) ? '' : sizeOf(s), on_the_pos: s.pos_active ? 'Yes' : 'No', branding: s.branding,
            ...(isSofa(s) ? {
              prices: Object.fromEntries(seatsOf(s).map((seat) => [`${atSeat(seat)}${sold.length && !sold.includes(seat) ? ', not sold' : ''}`, seatLine(s, seat, tiers, sh.blank)])),
            } : hasLevels(s.category) ? { prices: bedPrices(s, tiers) } : { selling_price: rmOr(s.sell_price_sen || null, 'no price yet'), pwp_price: s.pwp_price_sen ? rm(s.pwp_price_sen) : '' }),
            suppliers: (who?.get(s.id) ?? []).map((x) => filled({
              supplier: x.suppliers?.name, main: x.is_main_supplier ? 'Yes' : '', their_code: x.supplier_sku, phone: x.suppliers?.phone, lead_days: x.lead_time_days, smallest_order: x.moq,
              price: `${rm(readMoney(x, 'unit_price'))}${x.currency && x.currency !== 'MYR' ? ` ${String(x.currency)}` : ''}`,
            })),
          });
        }),
      });
    },
  }),
  change({
    name: 'edit_skus', title: 'Set prices and edit SKUs', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Sets selling and PWP prices, and changes the name, code or branding, of up to 60 SKUs at once.',
    hint: `A price of 0 takes the price away. A sofa's or a bedframe's price is at one Price 1 to 6: ${TIER}. A sofa's is also for one seat size, or "all". Look at sku_prices first.`,
    args: {
      items: z.array(z.object({
        ...skuShape, seat_size: words(20, 'Sofa: the seat size, or "all" for every one it sells').optional(), fabric_price: z.enum(TIER_NAMES).optional().describe('Sofa and bedframe: Price 2 if left out'),
        selling_price_rm: ringgit('What it sells at, in RM. 0 = no price').optional(), pwp_price_rm: ringgit('Its price with a PWP voucher. 0 = none. Not for a sofa').optional(),
        new_name: name('The new name').optional(), new_code: name('The new code', 80).optional(), branding: words(80, 'Send "" for none').optional(),
      }).strict()).min(1).max(60),
    },
    plan: async (k, a) => {
      const sh = await shop(k);
      const next = new Map<string, Sku>();
      const bodies = new Map<string, Record<string, unknown>>();
      const cells: Array<{ s: Sku; seat: string; tier: SofaPriceTier }> = [];
      const texts: Array<{ s: Sku; what: string; from: string; to: (n: Sku) => string }> = [];
      const notSold = new Set<string>();
      const put = (s: Sku, more: Partial<Sku>, body: Record<string, unknown>): void => { next.set(s.id, { ...(next.get(s.id) ?? s), ...more }); bodies.set(s.id, { ...bodies.get(s.id), ...body }); };
      const say = (s: Sku, what: string, from: string, to: (n: Sku) => string): void => { if (!texts.some((w) => w.s.id === s.id && w.what === what)) texts.push({ s, what, from, to }); };
      for (const it of a.items) {
        const list = meant(sh, it);
        const first = list[0]!;
        if ([it.selling_price_rm, it.pwp_price_rm, it.new_name, it.new_code, it.branding].every((x) => x === undefined)) throw new Refusal(`Say what to change on ${called(sh, first)}: a price, its name, code or branding.`);
        if ((it.new_name || it.new_code) && list.length > 1) throw new Refusal(`That is ${list.length} SKUs of ${modelName(sh, first)}. A name or a code is for one: say which.`);
        if (!isSofa(first) && it.seat_size) throw new Refusal(`${called(sh, first)} is not a sofa, so it has no seat size.`);
        if (!hasLevels(first.category) && it.fabric_price) throw new Refusal(`${called(sh, first)} has one selling price, whatever the fabric.`);
        const tier = it.fabric_price ? tierCalled(it.fabric_price) : ORDINARY_SOFA_TIER;
        /** A price that is not a sofa's: Price 2 has columns of its own, the others are named by their level. */
        const putPrice = (s: Sku, field: 'sellingPriceSen' | 'pwpPriceSen', to: number | null): void => {
          const of = (n: Sku): number => bedframePriceAt(n, tier)[field === 'pwpPriceSen' ? 'pwpSen' : 'sellSen'];
          if (tier === ORDINARY_SOFA_TIER) put(s, field === 'pwpPriceSen' ? { pwp_price_sen: to ?? 0 } : { sell_price_sen: to }, field === 'pwpPriceSen' ? { pwpPriceSen: to ?? 0 } : { sellPriceSen: to });
          else {
            const [now, sent] = [(next.get(s.id) ?? s).pos_tier_prices, bodies.get(s.id)?.posTierPrices as PosTierPrices | undefined];
            put(s, { pos_tier_prices: { ...now, [tier]: { ...now?.[tier], [field]: to } } }, { posTierPrices: { ...sent, [tier]: { ...sent?.[tier], [field]: to } } });
          }
          const none = field === 'pwpPriceSen' ? 'none' : hasLevels(s.category) ? NOT_SOLD : 'no price';
          say(s, `${field === 'pwpPriceSen' ? 'PWP price' : 'selling price'}${hasLevels(s.category) ? `, ${SOFA_TIER_NAME[tier]}` : ''}`, rmOr(of(s) || null, none), (n) => rmOr(of(n) || null, none));
        };
        for (const s of list) {
          if (it.selling_price_rm !== undefined) {
            if (isSofa(s)) {
              for (const seat of seatsMeant(sh, s, it.seat_size)) {
                const slots = upsertHeightTierSelling((next.get(s.id) ?? s).seat_height_prices, seat, tier, sen(it.selling_price_rm) || null);
                put(s, { seat_height_prices: slots }, { seatHeightPrices: slots });
                if (!cells.some((c) => c.s.id === s.id && c.seat === seat && c.tier === tier)) cells.push({ s, seat, tier });
                if (seatsSold(sh, s).length && !seatsSold(sh, s).includes(seat)) notSold.add(`${modelName(sh, s)} at ${atSeat(seat)}`);
              }
            } else putPrice(s, 'sellingPriceSen', sen(it.selling_price_rm) || null);
          }
          if (it.pwp_price_rm !== undefined) {
            if (isSofa(s)) throw new Refusal(`${modelName(sh, s)} is a sofa: its PWP price is on its combos.`);
            putPrice(s, 'pwpPriceSen', sen(it.pwp_price_rm) || null);
          }
          if (it.new_name) { put(s, { name: it.new_name }, { name: it.new_name }); say(s, 'name', s.name, (n) => n.name); }
          if (it.new_code) {
            const twin = sh.skus.find((x) => x.id !== s.id && same(x.code, it.new_code!));
            if (twin) throw new Refusal(`${twin.name} has the code ${twin.code} already.`);
            put(s, { code: it.new_code }, { code: it.new_code });
            say(s, 'code', s.code, (n) => n.code);
          }
          if (it.branding !== undefined) { put(s, { branding: it.branding || null }, { branding: it.branding || null }); say(s, 'branding', s.branding ?? '', (n) => n.branding ?? ''); }
        }
      }
      // A blank price sells at its other hand's, which may change here too: worked out with every change in place.
      const after = whenBlank(sh.skus.map((s) => next.get(s.id) ?? s), sh.combos);
      const all = [
        ...cells.map(({ s, seat, tier }) => ({ s, what: `${called(sh, s)}, ${atSeat(seat)}, ${SOFA_TIER_NAME[tier]}`, from: cell(s, seat, tier, sh.blank), to: cell(next.get(s.id)!, seat, tier, after) })),
        ...texts.map((w) => ({ s: w.s, what: `${called(sh, w.s)}, ${w.what}`, from: w.from, to: w.to(next.get(w.s.id)!) })),
      ].filter((l) => l.from !== l.to);
      // A SKU that nothing changes on is not saved.
      const touched = [...new Map(all.map((l) => [l.s.id, l.s])).values()];
      const recoded = touched.filter((s) => next.get(s.id)!.code !== s.code);
      return {
        title: `Change ${touched.length === 1 ? called(sh, touched[0]!) : `${touched.length} SKUs`} in SKU Master`, lines: mustChange(all.map(({ s: _, ...l }) => l)),
        note: [
          all.some((l) => !/, (name|code|branding)$/.test(l.what)) ? 'The tablets sell at the new price within half a minute. Orders already placed keep theirs.' : '',
          all.some((l) => l.to === NOT_SOLD) ? 'What has no price is not sold in those fabrics, and does not show on the tablets.' : '', notSold.size ? `Not sold yet: ${[...notSold].join(', ')}. That price waits until the seat size is switched on in Modular.` : '',
          recoded.length ? 'Houzs puts a new code on its orders, stock and documents too.' : '',
          recoded.some((s) => isSofa(s) && !next.get(s.id)!.code.toUpperCase().startsWith(`${(s.base_model ?? '').toUpperCase()}-`)) ? 'The parts of a sofa are found by a code made of its product and its compartment, so with this code the tablet no longer finds this one.' : '',
        ].filter(Boolean).join(' ') || undefined,
        run: async (d) => { for (const s of touched) { await d.send({ to: 'houzs', method: 'PATCH', path: `/mfg-products/${encodeURIComponent(s.id)}`, body: bodies.get(s.id) }); d.did(`${called(sh, s)} is saved`); } },
      };
    },
  }),
  change({
    name: 'delete_skus', title: 'Delete SKUs', area: 'Prices', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Deletes SKUs for good. One that is on any order or document cannot be deleted.',
    hint: 'To only take a product off the tablets, switch it off there instead. Set with_stock_and_suppliers only when Houzs refused because of those, and the person agrees.',
    args: { skus: z.array(z.object(skuShape).strict()).min(1).max(50), with_stock_and_suppliers: z.boolean().optional().describe('true: first wipe their stock records and supplier prices in Houzs') },
    plan: async (k, a) => {
      const sh = await shop(k);
      const list = [...new Map(a.skus.flatMap((x) => meant(sh, x)).map((s) => [s.id, s])).values()];
      return {
        title: `Delete ${list.length === 1 ? called(sh, list[0]!) : `${list.length} SKUs`}`, lines: list.map((s) => ({ what: 'SKU', from: `${s.code}, ${s.name}`, to: '' })),
        note: a.with_stock_and_suppliers ? 'Their stock records and supplier prices in Houzs are wiped too. None of it can be brought back.' : 'It cannot be undone.',
        run: (d) => deleteAll(d, list.map((s) => ({ called: s.code, path: `/mfg-products/${encodeURIComponent(s.id)}${a.with_stock_and_suppliers ? '?force=true' : ''}` }))),
      };
    },
  }),

  read({
    name: 'fabric_prices', title: 'See fabrics and their prices', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Which Price 1 to 6 sofas and bedframes sell at in each fabric, and the Fabric Add-on: its amounts, the series that carry one, products and compartments with amounts of their own, and changes that start on a later day.',
    hint: 'Name a series, search, or ask for a page to see the fabrics one by one.',
    args: { search: words(100, 'Part of a fabric code, a description or a series').optional(), page: pageArg },
    run: async (k, a) => {
      const q = a.search?.toLowerCase();
      const [rows, series, amounts, byModel, byCompartment, changes] = await Promise.all([fabricRows(k), addonSeries(k), amountsNow(k), modelsWithOwn(k), compartmentsWithOwn(k), namedChanges(k)]);
      const found = rows.filter((f) => !q || `${f.fabric_code} ${f.fabric_description ?? ''} ${f.series ?? ''} ${f.supplier_code ?? ''}`.toLowerCase().includes(q));
      const names = [...new Set(found.map((f) => f.series ?? NO_SERIES))].sort((x, y) => x.localeCompare(y));
      const level = (g: (typeof series)[number], field: 'sofaTier' | 'bedframeTier') => counted(g.fabrics.map((f) => levelName(f[field])));
      const coming = changes.filter((c) => c.startsOn > today());
      const one = q || a.page ? paged(found, a.page) : null;
      return filled({
        series: names.map((s) => { const of = found.filter((f) => (f.series ?? NO_SERIES) === s); return { series: s, fabrics: of.length, ...Object.fromEntries(FABRIC_USES.map((use) => [SELL_AT[use], counted(of.map((f) => SOFA_TIER_NAME[fabricLevel(f, use)]))])) }; }),
        note: one?.note,
        fabrics: one ? one.on.map((f) => filled({ code: f.fabric_code, description: f.fabric_description, series: f.series, supplier_code: f.supplier_code, ...Object.fromEntries(FABRIC_USES.map((use) => [SELL_AT[use], SOFA_TIER_NAME[fabricLevel(f, use)]])), bedframe_cost: costTier(f) })) : [],
        add_on_amounts: Object.fromEntries((Object.keys(AMOUNT) as Array<keyof Amounts>).map((f) => [AMOUNT[f], `+${myr(amounts[f])}`])),
        series_add_on: series.filter((g) => !q || g.label.toLowerCase().includes(q) || g.fabrics.some((f) => f.id.toLowerCase().includes(q))).map((g) => ({ series: g.label, sofa: level(g, 'sofaTier'), bedframe: level(g, 'bedframeTier') })),
        products_with_their_own: byModel.map((m) => ({ product: m.modelName ?? m.modelId, add_on_a: ownAmount(m.tier2Delta), add_on_b: ownAmount(m.tier3Delta) })), compartments_with_their_own: byCompartment.map((c) => ({ compartment: c.compartmentId, add_on_a: ownAmount(c.tier2Delta), add_on_b: ownAmount(c.tier3Delta) })),
        changes_to_come: coming.map((c) => ({ starts_on: c.startsOn, what: c.name, change: c.what })), changes_already_made: changes.filter((c) => c.startsOn <= today()).slice(0, 10).map((c) => ({ started_on: c.startsOn, what: c.name, change: c.what })),
      });
    },
  }),
  change({
    name: 'edit_fabrics', title: 'Edit fabrics', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Sets which Price 1 to 6 sofas, and which one bedframes, in a fabric or in a whole series sell at, and changes a fabric\'s series, description or supplier code.',
    hint: `${TIER}. Give a fabric or a whole series for each item. The description is the swatch card's name, e.g. "EM-01 Pearl".`,
    args: {
      items: z.array(z.object({
        fabric: words(120, 'One fabric, by its code').optional(), series: words(120, 'Or every fabric of this series').optional(), sofas_sell_at: z.enum(TIER_NAMES).optional(), bedframes_sell_at: z.enum(TIER_NAMES).optional(),
        new_series: words(120, 'The series it belongs to. "" for none').optional(), description: words(300, 'One fabric only').optional(), supplier_code: words(120, 'One fabric only: the supplier\'s own code').optional(),
        bedframe_cost: z.enum(['Price 1', 'Price 2']).optional().describe('Houzs\'s cost for bedframes in it, not a selling price'),
      }).strict()).min(1).max(40),
    },
    plan: async (k, a) => {
      const rows = await fabricRows(k);
      const lines: Line[] = [];
      const calls: Array<{ call: Call; said: string }> = [];
      for (const it of a.items) {
        if (!!it.fabric === !!it.series) throw new Refusal('Give a fabric or a series for each item, not both.');
        const whole = it.series ? pick([...new Set(rows.flatMap((f) => (f.series ? [f.series] : [])))], it.series, (s) => [s], 'series') : null;
        const list = whole ? rows.filter((f) => f.series === whole) : [pick(rows, it.fabric!, (f) => [f.fabric_code, f.fabric_description], 'fabric')];
        const what = whole ? `${whole} (${list.length} fabrics)` : list[0]!.fabric_code;
        if (whole && (it.description !== undefined || it.supplier_code !== undefined)) throw new Refusal('A description or a supplier code is for one fabric: name the fabric.');
        const each = (label: string, from: (f: FabricRow) => string, to: string, call: (f: FabricRow) => Call): void => {
          const moving = list.filter((f) => from(f) !== to);
          if (!moving.length) return;
          lines.push({ what: `${what}, ${label}`, from: counted(list.map(from)).replace(/^none$/, ''), to });
          calls.push(...moving.map((f) => ({ call: call(f), said: `${f.fabric_code}, ${label}` })));
        };
        const patch = (f: FabricRow, part: string, body: Record<string, unknown>): Call => ({ to: 'houzs', method: 'PATCH', path: `/fabric-tracking/${encodeURIComponent(f.id)}/${part}`, body });
        for (const use of FABRIC_USES) {
          const asked = it[SELL_AT[use]];
          if (!asked) continue;
          const tier = tierCalled(asked);
          // A bedframe's level follows the sofa's until it is set, so it is saved as asked even where it is that already.
          if (list.every((f) => fabricLevel(f, use) === tier) && !(use === 'BEDFRAME' && it.sofas_sell_at)) continue;
          const kind = use === 'SOFA' ? 'sofa' : 'bedframe';
          const following = use === 'SOFA' && !it.bedframes_sell_at && list.some((f) => !f.pos_bedframe_price_tier);
          lines.push({ what: `${what}, ${kind}s sell at`, from: counted(list.map((f) => SOFA_TIER_NAME[fabricLevel(f, use)])), to: SOFA_TIER_NAME[tier] });
          if (following) lines.push({ what: `${what}, bedframes sell at`, from: counted(list.map((f) => SOFA_TIER_NAME[fabricLevel(f, 'BEDFRAME')])), to: counted(list.map((f) => SOFA_TIER_NAME[fabricLevel({ ...f, pos_sofa_price_tier: tier }, 'BEDFRAME')])) });
          calls.push({ call: { to: 'houzs', method: 'PATCH', path: '/fabric-tracking/pos-sofa-tier', body: { ids: list.map((f) => f.id), tier, ...(use === 'BEDFRAME' ? { category: use } : {}) } }, said: `the ${kind} price of ${what}` });
        }
        if (it.new_series !== undefined) each('series', (f) => f.series ?? '', it.new_series, (f) => patch(f, 'series', { series: it.new_series || null }));
        if (it.description !== undefined) each('description', (f) => f.fabric_description ?? '', it.description, (f) => patch(f, 'description', { description: it.description || null }));
        if (it.supplier_code !== undefined) each('supplier code', (f) => f.supplier_code ?? '', it.supplier_code, (f) => patch(f, 'supplier-code', { supplierCode: it.supplier_code || null }));
        if (it.bedframe_cost) each('bedframe cost', costTier, it.bedframe_cost, (f) => patch(f, 'tier', { field: 'bedframePriceTier', tier: it.bedframe_cost!.replace('Price ', 'PRICE_') }));
      }
      return {
        title: a.items.length === 1 ? `Edit ${a.items[0]!.series ?? a.items[0]!.fabric}` : `Edit ${a.items.length} fabrics or series`, lines: mustChange(lines),
        note: a.items.some((i) => i.sofas_sell_at || i.bedframes_sell_at) ? 'They sell at that price at once. What has no price there is not sold in it. Orders already placed keep theirs.' : undefined,
        run: async (d) => { for (const { call, said } of calls) { await d.send(call); d.did(`${said}, is saved`); } },
      };
    },
  }),
  change({
    name: 'delete_fabrics', title: 'Delete fabrics', area: 'Prices', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Takes fabrics off the Fabrics list for good.',
    args: { fabrics: z.array(name('A fabric, by its code', 120)).min(1).max(50) },
    plan: async (k, a) => {
      const rows = await fabricRows(k);
      const list = [...new Map(a.fabrics.map((x) => pick(rows, x, (f) => [f.fabric_code, f.fabric_description], 'fabric')).map((f) => [f.id, f])).values()];
      return {
        title: `Delete ${list.length === 1 ? `the fabric ${list[0]!.fabric_code}` : `${list.length} fabrics`}`, lines: list.map((f) => ({ what: 'Fabric', from: [f.fabric_code, f.fabric_description, f.series].filter(Boolean).join(', '), to: '' })),
        note: 'It cannot be undone. Where a product still has it ticked in Modular it can still be ordered, and a sofa in it then sells at Price 2.',
        run: (d) => deleteAll(d, list.map((f) => ({ called: f.fabric_code, path: `/fabric-tracking/${encodeURIComponent(f.id)}` }))),
      };
    },
  }),
  change({
    name: 'set_fabric_add_on', title: 'Set the Fabric Add-on', area: 'Prices', who: MAINTAIN, may: opensMaintain,
    about: 'Sets the Fabric Add-on: how much Add-on A and B are, which series carry one, and amounts of its own for a product or a compartment. It can start on a later day.',
    hint: 'The add-on is charged once a sofa or bedframe, on top of its price. Amounts are whole RM. See fabric_prices first.',
    args: {
      starts_on: day('The day it starts. Today if left out').optional(),
      sofa_add_on_a_rm: z.number().int().min(0).max(100_000).optional(), sofa_add_on_b_rm: z.number().int().min(0).max(100_000).optional(), bedframe_add_on_a_rm: z.number().int().min(0).max(100_000).optional(), bedframe_add_on_b_rm: z.number().int().min(0).max(100_000).optional(),
      series: z.array(z.object({ series: name('The series', 120), sofa: z.enum(LEVELS).optional(), bedframe: z.enum(LEVELS).optional() }).strict()).max(40).optional().describe('Which add-on a series carries'),
      own_amounts: z.array(z.object({
        product: words(120, 'A sofa or a bedframe').optional(), compartment: words(40, 'Or a sofa compartment, on any sofa').optional(), add_on_a_rm: z.number().int().min(0).max(100_000).optional().describe('0 = free'), add_on_b_rm: z.number().int().min(0).max(100_000).optional().describe('0 = free'),
        back_to_standard: z.array(z.enum(['Add-on A', 'Add-on B'])).max(2).optional().describe('Drop its own amount for these'),
      }).strict()).max(40).optional().describe('Amounts of their own. Where a sofa meets several, the highest counts'),
    },
    plan: async (k, a) => {
      if (a.starts_on && a.starts_on < today()) throw new Refusal('That start date has passed.');
      const from = a.starts_on && a.starts_on > today() ? a.starts_on : null;
      const dated = from ? await datedPrices(k) : null;
      const on = from ? upgradePricesOn(dated?.prices ?? [], from) : undefined;
      if (from && !on) throw new Refusal('The start dates could not be read just now, so a price can only start today. Try again in a moment.');
      const lines: Line[] = [];
      const calls: Array<{ call: Call; said: string }> = [];
      const save = (said: string, now: Call, kind: Kind, ref: string, changes: Record<string, unknown>): void => { calls.push({ said, call: from ? { to: 'houzs', method: 'POST', path: '/upgrade-prices', body: { kind, ref, startsOn: from, changes } } : now }); };

      const asked = sent({ sofaTier2Delta: a.sofa_add_on_a_rm, sofaTier3Delta: a.sofa_add_on_b_rm, bedframeTier2Delta: a.bedframe_add_on_a_rm, bedframeTier3Delta: a.bedframe_add_on_b_rm }) as Partial<Amounts>;
      if (Object.keys(asked).length) {
        const was = on?.addonConfig ?? await amountsNow(k);
        const fields = Object.keys(AMOUNT) as Array<keyof Amounts>;
        const next = Object.fromEntries(fields.map((f) => [f, asked[f] ?? was[f]])) as unknown as Amounts;
        const moved = changed(fields.map((f) => ({ what: AMOUNT[f], from: `+${myr(was[f])}`, to: `+${myr(next[f])}` })));
        if (moved.length) { lines.push(...moved); save('the amounts', { to: 'houzs', method: 'PATCH', path: '/fabric-tier-addon', body: next }, 'amounts', '', { ...next }); }
      }
      const groups = a.series?.length ? await addonSeries(k) : [];
      const then = new Map(on?.fabrics.map((f) => [f.id, f]));
      for (const x of a.series ?? []) {
        const g = pick(groups, x.series, (s) => [s.label, ...s.label.split(' / ')], 'series');
        const want = { ...(x.sofa ? { sofaTier: levelOf(x.sofa) } : {}), ...(x.bedframe ? { bedframeTier: levelOf(x.bedframe) } : {}) };
        if (!Object.keys(want).length) throw new Refusal(`Say which add-on ${g.label} carries, for sofas or for bedframes: ${LEVELS.join(', ')}.`);
        const now = (f: FabricLibraryRow, field: 'sofaTier' | 'bedframeTier'): FabricTier => ((then.get(f.id) ?? f)[field] ?? 'PRICE_1') as FabricTier;
        for (const field of Object.keys(want) as Array<keyof typeof want>) {
          const [tier, kind] = [want[field]!, field === 'sofaTier' ? 'sofa' : 'bedframe'];
          const moving = g.fabrics.filter((f) => now(f, field) !== tier);
          if (!moving.length) continue;
          lines.push({ what: `${g.label}, ${kind}`, from: counted(g.fabrics.map((f) => levelName(now(f, field)))), to: levelName(tier) });
          for (const f of moving) save(`${g.label} for ${kind}s`, { to: 'houzs', method: 'PATCH', path: `/fabric-library/${encodeURIComponent(f.id)}/tier`, body: { field, tier } }, 'series', f.id, { [field]: tier });
        }
      }
      const owned = new Set<string>();
      for (const x of a.own_amounts ?? []) {
        if (!!x.product === !!x.compartment) throw new Refusal('An amount of its own is for a product or for a compartment. Say one of them.');
        const model = x.product ? pick((await modelsOf(k)).filter((m) => ['SOFA', 'BEDFRAME'].includes(m.category)), x.product, (m) => [m.name, m.model_code], 'sofa or bedframe') : null;
        const part = x.compartment ? pick(maintActiveValues((await maintenance(k)).sofaCompartments as MaintPoolEntry[] | undefined), x.compartment, (c) => [c], 'compartment') : null;
        const was: Own | undefined = model ? (on?.modelOverrides ?? await modelsWithOwn(k)).find((o) => o.modelId === model.id) : (on?.compartmentOverrides ?? await compartmentsWithOwn(k)).find((o) => o.compartmentId === part);
        const drop = (n: 'Add-on A' | 'Add-on B') => x.back_to_standard?.includes(n);
        const next: Own = { tier2Delta: drop('Add-on A') ? null : x.add_on_a_rm ?? was?.tier2Delta ?? null, tier3Delta: drop('Add-on B') ? null : x.add_on_b_rm ?? was?.tier3Delta ?? null };
        const label = model?.name ?? part!;
        if (owned.has(label)) throw new Refusal(`${label} is in own_amounts twice. Put both of its amounts in one.`);
        owned.add(label);
        const moved = changed([{ what: `${label}, Add-on A`, from: ownAmount(was?.tier2Delta), to: ownAmount(next.tier2Delta) }, { what: `${label}, Add-on B`, from: ownAmount(was?.tier3Delta), to: ownAmount(next.tier3Delta) }]);
        if (!moved.length) continue;
        lines.push(...moved);
        const at = `/fabric-tier-addon/${model ? 'special' : 'compartment-special'}`;
        const none = next.tier2Delta === null && next.tier3Delta === null;
        save(label, none ? { to: 'houzs', method: 'DELETE', path: `${at}/${encodeURIComponent(model?.id ?? part!)}` } : { to: 'houzs', method: 'PUT', path: at, body: { ...(model ? { modelId: model.id } : { compartmentId: part }), ...next } }, model ? 'model' : 'compartment', model?.id ?? part!, { ...next });
      }
      return {
        title: `Set the Fabric Add-on${from ? ` from ${from}` : ''}`, lines: mustChange(lines), note: from ? `It starts by itself on ${from}. Until then everything sells as it does now.` : 'It counts at once for new orders. Orders already placed keep theirs.',
        run: async (d) => { for (const { call, said } of calls) { await d.send(call); d.did(`${said} saved`); } },
      };
    },
  }),
  change({
    name: 'cancel_price_change', title: 'Cancel a price change to come', area: 'Prices', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Cancels a Fabric Add-on or Special Add-on price that was set to start on a later day. The price stays as it is now.',
    args: { change: name('What it changes, as fabric_prices names it: a series, a product, or "Standard amounts"', 200), starts_on: day('The day it starts, when there is more than one').optional() },
    plan: async (k, a) => {
      const coming = (await namedChanges(k)).filter((c) => c.startsOn > today());
      if (!coming.length) throw new Refusal('No price is set to change on a later day.');
      const found = coming.filter((c) => !a.starts_on || c.startsOn === a.starts_on);
      const n = pick([...new Set(found.map((c) => c.name))], a.change, (x) => [x], `price change to come${a.starts_on ? ` on ${a.starts_on}` : ''}`);
      const hits = found.filter((c) => c.name === n);
      if (hits.length > 1) throw new Refusal(`${n} changes on ${hits.map((c) => c.startsOn).join(' and on ')}. Say which day.`);
      const c = hits[0]!;
      return { title: `Cancel the price change of ${n} on ${c.startsOn}`, lines: [{ what: `${n}, from ${c.startsOn}`, from: c.what, to: '' }], calls: c.ids.map((id): Call => ({ to: 'houzs', method: 'DELETE', path: `/upgrade-prices/${encodeURIComponent(id)}` })) };
    },
  }),
];
