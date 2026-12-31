// ----------------------------------------------------------------------------
// The cart, as the Sales Order Houzs is sent (POST /mfg-sales-orders). Pure, so that an order
// from the tablet and one from the AI Connector (owner 2026-12-25) are the same order. The POS
// submits it from lib/pos-handover-so.ts, which says how the two sides fit together.
// ----------------------------------------------------------------------------

import { deliveryTargetMatchesAnyLine, parseRuleTargets, type RuleLineInput, type RuleTarget } from '../index';
import type { SpecialModelDeliveryFee } from '../pricing';
import { sizesOnOrder, sofaCodes } from './sofa-mixed-sizes';
import type { CartConfig, CartLine } from './cart';
import { modelOf, sizeIdToMfgCode, type MfgCatalogApiRow } from './catalogue';

/** A product of the retired retail catalogue. Production has none; a SKU's own row is what counts. */
interface LegacyProduct { id: string; sku: string; name: string; category: { id: string } | null }
interface SpecialDeliveryFee { target: RuleTarget[]; standaloneFee: number; crossCatFollowupFee: number }

export interface PosHandoffPayload {
  /** Customer header — maps to debtor_name in the SO table. */
  debtorName: string;
  email?: string;
  /** Value from the maintained customer_type dropdown (so_dropdown_options),
   *  e.g. 'NEW' / 'EXISTING'. Free string — admins can add options. */
  customerType?: string;
  /** auth.users.id of the sales staff who took the order. */
  salespersonId?: string;
  /** Storage form (E.164 if MY); server normalises defensively. */
  phone?: string;

  /* Address (delivery). */
  address1?: string;
  address2?: string;
  city?: string;
  postcode?: string;
  customerState?: string;
  /** Value from the maintained building_type dropdown, e.g. 'Condo' / 'Landed'. */
  buildingType?: string;
  /** Billing address as a single line, sent ONLY when it differs from the
   *  delivery address. Maps to the SO's existing `bill_to_address` column (the
   *  coordinator sees it on the SO detail page). Omitted when billing == delivery. */
  billToAddress?: string;

  /* Emergency contact. */
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelationship?: string;

  /* Marketing demographics (camelCase). The API persists these to the customers
     table — race / birthday / gender — via upsert_customer_by_name_phone, NOT on
     the SO. Optional on the wire — the POS form enforces required-for-new before
     submit; never shown on the SO/PDF. */
  customerRace?: string;
  customerBirthday?: string; // ISO YYYY-MM-DD
  customerGender?: string;

  /* Dates. */
  /** Customer's target delivery (ISO YYYY-MM-DD). */
  targetDate?: string;
  /** Same value, threaded as the SO's customer_delivery_date column so the
   *  master-follower cascade in mfg-sales-orders gives every line this date.
   *  We send both because target_date is the POS handover field; coordinators
   *  edit customer_delivery_date downstream as the operational date. */
  customerDeliveryDate?: string;
  /** Factory start ("Process Date") — when production should begin, so a far-out
   *  delivery doesn't pull stock too early. ISO YYYY-MM-DD. The API requires
   *  this and customerDeliveryDate to be sent together (or both omitted) and
   *  Process ≤ Delivery. LEGACY SPELLING — see soProcessingDatePayload. */
  internalExpectedDd?: string;
  /** The SAME Processing Date under Houzs's current key. Houzs migration 0286
   *  renamed the column internal_expected_dd → processing_date and the payload
   *  key with it; 2990's own API still reads only the legacy spelling. Both are
   *  sent — never one. Build this pair with soProcessingDatePayload. */
  processingDate?: string;

  /** Free-text special instructions captured at handover (lift available, leave
   *  at concierge, etc.). Maps to the SO's existing `note` column — the
   *  coordinator reads + edits it on the SO detail page. */
  note?: string;
  /** Customer signature captured on the handover pad, as a data URL
   *  (image/png;base64,…). Maps to the SO's signature_b64 column (migration
   *  0142). Omitted when unsigned. */
  signatureB64?: string;
  /** R2 upload-session id for the payment slip (from /slips/init + confirm). The
   *  server resolves it to the committed R2 key and attaches it to the SO
   *  (slip_key, migration 0143) so the coordinator sees the payment proof.
   *  Omitted when no slip was uploaded. */
  uploadSessionId?: string;

  /* Payment. */
  paymentMethod?: 'merchant' | 'transfer' | 'installment' | 'cash';
  /** Term in months, parsed from the maintained installment_plan options. */
  installmentMonths?: number;
  /** Value from the maintained payment_merchant dropdown (bank / terminal). */
  merchantProvider?: string;
  approvalCode?: string;
  /** Deposit / amount collected at handover in centi-MYR (sen). */
  depositCenti?: number;
  /** The SAME deposit under Houzs's current key. Both are sent, never one —
   *  see soMoneyPayload. */
  depositSen?: number;
  /** Split payment (Loo 2026-06-06) — when the handover collected SEVERAL
   *  transactions (e.g. half cash + half card), every transaction rides the
   *  create payload and the server books each as an is_deposit ledger row
   *  with deposit_centi = the sum. Strictly validated server-side (400
   *  invalid_payments on a bad row). Omitted for the ordinary single
   *  payment — the legacy depositCenti path then runs unchanged. */
  payments?: Array<{
    method: 'merchant' | 'transfer' | 'installment' | 'cash';
    /** Centi-MYR, under both spellings — Houzs's payment schema REQUIRES
     *  amountSen, so a row carrying only amountCenti is rejected 400. */
    amountCenti: number;
    amountSen: number;
    /** Spec D4 — each split payment's own slip upload session. Omitted for cash
     *  legs, which carry no slip (Loo 2026-06-18); the server requires it for
     *  every non-cash row. */
    uploadSessionId?: string;
    approvalCode?: string;
    merchantProvider?: string;
    installmentMonths?: number;
  }>;

