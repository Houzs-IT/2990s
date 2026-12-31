// ----------------------------------------------------------------------------
// The catalogue as Houzs sends it (GET /pos-pools/mfg-catalog, /maintenance-config), and what
// a product can be ordered with: its sizes, its sofa modules, legs, gaps, divans and Sofa
// Accessories. Pure, so that the tablet and the AI Connector offer exactly the same things
// (owner 2026-12-25). The POS reads it through its lib/queries.ts hooks.
//
// COST STRIP (#625): the endpoint emits SELLING fields only. It never sends base_price_sen /
// cost_price_sen, and seat_height_prices arrives with its per-height cost removed, so nothing
// here can fall back to, or leak, a cost.
// ----------------------------------------------------------------------------

import {
  ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, bedframePriceAt, normalizeCompartmentCode, sofaModulePricesFromSkus, type PosTierPrices, type SofaPriceTier,
} from '../index';
import {
  DEFAULT_ARM_WIDTH_CM, guessAccessoryRole, readAccessoryOnSofa, readAccessoryPlacement, readSofaAccessoriesNeeded, type SofaAccessoryOption,
} from './sofa-accessories';
import { readArmsOptional } from './sofa-arms-optional';
import { readAccessorySizes, readMixedSizes } from './sofa-mixed-sizes';
import type { SeatHeightPrice } from './seat-height-selling';

/* ── the rows ─────────────────────────────────────────────────────────────── */

export type MfgCatalogCategory = 'SOFA' | 'BEDFRAME' | 'MATTRESS' | 'ACCESSORY' | 'FABRIC_ACCESSORY' | 'SERVICE';

/** A Model's allowed_options JSONB. All keys optional; each consumer reads what it needs. */
export type MfgAllowedOptions = {
  fabrics?: string[];
  specials?: string[];
  sizes?: string[];
  gaps?: string[];
  leg_heights?: string[];
  divan_heights?: string[];
  total_heights?: string[];
  compartments?: string[];
};

export interface MfgCatalogApiRow {
  id:                 string;
  code:               string;
  name:               string;
  category:           MfgCatalogCategory;
  description:        string | null;
  branding:           string | null;
  size_label:         string | null;
  size_code:          string | null;
  sell_price_sen:     number | null;
  pwp_price_sen:      number | null;
  /** A bedframe's prices at the levels besides Price 2 (owner 2026-12-27). */
  pos_tier_prices?:   PosTierPrices | null;
  seat_height_prices: SeatHeightPrice[] | null;
  included_addons:    { addonId: string; qty: number }[] | null;
  base_model:         string | null;
  model_id:           string | null;
  retail_product_id:  string | null;
  status:             string;
  pos_active:         boolean | null;
  product_models:     {
    id:              string;
    name:            string;
    model_code:      string;
    photo_url:       string | null;
    active:          boolean;
    allowed_options: MfgAllowedOptions | null;
  } | null;
}

/** Houzs sends the Model as an object; an older answer had it in a list. */
export const modelOf = (row: MfgCatalogApiRow | null | undefined): MfgCatalogApiRow['product_models'] =>
  (Array.isArray(row?.product_models) ? row.product_models[0] : row?.product_models) ?? null;

export interface FabricLibraryRow {
  id: string;
  label: string;
  tier: string;
  defaultSurcharge: number;
  active: boolean;
  sortOrder: number;
  // The fabric ADD-ON's level per context (migration 0124), PRICE_1/2/3.
  // Distinct from the display `tier` ('standard'/'premium').
  sofaTier: string | null;
  bedframeTier: string | null;
  /** The Price 1-6 a sofa in this series sells at while its colour is open
   *  (owner 2026-12-25). null = the ordinary one, Price 2. */
  sofaPriceTier?: SofaPriceTier | null;
  /** The same for a bedframe, set apart from the sofa's (owner 2026-12-27). */
  bedframePriceTier?: SofaPriceTier | null;
}
export interface FabricColourRow {
  fabricId: string;
  colourId: string;
  label: string;
  /** The showroom swatch card's name - the fabric's whole Description in the
   *  Fabrics table ("HOME-01 Cream" on BROWNIE-01). Houzs sends it for the POS
   *  picker only; null when the Description is blank or just the code, or
   *  from a Houzs that does not send it yet. */
  cardName?: string | null;
  swatchHex: string | null;
  /** The Price 1-6 a sofa in this colour sells at (owner 2026-12-25). null =
   *  the ordinary one, Price 2. */
  sofaPriceTier?: SofaPriceTier | null;
  bedframePriceTier?: SofaPriceTier | null;
  active: boolean;
  sortOrder: number;
}

/** One option of the Maintenance lists that carries a price. */
export interface CfgPricedOption { value: string; priceSen?: number; sellingPriceSen?: number; active?: boolean }
const isOn = (o: { active?: boolean }): boolean => o.active !== false;

