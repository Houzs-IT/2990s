// ----------------------------------------------------------------------------
// What a product may be ordered with, for the AI Connector (owner 2026-12-25): Products >
// Modular (a product's own card, and "Edit several models"), and the lists those options come
// from, under Products > Maintenance and Special Add-ons.
//
// What an edit does to a product is the tablet's own rule (packages/shared/src/pos/
// modular-bulk.ts). It is made to the options Houzs holds at that moment, and everything that
// was not asked for goes back as it came.
// ----------------------------------------------------------------------------

import {
  findModule, maintEntryActive, maintEntryValue, maintEntryWithActive, maintEntryWithValue, maintValues, normalizeCompartmentCode, type MaintPoolEntry,
} from '@2990s/shared';
import { MFG_SIZE_CODE_TO_LIB, type SpecialAddonRow } from '@2990s/shared/pos/catalogue';
import {
  NO_BULK_EDITS, bulkAccessoryOf, bulkEditOf, bulkModelOf, bulkOffered, bulkPlanOf, bulkView, hasCompartmentSku, planChanges, withBulkEdit,
  type BulkChipPool, type BulkContext, type BulkEditKey, type BulkEdits, type BulkPlan, type BulkSku,
} from '@2990s/shared/pos/modular-bulk';
import { modularChipPools, seedModularOptions } from '@2990s/shared/pos/modular-options';
import { laterSaves, listsOn, renameOption, versionsOf, type ListSave, type ListVersions, type Renamed } from '@2990s/shared/pos/option-list-changes';
import type { OptionListKey } from '@2990s/shared/pos/option-lists';
import { isSingleSkuCategory, productCategoryLabel } from '@2990s/shared/pos/product-categories';
import type { AllowedOptions, MaintenanceConfig, MaintenanceHistoryRow, PricedOption, ProductModelRow } from '@2990s/shared/pos/product-models';
import { modelShownInPos, sofasDecide, sofasOffering } from '@2990s/shared/pos/show-in-pos';
import { resolveSizeInfo } from '@2990s/shared/pos/size-info';
import {
  DEFAULT_ARM_WIDTH_CM, NEEDED_KIND_LABEL, SOFA_ACCESSORY_ROLES, SOFA_ACCESSORY_ROLE_LABEL, guessAccessoryRole, neededKindsOf, readAccessoryOnSofa, readAccessoryPlacement, readSofaAccessoriesNeeded,
  readSofaAccessoryIds, type SofaAccessoryPlacement, type SofaAccessoryRole,
} from '@2990s/shared/pos/sofa-accessories';
import { readArmsOptional, writeArmsOptional } from '@2990s/shared/pos/sofa-arms-optional';
import { readAccessorySizes, readMixedSizes, seatSizeText, writeAccessorySizes, writeMixedSizes } from '@2990s/shared/pos/sofa-mixed-sizes';
import { z } from 'zod';
import { SIZE_NAME, fabrics, maintenance, seriesOf, specialAddons, type Series } from './catalogue';
import { modulesIn } from './layout';
import { MAINTAIN, Refusal, change, changed, day, dayOf, filled, mustChange, name, onOff, opensMaintain, pick, read, ringgit, rm, same, sen, today, words, type Doing, type Kit, type Line, type SentFile, type Tool } from './kit';

/* ── what Houzs holds ─────────────────────────────────────────────────────── */

type Model = ProductModelRow;
type Sku = BulkSku & { model_id?: string | null };
const modelsOf = async (k: Kit, category?: string): Promise<Model[]> => (await k.houzs<{ models?: Model[] }>(`/product-models${category ? `?category=${category}` : ''}`)).models ?? [];
const skusOf = async (k: Kit, category?: string): Promise<Sku[]> => (await k.houzs<{ products?: Sku[] }>(`/mfg-products${category ? `?category=${category}` : ''}`)).products ?? [];
/** The cards of Modular. A sofa, mattress or bedframe that is retired in Houzs has none. */
const cardsOf = async (k: Kit): Promise<Model[]> => (await modelsOf(k)).filter((m) => m.active || isSingleSkuCategory(m.category));
const pickModel = (all: Model[], asked: string): Model => pick(all, asked, (m) => [m.name, m.model_code, m.id], 'product in Modular');
/** One product as it is this moment. */
const live = async (k: Kit, id: string): Promise<{ model: Model; skus: Sku[] }> => { const r = await k.houzs<{ model: Model; skus?: Sku[] }>(`/product-models/${encodeURIComponent(id)}`); return { model: r.model, skus: r.skus ?? [] }; };

/** All that the switches of a product are read with. */
interface World { cfg: MaintenanceConfig; addons: SpecialAddonRow[]; series: Series[]; accessories: Model[]; ctx: BulkContext }
async function world(k: Kit): Promise<World> {
  const [lists, addons, all, accessories, accessorySkus] = await Promise.all([maintenance(k), specialAddons(k), fabrics(k), modelsOf(k, 'FABRIC_ACCESSORY'), skusOf(k, 'FABRIC_ACCESSORY')]);
  const cfg = lists as unknown as MaintenanceConfig;
  return { cfg, addons, series: seriesOf(all, null), accessories, ctx: { cfg, accessories: accessories.map(bulkAccessoryOf), accessorySkus } };
}

/* ── the switches of a product ────────────────────────────────────────────── */

const several = () => z.array(z.string().trim().min(1).max(200)).max(200).optional();
const list = (about: string) => several().describe(about);
const sets = {
  sizes: list('Mattress or bedframe: King, Queen, Single, Super Single. Sofa: seat sizes, e.g. "28"'), compartments: list('Sofa: by code, e.g. "1A(LHF)"'), leg_heights: list('Sofa and bedframe'), mattress_gaps: list('Bedframe'), divan_heights: list('Bedframe'),
  special_add_ons: list('By name'), fabrics: list('Whole fabric series, e.g. "EMBRACE"'), colours: list('Single colours, by code or name'), sofa_accessories: list('Sofa: the cushions, pillows and arms it offers'),
  needed_to_order: list('Sofa: the kinds every one must carry before it can be ordered: Arm rest, Back cushion, Back support, Lumbar pillow'),
};
type SetName = keyof typeof sets;
/** The same ones, explained once. */
const again = Object.fromEntries(Object.keys(sets).map((k) => [k, several()])) as typeof sets;
type Sets = Partial<Record<SetName, string[]>>;
type ListedSet = Exclude<SetName, 'needed_to_order' | 'colours'>;
const POOL: Record<Exclude<SetName, 'needed_to_order'>, BulkChipPool> = {
  sizes: 'sizes', compartments: 'compartments', leg_heights: 'leg_heights', mattress_gaps: 'gaps', divan_heights: 'divan_heights', special_add_ons: 'specials', fabrics: 'fabrics', colours: 'fabrics', sofa_accessories: 'sofa_accessories',
};
const TAKES: Record<string, SetName[]> = {
  SOFA: ['sizes', 'compartments', 'leg_heights', 'special_add_ons', 'fabrics', 'colours', 'sofa_accessories', 'needed_to_order'],
  BEDFRAME: ['sizes', 'mattress_gaps', 'leg_heights', 'divan_heights', 'special_add_ons', 'fabrics', 'colours'], MATTRESS: ['sizes', 'special_add_ons'], FABRIC_ACCESSORY: ['fabrics', 'colours'],
};
const plain = (set: SetName): string => set.replace(/_/g, ' ');
const a = (m: Model): string => `a ${productCategoryLabel(m.category).toLowerCase()}`;