  /* Delivery fee (migration 0133). POS handover opts the SO into the
   *  server-recomputed delivery fee (base + cross-category + special-model +
   *  additional). Without this flag the SO charges no delivery — backend-
   *  authored SOs stay unaffected. */
  applyDeliveryFee?: boolean;
  /** Free-form delivery fee keyed by sales at handover, whole MYR. Server
   *  clamps negatives to 0 and scales to sen. */
  additionalDeliveryFee?: number;
  /** Cross-category follow-up: the earlier SO's doc_no sales typed at handover.
   *  The server validates it and charges this SO the reduced cross / special-
   *  cross delivery rate. Migration 0141. */
  crossCategorySourceDocNo?: string;

  /* Handover add-ons (SO-SKU spec P2, §4.2). The SELECTION only — ids +
   * quantities; the server re-prices each from the addons table (never the
   * client) and books them as SVC-DISPOSE-* / SVC-LIFT-CARRY SERVICE lines.
   * lift carries floorsCount/itemsCount (first 2 floors free, RM100 per
   * chargeable floor·item — D6). Omitted when nothing selected; an old PWA
   * that doesn't send it simply books no add-on lines (back-compat). */
  addons?: Array<{
    id: string;
    qty?: number;
    floorsCount?: number;
    itemsCount?: number;
  }>;

  /* Items. */
  items: PosHandoffItem[];
}

/** The Processing Date, under BOTH payload keys the two backends read.
 *
 *  Houzs migration 0286 renamed `internal_expected_dd` → `processing_date`, and
 *  the request key `internalExpectedDd` → `processingDate` with it (Houzs
 *  `d33ac743`, 2026-08-13). The rename was made on the belief that no client
 *  sends the legacy key — but this POS sends exactly that, on the handover
 *  create AND the SO-detail header PATCH. Houzs's create then read
 *  `body.processingDate` (absent → null) beside a `customerDeliveryDate` that
 *  WAS present, and refused the whole order as half a date pair:
 *  `processing_delivery_must_pair`, 400, every handover carrying dates
 *  (2026-08-15). Only "For further notice" orders, which send neither date,
 *  still went through.
 *
 *  Both keys, never one. Houzs prefers the canonical key when a body carries
 *  both (readSoProcessingDateFromBody), and 2990's own API — still the target
 *  in local dev — reads only the legacy one. Sending a key a backend does not
 *  know is free; sending only the key it stopped knowing is an outage.
 *
 *  `null` is a real value here: the SO header PATCH clears a Processing Date by
 *  sending it. `undefined` is not — the caller omits the whole pair instead. */
export const soProcessingDatePayload = <T extends string | null>(
  processDate: T,
): { internalExpectedDd: T; processingDate: T } => ({
  internalExpectedDd: processDate,
  processingDate: processDate,
});

/** The SAME money amount under BOTH spellings — the `soProcessingDatePayload`
 *  pattern applied to money, and for the same reason.
 *
 *  Houzs migration 0305 (their #2438, 2026-08-18) renamed 291 `_centi` columns
 *  across 70 tables to `_sen`, and the payload keys with them. Their SO create
 *  now reads ONLY `unitPriceSen` / `discountSen` / `depositSen`, via
 *  `Number(it.discountSen ?? 0)` and `typeof body.depositSen === 'number'`. An
 *  absent key is `undefined`, not an error, so the old spelling fails SILENTLY:
 *    · a voucher's `discountCenti` becomes NO discount — the customer pays full
 *      price while 2990's ledger has already marked the redemption APPLIED;
 *    · `depositCenti` becomes a deposit of 0 on every handover;
 *    · `unitPriceCenti` becomes a client price of 0, which the drift gate reads
 *      as "not provided" and quietly replaces with the server's own recompute.
 *  Nothing 400s. That is what makes it worse than the outage the date pair
 *  caused.
 *
 *  The unit is IDENTICAL — centi-MYR and sen are both hundredths of a ringgit.
 *  This is a rename, never a conversion: do not scale either side.
 *
 *  Sending a key a backend does not know is free; sending only the key it
 *  stopped knowing is a silent money defect. Both keys, never one. */
export const soMoneyPayload = <K extends string, T extends number>(
  key: K,
  amount: T,
): Record<`${K}Centi` | `${K}Sen`, T> =>
  ({ [`${key}Centi`]: amount, [`${key}Sen`]: amount }) as Record<
    `${K}Centi` | `${K}Sen`,
    T
  >;

