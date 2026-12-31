// ----------------------------------------------------------------------------
// The catalogue for the AI Connector: the products the tablet shows, and all a product can be
// ordered with, read from Houzs as the Catalog and the configurator read it
// (packages/shared/src/pos/catalogue.ts has the rules).
// ----------------------------------------------------------------------------

import {
  ORDINARY_SOFA_TIER, comboChargedPrices, resolveFabricTierOverride,
  type FabricTierAddonConfig, type FabricTierModelOverride, type SofaComboRow, type SofaPriceTier,
} from '@2990s/shared';
import {
  MFG_SIZE_CODE_TO_LIB, bedframeOptionsOf, modelOf, sizesOf, sofaLegsOf, sofaModelOf,
  type BedframeOptionRow, type FabricColourRow, type FabricLibraryRow, type MfgCatalogApiRow, type MfgCatalogCategory, type ProductSizeRow, type SofaLegOption, type SofaModelData,
  type SpecialAddonRow,
} from '@2990s/shared/pos/catalogue';
import { colourCardText, groupFabricSeries, type FabricSeriesName } from '@2990s/shared/pos/fabric-series-groups';
import { sizeLabel } from '@2990s/shared/pos/rule-targets';
import { readAccessoryOnSofa, readSofaAccessoryIds } from '@2990s/shared/pos/sofa-accessories';
import { comboTierPricesOf, type ComboTierPricesWire } from '@2990s/shared/pos/sofa-price-tiers';
import type { SofaQuickPickLayout } from '@2990s/shared/pos/sofa-quick-pick-layout';
import { missingVariantAxes } from '@2990s/shared/so-variant-rule';
import { Refusal, pick, same, type Kit } from './kit';

export const CATEGORY_NAME: Record<MfgCatalogCategory, string> = {
  SOFA: 'Sofa', MATTRESS: 'Mattress', BEDFRAME: 'Bedframe', ACCESSORY: 'Accessory', FABRIC_ACCESSORY: 'Sofa Accessory', SERVICE: 'Service',
};
/** The bed sizes that can be ordered, as sizeLabel names them. */
export const BED_SIZES = ['King', 'Queen', 'Single', 'Super Single', 'Super King'] as const;
export const SIZE_NAME: Record<string, string> = Object.fromEntries(Object.entries(MFG_SIZE_CODE_TO_LIB).map(([code, id]) => [id, sizeLabel(code)]));

/** The catalogue's rows: all that is on the POS, or one SKU, or every SKU of a Model. */
export const rowsOf = async (k: Kit, params: Record<string, string> = {}): Promise<MfgCatalogApiRow[]> => {
  const qs = new URLSearchParams(params).toString();
  return (await k.houzs<{ products?: MfgCatalogApiRow[] }>(`/pos-pools/mfg-catalog${qs ? `?${qs}` : ''}`)).products ?? [];
};

/** One card of the Catalog: a Model, or a product that comes in one form only. */
export interface Card { name: string; code: string; category: MfgCatalogCategory; modelId: string | null; row: MfgCatalogApiRow }
const PER_MODEL: MfgCatalogCategory[] = ['SOFA', 'MATTRESS', 'BEDFRAME'];

