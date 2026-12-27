// ----------------------------------------------------------------------------
// A line of the cart: what was chosen, at what price. Pure, so that the tablet's cart, a
// saved quote and the AI Connector (owner 2026-12-25) hold the same thing. The POS keeps its
// lines in state/cart.ts; ./so-items.ts turns them into the items of a Sales Order.
// ----------------------------------------------------------------------------

import { buildVariantSummary, orderSofaCellsLeftToRight, summarizeSofaCells, type Cell, type Depth } from '../index';
import type { AccessoryLine, PlacedAccessory } from './sofa-accessories';

/**
 * Cart line snapshot. The `total` field is what we display in the cart and
 * what the POS submits to POST /mfg-sales-orders. The server recomputes the
 * total from current pricing tables and rejects if it drifts more than 0.5%.
 */
export interface SofaConfigSnapshot {
  kind: 'sofa';
  productId: string;
  productName: string;
  /** product_models.id of the base sofa Model. Lets the handover resolve a
   *  special delivery fee (model_special_delivery_fees) the SAME way the server
   *  does — the productId→catalog fallback misses custom sofa builds, which is
   *  how a Booqit cross-category followup showed RM125 on the tablet but the
   *  server booked RM250 (Loo 2026-06-09). Also keeps PWP model matching honest. */
  modelId?: string | null;
  bundleId?: string;     // set when Quick-Pick
  cells?: Cell[];        // set when Custom-build
  depth?: Depth;
  /** Per-Model upgrade label, stored so cartSummary can re-derive the
   *  "+ N <label>" suffix for Custom-build lines already in the cart. F3. */
  seatUpgradeLabel?: string | null;
  /** Upgrade footrest flag. false = auto-included headrest → invoice shows
   *  "+ N <label>" on a quick-pick line (F3). */
  seatUpgradeFootrest?: boolean;
  /** Chosen upholstery fabric + colour (spec 2026-05-24). fabricId/colourId
   *  feed the order POST (server validates + prices); the labels + hex are
   *  display snapshots so the cart/invoice render without a DB join. */
  fabricId?: string;
  colourId?: string;
  fabricLabel?: string;
  colourLabel?: string;
  colourHex?: string;
  /** Per-item fabric-tier SELLING add-on (whole MYR, migration 0124) already
   *  folded into `total`. Stored so the cart/handover can show it as a sub-line. */
  fabricTierDelta?: number;
  /** Chosen sofa leg height (the option VALUE, e.g. '6"'/'No Leg'; Loo 2026-06-03).
   *  Sent as variants.sofaLegHeight → server prices it from sofaLegHeights selling
   *  + gates it against the Model's leg_heights. Any surcharge is folded into `total`. */
  sofaLegHeight?: string | null;
  // Special Add-ons (migration 0134): codes (sent as variants.specials → server
  // prices from special_addons + gates) + chosen option-group labels + display.
  specialIds?: string[];
  specialLabels?: string[];
  specialChoices?: Record<string, string[]>;
  // PWP Code Voucher (Phase 2) — this sofa is redeemed at its combo PWP price via
  // a voucher code. `total` already reflects the PWP price. The server re-matches
  // the build against the code's reward combos + marks the code USED at Confirm.
  pwp?: boolean;
  pwpCode?: string;
  /** Per-line ITEM remark keyed on the product page (spec 2026-06-06). Rides the
   *  SO variants → mfg_sales_order_items.remark. Item remark ONLY since 2026-06-13
   *  — the special add-on note is a separate field (extraAddonNote below). */
  remark?: string;
  /** Special add-on note keyed on the product page (Loo 2026-06-13) — the free-text
   *  label for the extra charge. Rides variants.extraAddonNote → custom_specials. */
  extraAddonNote?: string;
  /** Extra charge keyed on the product page, whole MYR PER UNIT (spec D1).
   *  Already folded into `total`; also declared in variants so the server
   *  drift gate adds the same amount to its authoritative figure.
   *  Never pre-multiplied by qty — the server scales unit × qty. */
  extraAddonAmountRM?: number;
  /** Free Item Campaign (mig 0176) — set when the salesperson made this line
   *  free under an ACTIVE campaign (no purchase). `total` is forced to 0;
   *  freeItemOriginalTotal restores it on revert. Rides variants.freeItem to
   *  the SO; the server re-validates + forces RM0. */
  freeItemCampaignId?: string | null;
  freeItemCampaign?: string | null;
  freeItemOriginalTotal?: number;
  /** Sofa Accessory pieces placed on this build (owner 2026-10-16) — kept so
   *  Edit puts them back on the canvas. They are SOLD by their own flat lines
   *  (accessoryOfKey = this line's key), never priced into `total`. */
  accessories?: PlacedAccessory[];
  total: number;
  summary: string;       // e.g. "3+L · Bundle · Velvet/Sand"
}