/** Read a money amount that may arrive under either spelling. Canonical
 *  (`*Sen`) wins; `*Centi` is the fallback for anything still serving the old
 *  key (2990's own API, and any Houzs surface not yet migrated). */
export const readSoMoney = (
  row: Record<string, unknown> | null | undefined,
  key: string,
): number => {
  const sen = row?.[`${key}Sen`];
  if (typeof sen === 'number') return sen;
  const centi = row?.[`${key}Centi`];
  return typeof centi === 'number' ? centi : 0;
};

export interface PosHandoffItem {
  itemCode: string;
  itemGroup: 'sofa' | 'bedframe' | 'mattress' | 'accessory' | 'fabric_accessory' | 'others';
  description: string;
  qty: number;
  /** Centi-MYR. LEGACY SPELLING — see soMoneyPayload. */
  unitPriceCenti: number;
  /** The SAME amount under Houzs's current key. Both are sent, never one. */
  unitPriceSen: number;
  /** Centi-MYR. LEGACY SPELLING — see soMoneyPayload. */
  discountCenti: number;
  /** The SAME amount under Houzs's current key. Both are sent, never one. */
  discountSen: number;
  /** Freeform per-line variant snapshot — sofa cells/fabric/colour, bedframe
   *  size/colour/leg-height/gap/etc. Coordinator-side SoLineCard renders this
   *  into the bedframe / sofa variants grid (see apps/backend SoLineCard). */
  variants: Record<string, unknown> | null;
  /** PWP Code Voucher (migration 0130) — the cart line's stable key. NOT
   *  persisted on the SO line; the server uses it at Confirm to flip this
   *  order's un-applied RESERVED codes (keyed by cart_line_key) to AVAILABLE. */
  cartLineKey?: string;
}

/** Map a POS cart line's CartConfig.kind → SO item_group. The Backend's
 *  SoLineCard / SalesOrderDetail switches on this string to decide which
 *  variants grid to render (sofa vs bedframe vs mattress). It also drives the
 *  delivery-fee deliverable-category set (sofa/mattress/bedframe) + revenue
 *  bucketing.
 *
 *  The cart line itself carries the mfg `category` (set by the configurator on
 *  size + bedframe lines for PWP), so we trust THAT first — the catalog lookup
 *  (`product.category`) misses for size-variant SKUs in production (`products`
 *  is empty; the SKU id isn't a catalog card), which used to bucket every
 *  mattress as 'others' → 0 delivery fee + wrong revenue split. A `size` line
 *  with no resolvable category is almost always a mattress. */
export const inferItemGroup = (
  config: CartConfig,
  product: LegacyProduct | undefined,
): PosHandoffItem['itemGroup'] => {
  if (config.kind === 'sofa') return 'sofa';
  if (config.kind === 'bedframe') return 'bedframe';
  const fromConfig = 'category' in config && config.category ? String(config.category).toLowerCase() : '';
  // Sofa Accessory — Houzs's own group name, so its create gate asks for the
  // fabric the line carries (and never a seat size, as anything matching
  // 'sofa' below would).
  if (fromConfig === 'fabric_accessory') return 'fabric_accessory';
  const categoryId = fromConfig || (product?.category?.id?.toLowerCase() ?? '');
  if (categoryId.includes('mattress')) return 'mattress';
  if (categoryId.includes('sofa')) return 'sofa';
  if (categoryId.includes('bedframe')) return 'bedframe';
  if (categoryId.includes('accessor') || categoryId.includes('addon')) return 'accessory';
  // A size-priced line we couldn't classify is a mattress (sofas/bedframes have
  // their own kinds). Keeps delivery + revenue correct when the catalog is empty.
  if (config.kind === 'size') return 'mattress';
  return 'others';
};

/** True when a cart line has been made free by a Free Item Campaign. cart.makeFree
 *  stamps `config.freeItemCampaignId` (and forces total:0); this flat marker is
 *  only rewritten to `variants.freeItem` at submit (buildVariants below), so the
 *  pre-submit delivery preview must test the config field — NOT the shared
 *  isFreeItemLine(variants), which would silently never match here. */
export const isFreeItemConfig = (config: CartConfig): boolean =>
  Boolean((config as { freeItemCampaignId?: string | null }).freeItemCampaignId);

const DELIVERABLE_GROUPS = new Set(['sofa', 'mattress', 'bedframe']);

/** One mfg-catalog row, narrowed to what the delivery-fee rule matcher needs.
 *  The Handover passes `useMfgCatalogIndex()` (Map<sku id, MfgCatalogRow>) here —
 *  the same index CartContents uses for Free Item eligibility — so the line's
 *  Model + category resolve even for size-variant SKUs the legacy catalog misses. */
interface DeliveryRuleMfgRow {
  category?: string | null;
  modelId?: string | null;
}

/** Flatten one cart line to the shared RuleLineInput the special-delivery matcher
 *  expects. Mirrors the server's RuleLineInput construction in
 *  POST /mfg-sales-orders so client preview + server recompute match exactly:
 *    - category / modelId from the mfg catalog row (not the legacy catalog),
 *    - sizeCode from the configured size id (mattress / bedframe variant rules),
 *    - builtCompartments from the sofa build cells (combo / compartment rules). */