/** An option as people write it too: without its inch mark or its brackets. */
const spelled = (v: string): string[] => [v, v.replace(/["″“”]|''/g, '').trim(), `${v}"`, v.replace(/[()]+/g, ' ').trim()];
/** A compartment as it is written there, however it was said. */
const asCode = (asked: string): string => modulesIn(asked)?.[0] ?? asked;

/** One thing that can be switched: what is stored, and what it is called. */
interface Chip { values: string[]; name: string; also?: Array<string | null | undefined> }
function chipsOf(w: World, category: string): Record<SetName, Chip[]> {
  const pools = modularChipPools(category, w.cfg, w.addons);
  const as = (v: string): Chip => ({ values: [v], name: v, also: spelled(v) });
  return {
    sizes: pools.sizes.map((v) => (category === 'SOFA' ? as(v) : { values: [v], name: sayValue(w, 'sizes', v), also: [v, resolveSizeInfo(v, w.cfg).label] })),
    compartments: pools.compartments.map((v) => ({ ...as(v), also: [...spelled(v), normalizeCompartmentCode(v)] })), leg_heights: pools.leg_heights.map(as), mattress_gaps: pools.gaps.map(as), divan_heights: pools.divan_heights.map(as),
    special_add_ons: pools.specials.map((v) => ({ values: [v], name: sayValue(w, 'special_add_ons', v), also: [v] })),
    fabrics: w.series.map((s) => ({ values: s.colours.map((c) => c.colour.colourId), name: s.label })),
    colours: w.series.flatMap((s) => s.colours.map((c) => ({ values: [c.colour.colourId], name: c.card, also: [c.colour.colourId, c.colour.label] }))),
    sofa_accessories: w.accessories.filter((x) => x.active && readAccessoryOnSofa(x.allowed_options)).map((x) => ({ values: [x.id], name: x.name, also: [x.model_code] })),
    needed_to_order: SOFA_ACCESSORY_ROLES.map((r) => ({ values: [r], name: NEEDED_KIND_LABEL[r], also: [SOFA_ACCESSORY_ROLE_LABEL[r]] })),
  };
}
/** What a value that is stored is called. */
const sayValue = (w: World, set: ListedSet, v: string): string =>
  (set === 'sizes' ? SIZE_NAME[MFG_SIZE_CODE_TO_LIB[v] ?? ''] : set === 'special_add_ons' ? w.addons.find((x) => x.code === v)?.label : set === 'sofa_accessories' ? w.accessories.find((x) => x.id === v)?.name : null) ?? v;
const keyOf = (set: SetName, value: string): BulkEditKey => (set === 'needed_to_order' ? { kind: 'needed', role: value as SofaAccessoryRole } : { kind: 'chip', pool: POOL[set], value });

/** What was asked, as the edits of Modular's own drawer. */
function editsOf(w: World, category: string, on: Sets, off: Sets): BulkEdits {
  const chips = chipsOf(w, category);
  // An accessory that has left the sofa, or the POS, can still be taken off a sofa that ticks it.
  const gone = w.accessories.map((x) => ({ values: [x.id], name: x.name, also: [x.model_code] }));
  let edits = NO_BULK_EDITS;
  for (const [asked, want] of [[on, true], [off, false]] as const) {
    for (const [set, names] of Object.entries(asked) as Array<[SetName, string[] | undefined]>) {
      const from = set === 'sofa_accessories' && !want ? gone : chips[set];
      for (const c of names?.some((x) => same(x, 'all')) ? from : (names ?? []).map((x) => pick(from, set === 'compartments' ? asCode(x) : x, (c) => [c.name, ...(c.also ?? [])], `${plain(set)} switch`))) {
        for (const v of c.values) {
          const key = keyOf(set, v);
          if (bulkEditOf(edits, key) === !want) throw new Refusal(`${c.name} is in both turn_on and turn_off. Say which.`);
          edits = withBulkEdit(edits, key, want);
        }
      }
    }
  }
  return edits;
}

/** Fabrics as people name them: a whole series by its name, anything less by its colours. */
function fabricWords(w: World, codes: string[]): string[] {
  const left = new Set(codes);
  const said = w.series.flatMap((s) => {
    const own = s.colours.filter((c) => left.has(c.colour.colourId));
    own.forEach((c) => left.delete(c.colour.colourId));
    return own.length > 1 && own.length === s.colours.length ? [`${s.label} (all ${own.length} colours)`] : own.map((c) => c.card);
  });
  return [...said, ...left];
}
const LISTED: Array<[ListedSet, string]> = [
  ['sizes', 'Sizes'], ['compartments', 'Compartments'], ['leg_heights', 'Leg heights'], ['mattress_gaps', 'Mattress gaps'], ['divan_heights', 'Divan heights'], ['special_add_ons', 'Special Add-ons'], ['fabrics', 'Fabrics'], ['sofa_accessories', 'Sofa Accessories'],
];
const ticked = (o: AllowedOptions, set: ListedSet): string[] => { const v = (o as Record<string, unknown>)[POOL[set]]; return Array.isArray(v) ? v as string[] : []; };

/** Where an accessory goes on a sofa: its own setting, or what its name says. */
const placementOf = (m: Model, o: AllowedOptions): SofaAccessoryPlacement => readAccessoryPlacement(o) ?? { role: guessAccessoryRole(m.name, m.model_code) };
const accessoryName = (w: World, id: string): string => w.accessories.find((m) => m.id === id)?.name ?? 'an accessory that is gone';
/** The seat sizes each accessory of a sofa is for, where that changes. */
const seatLines = (w: World, before: AllowedOptions, after: AllowedOptions): Line[] => {
  const [was, now] = [readAccessorySizes(before), readAccessorySizes(after)];
  const said = (list?: string[]): string => list?.map(seatSizeText).join(', ') ?? 'Every seat size';
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].map((id) => ({ what: `${accessoryName(w, id)} on seats of`, from: said(was[id]), to: said(now[id]) }));
};
const placeWords = (p: SofaAccessoryPlacement): string => `${SOFA_ACCESSORY_ROLE_LABEL[p.role]}${p.role === 'arm' ? `, ${p.armWidthCm ?? DEFAULT_ARM_WIDTH_CM} cm wide` : ''}`;
const neededOf = (w: World, o: AllowedOptions): SofaAccessoryRole[] => readSofaAccessoriesNeeded(o, bulkOffered(readSofaAccessoryIds(o), w.ctx));

/** What a change does to one product. */
interface Work { m: Model; before: AllowedOptions; after: AllowedOptions; shown: { from: boolean; to: boolean } | null }
/** Those with the same key together, in the order they come. */
function together<T, V>(all: T[], key: (t: T) => unknown[], value: (t: T) => V): Array<{ first: T; values: V[] }> {
  const by = new Map<string, { first: T; values: V[] }>();
  for (const t of all) { const k = JSON.stringify(key(t)); const g = by.get(k); if (g) g.values.push(value(t)); else by.set(k, { first: t, values: [value(t)] }); }
  return [...by.values()];
}
/** A change in words: every switch that flips and every setting that moves, and for which products when there are several. */
function linesOf(w: World, works: Work[]): Line[] {
  const of = (names: string[]): string => (works.length === 1 ? '' : ` for ${names.join(', ')}`);
  const flips = works.flatMap(({ m, before, after }) => LISTED.flatMap(([set, called]) => {
    const [was, is] = [new Set(ticked(before, set)), new Set(ticked(after, set))];
    return [...new Set([...was, ...is])].filter((v) => was.has(v) !== is.has(v)).map((v) => ({ set, called, v, on: is.has(v), product: m.name }));
  }));
  const switches = together(together(flips, (x) => [x.set, x.on, x.v], (x) => x.product), (g) => [g.first.set, g.first.on, g.values], (g) => g.first.v).map(({ first: { first: x, values: names }, values }): Line => {
    const said = (x.set === 'fabrics' ? fabricWords(w, values) : values.map((v) => sayValue(w, x.set, v))).join(', ');
    const was = `${onOff(!x.on)}${of(names)}`;
    // A long list stands where the question may cut it short. The log keeps all of it.
    return said.length > 100 ? { what: x.called, from: `${was}: ${said}`, to: onOff(x.on) } : { what: `${x.called} ${said}`, from: was, to: onOff(x.on) };
  });
  const kinds = (o: AllowedOptions): string => neededOf(w, o).map((r) => NEEDED_KIND_LABEL[r]).join(', ');
  const settings: Array<Line & { product: string }> = works.flatMap(({ m, before, after, shown }) => {
    const [sofa, accessory, onSofa] = [m.category === 'SOFA', m.category === 'FABRIC_ACCESSORY', readAccessoryOnSofa(after)];
    return changed([
      ...(sofa ? [{ what: 'Needed to order', from: kinds(before), to: kinds(after) }, { what: 'Complete without arms', from: onOff(readArmsOptional(before)), to: onOff(readArmsOptional(after)) }, { what: 'Mix seat sizes', from: onOff(readMixedSizes(before)), to: onOff(readMixedSizes(after)) }, ...seatLines(w, before, after)] : []),
      ...(accessory ? [{ what: 'On the sofa', from: onOff(readAccessoryOnSofa(before)), to: onOff(onSofa) }] : []),
      ...(accessory && onSofa ? [{ what: 'Where it goes', from: placeWords(placementOf(m, before)), to: placeWords(placementOf(m, after)) }] : []),
      ...(shown ? [{ what: 'Show in POS', from: onOff(shown.from), to: onOff(shown.to) }] : []),
    ]).map((l) => ({ ...l, product: m.name }));
  });
  return [...switches, ...together(settings, (l) => [l.what, l.from, l.to], (l) => l.product).map(({ first: l, values: names }) => ({ what: l.what, from: works.length === 1 ? l.from : `${l.from || 'None'}${of(names)}`, to: l.to }))];
}

const saved = (n: number): string => (n === 1 ? 'this product' : `these ${n} products`);
const SHARED_ROLES = Object.values(SOFA_ACCESSORY_ROLE_LABEL) as [string, ...string[]];

/* ── the lists the switches come from ─────────────────────────────────────── */

interface ListInfo { key: OptionListKey; priced?: true; sized?: true; /** The switch it feeds, and whose. */ feeds?: { set: ListedSet; of: string } }
const LISTS = {
  'Sofa seat sizes': { key: 'sofaSizes', feeds: { set: 'sizes', of: 'SOFA' } }, 'Sofa compartments': { key: 'sofaCompartments', feeds: { set: 'compartments', of: 'SOFA' } }, 'Sofa leg heights': { key: 'sofaLegHeights', priced: true, feeds: { set: 'leg_heights', of: 'SOFA' } },
  'Bedframe sizes': { key: 'bedframeSizes', sized: true, feeds: { set: 'sizes', of: 'BEDFRAME' } }, 'Bedframe leg heights': { key: 'legHeights', priced: true, feeds: { set: 'leg_heights', of: 'BEDFRAME' } }, 'Divan heights': { key: 'divanHeights', priced: true, feeds: { set: 'divan_heights', of: 'BEDFRAME' } },
  'Mattress gaps': { key: 'gaps', feeds: { set: 'mattress_gaps', of: 'BEDFRAME' } }, 'Total heights': { key: 'totalHeights', priced: true }, 'Mattress sizes': { key: 'mattressSizes', sized: true, feeds: { set: 'sizes', of: 'MATTRESS' } },
  Brandings: { key: 'brandings' }, 'Supplier categories': { key: 'supplierCategories' },
} as const satisfies Record<string, ListInfo>;
type ListName = keyof typeof LISTS;
const LIST_NAMES = Object.keys(LISTS) as [ListName, ...ListName[]];
const listArg = z.enum(LIST_NAMES);
const infoOf = (l: ListName): ListInfo => LISTS[l];
/** Every version there has been of the lists, the newest day first. */
const historyOf = async (k: Kit): Promise<MaintenanceHistoryRow[]> => (await k.houzs<{ history?: MaintenanceHistoryRow[] }>('/maintenance-config/history?scope=master')).history ?? [];
/** The lists as they stand today, and the versions of them that wait for a later day. */
async function versionsNow(k: Kit): Promise<ListVersions & { since: string | null; next: string | null }> {
  const r = await k.houzs<{ data: MaintenanceConfig | null; effectiveFrom: string | null; pendingEffectiveFrom: string | null }>('/maintenance-config/resolved?scope=master');
  if (!r.data) throw new Refusal('Houzs has no option lists yet.');
  return { now: r.data, waiting: r.pendingEffectiveFrom ? versionsOf(await historyOf(k)).filter((v) => v.waiting) : [], since: r.effectiveFrom, next: r.pendingEffectiveFrom };
}
const PHOTOS = 'sofa-compartments/';
type Entry = MaintPoolEntry | PricedOption;
const entriesOf = (cfg: MaintenanceConfig, l: ListName): Entry[] => (cfg[infoOf(l).key] as Entry[] | undefined) ?? [];
const valueOf = (e: Entry): string => maintEntryValue(e as MaintPoolEntry);
const pickEntry = (xs: Entry[], l: ListName, asked: string): Entry => pick(xs, l === 'Sofa compartments' ? asCode(asked) : asked, (e) => spelled(valueOf(e)), `option in ${l}`);
/** One entry of a list, in words: its name and all that hangs on it. */
function sayEntry(cfg: MaintenanceConfig, l: ListName, e: Entry): string {
  const info = infoOf(l);
  const v = valueOf(e);
  const price = info.priced ? (e as PricedOption).sellingPriceSen : undefined;
  const size = info.sized ? resolveSizeInfo(v, cfg) : null;
  const meta = l === 'Sofa compartments' ? cfg.sofaCompartmentMeta?.[v] : undefined;
  return [
    v, ...(size ? [size.label === v ? '' : size.label, size.dim] : []), l === 'Sofa compartments' ? meta?.description ?? findModule(normalizeCompartmentCode(v))?.label ?? '' : '', price ? `+${rm(price)}` : '', maintEntryActive(e as MaintPoolEntry) ? '' : 'off',
  ].filter(Boolean).join(', ');
}
/** How many products have it switched on now. */
async function usedBy(k: Kit, l: ListName, value: string): Promise<number> {
  const feeds = infoOf(l).feeds;
  return feeds ? (await modelsOf(k, feeds.of)).filter((m) => m.active && ticked(m.allowed_options ?? {}, feeds.set).includes(value)).length : 0;
}

/* A version that waits has every list as it was when it was made, and takes the place of the others on its day. So a change goes
   into the ones that wait after it as well, but for what one of them already says otherwise (option-list-changes.ts). */

const daysOf = (saves: ListSave[]): string[] => saves.map((s) => s.effectiveFrom).sort();
/** That the versions of those days get a change too. */
function alsoIn(days: string[]): string {
  const [one, last] = [days.length === 1, days.at(-1)];
  return last ? `It also goes into the ${one ? 'change that waits' : 'changes that wait'} for ${one ? last : `${days.slice(0, -1).join(', ')} and ${last}`}, so it still counts from ${one ? 'that day' : 'those days'} on.` : '';
}
/** A change of one list as Houzs has to save it, and what the person is told of the versions that wait after it.
 *  `touched`: each option it is about, by its name before and after. `there`: what Houzs changes in every version by itself. */
function savesFor(l: ListName, all: ListVersions, date: string, is: MaintenanceConfig, touched: Renamed[], renamed: Renamed[] = [], there = (cfg: MaintenanceConfig): MaintenanceConfig => cfg): { saves: ListSave[]; lines: Line[]; notes: string[] } {
  const waiting = all.waiting.filter((w) => w.day > date);
  const saves = laterSaves({ now: there(all.now), waiting: waiting.map((w) => ({ ...w, config: there(w.config) })) }, date, infoOf(l).key, there(listsOn(all, date)), is, renamed);
  const says = (cfg: MaintenanceConfig, v: string): string => { const e = entriesOf(cfg, l).find((x) => valueOf(x) === v); return e ? sayEntry(cfg, l, e) : ''; };
  const [lines, own, days]: [Line[], string[], string[]] = [[], [], []];
  for (const { day: on, config } of waiting) {
    const saved = saves.find((s) => s.effectiveFrom === on);
    const words = touched.map(({ from: old, to }) => ({ to, planned: says(config, old), then: says(saved?.config ?? there(config), to) }));
    if (saved || words.some((w) => w.planned !== w.then)) days.push(on);
    for (const { to, planned, then } of words.filter((w) => w.then !== says(is, w.to))) {
      if (planned !== then) lines.push({ what: `${l} from ${on}`, from: planned, to: then });
      else own.push(then ? `But from ${on} it is ${then}, as already planned.` : `But from ${on} there is no ${to}, as already planned.`);
    }
  }
  return { saves: [...saves, { effectiveFrom: date, config: is }], lines, notes: [alsoIn(days), ...own] };
}
const saveLists = async (d: Doing, saves: ListSave[], date: string): Promise<void> => {
  for (const { config, effectiveFrom } of saves) {
    await d.send({ to: 'houzs', method: 'POST', path: '/maintenance-config/changes', body: { scope: 'master', config, effectiveFrom } });
    if (effectiveFrom !== date) d.did(`the change that waits for ${effectiveFrom} has it`);
  }
};
const startArg = day('When it starts to count. Today if left out').optional();
const startOf = (asked: string | undefined): string => { if (asked && asked < today()) throw new Refusal('That day has passed. Leave starts_on out to change it now.'); return asked ?? today(); };
const from = (date: string): string => (date > today() ? ` from ${date}` : '');

const entry = {
  price_rm: ringgit('Leg, divan and total heights: what it adds to the price', 100_000).optional(), description: words(300, 'Sofa compartments').optional(), size_name: words(60, 'Bedframe and mattress sizes, e.g. "6FT"').optional(), dimensions: words(60, 'Bedframe and mattress sizes, e.g. "183X190CM"').optional(),
  position: z.number().int().min(1).max(500).optional().describe('Its place in the list, 1 first'),
};
type EntryWords = { price_rm?: number; description?: string; size_name?: string; dimensions?: string };
/** Only what this list keeps, or why not. */
function fits(l: ListName, v: string, isNew: boolean, e: EntryWords): void {
  const info = infoOf(l);
  if (e.price_rm !== undefined && !info.priced) throw new Refusal(l === 'Sofa compartments' ? 'A compartment has no price of its own here: it is priced for each sofa, in SKU Master.' : `${l} have no price.`);
  if (e.description !== undefined && l !== 'Sofa compartments') throw new Refusal(`${l} have no description. Only sofa compartments do.`);
  if ((e.size_name !== undefined || e.dimensions !== undefined) && !info.sized) throw new Refusal(`${l} have no size name or dimensions. Only bedframe and mattress sizes do.`);
  if (l === 'Sofa compartments' && isNew && !/^[^()\s]+(\([^()\s]*\))*$/.test(v)) throw new Refusal(`"${v}" cannot be a compartment code. It has no spaces, e.g. 1A(LHF).`);
}
/** Write what hangs on an entry: its price, a compartment's description, a size's name and measurements. */
function hang(cfg: MaintenanceConfig, l: ListName, e: Entry, w: EntryWords): Entry {
  const v = valueOf(e);
  if (w.description !== undefined) cfg.sofaCompartmentMeta = { ...cfg.sofaCompartmentMeta, [v]: { ...cfg.sofaCompartmentMeta?.[v], description: w.description } };
  if (w.size_name !== undefined || w.dimensions !== undefined) {
    cfg.sizeLabels = { ...cfg.sizeLabels, [v]: { ...cfg.sizeLabels?.[v], ...(w.size_name === undefined ? {} : { label: w.size_name }), ...(w.dimensions === undefined ? {} : { dimensions: w.dimensions }) } };
  }
  return w.price_rm === undefined ? e : { ...(e as PricedOption), sellingPriceSen: sen(w.price_rm) };
}
const switched = (l: ListName, e: Entry, on: boolean): Entry => (infoOf(l).priced ? (({ active: _, ...rest }) => (on ? rest : { ...rest, active: false }))(e as PricedOption) : maintEntryWithActive(e as MaintPoolEntry, on));
/** What Houzs's own rename of a compartment leaves in each version of the lists: its words go with it, but a photo is kept under the old code, and is only shown for it. */
function renamedThere(cfg: MaintenanceConfig, r: Renamed): MaintenanceConfig {
  const { [r.from]: own, ...others } = cfg.sofaCompartmentMeta ?? {};
  const { imageKey, ...rest } = own ?? {};
  return { ...renameOption(cfg, 'sofaCompartments', r), ...(own ? { sofaCompartmentMeta: { ...others, [r.to]: imageKey?.startsWith(PHOTOS) ? rest : own } } : {}) };
}
const moveTo = <T>(xs: T[], at: number, to: number): T[] => { const out = [...xs]; const [x] = out.splice(at, 1); out.splice(Math.min(to - 1, out.length), 0, x!); return out; };

/* ── photos ───────────────────────────────────────────────────────────────── */

const MOST = 2 * 1024 * 1024;
const photoShape = { product: words(200, 'The product whose photo it is').optional(), compartment: words(60, 'Or the sofa compartment, by its code').optional() };
/** Whose photo: a product's, or a sofa compartment's. `now`: the one there, when it was sent by a person.
 *  `later`: a compartment's is kept in the option lists. Houzs changes it in those of today only, and deletes the old file, so the versions that wait need the new one too. */
interface Photo { called: string; path: string; now: boolean; drawn: boolean; later: (imageKey?: string) => ListSave[] }
async function photoOf(k: Kit, asked: { product?: string; compartment?: string }): Promise<Photo> {
  if (!!asked.product === !!asked.compartment) throw new Refusal('Say whose photo it is: a product or a sofa compartment.');
  if (asked.product) { const m = pickModel(await cardsOf(k), asked.product); return { called: m.name, path: `/product-models/${encodeURIComponent(m.id)}/photo`, now: !!m.photo_url, drawn: false, later: () => [] }; }
  const all = await versionsNow(k);
  const code = valueOf(pickEntry(entriesOf(all.now, 'Sofa compartments'), 'Sofa compartments', asked.compartment!));
  const { imageKey: had, ...rest } = all.now.sofaCompartmentMeta?.[code] ?? {};
  const now = !!had?.startsWith(PHOTOS);
  return {
    called: `the compartment ${code}`, path: `/maintenance-config/sofa-compartments/${encodeURIComponent(code)}/photo`, now, drawn: !now,
    later: (imageKey) => laterSaves(all, today(), 'sofaCompartments', all.now, { ...all.now, sofaCompartmentMeta: { ...all.now.sofaCompartmentMeta, [code]: imageKey ? { ...rest, imageKey } : rest } }),
  };
}
function fitsHouzs(f: SentFile): void {
  if (!f.type.startsWith('image/')) throw new Refusal('That file is not a photo. Send a JPG, PNG or WebP.');
  if (f.size > MOST) throw new Refusal(`That photo is ${(f.size / 1024 / 1024).toFixed(1)} MB, and Houzs takes 2 MB at most. Ask for a smaller one.`);
}
async function asForm(f: SentFile): Promise<FormData> {
  const form = new FormData();
  form.append('file', new File([await f.read()], f.name, { type: f.type }));
  return form;
}

/* ── the tools ────────────────────────────────────────────────────────────── */

const HINT_LISTS = 'The choices themselves are in option_lists.';

export const OPTION_TOOLS: Tool[] = [
  read({
    name: 'product_options', title: 'See a product\'s options', area: 'Product options', who: MAINTAIN, may: opensMaintain,
    about: 'A product\'s switches, as Modular shows them: which sizes, compartments, leg heights, fabrics, add-ons and accessories are on and which are off. Without a product, all of them and whether each is on the POS.',
    args: { product: words(200, 'By its name or code').optional(), category: words(40, 'Without a product: only this category, e.g. Sofa').optional(), fabric: words(120, 'With a product: this fabric series, colour by colour').optional() },
    run: async (k, q) => {
      const all = await cardsOf(k);
      if (!q.product) {
        const skus = await skusOf(k);
        const only = q.category ? pick([...new Set(all.map((m) => m.category))], q.category, (c) => [productCategoryLabel(c), c], 'category') : null;
        const found = all.filter((m) => !only || m.category === only).sort((x, y) => x.name.localeCompare(y.name));
        const own = (m: Model): Sku[] => skus.filter((s) => s.model_id === m.id);
        const onPos = (m: Model): boolean => (!isSingleSkuCategory(m.category) ? m.active : sofasDecide(m, m.allowed_options) ? sofasOffering(m.id, all).length > 0 : modelShownInPos(m.active, own(m)));
        return { total: found.length, products: found.map((m) => filled({ name: m.name, code: m.model_code === m.name ? '' : m.model_code, category: productCategoryLabel(m.category), on_the_pos: onPos(m) ? 'Yes' : 'No', skus: own(m).length, photo: m.photo_url ? 'Yes' : 'No' })) };
      }
      const [{ model: m, skus }, w] = await Promise.all([live(k, pickModel(all, q.product).id), world(k)]);
      const o = seedModularOptions(m, w.cfg);
      const chips = chipsOf(w, m.category);
      const onSofa = readAccessoryOnSofa(o);
      const [accessory, sofa] = [m.category === 'FABRIC_ACCESSORY', m.category === 'SOFA'];
      const takes = accessory && onSofa ? [] : TAKES[m.category] ?? [];
      const split = (set: ListedSet) => { const on = ticked(o, set); return filled({ on: on.map((v) => sayValue(w, set, v)), off: chips[set].filter((c) => !on.includes(c.values[0]!)).map((c) => c.name) }); };
      const colour = (on: boolean): string[] => (one?.colours ?? []).filter((c) => ticked(o, 'fabrics').includes(c.colour.colourId) === on).map((c) => c.card);
      const kinds = neededKindsOf(bulkOffered(readSofaAccessoryIds(o), w.ctx));
      const needed = neededOf(w, o);
      const one = q.fabric ? pick(w.series, q.fabric, (s) => [s.label], 'fabric series') : null;
      const missing = sofa ? chips.compartments.filter((c) => !hasCompartmentSku({ model_code: m.model_code, skus }, c.name)).map((c) => c.name) : [];
      return filled({
        product: m.name, code: m.model_code === m.name ? '' : m.model_code, category: productCategoryLabel(m.category), photo: m.photo_url ? 'Yes' : 'No',
        ...Object.fromEntries((takes.filter((s) => !['fabrics', 'colours', 'needed_to_order'].includes(s)) as ListedSet[]).map((s) => [s, split(s)])),
        compartments_without_a_sku: missing, complete_without_arms: sofa ? onOff(readArmsOptional(o)) : '', mix_seat_sizes: sofa ? onOff(readMixedSizes(o)) : '',
        accessories_for_some_seat_sizes: sofa ? Object.fromEntries(Object.entries(readAccessorySizes(o)).map(([id, list]) => [accessoryName(w, id), list.map(seatSizeText).join(', ')])) : '',
        needed_to_order: sofa && kinds.length ? { on: needed.map((r) => NEEDED_KIND_LABEL[r]), off: kinds.filter((r) => !needed.includes(r)).map((r) => NEEDED_KIND_LABEL[r]) } : '',
        fabrics: takes.includes('fabrics') ? w.series.map((s) => `${s.label}: ${s.colours.filter((c) => ticked(o, 'fabrics').includes(c.colour.colourId)).length} of ${s.colours.length} on`) : '',
        colours: one ? filled({ on: colour(true), off: colour(false) }) : '',
        note: accessory && !onSofa && !(o.fabrics ?? []).length ? 'No colour is ticked, so it comes in every one.' : '',
        on_the_sofa: accessory ? onOff(onSofa) : '', goes: accessory && onSofa ? placeWords(placementOf(m, o)) : '', sofas_that_offer_it: accessory && onSofa ? sofasOffering(m.id, all).map((x) => x.name) : '',
        show_in_pos: isSingleSkuCategory(m.category) && !sofasDecide(m, o) ? onOff(modelShownInPos(m.active, skus)) : '',
      });
    },
  }),
  change({
    name: 'edit_product_options', title: 'Change products\' options', area: 'Product options', who: MAINTAIN, may: opensMaintain,
    about: 'Turns sizes, compartments, leg heights, fabrics, add-ons and accessories on or off for one product or for many at once, as Modular does. Also Show in POS, Complete without arms, Mix seat sizes, and how an accessory goes on a sofa.',
    hint: `Look at product_options first. Only what is named changes; the rest stays as each product has it. "all" stands for the whole list. ${HINT_LISTS}`,
    args: {
      products: z.array(name('The product, by its name or code')).min(1).max(60).optional(), every_product_in: words(40, 'Instead of products: a whole category, e.g. Sofa').optional(), except: z.array(name('A product to leave out')).max(60).optional(),
      turn_on: z.object(sets).strict().optional(), turn_off: z.object(again).strict().optional(), show_in_pos: z.boolean().optional().describe('For a product sold in one form, such as an accessory: whether the tablet sells it'),
      complete_without_arms: z.boolean().optional().describe('Sofa: true lets it be ordered without an arm at each end'), mix_seat_sizes: z.boolean().optional().describe('Sofa: true lets one sofa have compartments of different seat sizes'),
      accessory_seat_sizes: z.array(z.object({ accessory: name('A Sofa Accessory this sofa offers'), seat_sizes: z.array(words(20)).max(12).describe('Every size if empty') }).strict()).min(1).max(20).optional().describe('Sofa: the seat sizes a cushion is for, e.g. BC08 on 36 and BC07 on 32'),
      on_the_sofa: z.boolean().optional().describe('Sofa Accessory: false sells it on its own instead'),
      goes: z.enum(SHARED_ROLES).optional().describe('Sofa Accessory: where on the sofa it goes'), arm_width_cm: z.number().int().min(5).max(60).optional().describe('Sofa Accessory that goes on as an arm'),
    },
    plan: async (k, q) => {
      if (!!q.products === !!q.every_product_in) throw new Refusal('Say which products: by name, or every one in a category.');
      const all = await cardsOf(k);
      const left = (q.except ?? []).map((x) => pickModel(all, x).id);
      const category = q.every_product_in ? pick([...new Set(all.map((m) => m.category))], q.every_product_in, (c) => [productCategoryLabel(c), c], 'category') : null;
      const chosen = [...new Map((category ? all.filter((m) => m.category === category) : q.products!.map((x) => pickModel(all, x))).map((m) => [m.id, m])).values()].filter((m) => !left.includes(m.id));
      if (!chosen.length) throw new Refusal('That leaves no product.');
      if (chosen.length > 150) throw new Refusal(`That is ${chosen.length} products. Do 150 at most at a time.`);

      const [on, off] = [q.turn_on ?? {}, q.turn_off ?? {}];
      const asked = (Object.keys(sets) as SetName[]).filter((s) => on[s]?.length || off[s]?.length);
      const role = q.goes ? SOFA_ACCESSORY_ROLES.find((r) => SOFA_ACCESSORY_ROLE_LABEL[r] === q.goes)! : null;
      const placed = role !== null || q.arm_width_cm !== undefined;
      if (!asked.length && !placed && q.show_in_pos === undefined && q.complete_without_arms === undefined && q.mix_seat_sizes === undefined && !q.accessory_seat_sizes && q.on_the_sofa === undefined) throw new Refusal('Say what to turn on or off.');
      for (const m of chosen) {
        const no = asked.find((s) => !(TAKES[m.category] ?? []).includes(s));
        if (no) throw new Refusal(`${m.name} is ${a(m)}, so it has no ${plain(no)}.`);
        if (q.complete_without_arms !== undefined && m.category !== 'SOFA') throw new Refusal(`${m.name} is ${a(m)}. Only a sofa can be complete without arms.`);
        if ((q.mix_seat_sizes !== undefined || q.accessory_seat_sizes) && m.category !== 'SOFA') throw new Refusal(`${m.name} is ${a(m)}. Only a sofa can mix seat sizes.`);
        if ((q.on_the_sofa !== undefined || placed) && m.category !== 'FABRIC_ACCESSORY') throw new Refusal(`${m.name} is ${a(m)}. Only a Sofa Accessory goes on a sofa.`);
        if (q.show_in_pos !== undefined && !isSingleSkuCategory(m.category)) throw new Refusal(`${m.name} is ${a(m)}, and has no Show in POS switch. Its sizes and compartments decide what the tablet sells.`);
      }

      const w = await world(k);
      const alone = chosen.length === 1;
      const edits = new Map([...new Set(chosen.map((m) => m.category))].map((c) => [c, { ...editsOf(w, c, on, off), ...(q.show_in_pos === undefined ? {} : { showInPos: q.show_in_pos }), ...(q.on_the_sofa === undefined ? {} : { onSofa: q.on_the_sofa }) }]));
      const works = await Promise.all(chosen.map(async (row) => {
        const { model: m, skus } = await live(k, row.id);
        const mine = edits.get(m.category) ?? NO_BULK_EDITS;
        const view = bulkView(bulkModelOf(m, skus), mine, w.ctx, alone);
        let { after } = view;
        const onSofa = readAccessoryOnSofa(after);
        if (m.category === 'FABRIC_ACCESSORY' && onSofa && asked.length) throw new Refusal(`${m.name} goes on the sofa, so it comes in the sofa's colours. Only one that is sold on its own has colours to choose.`);
        if (q.show_in_pos !== undefined && view.shown === null) throw new Refusal(`${m.name} goes on the sofa, so it has no Show in POS switch: it is sold with each sofa that has it under sofa_accessories. To sell it by itself, set on_the_sofa to false.`);
        if (q.complete_without_arms !== undefined) after = writeArmsOptional(after, q.complete_without_arms);
        if (q.mix_seat_sizes !== undefined) after = writeMixedSizes(after, q.mix_seat_sizes);
        for (const x of q.accessory_seat_sizes ?? []) {
          const mine = readSofaAccessoryIds(after).map((id) => ({ id, name: accessoryName(w, id), code: w.accessories.find((o) => o.id === id)?.model_code ?? '' }));
          const piece = pick(mine, x.accessory, (o) => [o.name, o.code], `Sofa Accessory of ${m.name}`);
          const all = ticked(after, 'sizes');
          const sizes = x.seat_sizes.map((s) => pick(all, s, spelled, `seat size of ${m.name}`));
          after = writeAccessorySizes(after, piece.id, all.every((s) => sizes.includes(s)) ? [] : all.filter((s) => sizes.includes(s)));
        }
        if (placed) {
          if (!onSofa) throw new Refusal(`${m.name} is sold on its own, so it has no place on a sofa. Set on_the_sofa to true first.`);
          const was = placementOf(m, after);
          const goes = role ?? was.role;
          if (goes !== 'arm' && q.arm_width_cm !== undefined) throw new Refusal(`${m.name} does not go on as an arm, so it has no arm width.`);
          after = { ...after, placement: goes === 'arm' ? { role: goes, armWidthCm: q.arm_width_cm ?? was.armWidthCm ?? DEFAULT_ARM_WIDTH_CM } : { role: goes } };
        }
        if (m.category === 'SOFA') {
          const offers = neededKindsOf(bulkOffered(readSofaAccessoryIds(after), w.ctx));
          const not = (Object.entries(mine.needed) as Array<[SofaAccessoryRole, boolean]>).find(([r, want]) => want && !offers.includes(r));
          if (not) throw new Refusal(`${m.name} offers no ${NEEDED_KIND_LABEL[not[0]].toLowerCase()}, so it cannot need one. Turn one on under sofa_accessories first.`);
        }
        // None left on is read by the tablet as "offer them all", for these.
        const none = m.category === 'SOFA' ? ['sizes'] as const : ['sizes', 'mattress_gaps', 'leg_heights', 'divan_heights'] as const;
        const emptied = asked.length && m.category !== 'FABRIC_ACCESSORY' ? none.find((s) => asked.includes(s) && ticked(view.before, s).length && !ticked(after, s).length) : undefined;
        if (emptied) throw new Refusal(`At least one of the ${plain(emptied)} of ${m.name} has to stay on: with none, the tablet offers them all.`);
        const plan: BulkPlan = bulkPlanOf({ ...view, after }, mine);
        const shown = view.shown === null ? null : { from: modelShownInPos(m.active, skus), to: view.shown };
        const added = ticked(after, 'compartments').filter((c) => !ticked(view.before, 'compartments').includes(c));
        return { m, before: view.before, after, shown, plan, newSkus: m.category === 'SOFA' ? added.filter((c) => !hasCompartmentSku({ model_code: m.model_code, skus }, c)) : [], added, offShelf: plan.shelve && m.category === 'SOFA' ? view.offShelf : [] };
      }));

      const doing = works.filter((x) => planChanges(x.plan) && linesOf(w, [x]).length);
      const skipped = new Map<string, string[]>();
      for (const x of works) for (const c of x.plan.skippedCompartments) skipped.set(c, [...(skipped.get(c) ?? []), x.m.name]);
      const stays = [...skipped].map(([c, names]) => `${c} stays off on ${names.join(', ')}, which ${names.length === 1 ? 'has' : 'have'} no SKU for it. Turned on for one sofa by itself, Houzs makes the SKU, without a price.`);
      if (!doing.length) throw new Refusal([skipped.size ? '' : `Nothing to change: ${saved(works.length)} ${works.length === 1 ? 'is' : 'are'} set this way already.`, ...stays].filter(Boolean).join(' '));
      const shelf = [...new Set(doing.flatMap((x) => x.offShelf))].map((id) => w.accessories.find((m) => m.id === w.ctx.accessorySkus.find((s) => s.id === id)?.model_id)?.name).filter((x): x is string => !!x);
      const news = doing.flatMap((x) => x.newSkus.map((c) => `${x.m.model_code}-${c}`));
      const bare = doing.filter((x) => x.m.category === 'FABRIC_ACCESSORY' && asked.length && !(x.plan.patch?.allowedOptions?.fabrics ?? x.m.allowed_options?.fabrics ?? []).length).map((x) => x.m.name);
      return {
        title: `Change the options of ${doing.length === 1 ? doing[0]!.m.name : `${doing.length} products`}`,
        lines: linesOf(w, doing),
        note: [
          news.length ? `Houzs makes ${news.length === 1 ? 'a new SKU' : 'new SKUs'}, ${news.join(', ')}, without a price. Set it in SKU Master, or the tablet does not offer it.` : doing.some((x) => x.added.length) ? 'The tablet offers a compartment only at the seat sizes it has a price for.' : '',
          ...stays, shelf.length ? `Also put on the POS, because a sofa here offers ${shelf.length === 1 ? 'it' : 'them'}: ${shelf.join(', ')}.` : '', bare.length ? `${bare.join(', ')} ${bare.length === 1 ? 'has' : 'have'} no colour ticked then, so every colour can be chosen.` : '',
        ].filter(Boolean).join(' ') || undefined,
        run: async (d) => saveAll(d, doing.map((x) => x.plan)),
      };
    },
  }),

  read({
    name: 'option_lists', title: 'See the option lists', area: 'Product options', who: MAINTAIN, may: opensMaintain,
    about: 'The lists product options come from: seat sizes, compartments, leg and divan heights, mattress gaps, bedframe and mattress sizes, brandings and supplier categories, with what each adds to the price.',
    hint: 'With a list and history, every earlier version of it.',
    args: { list: listArg.optional(), history: z.boolean().optional() },
    run: async (k, q) => {
      if (q.history && !q.list) throw new Refusal('Say which list\'s history.');
      const { now, since, next } = await versionsNow(k);
      const shown = (cfg: MaintenanceConfig, l: ListName): string[] => entriesOf(cfg, l).map((e) => sayEntry(cfg, l, e));
      const when = { in_force_since: since, a_change_waits_for: next };
      if (!q.history) return filled({ ...when, ...Object.fromEntries((q.list ? [q.list] : LIST_NAMES).map((l) => [l, shown(now, l)])) });
      const versions = (await historyOf(k)).map((h) => ({ from: h.effectiveFrom, saved: dayOf(h.createdAt), waiting: h.isPending ? 'Yes' : '', note: h.notes, entries: shown(h.config, q.list!) }));
      // Every save keeps all the lists: only the ones where this list became different.
      const own = versions.filter((v, i) => i === versions.length - 1 || JSON.stringify(v.entries) !== JSON.stringify(versions[i + 1]!.entries));
      return filled({ list: q.list, ...when, versions: own.slice(0, 40).map(filled), ...(own.length > 40 ? { older_versions: own.length - 40 } : {}) });
    },
  }),
  change({
    name: 'edit_option_list', title: 'Change an option list', area: 'Product options', who: MAINTAIN, may: opensMaintain,
    about: 'Adds options to one of the option lists, renames or moves them, changes what they add to the price, or switches them on or off. It can start on a later day.',
    hint: 'A new option is offered only by products it is turned on for (edit_product_options). To take one off the list use remove_from_option_list. A change that waits for a later day gets it too, so ask for it once.',
    args: {
      list: listArg, add: z.array(z.object({ name: name('The new option, e.g. "6" or "1A(LHF)"', 60), ...entry }).strict()).min(1).max(40).optional(),
      change: z.array(z.object({ name: name('The option as it is now', 60), new_name: name('What it is called from then on', 60).optional(), ...entry, on: z.boolean().optional() }).strict()).min(1).max(60).optional(), starts_on: startArg,
    },
    plan: async (k, q) => {
      if (!q.add && !q.change) throw new Refusal('Say what to add or change.');
      const date = startOf(q.starts_on);
      const all = await versionsNow(k);
      const was = listsOn(all, date);
      const cfg = structuredClone(was);
      const l = q.list;
      const { key, priced, sized } = infoOf(l);
      const unlisted = l === 'Brandings' && !maintValues(cfg.brandings).some((b) => b.trim());
      if (unlisted) cfg.brandings = await brandsInUse(k);
      let xs = [...entriesOf(cfg, l)];
      const free = (v: string): void => { const twin = xs.find((e) => same(valueOf(e), v)); if (twin) throw new Refusal(`${l} already has ${valueOf(twin)}${maintEntryActive(twin as MaintPoolEntry) ? '' : ', switched off: switch it on instead'}.`); };
      const lines: Line[] = [];
      const notes: string[] = unlisted && xs.length ? [`The list was empty, so the brands that products have go into it first: ${xs.map(valueOf).join(', ')}.`] : [];
      const touched: Renamed[] = [];
      const touch = (was: string, is: string): void => { const before = touched.find((t) => t.to === was); if (before) before.to = is; else touched.push({ from: was, to: is }); };
      const renames: Renamed[] = [];
      const measured: string[] = [];

      for (const c of q.change ?? []) {
        let i = xs.indexOf(pickEntry(xs, l, c.name));
        const old = valueOf(xs[i]!);
        const before = sayEntry(was, l, entriesOf(was, l).find((e) => valueOf(e) === old) ?? xs[i]!);
        const place = i + 1;
        const v = c.new_name ?? old;
        fits(l, v, v !== old, c);
        if (v !== old) {
          if (!same(v, old)) free(v);
          if (l === 'Sofa compartments') {
            if (date > today()) throw new Refusal('A compartment\'s code changes at once, everywhere. Leave starts_on out.');
            const used = (await skusOf(k, 'SOFA')).filter((s) => (s.code ?? '').toUpperCase().endsWith(`-${old.toUpperCase()}`)).length;
            if (used) throw new Refusal(`${old} is part of the code of ${used} SKU${used === 1 ? '' : 's'}, so its own code cannot change. Houzs renames only a compartment nothing uses yet. Its description can change.`);
            if (cfg.sofaCompartmentMeta?.[old]?.imageKey?.startsWith(PHOTOS)) notes.push(`The photo of ${old} has to be sent again for ${v}.`);
            cfg.sofaCompartmentMeta = renamedThere(cfg, { from: old, to: v }).sofaCompartmentMeta;
          } else {
            if (sized && cfg.sizeLabels?.[old] && !cfg.sizeLabels[v]) cfg.sizeLabels = { ...cfg.sizeLabels, [v]: cfg.sizeLabels[old]! };
            const used = await usedBy(k, l, old);
            if (used) notes.push(`${used} product${used === 1 ? ' has' : 's have'} ${old} on, and stop${used === 1 ? 's' : ''} offering it until ${v} is turned on for ${used === 1 ? 'it' : 'them'} (edit_product_options).`);
          }
          renames.push({ from: old, to: v });
          xs[i] = priced ? { ...(xs[i] as PricedOption), value: v } : maintEntryWithValue(xs[i] as MaintPoolEntry, v);
        }
        touch(old, v);
        xs[i] = hang(cfg, l, xs[i]!, c);
        if (c.size_name !== undefined || c.dimensions !== undefined) measured.push(v);
        if (c.on !== undefined) xs[i] = switched(l, xs[i]!, c.on);
        if (c.position !== undefined && c.position !== place) { xs = moveTo(xs, i, c.position); i = xs.findIndex((e) => valueOf(e) === v); lines.push({ what: `${v}, place in the list`, from: String(place), to: String(i + 1) }); }
        lines.push({ what: l, from: before, to: sayEntry(cfg, l, xs[i]!) });
        if (c.on === false) { const used = await usedBy(k, l, old); if (used) notes.push(`${used} product${used === 1 ? ' that has' : 's that have'} it on stop${used === 1 ? 's' : ''} offering ${old}.`); }
      }
      for (const n of q.add ?? []) {
        free(n.name);
        fits(l, n.name, true, n);
        const fresh: Entry = priced ? { value: n.name, priceSen: 0 } : n.name;
        const e = hang(cfg, l, fresh, { ...n, price_rm: n.price_rm || undefined });
        if (n.size_name !== undefined || n.dimensions !== undefined) measured.push(n.name);
        xs.push(e);
        touch(n.name, n.name);
        if (n.position !== undefined) xs = moveTo(xs, xs.length - 1, n.position);
        lines.push({ what: `New in ${l}`, from: '', to: sayEntry(cfg, l, e) });
        if (l === 'Sofa compartments' && !findModule(normalizeCompartmentCode(n.name))) notes.push(`The tablet has no drawing for ${n.name}, so nobody can put it on the canvas of a sofa yet.`);
      }
      (cfg as unknown as Record<string, unknown>)[key] = xs;
      const real = mustChange(lines);
      const other = l === 'Bedframe sizes' ? 'Mattress sizes' : 'Bedframe sizes';
      const both = measured.filter((v) => entriesOf(cfg, other).some((e) => valueOf(e) === v));
      if (both.length) notes.push(`${other} show the same name and dimensions for ${both.join(', ')}.`);
      if (q.add && infoOf(l).feeds) notes.push('A product offers it once it is turned on for that product (edit_product_options).');
      // A compartment is renamed by Houzs itself, in every version of the lists at once.
      const byHouzs = l === 'Sofa compartments' ? renames : [];
      const renamedOnly = byHouzs.length > 0 && !q.add && (q.change ?? []).every((c) => c.new_name && Object.keys(c).length === 2);
      const { saves, ...then } = savesFor(l, all, date, cfg, touched, byHouzs.length ? [] : renames, (c) => byHouzs.reduce(renamedThere, c));
      return {
        title: `Change ${l}${from(date)}`, lines: [...real, ...then.lines], note: [...notes, ...then.notes].filter(Boolean).join(' ') || undefined,
        run: async (d) => {
          for (const x of byHouzs) { await d.send({ to: 'houzs', method: 'POST', path: '/maintenance-config/sofa-compartments/rename', body: { ...x, apply: true } }); d.did(`${x.from} is called ${x.to}`); }
          if (!renamedOnly) await saveLists(d, saves, date);
        },
      };
    },
  }),
  change({
    name: 'remove_from_option_list', title: 'Take options off a list', area: 'Product options', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Takes options off one of the option lists, so that no product can offer them any more. Orders already placed keep them.',
    args: { list: listArg, names: z.array(name('The option', 60)).min(1).max(40), starts_on: startArg },
    plan: async (k, q) => {
      const date = startOf(q.starts_on);
      const all = await versionsNow(k);
      const was = listsOn(all, date);
      const xs = entriesOf(was, q.list);
      const gone = [...new Set(q.names.map((x) => pickEntry(xs, q.list, x)))];
      const lines = gone.map((e) => ({ what: q.list, from: sayEntry(was, q.list, e), to: '' }));
      const used = await Promise.all(gone.map(async (e) => ({ v: valueOf(e), n: await usedBy(k, q.list, valueOf(e)) })));
      const { saves, ...then } = savesFor(q.list, all, date, { ...was, [infoOf(q.list).key]: xs.filter((e) => !gone.includes(e)) }, gone.map((e) => ({ from: valueOf(e), to: valueOf(e) })));
      return {
        title: `Take ${gone.length === 1 ? valueOf(gone[0]!) : `${gone.length} options`} off ${q.list}${from(date)}`, lines: [...lines, ...then.lines],
        note: [...used.filter((u) => u.n).map((u) => `${u.n} product${u.n === 1 ? '' : 's'} offer${u.n === 1 ? 's' : ''} ${u.v} now, and stop${u.n === 1 ? 's' : ''}.`), ...then.notes].filter(Boolean).join(' ') || undefined,
        run: async (d) => saveLists(d, saves, date),
      };
    },
  }),

  change({
    name: 'set_product_photo', title: 'Put a photo on a product', area: 'Product options', who: MAINTAIN, may: opensMaintain,
    about: 'Puts a photo on a product\'s card in the Catalog, or on a sofa compartment, in place of the one there.',
    hint: 'First upload_link, for the photo.',
    args: { ...photoShape, photo_file: name('The file_id upload_link gave for the photo', 60) },
    plan: async (k, q) => {
      const p = await photoOf(k, q);
      const f = await k.file(q.photo_file);
      fitsHouzs(f);
      return {
        title: `Put a photo on ${p.called}`, lines: [{ what: 'Photo', from: p.now ? 'The one there now' : p.drawn ? 'Its drawing' : '', to: `"${f.name}"` }], note: ['It shows on every tablet.', alsoIn(daysOf(p.later('new')))].filter(Boolean).join(' '),
        run: async (d) => {
          const { photoKey } = await d.send<{ photoKey?: string }>({ to: 'houzs', method: 'POST', path: p.path, body: await asForm(f) });
          d.did('the photo is there today');
          if (!photoKey && p.later('new').length) throw new Error('Houzs did not say what it calls the photo');
          await saveLists(d, photoKey ? p.later(photoKey) : [], today());
        },
      };
    },
  }),
  change({
    name: 'delete_product_photo', title: 'Take a photo off a product', area: 'Product options', who: MAINTAIN, may: opensMaintain, removes: true,
    about: 'Takes the photo off a product, or off a sofa compartment, which shows its drawing again.',
    args: photoShape,
    plan: async (k, q) => {
      const p = await photoOf(k, q);
      if (!p.now) throw new Refusal(p.drawn ? 'That compartment has no photo: it shows its drawing.' : `${p.called} has no photo.`);
      return {
        title: `Take the photo off ${p.called}`, lines: [{ what: 'Photo', from: 'The one there now', to: p.path.startsWith('/maintenance-config') ? 'Its drawing' : '' }], note: alsoIn(daysOf(p.later())) || undefined,
        run: async (d) => {
          await d.send({ to: 'houzs', method: 'DELETE', path: p.path });
          d.did('the photo is off today');
          await saveLists(d, p.later(), today());
        },
      };
    },
  }),
];