export interface SizeConfigSnapshot {
  kind: 'size';
  productId: string;
  productName: string;
  sizeId: string;
  // Identity for PWP (换购) matching (0128) — a mattress line is a PWP trigger.
  // Optional: only the configurator populates them; legacy/restored lines omit.
  modelId?: string | null;  // product_models.id
  category?: string;        // UPPERCASE mfg category, e.g. 'MATTRESS'
  // PWP Code Voucher (0130) — a mattress redeemed at its PWP price via a voucher.
  // `total` already reflects the PWP base. Server re-validates + marks USED.
  pwp?: boolean;
  pwpCode?: string;
  pwpTriggerLabel?: string | null;
  // Original (non-PWP) total — so the cart can auto-revert the price if the
  // same-cart trigger is removed and this line's reserved code is freed.
  pwpOriginalTotal?: number;
  /** Per-line ITEM remark keyed on the product page (spec 2026-06-06). Rides the
   *  SO variants → mfg_sales_order_items.remark. Item remark ONLY since 2026-06-13
   *  — the special add-on note is a separate field (extraAddonNote below). */
  remark?: string;
  /** Special add-on note keyed on the product page (Loo 2026-06-13) — the free-text
   *  label for the extra charge. Rides variants.extraAddonNote → custom_specials. */
  extraAddonNote?: string;
  /** Extra charge keyed on the product page, whole MYR PER UNIT (spec D1).
   *  Already folded into `total`; also declared in variants so the server
   *  drift gate adds the same amount to its authoritative figure.
   *  Never pre-multiplied by qty — the server scales unit × qty. */
  extraAddonAmountRM?: number;
  /** Free Item Campaign (mig 0176) — set when the salesperson made this line
   *  free under an ACTIVE campaign (no purchase). `total` is forced to 0;
   *  freeItemOriginalTotal restores it on revert. Rides variants.freeItem to
   *  the SO; the server re-validates + forces RM0. */
  freeItemCampaignId?: string | null;
  freeItemCampaign?: string | null;
  freeItemOriginalTotal?: number;
  total: number;
  summary: string;       // e.g. "Queen"
  /** Paid-extra add-ons attached to this configured line (e.g. extra pillows
   *  beyond the included free ones). NOT included_addons — those are derived
   *  from product.included_addons server-side and don't add to the price. */
  addonExtras?: { addonId: string; qty: number }[];
  // Special Add-ons (migration 0134): codes (sent as variants.specials → server
  // prices from special_addons + gates) + chosen option-group labels + display.
  specialIds?: string[];
  specialLabels?: string[];
  specialChoices?: Record<string, string[]>;
}