/** What the Catalog shows. A Sofa Accessory that goes on a sofa has no card: it is chosen on the sofa. */
export async function cards(k: Kit): Promise<Card[]> {
  const byKey = new Map<string, Card>();
  for (const row of await rowsOf(k)) {
    const model = modelOf(row);
    if (model?.active === false || (row.category === 'FABRIC_ACCESSORY' && readAccessoryOnSofa(model?.allowed_options))) continue;
    const whole = PER_MODEL.includes(row.category) && model;
    const key = whole ? model.id : row.id;
    if (!byKey.has(key)) byKey.set(key, { name: whole ? model.name : row.name, code: whole ? model.model_code : row.code, category: row.category, modelId: row.model_id, row });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export const pickCard = async (k: Kit, asked: string): Promise<Card> => pick(await cards(k), asked, (c) => [c.name, c.code, c.row.code, c.modelId, c.row.id], 'product in the Catalog');

/** The lists and the prices of Products › Maintenance, as they are in force today. */
export const maintenance = async (k: Kit): Promise<Record<string, unknown>> =>
  (await k.houzs<{ data: Record<string, unknown> | null }>('/maintenance-config/resolved?scope=master')).data ?? {};

/* ── fabrics ──────────────────────────────────────────────────────────────── */

export interface Fabrics { library: FabricLibraryRow[]; colours: FabricColourRow[]; names: FabricSeriesName[] }
export async function fabrics(k: Kit): Promise<Fabrics> {
  const [{ fabrics: library }, { colours }, { fabrics: names }] = await Promise.all([
    // priceLevels: this reader knows all six (a POS from before 2026-12-27 is told four).
    k.houzs<{ fabrics?: FabricLibraryRow[] }>('/fabric-library?priceLevels=6'), k.houzs<{ colours?: FabricColourRow[] }>('/fabric-colours?priceLevels=6'),
    k.houzs<{ fabrics?: FabricSeriesName[] }>('/fabric-tracking/lite'),
  ]);
  return { library: library ?? [], colours: colours ?? [], names: names ?? [] };
}

/** A fabric as a line of an order carries it. `colourId` null: the colour is confirmed later (KIV). */
export interface Fabric {
  fabricId: string; fabricLabel: string; colourId: string | null; colourLabel: string | null; colourHex: string | null; sofaTier: string | null; bedframeTier: string | null;
}
export interface Series { label: string; colours: Array<{ fabric: FabricLibraryRow; colour: FabricColourRow; card: string }> }

/** The series a product comes in, by the names of the Fabrics table, each with its colours. `only`: the colours the Model allows. */
export function seriesOf({ library, colours, names }: Fabrics, only: readonly string[] | null): Series[] {
  const allowed = only && new Set(only);
  const byId = new Map(library.filter((f) => f.active).map((f) => [f.id, f]));
  const on = colours.filter((c) => c.active && byId.has(c.fabricId) && (!allowed || allowed.has(c.colourId))).sort((a, b) => a.sortOrder - b.sortOrder);
  const used = new Set(on.map((c) => c.fabricId));
  const grouped = groupFabricSeries([...byId.values()].filter((f) => used.has(f.id)).sort((a, b) => a.sortOrder - b.sortOrder), on, names);
  return grouped.series.map((s) => ({
    label: s.label,
    colours: (grouped.coloursBySeries.get(s.id) ?? []).flatMap((chip) => {
      const colour = on.find((c) => c.fabricId === chip.fabricId && c.colourId === chip.colourId);
      return colour ? [{ fabric: byId.get(colour.fabricId)!, colour, card: colourCardText(colour) }] : [];
    }),
  })).filter((s) => s.colours.length);
}

/** The fabric and colour a person means, among those the product comes in. With a series and no colour, the colour stays open. */
export function pickFabric(series: Series[], asked: { fabric?: string; colour?: string }): Fabric | null {
  if (!asked.fabric && !asked.colour) return null;
  if (!series.length) throw new Refusal('This product has no fabric switched on in Modular, so none can be chosen yet.');
  const all = series.flatMap((s) => s.colours.map((c) => ({ ...c, label: s.label })));
  const as = (x: (typeof all)[number], open = false): Fabric => ({
    fabricId: x.fabric.id, fabricLabel: x.label, colourId: open ? null : x.colour.colourId, colourLabel: open ? null : x.card, colourHex: open ? null : x.colour.swatchHex,
    sofaTier: x.fabric.sofaTier, bedframeTier: x.fabric.bedframeTier,
  });
  const names = (x: (typeof all)[number]) => [x.colour.colourId, x.card, x.colour.label];
  // "EM-01" or "EM-01 Pearl" is a colour, whichever of the two it was sent as.
  const said = asked.colour ?? asked.fabric!;
  const exact = all.filter((x) => (!asked.colour || !asked.fabric || same(x.label, asked.fabric) || same(x.fabric.label, asked.fabric)) && names(x).some((n) => n && same(n, said)));
  if (exact.length === 1) return as(exact[0]!);
  if (!asked.fabric) return as(pick(all, asked.colour!, names, 'colour'));
  const s = pick(series, asked.fabric, (x) => [x.label, ...new Set(x.colours.map((c) => c.fabric.label))], 'fabric');
  if (!asked.colour) return as({ ...s.colours[0]!, label: s.label }, true);
  return as({ ...pick(s.colours, asked.colour, (x) => [x.colour.colourId, x.card, x.colour.label], `colour of ${s.label}`), label: s.label });
}

/* ── what changes a price ─────────────────────────────────────────────────── */

export interface Addons { config: FabricTierAddonConfig; model: Map<string, FabricTierModelOverride>; compartment: Map<string, FabricTierModelOverride> }
/** The Fabric Add-on: its two amounts, and those a Model or a compartment has of its own. */
export async function fabricAddons(k: Kit): Promise<Addons> {
  const [config, models, compartments] = await Promise.all([
    k.houzs<FabricTierAddonConfig>('/fabric-tier-addon'), k.houzs<Array<{ modelId: string } & FabricTierModelOverride>>('/fabric-tier-addon/special'),
    k.houzs<Array<{ compartmentId: string } & FabricTierModelOverride>>('/fabric-tier-addon/compartment-special'),
  ]);
  const own = (r: FabricTierModelOverride): FabricTierModelOverride => ({ tier2Delta: r.tier2Delta, tier3Delta: r.tier3Delta });
  return { config, model: new Map(models.map((r) => [r.modelId, own(r)])), compartment: new Map(compartments.map((r) => [r.compartmentId, own(r)])) };
}
export const overrideFor = (a: Addons, modelId: string | null, modules: string[]): FabricTierModelOverride | null =>
  resolveFabricTierOverride(modules, (modelId && a.model.get(modelId)) || null, a.compartment);

/** Every Special Add-on, on or off. 2990's own API (local work) has no compartment prices. */
export const specialAddons = async (k: Kit): Promise<SpecialAddonRow[]> =>
  ((await k.houzs<{ addons?: Array<SpecialAddonRow> }>('/special-addons')).addons ?? []).map((a) => ({ ...a, compartmentPrices: a.compartmentPrices ?? [] }));

/** A combo as Houzs keeps it. Prices in sen, by seat height; at Price 2, and in `tierPrices` at the others. */
export interface ComboWire {
  id: string; baseModel: string; modules: string[][]; accessories?: Array<{ modelId: string; qty: number }>; tier: SofaPriceTier | null; customerId: string | null; label: string | null;
  pricesByHeight?: Record<string, number | null>; sellingPricesByHeight: Record<string, number | null>; pwpPricesByHeight?: Record<string, number | null>; tierPrices?: ComboTierPricesWire | null;
  effectiveFrom: string; deletedAt: string | null; notes?: string; createdAt?: string;
}
/** …and as the pricing engine reads it. */
export const comboForPrice = (r: ComboWire): SofaComboRow =>
  ({ ...r, pricesByHeight: comboChargedPrices(r.sellingPricesByHeight, r.pricesByHeight ?? {}), tierPrices: comboTierPricesOf(r.tierPrices) }) as SofaComboRow;

export const COMBOS = '/pos-pools/sofa-combos';
/** The combos of one sofa Model, or of all. */
export const comboRows = async (k: Kit, baseModel?: string | null): Promise<ComboWire[]> => (await k.houzs<{ rules?: ComboWire[] }>(
  `${COMBOS}?${new URLSearchParams({ ...(baseModel ? { baseModel } : {}), customerId: '__all__', includeAccessories: '1', ordinaryTier: ORDINARY_SOFA_TIER })}`)).rules ?? [];
/** Every version there has been of one combo, newest first: a save adds one, with an id of its own. */
export const comboVersions = async (k: Kit, c: Pick<ComboWire, 'baseModel' | 'modules'> & Partial<ComboWire>): Promise<ComboWire[]> => (await k.houzs<{ rules?: ComboWire[] }>(`${COMBOS}/history?${new URLSearchParams({
  baseModel: c.baseModel, modules: JSON.stringify(c.modules), ...(c.accessories?.length ? { accessories: JSON.stringify(c.accessories) } : {}), ...(c.tier ? { tier: c.tier } : {}), ...(c.customerId ? { customerId: c.customerId } : {}),
})}`)).rules ?? [];

/* ── one product, with all it can be ordered with ─────────────────────────── */

export interface QuickPick { id: string; label: string | null; modules: string[][]; layout?: SofaQuickPickLayout | null; depth: string; baseModel: string; mine: boolean }
export type Product = { card: Card; specials: SpecialAddonRow[] } & (
  | { kind: 'sofa'; model: SofaModelData; legs: SofaLegOption[]; combos: SofaComboRow[]; quickPicks: QuickPick[]; series: Series[] }
  | { kind: 'mattress'; sizes: ProductSizeRow[]; rows: MfgCatalogApiRow[] }
  | { kind: 'bedframe'; sizes: ProductSizeRow[]; rows: MfgCatalogApiRow[]; options: BedframeOptionRow[]; series: Series[] }
  | { kind: 'accessory'; priceSen: number | null; series: Series[] }
  | { kind: 'flat'; priceSen: number | null }
);

/** Quick Picks of a sofa: the ones everyone sees, then this person's own. */
export async function quickPicksOf(k: Kit, baseModel: string): Promise<QuickPick[]> {
  const qs = new URLSearchParams({ baseModel, includeAccessories: '1' });
  const [all, mine] = await Promise.all(['/sofa-quick-picks', '/personal-quick-picks'].map((path) => k.houzs<{ picks?: Array<Omit<QuickPick, 'mine'>> }>(`${path}?${qs}`)));
  return [...(all!.picks ?? []).filter((p) => p.baseModel === baseModel).map((p) => ({ ...p, mine: false })), ...(mine!.picks ?? []).map((p) => ({ ...p, mine: true }))];
}
/** What the combos, Quick Picks and fabric rules of a sofa are kept under. */
export const baseOf = (row: MfgCatalogApiRow): string => (row.base_model ?? modelOf(row)?.model_code ?? '').trim();

/** Everything about a sofa Model, whether or not its card is on the POS. */
export async function sofaModel(k: Kit, row: MfgCatalogApiRow): Promise<{ model: SofaModelData; legs: SofaLegOption[]; combos: SofaComboRow[]; quickPicks: QuickPick[] }> {
  const m = modelOf(row);
  if (!m) throw new Refusal(`${row.name} has no Model yet, so it cannot be built. Set it up in Houzs ERP first.`);
  const [skus, accessories, config, combos, quickPicks] = await Promise.all([
    rowsOf(k, { baseModel: m.model_code, category: 'SOFA' }),
    Promise.all(readSofaAccessoryIds(m.allowed_options).map(async (id) => ({ id, rows: await rowsOf(k, { modelId: id }) }))),
    maintenance(k), comboRows(k, baseOf(row)), quickPicksOf(k, baseOf(row)),
  ]);
  return { model: sofaModelOf(m, skus, accessories, config), legs: sofaLegsOf(m.allowed_options, config), combos: combos.map(comboForPrice), quickPicks };
}

export async function productOf(k: Kit, card: Card): Promise<Product> {
  const model = modelOf(card.row);
  const allowed = model?.allowed_options ?? null;
  const specials = async (): Promise<SpecialAddonRow[]> => {
    const ticked = new Set(allowed?.specials ?? []);
    return ticked.size ? (await specialAddons(k)).filter((a) => a.active && ticked.has(a.code) && a.categories.map((c) => c.toUpperCase()).includes(card.category)) : [];
  };
  if (card.category === 'SOFA') {
    const [rest, all, extra] = await Promise.all([sofaModel(k, card.row), fabrics(k), specials()]);
    return { kind: 'sofa', card, specials: extra, ...rest, series: seriesOf(all, rest.model.fabricIds) };
  }
  if (card.category === 'MATTRESS' || card.category === 'BEDFRAME') {
    const rows = card.modelId ? await rowsOf(k, { modelId: card.modelId }) : [card.row];
    const sizes = sizesOf(rows, allowed);
    if (card.category === 'MATTRESS') return { kind: 'mattress', card, sizes, rows, specials: await specials() };
    const [all, config, extra] = await Promise.all([fabrics(k), maintenance(k), specials()]);
    return { kind: 'bedframe', card, sizes, rows, specials: extra, options: bedframeOptionsOf(allowed, config), series: seriesOf(all, allowed?.fabrics ?? []) };
  }
  // No colours ticked on a Sofa Accessory sold on its own: it comes in all of them.
  if (card.category === 'FABRIC_ACCESSORY') {
    return { kind: 'accessory', card, specials: [], priceSen: card.row.sell_price_sen, series: seriesOf(await fabrics(k), allowed?.fabrics?.length ? allowed.fabrics : null) };
  }
  return { kind: 'flat', card, specials: [], priceSen: card.row.sell_price_sen };
}

/** The choices an item of an order is still without, in words. */
export const openChoices = (group: string | null | undefined, variants: Record<string, unknown> | null | undefined): string[] =>
  missingVariantAxes(group, variants ?? null).map((a) => (a.label === 'Fabrics' ? 'fabric and colour' : a.label.toLowerCase()));