/* ── sizes: a mattress or a bedframe ──────────────────────────────────────── */

/** Maps mfg_products.size_code → size_library.id. Only the 4 standard bed sizes can be
 *  ordered on the tablet; SK/SP/7FT etc. are ignored until size_library is extended. */
export const MFG_SIZE_CODE_TO_LIB: Record<string, string> = {
  K: 'king', Q: 'queen', S: 'single', SS: 'super-single',
};
const SIZE_ID_TO_MFG: Record<string, string> = Object.fromEntries(Object.entries(MFG_SIZE_CODE_TO_LIB).map(([code, id]) => [id, code]));
/** size_library.id → mfg size_code (UPPERCASE). The booked SKU's size_code equals this. */
export const sizeIdToMfgCode = (sizeId: string | null | undefined): string | null => (sizeId ? (SIZE_ID_TO_MFG[sizeId] ?? null) : null);
/** The size_codes a POS line can carry (each maps to a size_library id). */
export const POS_PICKABLE_SIZE_CODES: ReadonlySet<string> = new Set(Object.keys(MFG_SIZE_CODE_TO_LIB));

/** One size of a product, at its SELLING price in whole MYR. A size with no selling price
 *  has 0 here, never its cost, and is not sold. pwpPrice null / 0 = not eligible as a PWP reward. */
export interface ProductSizeRow {
  sizeId: string; active: boolean; price: number; pwpPrice: number | null;
  /** A bedframe's prices in fabrics of other levels than Price 2, whose prices are the two
   *  above. A level it has none at is not here, and it is not sold in those fabrics. */
  levels?: Partial<Record<SofaPriceTier, { price: number; pwpPrice: number | null }>>;
}

/** A bedframe size as a fabric of one level sells it (owner 2026-12-27). price 0 = not sold in it. */
export const sizeAtLevel = <S extends Pick<ProductSizeRow, 'price' | 'pwpPrice' | 'levels'>>(size: S, tier: SofaPriceTier): S =>
  (tier === ORDINARY_SOFA_TIER ? size : { ...size, price: size.levels?.[tier]?.price ?? 0, pwpPrice: size.levels?.[tier]?.pwpPrice ?? null });

const wholeRM = (sen: number): number => Math.round(sen / 100);
/** A bedframe SKU's prices at the levels besides Price 2, in whole MYR. */
export const levelsOf = (sku: Pick<MfgCatalogApiRow, 'pos_tier_prices'>): ProductSizeRow['levels'] =>
  Object.fromEntries(SOFA_PRICE_TIERS.flatMap((tier) => {
    const { sellSen, pwpSen } = tier === ORDINARY_SOFA_TIER ? { sellSen: 0, pwpSen: 0 } : bedframePriceAt(sku, tier);
    return sellSen > 0 ? [[tier, { price: wholeRM(sellSen), pwpPrice: pwpSen > 0 ? wholeRM(pwpSen) : null }]] : [];
  }));
/** The sizes on offer among a Model's SKUs: on the POS, and ticked in Modular when any are. */
export function sizesOf(siblings: readonly MfgCatalogApiRow[], allowed: MfgAllowedOptions | null): ProductSizeRow[] {
  const ticked = allowed?.sizes?.length ? new Set(allowed.sizes.map((s) => s.toUpperCase())) : null;
  return siblings.flatMap((s) => {
    const code = (s.size_code ?? '').toUpperCase();
    if (!(code in MFG_SIZE_CODE_TO_LIB) || s.pos_active === false || (ticked && !ticked.has(code))) return [];
    return [{
      sizeId: MFG_SIZE_CODE_TO_LIB[code]!, active: s.status === 'ACTIVE',
      price: s.sell_price_sen != null ? wholeRM(s.sell_price_sen) : 0, pwpPrice: s.pwp_price_sen ? wholeRM(s.pwp_price_sen) : null,
      ...(s.category === 'BEDFRAME' ? { levels: levelsOf(s) } : {}),
    }];
  });
}

/* ── legs, gaps and divans ────────────────────────────────────────────────── */

export interface BedframeOptionRow {
  id: string;
  kind: string;
  value: string;
  surcharge: number;
  sortOrder: number;
}
export interface SofaLegOption { value: string; surcharge: number }

const surchargeOf = (o: CfgPricedOption): number => Math.round(o.sellingPriceSen ?? 0) / 100;
/** A Model that ticks none offers them all. */
const gate = (pool: string[] | undefined): Set<string> | null => ((pool?.length ?? 0) > 0 ? new Set(pool) : null);