/** Every brand written on a product: what the list starts from while it is empty. */
async function brandsInUse(k: Kit): Promise<string[]> {
  const [models, skus] = await Promise.all([modelsOf(k), k.houzs<{ products?: Array<{ branding?: string | null }> }>('/mfg-products')]);
  const seen = new Map<string, string>();
  for (const x of [...(skus.products ?? []), ...models]) { const b = (x.branding ?? '').trim(); if (b && !seen.has(b.toUpperCase())) seen.set(b.toUpperCase(), b); }
  return [...seen.values()].sort((x, y) => x.localeCompare(y));
}

/** Save each product, four at a time: its options, then its SKUs' place on the POS. */
async function saveAll(d: Doing, plans: BulkPlan[]): Promise<string | void> {
  const made: string[] = [];
  const failed: string[] = [];
  const save = async (p: BulkPlan): Promise<void> => {
    if (p.patch) {
      const r = await d.send<{ autoCreatedSkus?: string[]; autoCreateFailed?: string[] }>({ to: 'houzs', method: 'PATCH', path: `/product-models/${encodeURIComponent(p.id)}`, body: p.patch });
      made.push(...(r.autoCreatedSkus ?? []));
      failed.push(...(r.autoCreateFailed ?? []));
      if (p.shelve?.skuIds.length && plans.length === 1) d.did('its options are saved');
    }
    for (const id of p.shelve?.skuIds ?? []) await d.send({ to: 'houzs', method: 'PATCH', path: `/mfg-products/${encodeURIComponent(id)}`, body: { posActive: p.shelve!.on } });
    if (plans.length > 1) d.did(`${p.name} is saved`);
  };
  for (let i = 0; i < plans.length; i += 4) {
    const bad = (await Promise.allSettled(plans.slice(i, i + 4).map(save))).find((x) => x.status === 'rejected');
    if (bad) throw bad.reason;
  }
  return [made.length ? `New SKUs without a price: ${made.join(', ')}.` : '', failed.length ? `Houzs could not make ${failed.join(', ')}: make ${failed.length === 1 ? 'it' : 'them'} in SKU Master.` : ''].filter(Boolean).join(' ') || undefined;
}
