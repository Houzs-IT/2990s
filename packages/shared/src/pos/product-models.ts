// ----------------------------------------------------------------------------
// A product Model, what it may be ordered with (allowed_options), and the lists those options
// come from (Products > Maintenance), as Houzs sends them. Types only: the POS's screens and
// the AI Connector (owner 2026-12-25) read and write the same two things.
// ----------------------------------------------------------------------------

import type { MaintPoolEntry, SofaPriceTier } from '../index';
import type { SofaAccessoryPlacement } from './sofa-accessories';

export type ProductModelRow = {
  id: string;
  /** PR #65 — required for SOFA/BEDFRAME/MATTRESS; drives the SKU-name template. */
  branding: string | null;
  model_code: string;
  name: string;
  category: string;
  description: string | null;
  photo_url: string | null;
  allowed_options: AllowedOptions;
  active: boolean;
  created_at: string;
  updated_at: string;
};

/** Per-category allowed-options pool. Empty `{}` = no restriction. */
export type AllowedOptions = {
  sizes?:                 string[];   // SOFA seat sizes OR BEDFRAME/MATTRESS sizes
  compartments?:          string[];   // SOFA only
  divan_heights?:         string[];   // BEDFRAME
  total_heights?:         string[];   // BEDFRAME
  gaps?:                  string[];   // BEDFRAME
  leg_heights?:           string[];
  specials?:              string[];
  /** SOFA + BEDFRAME — enabled fabric COLOUR codes (fabric_colours.colour_id,
   *  e.g. 'CG-002'). Ticked per-Model in the Modular drawer; the single ON/OFF
   *  authority for which fabrics this Model offers. */
  fabrics?:               string[];
  /** MATTRESS only — drives the (WxLx{thickness}CM) substitution in the
      auto-generated SKU name. Set at New Model time or edited later via
      the Model detail page. */
  mattress_thickness_cm?: number;
  /** SOFA only — Sofa Accessory MODEL ids offered on this Model's canvas
   *  (owner 2026-10-16, lib/sofa-accessories.ts). */
  sofa_accessories?:      string[];
  /** SOFA only — the kinds (SofaAccessoryRole, out of those sofa_accessories
   *  offers) each sofa must carry before it can be ordered; absent = nothing.
   *  #819 stored accessory MODEL ids here and #818 a word ('full_set' / 'arms' /
   *  'back_cushions'); both still read (lib/sofa-accessories.ts). */
  sofa_accessories_needed?: string[] | string;
  /** SOFA only — true: a sofa of this Model is complete without an arm at each
   *  end, so the Custom build lets it be ordered as built (owner 2026-12-12,
   *  lib/sofa-arms-optional.ts). Absent = each end needs an arm. */
  arms_optional?:         boolean;
  /** SOFA only — true: its compartments can be of different seat sizes in one sofa
   *  (owner 2026-12-31, lib/sofa-mixed-sizes.ts). Absent = one size throughout. */
  mixed_seat_sizes?:      boolean;
  /** SOFA only — the seat sizes a ticked Sofa Accessory is for, by its Model id;
   *  one not listed is for every size. Counts only while mixed_seat_sizes is on. */
  sofa_accessory_sizes?:  Record<string, string[]>;
  /** FABRIC_ACCESSORY only — where the piece goes on the sofa. */
  placement?:             SofaAccessoryPlacement;
  /** FABRIC_ACCESSORY only — false: not on the sofa, sold on its own from the
   *  catalogue (owner 2026-10-24). Absent = on the sofa. */
  on_sofa?:               boolean;
};

/* PR #216 — Commander 2026-05-27: parallel cost-side editor. Operation
 * can input estimated `costSen` next to each `priceSen` on Maintenance
 * surcharge rows. Read by computeMfgLineCost() in @2990s/shared. Opt-in
 * per row — absence keeps cost-side surcharge at 0.
 *
 * PR — Commander 2026-05-28: commander's mental model treats the legacy
 * `priceSen` field as COST (the benchmark / purchase price recorded on
 * Backend) — it must NEVER surface on POS. POS now writes a parallel
 * `sellingPriceSen` field that sales_director sets via the POS Maintenance
 * editor. Backend keeps reading priceSen as before; POS read paths show
 * sellingPriceSen and fall through to "—" when unset. Both are optional on
 * the wire so existing rows stay shape-identical until first edit. */
export type PricedOption = {
  value: string;
  priceSen: number;
  costSen?: number;
  /** Selling price authored on POS by sales_director. Independent of priceSen
   *  (which commander on Backend treats as cost benchmark). View-only on POS
   *  for non-director roles. */
  sellingPriceSen?: number;
  /** Owner spec 2026-06-12 — inactive options hide from NEW-entry pickers
   *  only; price/cost lookups keep resolving them for existing docs. */
  active?: boolean;
};

/** One saved version of the lists. It counts from its day on, and waits (isPending) until then. */
export type MaintenanceHistoryRow = {
  id: string;
  scope: string;
  config: MaintenanceConfig;
  effectiveFrom: string;
  notes: string;
  createdAt: string;
  createdBy: string | null;
  isPending: boolean;
};