/** The gaps, leg heights and divan heights of a bedframe: what Maintenance has on, and the Model allows. */
export function bedframeOptionsOf(allowed: MfgAllowedOptions | null, config: unknown): BedframeOptionRow[] {
  const cfg = (config ?? {}) as { gaps?: Array<string | CfgPricedOption>; legHeights?: CfgPricedOption[]; divanHeights?: CfgPricedOption[] };
  const rows: BedframeOptionRow[] = [];
  const put = (value: string, kind: string, surcharge: number) => rows.push({ id: value, kind, value, surcharge, sortOrder: rows.length });
  const gaps = gate(allowed?.gaps);
  for (const g of cfg.gaps ?? []) {
    const value = typeof g === 'string' ? g : g?.value;
    if (value && (typeof g === 'string' || isOn(g)) && (!gaps || gaps.has(value))) put(value, 'gap', 0);
  }
  const priced = (list: CfgPricedOption[] | undefined, kind: string, pool: string[] | undefined) => {
    const allow = gate(pool);
    for (const o of list ?? []) if (o?.value && isOn(o) && (!allow || allow.has(o.value))) put(o.value, kind, surchargeOf(o));
  };
  priced(cfg.legHeights, 'leg_height', allowed?.leg_heights);
  priced(cfg.divanHeights, 'divan_height', allowed?.divan_heights);
  return rows;
}

/** The leg heights of a sofa. A Model whose list is there but empty offers none; one with no list offers them all. */
export function sofaLegsOf(allowed: MfgAllowedOptions | null, config: unknown): SofaLegOption[] {
  const list = (config as { sofaLegHeights?: CfgPricedOption[] } | null)?.sofaLegHeights ?? [];
  const allow = Array.isArray(allowed?.leg_heights) ? new Set(allowed.leg_heights) : null;
  return list.filter((o) => o?.value && isOn(o) && (!allow || allow.has(o.value))).map((o) => ({ value: o.value, surcharge: surchargeOf(o) }));
}

/* ── a sofa Model ─────────────────────────────────────────────────────────── */

export interface SofaCompartmentRow {
  /** Raw code as commander typed it (canonical parens form, e.g. '1A(LHF)'). */
  code:        string;
  /** Canonicalized code (parens form) — matches shared SOFA_MODULES.id. */
  normalizedCode: string;
  /** Free-text label for the palette card. */
  label:       string;
  /** Per-Model module SELLING price in sen (1 RM = 100), from this Model's
   *  module SKU `sell_price_sen`. 0 = unpriced (no SKU price set yet). */
  priceSen:    number;
  /** The picture's own key in Maintenance, when it has one. */
  imageKey?:   string;
  /** POS palette group (1-seater / 2-seater / Corner / L-Shape / Accessory / Other). */
  group:       'Other' | '1-seater' | '2-seater' | 'Corner' | 'L-Shape' | 'Accessory';
}

export interface SofaModelData {
  /** Compartments commander ticked on this Model, intersected with the master
   *  compartment pool. */
  compartments: SofaCompartmentRow[];
  /** Raw per-module SELLING rows for this Model (code + flat sell_price_sen +
   *  per-(size,tier) seat_height_prices). The price book of one seat size is built
   *  from these (sofaModulePriceBookFromSkus); the read itself stays depth-agnostic. */
  sellingRows: Array<{
    code: string;
    sellPriceSen: number | null;
    seatHeightPrices: SeatHeightPrice[] | null;
  }>;
  /** Seat-size inches commander ticked (24/26/28/30/32/35). */
  sizes:        string[];
  /** Leg height options ticked (subset of master pool). */
  legHeights:   string[];
  /** Special options ticked. */
  specials:     string[];
  /** Fabric COLOUR codes ticked on this Model (allowed_options.fabrics, e.g.
   *  'CG-002'). Empty = no fabrics enabled → picker shows "No fabrics enabled".
   *  Map these → their series via fabric_colours, then filter the colour swatches. */
  fabricIds:    string[];
  /** Sofa Accessories this Model offers on the canvas (allowed_options.
   *  sofa_accessories), each resolved to its sellable SKU — ./sofa-accessories.ts.
   *  One no longer sold (SKU or Model inactive) is left out. */
  accessories:  SofaAccessoryOption[];
  /** The ones that do for what each sofa must carry before it can be ordered:
   *  every piece of `accessories` of a kind ticked in allowed_options.
   *  sofa_accessories_needed — alternatives within a kind; empty = nothing. */
  accessoriesNeeded: SofaAccessoryOption[];
  /** Modular › Complete without arms (allowed_options.arms_optional): a sofa
   *  of this Model needs no arm at each end before it can be ordered —
   *  ./sofa-arms-optional.ts. Absent = it does. */
  armsOptional?: boolean;
  /** Modular › Mix seat sizes: each compartment can have a size of its own —
   *  ./sofa-mixed-sizes.ts. Absent = one size throughout. */
  mixedSizes?: boolean;
  /** The Model row that resolved (so caller can show Model name / branding). */
  modelId:      string;
  modelName:    string;
  modelCode:    string;
}
/** The two fields a price is worked out from. */
export type SofaCustomizerData = SofaModelData;