// Flat-priced products (single price per product — mattresses, bedframes, sofas
// without modular configuration). Server validates against products.flat_price.
// (Bug #2 fix)
export interface FlatConfigSnapshot {
  kind: 'flat';
  productId: string;
  productName: string;
  /** UPPERCASE mfg category ('ACCESSORY' / 'SERVICE'), stamped by the
   *  configurator so inferItemGroup buckets the SO line into accessories_centi
   *  instead of falling through to 'others'. */
  category?: string;
  // 0170 — Default Free Gift markers. A gift line is a flat line at total 0,
  // its qty derived by the reconciler (entry.qty × trigger.qty), linked to its
  // trigger by freeGiftTriggerKey so removing the trigger removes the gift.
  isFreeGift?: boolean;
  freeGiftTriggerKey?: string;
  freeGiftCampaign?: string | null;
  /** Free Item Campaign (mig 0176) — set when the salesperson made this line
   *  free under an ACTIVE campaign (no purchase). `total` is forced to 0;
   *  freeItemOriginalTotal restores it on revert. Rides variants.freeItem to
   *  the SO; the server re-validates + forces RM0. */
  freeItemCampaignId?: string | null;
  freeItemCampaign?: string | null;
  freeItemOriginalTotal?: number;
  /** Sofa Accessory (owner 2026-10-16, lib/sofa-accessories.ts): pieces placed
   *  on the sofa line `accessoryOfKey`. The line follows that sofa — qty =
   *  accessoryPerSofa × the sofa's qty, removed with it, changed only by
   *  editing the sofa. A piece sold on its own (its Model is not on the sofa,
   *  owner 2026-10-24) has no accessoryOfKey and is an ordinary flat line. Both
   *  carry the fabric their SO line needs (Houzs wants a colour on every Sofa
   *  Accessory); `total` is the exact selling price. */
  accessoryOfKey?: string;
  accessoryPerSofa?: number;
  accessoryPieceIds?: string[];
  accessoryIncludedInCombo?: boolean;
  modelId?: string | null;
  fabricId?: string;
  fabricLabel?: string;
  colourId?: string;
  colourLabel?: string;
  colourHex?: string;
  total: number;
  summary: string;       // e.g. "Flat price"
}

// Bedframe configurator (spec 2026-05-25). Field names mirror the Zod
// BedframeLineConfig so buildPostBody maps 1:1. Labels + hex are display
// snapshots for the cart/invoice; the server revalidates ids + reprices.
// sizeOther is a free-text special size (e.g. "200 x 200"), display-only.
export interface BedframeConfigSnapshot {
  kind: 'bedframe';
  productId: string;
  productName: string;
  sizeId: string;
  sizeOther?: string;
  // Optional since 2026-06-11 (Loo): absent = customer confirms the fabric/
  // colour later. The SO-side so-variant-rule still demands fabricCode before
  // a Processing date / Proceed, mirroring the sofa rule.
  colourId?: string;
  colourLabel?: string | null;
  colourHex?: string;
  // Fabric (migration 0124) — bedframe picks a fabric, then its colour (above).
  fabricId?: string;
  fabricLabel?: string;
  fabricTierDelta?: number;
  gapId?: string;
  // Optional since 2026-06-11 (Loo): gap / leg / divan may also be confirmed
  // later — so-variant-rule blocks a Processing date until they're filled.
  legHeightId?: string;
  divanHeightId?: string;
  totalHeightId?: string;
  // Special Add-ons (migration 0134): specialIds now holds special_addons CODES
  // (sent as variants.specials → server prices from special_addons + gates).
  // specialChoices = { code: [chosen option-group labels] } for the 追问 surcharge
  // + SO description. specialLabels stays for display.
  specialIds?: string[];
  specialChoices?: Record<string, string[]>;
  // Identity for PWP (换购) matching (0128) — a bedframe line is a PWP reward.
  modelId?: string | null;  // product_models.id
  category?: string;        // UPPERCASE mfg category, e.g. 'BEDFRAME'
  // PWP (换购, 0128) — this bedframe is redeemed at its PWP price against a
  // qualifying mattress in the same cart. `total` already reflects the PWP base
  // (+ fabric Δ). pwpTriggerLabel = the mattress it's bound to, for the invoice
  // sub-line "PWP price · 换购自 <Mattress>". Server re-validates the price.
  pwp?: boolean;
  pwpTriggerLabel?: string | null;
  // PWP Code Voucher (migration 0130) — the voucher code this reward redeems.
  // Same-cart: one of the cart's RESERVED codes (auto-picked when the toggle is
  // on). Cross-order: an AVAILABLE code entered in "Insert PWP Code". The server
  // marks it USED at order Confirm; printed on the SO.
  pwpCode?: string;
  // Original (non-PWP) total — auto-revert source when the same-cart trigger
  // (and its reserved code) is removed from the cart.
  pwpOriginalTotal?: number;
  /** Per-line ITEM remark keyed on the product page (spec 2026-06-06). Rides the
   *  SO variants → mfg_sales_order_items.remark. Item remark ONLY since 2026-06-13
   *  — the special add-on note is a separate field (extraAddonNote below). */
  remark?: string;
  /** Special add-on note keyed on the product page (Loo 2026-06-13) — the free-text
   *  label for the extra charge. Rides variants.extraAddonNote → custom_specials. */
  extraAddonNote?: string;
  /** Extra charge keyed on the product page, whole MYR PER UNIT (spec D1).
   *  Already folded into `total`; also declared in variants so the server
   *  drift gate adds the same amount to its authoritative figure.
   *  Never pre-multiplied by qty — the server scales unit × qty. */
  extraAddonAmountRM?: number;
  // Display-label snapshots (parallel to the *Id fields) so the cart, printed
  // Sales Order, and Backend detail render the spec without a join.
  gapLabel?: string | null;
  legHeightLabel?: string | null;
  divanHeightLabel?: string | null;
  totalHeightLabel?: string | null;
  specialLabels?: string[];
  /** Free Item Campaign (mig 0176) — set when the salesperson made this line
   *  free under an ACTIVE campaign (no purchase). `total` is forced to 0;
   *  freeItemOriginalTotal restores it on revert. Rides variants.freeItem to
   *  the SO; the server re-validates + forces RM0. */
  freeItemCampaignId?: string | null;
  freeItemCampaign?: string | null;
  freeItemOriginalTotal?: number;
  total: number;
  summary: string;       // e.g. "Queen · Sand · Gap 6\" · Leg 4\""
}

