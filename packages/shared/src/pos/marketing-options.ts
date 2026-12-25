// ----------------------------------------------------------------------------
// What the Marketing forms offer, from the same sources a Sales Order line reads. Pure: the POS
// feeds it the lists it holds (components/marketing/marketing-options.ts), the AI Connector
// (owner 2026-12-25) the ones it reads.
//
// Values are the text the screens print ('4"', 'No leg', 'AM275', 'Queen'): a display record is
// read by people, and it is stored the same way.
// ----------------------------------------------------------------------------

import { maintActiveValues } from '../index';
import type { MfgAllowedOptions, MfgCatalogApiRow } from './catalogue';
import { sizeName, type DisplayType } from './marketing-model';
import { DEFAULT_ARM_WIDTH_CM, guessAccessoryRole, readAccessoryOnSofa, readAccessoryPlacement, type SofaAccessoryOption } from './sofa-accessories';

export interface ModelOption {
  id: string;
  name: string;
  code: string;
  type: DisplayType;
  photoUrl: string | null;
  /** Size codes this Model is sold in (K / Q / S / SS …). */
  sizeCodes: string[];
  allowed: MfgAllowedOptions | null;
}

export interface FabricSeriesOption { id: string; label: string }
export interface ColourOption { code: string; label: string; seriesId: string }

/* ── formatting ─────────────────────────────────────────────────────────── */

/** Maintenance stores bare inches ('4', '28') and 'No Leg'; the screens print
 *  '4"' and 'No leg' as the design does. Anything else passes through. */
export const inchOption = (v: string): string => {
  const t = v.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return `${t}"`;
  if (/^no\s*-?\s*legs?$/i.test(t)) return 'No leg';
  return t;
};

const SIZE_ORDER = ['S', 'SS', 'Q', 'K', 'SK', 'SP'];
const bySizeOrder = (a: string, b: string) => {
  const ia = SIZE_ORDER.indexOf(a.toUpperCase());
  const ib = SIZE_ORDER.indexOf(b.toUpperCase());
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
};

const TYPE_OF_CATEGORY: Record<string, DisplayType | undefined> = {
  SOFA: 'sofa', MATTRESS: 'mattress', BEDFRAME: 'bedframe', ACCESSORY: 'accessory',
};

/** The short code a display card prints beside the name: 'SOFA ANNSA',
 *  '2990 AKKA-FIRM MATT', 'ARIA'. */
const displayCode = (category: string, leadCode: string, modelCode: string): string => {
  if (category === 'SOFA') return `SOFA ${modelCode}`;
  return leadCode.replace(/\s*-?\s*\([^()]+\)\s*$/, '').trim() || modelCode;
};