const cartLineToRuleInput = (
  config: CartConfig,
  mfgRow: DeliveryRuleMfgRow | undefined,
): RuleLineInput => {
  const cfg = config as {
    sizeId?: string | null;
    cells?: Array<{ moduleId?: unknown }>;
  };
  // Model comes from the mfg catalog row ONLY — mirrors CartContents.tsx (the
  // canonical Free Item construction) and the server create-path
  // (mfg-sales-orders.ts uses product.model_id). Preferring config.modelId here
  // would let the POS preview resolve a different Model than the server recompute
  // for the same SKU id — an honest-pricing drift seam the server doesn't share.
  const modelId = mfgRow?.modelId ?? null;
  const builtCompartments = Array.isArray(cfg.cells)
    ? cfg.cells.map((c) => String(c?.moduleId ?? '')).filter(Boolean)
    : [];
  return {
    category: String(mfgRow?.category ?? ''),
    modelId,
    sizeCode: sizeIdToMfgCode(cfg.sizeId),
    builtCompartments,
  };
};

/** Build computeSoDeliveryFee's `categoryIds` + `specialModels` inputs from POS
 *  cart lines, EXCLUDING free-item-campaign lines — a giveaway carries no
 *  delivery charge. Mirrors the server's freeItemByIdx exclusion in
 *  POST /mfg-sales-orders (commit 6071d647) so the POS preview equals the fee the
 *  server actually persists (no customer-facing mismatch). A makeFree split keeps
 *  its paid remainder deliverable — only the free line drops out.
 *
 *  Special fees are matched via the #691 RuleTarget abstraction (migration 0182):
 *  each special-delivery rule's `target` (model / variant / compartment / combo)
 *  is run against the cart's RuleLineInput[] with the SAME shared
 *  `deliveryTargetMatchesAnyLine` the server uses — every matching rule contributes
 *  one special fee entry. Fees stay whole-MYR here (the entire POS preview pipeline
 *  is whole-MYR: subtotal + base + delivery all in RM); the server works in sen. */
export const buildDeliveryFeeCartInputs = (
  lines: CartLine[],
  productById: Map<string, LegacyProduct>,
  mfgById: Map<string, DeliveryRuleMfgRow>,
  rules: SpecialDeliveryFee[],
  comboModulesById: Map<string, string[][]>,
): { categoryIds: string[]; specialModels: SpecialModelDeliveryFee[] } => {
  const payable = lines.filter((l) => !isFreeItemConfig(l.config));
  const categoryIds = payable
    .map((l) => inferItemGroup(l.config, productById.get(l.config.productId)))
    .filter((g) => DELIVERABLE_GROUPS.has(g));
  // Flatten payable lines to RuleLineInput[] (free-item lines already dropped —
  // a giveaway carries no special transport fee, mirroring the server).
  const ruleLines = payable.map((l) => cartLineToRuleInput(l.config, mfgById.get(l.config.productId)));
  const specialModels = rules
    .filter((r) => deliveryTargetMatchesAnyLine(ruleLines, parseRuleTargets(r.target), comboModulesById))
    .map((r) => ({ standaloneFee: r.standaloneFee, crossCategoryFollowupFee: r.crossCatFollowupFee }));
  return { categoryIds, specialModels };
};

/** Build the `variants` JSON column for one cart line. The shape matches what
 *  apps/backend SoLineCard expects per category:
 *    sofa:     { bundleId?, cells?, depth?, fabricId?, fabricLabel?,
 *                colourId?, colourLabel?, seatUpgradeLabel?, seatUpgradeFootrest? }
 *    bedframe: { sizeId, sizeOther?, colourId?, colourLabel?, gap?, gapLabel?,
 *                legHeight?, legHeightLabel?, divanHeight?, divanHeightLabel?,
 *                totalHeight?, totalHeightLabel?, specialIds?, specialLabels? }
 *    size:     { sizeId, addonExtras? }
 *    flat:     null  (no variants)
 *  We snapshot every label too so the Backend doesn't need a join to render
 *  the customer-visible spec on the SO detail page. */