export type CartConfig =
  | SofaConfigSnapshot
  | SizeConfigSnapshot
  | FlatConfigSnapshot
  | BedframeConfigSnapshot;

export interface CartLine {
  key: string;
  qty: number;
  config: CartConfig;
}

/* ── Sofa-exclusivity rule (Commander 2026-05-30) ──────────────────────────
   A sofa is its own ticket: a cart holds EITHER sofas OR non-sofa products,
   never a mix. Multiple sofas together are fine. Mirrors the Sales Order
   backend guard (POST /mfg-sales-orders rejects a sofa mixed with a bedframe /
   mattress) — we enforce it here at add-time so the salesperson is stopped in
   the catalog, not at checkout. In 2990's catalog every sofa is modular
   (sofa_build → a sofa-configurator line, config.kind === 'sofa'), so kind is
   the reliable sofa signal. */
export const isSofaConfig = (c: CartConfig): boolean => c.kind === 'sofa';

/* One code = one redemption = ONE unit (Loo 2026-06-12) — a line redeemed at
   its PWP price carries a single voucher code, so its qty is pinned to 1
   everywhere the store can change it. The server claim loop is the authority
   (409); this clamp keeps the cart honest before checkout. */
export const isPwpReward = (c: CartConfig): boolean => (c as { pwp?: boolean }).pwp === true;

export const isFreeItemLine = (c: CartConfig): boolean =>
  Boolean((c as { freeItemCampaignId?: string | null }).freeItemCampaignId);

/** The sofa line a Sofa Accessory line belongs to, or undefined. */
export const accessoryOfKey = (c: CartConfig): string | undefined =>
  c.kind === 'flat' ? c.accessoryOfKey : undefined;

/** A Sofa Accessory sold on its own — not on a sofa line (its Model is not on
 *  the sofa, lib/sofa-accessories.ts). An ordinary flat line otherwise. */
export const isStandaloneAccessory = (c: CartConfig): boolean =>
  c.kind === 'flat' && c.category === 'FABRIC_ACCESSORY' && !c.accessoryOfKey;

const accessoryLineKey = (sofaKey: string, a: AccessoryLine): string =>
  `${sofaKey}~${a.modelId}~${a.fabric?.fabricId ?? ''}~${a.fabric?.colourId ?? ''}${a.includedInCombo ? '~combo' : ''}`;

/** The snapshot of one Sofa Accessory × fabric, on a sofa or sold on its own:
 *  its SKU, the fabric its SO line needs and its exact selling price. A piece
 *  sold on its own is just this — qty and removal are the salesperson's. */