export type MaintenanceConfig = {
  divanHeights:    PricedOption[];
  legHeights:      PricedOption[];
  totalHeights:    PricedOption[];
  gaps:            MaintPoolEntry[];
  specials:        PricedOption[];
  sofaLegHeights:  PricedOption[];
  sofaSpecials:    PricedOption[];
  sofaSizes:       MaintPoolEntry[];
  // PR #50 — master pools that drive Model.allowed_options ticking + the
  // "+ Add Code" wizard. Optional on the wire because old maintenance rows
  // don't have them; the UI seeds defaults on first read.
  bedframeSizes?:    MaintPoolEntry[];   // ['K','Q','S','SS','SK','SP'] — bedframe size codes
  sofaCompartments?: MaintPoolEntry[];   // ['1A(LHF)','1A(RHF)','1NA',...] — sofa compartment codes
  mattressSizes?:    MaintPoolEntry[];   // ['K','Q','S','SS']
  // BRANDING pool — simple value list (no prices). Mirror of the Backend
  // MaintenanceConfig field: POS reads the same /maintenance-config blob, so
  // surfacing it here keeps the POS Maintenance tab's Products Maintenance group
  // in parity with Backend (and an admin edit on either side stays in sync).
  // Optional on the wire; absent/empty = empty pool.
  brandings?:        MaintPoolEntry[];   // ['HILTON','SEALY','2990S',...]
  // SUPPLY CATEGORY pool (owner spec 2026-06-12) — simple value list. Mirror of
  // the Backend field; on Backend it feeds the Suppliers list filter chips + the
  // supplier form's Supply Category toggles. POS has no Suppliers page, but
  // surfaces the pool for view/edit parity. Optional; absent/empty = empty pool.
  supplierCategories?: MaintPoolEntry[]; // ['Sofa','Bedframe','Mattress',...]
  // PR #220 (Commander 2026-05-27): per-compartment design metadata — POS
  // module designs (image + description + default price) brought into the
  // Maintenance UI for back-office reference. Keyed by compartment code,
  // so the parallel `sofaCompartments: string[]` order/membership stays
  // the source of truth for existing readers (ProductModelDetail, generator).
  // All fields optional; the UI auto-seeds defaults from SOFA_MODULES when
  // absent — commander overrides land here only on Save.
  sofaCompartmentMeta?: Record<string, {
    imageKey?: string;          // 'sofa-modules/1A(LHF).png' — relative to /public
    description?: string;       // free-text label commander may override
    defaultPriceCenti?: number; // cents (1 RM = 100). 0/absent = no default.
  }>;
  // PR (Commander 2026-05-28): commander-editable Quick Presets. Mirror of
  // the field on the Backend MaintenanceConfig — POS reads the same blob
  // via /maintenance-config/resolved?scope=master so the New Combo dialog,
  // POS Configurator Quick Pick, and POS Customize sidebar all stay in
  // sync. Falls back to DEFAULT_SOFA_QUICK_PRESETS when absent. The id is
  // the stable preset_id Sofa Combo Rules reference — never rename after
  // a combo has been saved with it.
  sofaQuickPresets?: {
    id: string;
    label: string;
    modules: string[];
    sortOrder?: number;
    active?: boolean;
    defaultTier?: SofaPriceTier;
  }[];
  // PR #92 — Commander 2026-05-26: "King, 6FT, 183 那些，如果我要改的话，怎
  // 么样去改呢？" The size code alone (K/Q/S/...) used to be the only thing
  // editable in Maintenance; label ("6FT") + dimensions ("183X190CM") were
  // hardcoded in lib/size-info.ts. Override map lets commander edit them
  // per-code from the same Bedframe Sizes / Mattress Sizes tab. Empty/
  // missing entry falls back to the static SIZE_INFO map for backwards
  // compat with deployments that haven't customised yet.
  sizeLabels?: Record<string, { label?: string; dimensions?: string }>;
  // PR #72 — Per-category SKU code + name templates. Commander 2026-05-26:
  // wants to customise the format himself instead of relying on hardcoded
  // generators. Optional; the server falls back to its built-in defaults
  // when these are empty so existing Models keep working.
  //
  // Available placeholders (substituted at generate-time):
  //   {branding}       Model.branding (may be empty)
  //   {model_code}     Model.model_code
  //   {model_name}     Model.name (whitespace-trimmed)
  //   {size}           Size code   (K/Q/S/SS/SK/SP) — BEDFRAME, MATTRESS
  //   {size_label}     Size label  (6FT, 5FT, 3FT, 3.5FT, 200X200CM, ...)
  //   {dimensions}     "WxLCM"     (BEDFRAME: 183X190CM, etc.)
  //   {width}          width cm    (MATTRESS dim parts)
  //   {length}         length cm
  //   {thickness}      mattress thickness cm (from Model.allowed_options)
  //   {compartment}    Sofa compartment code (1A(LHF), 1A(RHF), ...)
  bedframeCodeFormat?: string;   // default: '{model_code}-({size})'
  bedframeNameFormat?: string;   // default: '{branding} BEDFRAME ({size_label}) ({dimensions})'
  sofaCodeFormat?:     string;   // default: '{model_code}-{compartment}'
  sofaNameFormat?:     string;   // default: '{model_name} {compartment}'
  mattressCodeFormat?: string;   // default: '{model_code} MATT ({size})'
  mattressNameFormat?: string;   // default: '{model_name} ({width}x{length}x{thickness}CM)'
};