const buildVariants = (config: CartConfig): Record<string, unknown> | null => {
  if (config.kind === 'sofa') {
    const v: Record<string, unknown> = {};
    if (config.bundleId)        v.bundleId = config.bundleId;
    if (config.cells)           v.cells = config.cells;
    if (config.accessories?.length) v.sofaAccessories = config.accessories.map(({ id, modelId, cellId }) => ({ id, modelId, cellId }));
    if (config.depth)           v.depth = config.depth;
    if (config.cells && config.depth) Object.assign(v, sizesOnOrder(config.cells, config.depth));
    if (config.seatUpgradeLabel != null)    v.seatUpgradeLabel = config.seatUpgradeLabel;
    if (config.seatUpgradeFootrest != null) v.seatUpgradeFootrest = config.seatUpgradeFootrest;
    if (config.fabricId)        v.fabricId = config.fabricId;
    if (config.fabricLabel)     v.fabricLabel = config.fabricLabel;
    if (config.colourId)        v.colourId = config.colourId;
    if (config.colourLabel)     v.colourLabel = config.colourLabel;
    if (config.colourHex)       v.colourHex = config.colourHex;
    // The colour code IS the procurement fabric_code (fabric_colours.colour_id =
    // fabric_trackings.fabric_code, e.g. "CG-002"). Send it as fabricCode so the
    // server resolves the cost row, satisfies the required-fabricCode variant
    // rule, and enforces the Model's allowed fabric pool. fabricId stays the
    // series ('CG') that drives the SELLING tier add-on.
    if (config.colourId)        v.fabricCode = config.colourId;
    // Sofa leg height (Loo 2026-06-03) — server prices it from the sofaLegHeights
    // SELLING pool + gates it against the Model's leg_heights (allowed_options).
    if (config.sofaLegHeight)   v.sofaLegHeight = config.sofaLegHeight;
    // PWP Code Voucher (Phase 2) — sofa redeemed at its combo PWP price. The
    // server re-matches the build vs the code's reward combos + marks it USED.
    if (config.pwp) {
      v.pwp = true;
      if (config.pwpCode) v.pwpCode = config.pwpCode;
    }
    // Special Add-ons (migration 0134) — codes → variants.specials (server prices
    // from special_addons + gates) + chosen option-group labels for the 追问.
    if (config.specialIds && config.specialIds.length > 0) {
      v.specials = config.specialIds;
      v.specialIds = config.specialIds;
    }
    if (config.specialLabels && config.specialLabels.length > 0) v.specialLabels = config.specialLabels;
    if (config.specialChoices && Object.keys(config.specialChoices).length > 0) v.specialChoices = config.specialChoices;
    if (config.remark?.trim())          v.remark = config.remark.trim();
    if (config.extraAddonNote?.trim())  v.extraAddonNote = config.extraAddonNote.trim();
    if ((config.extraAddonAmountRM ?? 0) > 0) v.extraAddonAmountRM = config.extraAddonAmountRM;
    if (config.summary)         v.summary = config.summary;
    return Object.keys(v).length > 0 ? v : null;
  }
  if (config.kind === 'bedframe') {
    // colourId optional since 2026-06-11 (fabric "confirm later", same as the
    // sofa rule) — omitted fabric keys leave the SO's fabricCode axis open;
    // so-variant-rule blocks any Processing date until a coordinator fills it.
    const v: Record<string, unknown> = {
      sizeId: config.sizeId,
    };
    if (config.colourId)              v.colourId = config.colourId;
    if (config.fabricId)              v.fabricId = config.fabricId;
    if (config.fabricLabel)           v.fabricLabel = config.fabricLabel;
    // PWP (换购) — the salesperson redeemed this bed frame at its PWP price via a
    // voucher code (migration 0130). The server re-validates the code + marks it
    // USED at Confirm before locking the PWP base; pwpTriggerLabel is a display
    // snapshot, pwpCode is the voucher (persisted → printed on the SO).
    if (config.pwp) {
      v.pwp = true;
      if (config.pwpCode)             v.pwpCode = config.pwpCode;
      if (config.pwpTriggerLabel)     v.pwpTriggerLabel = config.pwpTriggerLabel;
    }
    // colourId is the fabric colour code (fabric_colours.colour_id) now that
    // bedframe picks fabric → colour. Mirror it to fabricCode for the server's
    // cost lookup + required-fabricCode rule + allowed-fabric gate.
    if (config.colourId)              v.fabricCode = config.colourId;
    if (config.sizeOther)             v.sizeOther = config.sizeOther;
    if (config.colourLabel != null)   v.colourLabel = config.colourLabel;
    if (config.colourHex)              v.colourHex = config.colourHex;
    // The SO API validates (allowed-options), prices (maintenance config), and
    // renders (Backend GRN) these variant fields by their human LABEL — the
    // option `value` like `4"`, never the slug id `leg-4`. Send the label so a
    // restricted Model (e.g. leg_heights) doesn't 409 with variant_not_allowed.
    // Keep the *Label fields too; the SO detail card reads either.
    if (config.gapId)                 v.gap = config.gapLabel ?? config.gapId;
    if (config.gapLabel != null)      v.gapLabel = config.gapLabel;
    if (config.legHeightId)           v.legHeight = config.legHeightLabel ?? config.legHeightId;
    if (config.legHeightLabel != null) v.legHeightLabel = config.legHeightLabel;
    if (config.divanHeightId)         v.divanHeight = config.divanHeightLabel ?? config.divanHeightId;
    if (config.divanHeightLabel != null) v.divanHeightLabel = config.divanHeightLabel;
    if (config.totalHeightId)         v.totalHeight = config.totalHeightLabel ?? config.totalHeightId;
    if (config.totalHeightLabel != null) v.totalHeightLabel = config.totalHeightLabel;
    // Special Add-ons (migration 0134): specialIds holds special_addons CODES.
    // Send them ALSO as variants.specials — the field the server prices from
    // (special_addons pool) + the allowed-options gate validates. specialChoices
    // carries the chosen option-group labels for the 追问 surcharge + SO description.
    if (config.specialIds && config.specialIds.length > 0) {
      v.specialIds = config.specialIds;
      v.specials = config.specialIds;
    }
    if (config.specialLabels && config.specialLabels.length > 0) v.specialLabels = config.specialLabels;
    if (config.specialChoices && Object.keys(config.specialChoices).length > 0) v.specialChoices = config.specialChoices;
    if (config.remark?.trim())          v.remark = config.remark.trim();
    if (config.extraAddonNote?.trim())  v.extraAddonNote = config.extraAddonNote.trim();
    if ((config.extraAddonAmountRM ?? 0) > 0) v.extraAddonAmountRM = config.extraAddonAmountRM;
    if (config.summary)               v.summary = config.summary;
    return v;
  }
  if (config.kind === 'size') {
    const v: Record<string, unknown> = { sizeId: config.sizeId };
    if (config.addonExtras && config.addonExtras.length > 0) v.addonExtras = config.addonExtras;
    // PWP (换购) — a mattress redeemed at its PWP price via a voucher code. The
    // server re-validates the code + marks it USED at Confirm.
    if (config.pwp) {
      v.pwp = true;
      if (config.pwpCode) v.pwpCode = config.pwpCode;
      if (config.pwpTriggerLabel) v.pwpTriggerLabel = config.pwpTriggerLabel;
    }
    // Special Add-ons (migration 0134) — mattress add-ons (engine now prices
    // MATTRESS specials). codes → variants.specials + chosen choices.
    if (config.specialIds && config.specialIds.length > 0) {
      v.specials = config.specialIds;
      v.specialIds = config.specialIds;
    }
    if (config.specialLabels && config.specialLabels.length > 0) v.specialLabels = config.specialLabels;
    if (config.specialChoices && Object.keys(config.specialChoices).length > 0) v.specialChoices = config.specialChoices;
    if (config.remark?.trim())          v.remark = config.remark.trim();
    if (config.extraAddonNote?.trim())  v.extraAddonNote = config.extraAddonNote.trim();
    if ((config.extraAddonAmountRM ?? 0) > 0) v.extraAddonAmountRM = config.extraAddonAmountRM;
    if (config.summary)               v.summary = config.summary;
    return v;
  }
  // A Sofa Accessory (owner 2026-10-16) carries its fabric: Houzs requires one
  // on every fabric_accessory line (so-variant-rule: fabricCode or an alias),
  // keys its stock by it and checks it against the accessory Model's pool
  // (fabricCode / colourId, or the series via fabricId). ONLY fabric keys — the
  // leg / specials / seat pools are checked for every category, so a sofa's
  // depth or leg copied here would be refused or print on the line.
  if (config.category === 'FABRIC_ACCESSORY') {
    const v: Record<string, unknown> = {};
    if (config.fabricId) v.fabricId = config.fabricId;
    if (config.accessoryOfKey && config.accessoryPieceIds?.length) {
      v.sofaAccessoryOfKey = config.accessoryOfKey;
      v.sofaAccessoryPieceIds = config.accessoryPieceIds;
    }
    if (config.fabricLabel) v.fabricLabel = config.fabricLabel;
    if (config.colourId) { v.colourId = config.colourId; v.fabricCode = config.colourId; }
    if (config.colourLabel) v.colourLabel = config.colourLabel;
    if (config.colourHex) v.colourHex = config.colourHex;
    return Object.keys(v).length ? v : null;
  }
  // flat — nothing to capture beyond the product itself.
  return null;
};