/** Classify a compartment code into a POS palette group. */
export function classifyCompartmentCode(rawCode: string): SofaCompartmentRow['group'] {
  const norm = rawCode.trim();
  if (/^L[-(]/i.test(norm) || /^L$/i.test(norm)) return 'L-Shape';
  if (/^CNR$/i.test(norm) || /^CORNER/i.test(norm)) return 'Corner';
  if (/^STOOL|^Console|^WC-|^HEADREST/i.test(norm)) return 'Accessory';
  if (/^2/.test(norm)) return '2-seater';
  if (/^1/.test(norm)) return '1-seater';
  return 'Other';
}

/** A sofa Model with everything it can be ordered with.
 *  `skus`: all its module SKUs. `accessoryRows`: the SKUs of each accessory Model it ticks, or null where that
 *  read failed: `known` (what was offered before) then stands in, so that a failed read never empties the canvas. */
export function sofaModelOf(
  model: NonNullable<MfgCatalogApiRow['product_models']>, skus: readonly MfgCatalogApiRow[],
  accessoryRows: ReadonlyArray<{ id: string; rows: readonly MfgCatalogApiRow[] | null }>, config: unknown, known: readonly SofaAccessoryOption[] = [],
): SofaModelData {
  const sellingRows = skus.map((r) => ({ code: r.code, sellPriceSen: r.sell_price_sen, seatHeightPrices: r.seat_height_prices }));
  const modulePrices = sofaModulePricesFromSkus(sellingRows, model.model_code);
  const allowed = model.allowed_options ?? {};
  const meta = (config as { sofaCompartmentMeta?: Record<string, { imageKey?: string; description?: string }> } | null)?.sofaCompartmentMeta ?? {};
  const offered = accessoryRows.flatMap(({ id, rows }): SofaAccessoryOption[] => {
    if (!rows) return known.filter((a) => a.modelId === id);
    const r = rows.find((x) => x.status === 'ACTIVE' && x.product_models?.active !== false);
    const accModel = r?.product_models;
    // Switched off "On the sofa" in Modular: it sells on its own instead.
    if (!r || !accModel || !readAccessoryOnSofa(accModel.allowed_options)) return [];
    const placement = readAccessoryPlacement(accModel.allowed_options);
    return [{
      modelId: accModel.id, productId: r.id, code: r.code, name: r.name, priceSen: r.sell_price_sen,
      role: placement?.role ?? guessAccessoryRole(r.name, r.code), armWidthCm: placement?.armWidthCm ?? DEFAULT_ARM_WIDTH_CM,
    }];
  });
  const mixedSizes = readMixedSizes(model.allowed_options);
  // Which cushion goes on which seat counts only on a sofa that mixes sizes.
  const sizesOf = mixedSizes ? readAccessorySizes(model.allowed_options) : {};
  const accessories = offered.map((a) => (sizesOf[a.modelId] ? { ...a, seatSizes: sizesOf[a.modelId] } : a));
  const neededKinds = readSofaAccessoriesNeeded(model.allowed_options, accessories);
  return {
    compartments: (allowed.compartments ?? []).map((code) => {
      const normalizedCode = normalizeCompartmentCode(code);
      return { code, normalizedCode, label: meta[code]?.description ?? code, priceSen: modulePrices[normalizedCode] ?? 0, imageKey: meta[code]?.imageKey, group: classifyCompartmentCode(code) };
    }),
    sellingRows, sizes: allowed.sizes ?? [], legHeights: allowed.leg_heights ?? [], specials: allowed.specials ?? [], fabricIds: allowed.fabrics ?? [],
    accessories, accessoriesNeeded: accessories.filter((a) => neededKinds.includes(a.role)), armsOptional: readArmsOptional(model.allowed_options), mixedSizes,
    modelId: model.id, modelName: model.name, modelCode: model.model_code,
  };
}

/* ── special add-ons ──────────────────────────────────────────────────────── */

export interface SpecialAddonChoice { label: string; extraSen: number; }
export interface SpecialAddonGroup { label: string; required: boolean; choices: SpecialAddonChoice[]; }
/** Detect by compartment (owner 2026-10-26): the add-on's price on a sofa that
 *  carries this compartment — the highest wins when several match. */
export interface SpecialAddonCompartmentPrice { compartment: string; sellingPriceSen: number; }
export interface SpecialAddonRow {
  id: string;
  code: string;
  label: string;
  soDescription: string;
  categories: string[];
  sellingPriceSen: number;
  costPriceSen: number;
  optionGroups: SpecialAddonGroup[];
  /** [] = one price on every sofa. */
  compartmentPrices: SpecialAddonCompartmentPrice[];
  active: boolean;
  sortOrder: number;
}