export const sofaAccessoryConfig = (a: {
  modelId: string | null;
  productId: string;
  name: string;
  unitPriceSen: number;
  fabric: AccessoryLine['fabric'];
}): FlatConfigSnapshot => {
  const fabric = a.fabric
    ? `${a.fabric.fabricLabel} / ${a.fabric.colourLabel ?? 'Colour KIV'}`
    : 'Fabric to confirm';
  return {
    kind: 'flat',
    productId: a.productId,
    productName: a.name,
    category: 'FABRIC_ACCESSORY',
    modelId: a.modelId,
    ...(a.fabric ? {
      fabricId: a.fabric.fabricId,
      fabricLabel: a.fabric.fabricLabel,
      ...(a.fabric.colourId ? { colourId: a.fabric.colourId } : {}),
      ...(a.fabric.colourLabel ? { colourLabel: a.fabric.colourLabel } : {}),
      ...(a.fabric.colourHex ? { colourHex: a.fabric.colourHex } : {}),
    } : {}),
    // Exact sen → ringgit; the handover multiplies back without rounding loss.
    total: a.unitPriceSen / 100,
    summary: `Sofa accessory · ${fabric}`,
  };
};

/** The cart line for one accessory × fabric on a sofa. */
export const sofaAccessoryLine = (sofaKey: string, sofaQty: number, a: AccessoryLine): CartLine => ({
  key: accessoryLineKey(sofaKey, a),
  qty: a.qtyPerSofa * Math.max(1, sofaQty),
  config: { ...sofaAccessoryConfig(a), accessoryOfKey: sofaKey, accessoryPerSofa: a.qtyPerSofa,
    ...(a.pieceIds ? { accessoryPieceIds: a.pieceIds } : {}),
    ...(a.includedInCombo ? { accessoryIncludedInCombo: true, summary: `${sofaAccessoryConfig(a).summary} · Included in combo` } : {}),
  },
});

export const sanitizeQty = (config: CartConfig, qty: number | undefined, fallback = 1): number =>
  isPwpReward(config) ? 1 : Math.max(1, Math.floor(qty ?? fallback));

export const cartHasSofa = (lines: CartLine[]): boolean => lines.some((l) => isSofaConfig(l.config));
export const cartHasNonSofa = (lines: CartLine[]): boolean => lines.some((l) => !isSofaConfig(l.config));

/** A MAIN non-sofa line = mattress (`size`) or bedframe — the only categories a
 *  sofa cannot share a Sales Order with. Accessories (`flat`, ACCESSORY/SERVICE)
 *  are universal add-ons that ride on any order. Mirrors the server's MAIN set
 *  ({SOFA,BEDFRAME,MATTRESS}; accessory excluded — see apps/api/.../
 *  mfg-sales-orders.ts Rule 2 "so_sofa_no_other_main"). */
const isMainNonSofaConfig = (c: CartConfig): boolean =>
  c.kind === 'size' || c.kind === 'bedframe';
export const cartHasMainNonSofa = (lines: CartLine[]): boolean =>
  lines.some((l) => isMainNonSofaConfig(l.config));

/** Reason string if adding `config` would put a sofa on the same order as a
 *  mattress/bedframe (either direction), else null. Accessories never conflict —
 *  they pair with a sofa OR a mattress/bedframe (Loo 2026-06-13). Editing a line
 *  in place (editingKey) never conflicts — the line's category doesn't change. */
export const cartCategoryConflict = (
  lines: CartLine[],
  config: CartConfig,
  editingKey?: string,
): string | null => {
  if (editingKey) return null;
  if (isSofaConfig(config)) {
    return cartHasMainNonSofa(lines)
      ? 'Sofas are placed on their own order. Finish or clear the mattress/bedframe items before adding a sofa.'
      : null;
  }
  if (isMainNonSofaConfig(config)) {
    return cartHasSofa(lines)
      ? 'Your cart has a sofa. Sofas are placed on their own order — finish or clear it before adding a mattress or bedframe.'
      : null;
  }
  // Accessory / universal add-on (flat) — pairs with anything.
  return null;
};

export const cartSubtotal = (lines: CartLine[]): number =>
  lines.reduce((sum, l) => sum + l.qty * l.config.total, 0);