/** Map a size-library id (mattress/bedframe picker vocab) → mfg size_code.
 *  Inverse of MFG_SIZE_CODE_TO_LIB in queries.ts. Only the 4 standard sizes
 *  are pickable in POS, so this covers every cart-line sizeId. */
const SIZE_LIB_TO_MFG: Record<string, string> = {
  king: 'K', queen: 'Q', single: 'S', 'super-single': 'SS',
};

interface MfgCodeRow {
  id: string;
  code: string;
  model_id: string | null;
  category: string;
  size_code: string | null;
}

/** A sibling SKU as the size resolver needs it: its code, its own name (the
 *  size-specific one — "…MATTRESS (152X190X30CM)") and the size it covers. */
type SiblingSku = { code: string; name?: string | null; size_code: string | null };

/** What fetchItemCodeMap resolves per cart line: the bookable mfg code, the
 *  size-resolved SKU's OWN name, and the clean Model name (product_models.name)
 *  for the sofa SO line description. */
export interface SoLineResolution {
  codeByKey: Map<string, string>;
  /** Only set when a size-variant line actually resolved to a sibling SKU —
   *  that sibling's name is the description the SO line must carry. */
  skuNameByKey: Map<string, string>;
  modelNameByKey: Map<string, string>;
}

/** The SKU a size-variant line really books: the sibling whose size_code matches
 *  the picked size, else the cart's own row. Returns the sibling ONLY when the
 *  size actually resolved, so callers can tell "re-resolved by size" apart from
 *  "booked the row it already had".
 *
 *  Why this exists: the POS cart stores `productId` = an mfg_products.id
 *  (`mfg-xxxx`), but the Sales Order API validates + reprices against
 *  mfg_products.CODE (e.g. "2990 AKKA-FIRM MATT (K)"). For mattress / bedframe
 *  each size is its OWN SKU/code, so we resolve the size-specific sibling by
 *  matching the chosen sizeId → size_code. Sofas / flat lines book the row's
 *  own code (sofas reprice from module SKUs server-side; flat is single-SKU). */