/** `photoAt`: where a Model's photo is reached; the catalogue keeps the path only. */
export function modelsFromCatalog(rows: MfgCatalogApiRow[], photoAt: (path: string | null) => string | null): Record<DisplayType, ModelOption[]> {
  const byModel = new Map<string, ModelOption>();
  for (const r of rows) {
    const type = TYPE_OF_CATEGORY[r.category];
    const m = r.product_models;
    if (!type || !r.model_id || !m || m.active === false) continue;
    let opt = byModel.get(r.model_id);
    if (!opt) {
      opt = {
        id: r.model_id, name: m.name, code: displayCode(r.category, r.code, m.model_code), type,
        photoUrl: photoAt(m.photo_url), sizeCodes: [], allowed: m.allowed_options ?? null,
      };
      byModel.set(r.model_id, opt);
    }
    if (r.size_code && !opt.sizeCodes.includes(r.size_code)) opt.sizeCodes.push(r.size_code);
  }
  const out: Record<DisplayType, ModelOption[]> = { sofa: [], mattress: [], bedframe: [], accessory: [] };
  for (const o of byModel.values()) {
    o.sizeCodes.sort(bySizeOrder);
    out[o.type].push(o);
  }
  for (const k of Object.keys(out) as DisplayType[]) out[k].sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Every Sofa Accessory the tablet would put on a sofa (Custom build), read as
 *  useSofaCustomizer reads a Model's ticked ones (lib/queries.ts): an active
 *  SKU of an active Model left "On the sofa". All of them, not one Model's
 *  list — a new product has no Model to narrow it, like the compartment pool. */
export function sofaAccessoriesFromCatalog(rows: MfgCatalogApiRow[]): SofaAccessoryOption[] {
  const byModel = new Map<string, SofaAccessoryOption>();
  for (const r of rows) {
    const m = r.product_models;
    if (r.category !== 'FABRIC_ACCESSORY' || !m || m.active === false || r.status !== 'ACTIVE' || r.pos_active === false) continue;
    if (!readAccessoryOnSofa(m.allowed_options) || byModel.has(m.id)) continue;
    const placement = readAccessoryPlacement(m.allowed_options);
    byModel.set(m.id, {
      modelId: m.id, productId: r.id, code: r.code, name: r.name, priceSen: r.sell_price_sen,
      role: placement?.role ?? guessAccessoryRole(r.name, r.code),
      armWidthCm: placement?.armWidthCm ?? DEFAULT_ARM_WIDTH_CM,
    });
  }
  return [...byModel.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/* ── the lists ──────────────────────────────────────────────────────────── */

export interface MarketingLists {
  models: Record<DisplayType, ModelOption[]>;
  fabricSeries: FabricSeriesOption[];
  colours: ColourOption[];
  sofaLegs: string[];
  bedLegs: string[];
  seats: string[];
  divans: string[];
  mattressSizes: string[];
  bedframeSizes: string[];
}

/** Every list the forms offer. `library` and `colours`: the ones switched on, in their order. `config`: the master Maintenance config in force. */
export function marketingLists(a: {
  rows: MfgCatalogApiRow[]; library: Array<{ id: string; label: string }>; colours: Array<{ fabricId: string; colourId: string; label: string | null }>;
  config: Record<string, unknown>; photoAt: (path: string | null) => string | null;
}): MarketingLists {
  const values = (key: string) => maintActiveValues((a.config[key] ?? []) as Parameters<typeof maintActiveValues>[0]);
  const priced = (key: string) =>
    ((a.config[key] ?? []) as Array<{ value: string; active?: boolean }>)
      .filter((o) => o.active !== false)
      .map((o) => o.value);
  return {
    models: modelsFromCatalog(a.rows, a.photoAt),
    fabricSeries: a.library.map((x) => ({ id: x.id, label: x.label })),
    colours: a.colours.map((c) => ({ code: c.colourId, label: c.label || c.colourId, seriesId: c.fabricId })),
    sofaLegs: priced('sofaLegHeights').map(inchOption),
    bedLegs: priced('legHeights').map(inchOption),
    seats: values('sofaSizes').map(inchOption),
    divans: priced('divanHeights').map(inchOption),
    mattressSizes: values('mattressSizes').sort(bySizeOrder).map(sizeName),
    bedframeSizes: values('bedframeSizes').sort(bySizeOrder).map(sizeName),
  };
}

/* ── per-Model narrowing (the Sales Order line's allowed-options rule) ──── */

/** The fabric series and colours a Model may be sold in. An empty allowed list
 *  is "no restriction", exactly as the server treats it. */
export function fabricsFor(opts: Pick<MarketingLists, 'fabricSeries' | 'colours'>, allowed: MfgAllowedOptions | null | undefined) {
  const codes = allowed?.fabrics ?? [];
  if (!codes.length) return { series: opts.fabricSeries, colours: opts.colours };
  const set = new Set(codes);
  const colours = opts.colours.filter((c) => set.has(c.code));
  const seriesIds = new Set(colours.map((c) => c.seriesId));
  const series = opts.fabricSeries.filter((s) => seriesIds.has(s.id));
  return series.length ? { series, colours } : { series: opts.fabricSeries, colours: opts.colours };
}

/** A Model's ticked list, formatted, or the master pool when it ticks none. */
export function allowedOr(pool: string[], allowed: string[] | undefined): string[] {
  const picked = (allowed ?? []).map(inchOption);
  return picked.length ? picked : pool;
}

/** Colour labels of one series (by the series LABEL the form stores). */
export function coloursOf(opts: { fabricSeries: FabricSeriesOption[]; colours: ColourOption[] }, seriesLabel: string): string[] {
  const s = opts.fabricSeries.find((x) => x.label === seriesLabel);
  if (!s) return [];
  return opts.colours.filter((c) => c.seriesId === s.id).map((c) => c.label);
}

/** The design's preferred default when the live list has it, else the first. */
export const preferred = (list: string[], want: string): string => (list.includes(want) ? want : list[0] ?? '');

/** A saved request keeps the text it was saved with, but the live list can
 *  drop it (a fabric series renamed or retired in the library). Without the
 *  stored value among the options its select would show "—" while the field
 *  still counts as filled, so it is appended. */
export const withValue = (list: string[], value: string): string[] =>
  value && !list.includes(value) ? [...list, value] : list;

/** The option lists for one type + Model — the Sales Order line's rule: the
 *  Model's ticked options, or the master pool when it ticks none. */
export function displayLists(opts: MarketingLists, type: DisplayType, model: ModelOption | undefined) {
  const allowed = model?.allowed ?? null;
  const fab = fabricsFor(opts, allowed);
  const sizePool = type === 'bedframe' ? opts.bedframeSizes : opts.mattressSizes;
  return {
    fabricSeries: fab.series.map((x) => x.label),
    coloursOf: (series: string) => coloursOf({ fabricSeries: fab.series, colours: fab.colours }, series),
    legs: type === 'bedframe' ? allowedOr(opts.bedLegs, allowed?.leg_heights) : allowedOr(opts.sofaLegs, allowed?.leg_heights),
    seats: allowedOr(opts.seats, type === 'sofa' ? allowed?.sizes : undefined),
    divans: allowedOr(opts.divans, allowed?.divan_heights),
    sizes: model?.sizeCodes.length ? model.sizeCodes.map(sizeName) : sizePool,
  };
}