/**
 * Display summary for a cart line. For Custom Build sofas (cells present) we
 * re-derive the label at render time so naming changes — e.g., dropping the
 * "(1A+1A)" composition jargon from bundle-matched lines — apply to items
 * already in the cart, not just newly added ones. The selected sofa variants
 * come from their typed snapshot fields so re-deriving the build label never
 * drops the fabric, seat depth, legs or special options. Legacy bundle labels
 * retain their facing direction; other product kinds keep their summary.
 */
export const cartSummary = (config: CartConfig): string => {
  if (config.kind !== 'sofa') return config.summary;

  const fabric = config.fabricLabel?.trim() ?? '';
  const colour = config.colourLabel?.trim() || config.colourId?.trim() || '';
  // Old bundle summaries already include these exact fragments. Replace only
  // the known variant fragments, keeping the bundle name and facing direction.
  const storedFabric = fabric ? `${fabric}/${config.colourLabel ?? 'Colour KIV'}` : '';
  const build = config.cells?.length && config.depth
    ? summarizeSofaCells(config.cells, config.depth, config.seatUpgradeLabel)
    : config.summary.split(' · ').filter((part) =>
      part !== (config.depth ? `${config.depth}"` : '') && part !== storedFabric,
    ).join(' · ');
  const specialIds = config.specialIds ?? [];
  const specials = specialIds.length
    ? specialIds.map((id, index) => config.specialLabels?.[index]?.trim() || id)
    : config.specialLabels ?? [];
  const specialChoices = Object.fromEntries(specials.map((label, index) => [
    label, config.specialChoices?.[specialIds[index] ?? label] ?? [],
  ]));
  const variants = buildVariantSummary('sofa', {
    // A selected colour must never become COLOUR KIV just because an older
    // snapshot lacks its display label. No selection stays unspecified.
    fabricCode: colour ? [fabric, colour].filter(Boolean).join(' / ') : undefined,
    fabricLabel: fabric || undefined,
    // "Flat" and "DEFAULT" are not inches.
    seatHeight: config.depth && (/^\d/.test(config.depth) ? `${config.depth}"` : config.depth),
    sofaLegHeight: config.sofaLegHeight,
    specials,
    specialChoices,
    extraAddonNote: config.extraAddonNote,
    extraAddonAmountRM: config.extraAddonAmountRM,
  });
  const remark = config.remark?.trim();
  return [build, variants, remark ? `Remark: ${remark}` : ''].filter(Boolean).join(' · ');
};

/* ─── Cart-line display title (Loo 2026-06-05) ────────────────────────────
 *
 * Cart lines snapshot `productName` from the SKU the configurator was opened
 * with — the catalog card's LEAD per-module SKU (e.g. "SOFA ANNSA 1A(LHF)"),
 * whichever module code sorts first. That string is wrong as a display title:
 * it isn't the Model name, and its compartment code has nothing to do with
 * the build actually configured (a 1B+2A+CNR build still says "1A(LHF)").
 *
 * `cartLineTitle` re-derives the title at RENDER time, mirroring how
 * `cartSummary` re-derives the build label — so lines already sitting in
 * saved carts/quotes display correctly without a data backfill:
 *   - sofa with cells → "<Model> · <codes left-to-right>", the same
 *     vocabulary as the SO line description (pos-handover-so.ts):
 *     "Annsa · 1A(LHF) + 1A(RHF)"
 *   - any other mfg-backed line → the clean Model name (the catalog card's
 *     title; sizes/options live on the summary line below)
 *   - no Model resolved (legacy UUID line, orphan SKU, catalog still
 *     loading) → the stored productName, exactly as before
 */
export const cartLineTitle = (
  config: CartConfig,
  mfgRow: { modelName?: string | null } | undefined,
): string => {
  const modelName = mfgRow?.modelName;
  if (!modelName) return config.productName;
  if (config.kind === 'sofa' && config.cells && config.cells.length > 0) {
    // Left-to-right WALK (Loo 2026-06-12), not a raw (x, y) sort — an
    // L-build reads chaise first, then the corner, then across to the
    // right arm, matching the SO line description + print surfaces.
    const codes = orderSofaCellsLeftToRight(config.cells, config.depth ?? '24')
      .map((c) => c.moduleId)
      .filter(Boolean);
    if (codes.length > 0) return `${modelName} · ${codes.join(' + ')}`;
  }
  return modelName;
};