const resolveSizeSibling = (
  config: CartConfig,
  baseRow: MfgCodeRow,
  siblings: SiblingSku[],
): SiblingSku | undefined => {
  const sizeId = config.kind === 'size' || config.kind === 'bedframe' ? config.sizeId : null;
  if (!sizeId || !baseRow.model_id) return undefined;
  const want = SIZE_LIB_TO_MFG[sizeId];
  if (!want) return undefined;
  return siblings.find((s) => (s.size_code ?? '').toUpperCase() === want);
};

/** Resolve the real mfg_products.code an SO line should book, given the line's
 *  config, its mfg row (looked up by productId), and that Model's sibling SKUs.
 *  Returns undefined when the id isn't a known mfg row — caller falls back. */
export const pickSoItemCode = (
  config: CartConfig,
  baseRow: MfgCodeRow | undefined,
  siblings: SiblingSku[],
): string | undefined => {
  if (!baseRow) return undefined;
  return resolveSizeSibling(config, baseRow, siblings)?.code ?? baseRow.code;
};

/** The name of the SKU `pickSoItemCode` books, but ONLY when the size resolver
 *  moved the line off its cart row — i.e. exactly the case the description used
 *  to get wrong.
 *
 *  The bug (2026-08-03, owner spotted it on 2990-PO-2608-005): the POS catalog
 *  card is ONE lead SKU per Model (a K row for the mattress models), so the cart
 *  snapshots the LEAD SKU's name in `config.productName` while `sizeId` carries
 *  the size the customer actually bought. itemCode was re-resolved per size,
 *  description was not — so a Queen/Single/Super-single line printed the KING
 *  name ("…MATTRESS (183X190X30CM)") all the way through SO → PO → the supplier's
 *  copy. Only a King line came out right. The size-resolved sibling's own name
 *  is the fix, and it's deliberately NOT applied to flat/sofa lines so no other
 *  description changes shape. */
export const pickSoSkuName = (
  config: CartConfig,
  baseRow: MfgCodeRow | undefined,
  siblings: SiblingSku[],
): string | undefined => {
  if (!baseRow) return undefined;
  const name = (resolveSizeSibling(config, baseRow, siblings)?.name ?? '').trim();
  return name || undefined;
};

/** What the catalogue says of a SKU: `{ id }` is that one, `{ modelId }` every SKU of a Model (GET /pos-pools/mfg-catalog). */
export type CatalogRead = (params: { id: string } | { modelId: string }) => Promise<MfgCatalogApiRow[]>;

/** Resolve each cart line's bookable mfg code + clean Model name. Two reads:
 *  (1) the cart's mfg rows by id (+ their Model's name via the FK embed),
 *  (2) their Models' sibling SKUs (only when a size-variant line needs the
 *  size-specific code). The Model name feeds the sofa SO line description
 *  ("Annsa · 1A(LHF) + 1A(RHF)", Chairman 2026-06-03) — without it the
 *  description fell back to the lead per-module SKU name. */
export const resolveItemCodes = async (lines: CartLine[], read: CatalogRead): Promise<SoLineResolution> => {
  const result: SoLineResolution = { codeByKey: new Map(), skuNameByKey: new Map(), modelNameByKey: new Map() };
  const productIds = [...new Set(lines.map((l) => l.config.productId).filter(Boolean))];
  const rows = (await Promise.all(productIds.map(async (id) => (await read({ id }))[0]))).filter((r): r is MfgCatalogApiRow => !!r);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const modelIds = [...new Set(lines
    .filter((l) => l.config.kind === 'size' || l.config.kind === 'bedframe')
    .map((l) => byId.get(l.config.productId)?.model_id)
    .filter((m): m is string => Boolean(m)))];
  const siblings = new Map(await Promise.all(modelIds.map(async (modelId) => [modelId, await read({ modelId })] as const)));
  for (const l of lines) {
    const base = byId.get(l.config.productId);
    const sibs = base?.model_id ? siblings.get(base.model_id) ?? [] : [];
    const code = pickSoItemCode(l.config, base, sibs);
    if (code) result.codeByKey.set(l.key, code);
    const skuName = pickSoSkuName(l.config, base, sibs);
    if (skuName) result.skuNameByKey.set(l.key, skuName);
    const model = modelOf(base);
    if (model?.name) result.modelNameByKey.set(l.key, model.name);
  }
  return result;
};

/** Marshal one POS CartLine into the SO items payload. itemCode is the
 *  size-specific mfg_products.code resolved by fetchItemCodeMap (passed in as
 *  `resolvedItemCode`); falls back to the legacy catalog sku, then the raw
 *  productId, so a partial catalog never blocks confirm. itemGroup = category.
 *  unitPriceCenti = config.total (whole MYR) × 100 — POS stores whole ringgit,
 *  the Backend SO ledger is sen. */
export const cartLineToSoItem = (
  line: CartLine,
  productById: Map<string, LegacyProduct>,
  resolvedItemCode?: string,
  resolvedModelName?: string,
  resolvedSkuName?: string,
  /* Campaign voucher share for THIS line, in sen (migration 0212). Comes from
     planVoucher() → splitVoucherAcrossLines(), already apportioned and already
     bounded by the line's own value — the server rejects 422 invalid_discount
     on anything above `qty × unit`. 0 for every line when no voucher is
     applied, which is the state this was hardcoded to before. */
  discountCenti = 0,
): PosHandoffItem => {
  const product = productById.get(line.config.productId);
  // Fallback to the line's productId if neither the resolver nor the catalog
  // produced a code — the coordinator's SO detail surface uses item_code as the
  // human ref, so a missing SKU is preferable to a blocking failure at confirm.
  const itemCode = resolvedItemCode ?? product?.sku ?? line.config.productId;
  const itemGroup = inferItemGroup(line.config, product);
  // 0170 — Default Free Gift marker. The server re-derives eligibility from the
  // order's real trigger lines; triggerRef/triggerKind here are informational.
  const cfg = line.config as {
    isFreeGift?: boolean; freeGiftCampaign?: string | null; freeGiftTriggerKey?: string; productId: string;
  };
  const freeGift = cfg.isFreeGift
    ? { freeGift: { triggerRef: cfg.freeGiftTriggerKey ?? '', triggerKind: 'product' as const, campaignName: cfg.freeGiftCampaign ?? null, giftProductId: cfg.productId } }
    : null;
  // 0176 — Free Item Campaign marker. campaignName is resolved server-side; we
  // send only the campaignId (the server re-validates eligibility + cap).
  const fic = (line.config as { freeItemCampaignId?: string | null });
  const freeItem = fic.freeItemCampaignId
    ? { freeItem: { campaignId: fic.freeItemCampaignId } }
    : null;
  // Whole-MYR → sen. POS uses INTEGER ringgit (db/schema.ts §Money), the
  // Backend SO ledger is sen — multiply at the boundary.
  const unitPriceCenti = Math.round(line.config.total * 100);
  // Sales Order line description (Chairman 2026-06-03): a sofa lists the Model
  // name followed by every compartment code of the build, left-to-right —
  // "Lyyar · 1A(LHF) + 1NA + 2A(RHF)". Other categories keep the Model/product
  // name. A bundle-only sofa (no cells) falls back to the Model name.
  // `resolvedModelName` (product_models.name via fetchItemCodeMap) is the
  // clean Model name; without it a sofa line fell back to its snapshot
  // productName — the lead per-module SKU name ("SOFA ANNSA 1A(LHF)").
  // A size-variant line (mattress / bedframe) describes the SKU it actually
  // books — `resolvedSkuName`, the sibling picked by the chosen size. Both
  // snapshots below name the LEAD SKU of the Model (the K row for the mattress
  // models), which is how every non-King line used to print King dimensions
  // (see pickSoSkuName). Sofa / flat lines keep their existing sources.
  const fallbackName = product?.name ?? line.config.productName ?? itemCode;
  let description = resolvedSkuName ?? fallbackName;
  if (line.config.kind === 'sofa') {
    const modelName = resolvedModelName ?? fallbackName;
    description = modelName;
    if (line.config.cells && line.config.cells.length > 0) {
      // Left-to-right WALK (Loo 2026-06-12) — chaise wing first, then the
      // corner, then across to the right arm; same order the server's P3
      // split persists the per-module lines in.
      const codes = sofaCodes(line.config.cells, line.config.depth ?? '24');
      if (codes.length > 0) description = `${modelName} · ${codes.join(' + ')}`;
    }
  }
  return {
    itemCode,
    itemGroup,
    description,
    qty: line.qty,
    ...soMoneyPayload('unitPrice', unitPriceCenti),
    ...soMoneyPayload('discount', discountCenti),
    variants: (freeGift || freeItem)
      ? { ...(buildVariants(line.config) ?? {}), ...freeGift, ...freeItem }
      : buildVariants(line.config),
    cartLineKey: line.key,
  };
};

/** Marshal the full cart into the items array. Empty cart returns []. Pass
 *  `resolution` (from fetchItemCodeMap) so each line books its real mfg code,
 *  the size-resolved SKU name for its description, and the clean Model name for
 *  the sofa description; omit it only in tests that exercise the legacy
 *  catalog-sku fallback. */
export const cartLinesToSoItems = (
  lines: CartLine[],
  products: LegacyProduct[] | undefined,
  resolution?: SoLineResolution,
  /* Campaign voucher shares keyed by CART LINE KEY (migration 0212). Omit and
     every line gets 0, which is what the TBC-probe caller wants — it only reads
     `variants`, and handing it a discount would be meaningless there. Only the
     real submit payload passes this. */
  discountByLineKey?: Record<string, number>,
): PosHandoffItem[] => {
  const productById = new Map<string, LegacyProduct>(
    (products ?? []).map((p) => [p.id, p]),
  );
  return lines.map((l) =>
    cartLineToSoItem(
      l,
      productById,
      resolution?.codeByKey.get(l.key),
      resolution?.modelNameByKey.get(l.key),
      resolution?.skuNameByKey.get(l.key),
      discountByLineKey?.[l.key] ?? 0,
    ),
  );
};
