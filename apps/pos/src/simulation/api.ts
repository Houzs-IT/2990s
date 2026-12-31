import { splitVoucherAcrossLines } from '@2990s/shared/voucher-split';
import { PAYMENT_METHOD_CODES } from '@2990s/shared/payment-methods';
import { MFG_SIZE_CODE_TO_LIB } from '@2990s/shared/pos/catalogue';
import { canonicalizeVariants, missingVariantAxes } from '@2990s/shared/so-variant-rule';
import { buildSpecialsPoolFromAddons, computeMfgLinePrice, type MfgPricingProduct } from '@2990s/shared/mfg-pricing';
import { buildVariantSummary, comboAccessoriesKey, comboSlotsKey, matchComboSubset, campaignsCoveringLine, buildFreeGiftTriggers, validateFreeGiftClaims, normalizeCompartmentCode, splitSofaCode, todayMY, bedframePriceAt, canonicalizeComboModulesForStorage, computeSofaSellingAtTier, ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, sofaHeightKey, sofaModulePriceBookFromSkus, type PosTierPrices, type SofaPriceTier } from '@2990s/shared';
import { meetsProceedGate, meetsProcessingDatePaymentGate } from '@2990s/shared/order-rules';
import { splitSofaBuildIntoModuleLines } from '@2990s/shared/so-sofa-split';
import { planVoucher } from '../lib/voucher-apply';
import { NO_VENUE, type SalesPlaceEntry } from '../lib/sales-place';
import { orderedBedframePrices, orderedSofaPrices, type OrderedSofa } from '../lib/sofa-fabric-change';
import { bedframeTierOfFabric, comboTierPricesOf, sofaTierOfFabric } from '../lib/sofa-price-tiers';
// Pure calendar helper used by the actual API's board and sales summary. It
// performs no I/O and keeps inclusive MY-local date ranges consistent.
import { monthBoundsMy, rangeBoundsMy } from '../../../api/src/lib/my-time';
import * as fixtures from './fixtures';
import { marketingDispatch, resetMarketingSimulation, simulationPersona } from './marketing';
import { productListsDispatch, resetProductLists } from './product-lists';
import { orderDeliveryFee, productPromosDispatch, resetProductPromos } from './product-promos';
import { productStoriesDispatch, resetProductStories } from './product-stories';
import { commissionDispatch, commissionOrdersDispatch, resetCommissionSimulation } from './commission';
import { aiConnectorDispatch, resetAiConnector } from './ai-connector';

// This module never calls fetch. Every response, including failures, is local.
// The bootstrap intercepts API traffic before importing the actual POS app.
export const SIMULATION_STORAGE_KEY = '2990:mobile-simulation:v1';
type Row = Record<string, any>;
type StoredOrder = { salesOrder: Row; items: Row[]; payments: Row[] };
type Store = { version: 1; serial: number; cart: { lines: Row[]; sourceQuoteId: string | null }; orders: StoredOrder[]; quotes: Row[]; picks: Row[]; pwp: Row[]; slips: Record<string, Row>; redemptions: Row[]; idempotency: Record<string, { body: string; docNo: string }>; modelOptions?: Record<string, Row>; modelActive?: Record<string, boolean>; skuPosActive?: Record<string, boolean>; skuSeatPrices?: Record<string, Row[]>; skuPrices?: Record<string, Row>; fabricSofaTiers?: Record<string, SofaPriceTier>; fabricBedframeTiers?: Record<string, SofaPriceTier>; combos?: Row[]; sharedPicks?: Row[]; specialAddons?: Row[] };
let memory: Store | undefined;
// Modular saves (PATCH /product-models/:id, and a SKU's posActive through PATCH
// /mfg-products/:id) change a fixture Model's allowed_options and active, and a
// fixture SKU's pos_active, in place, so the catalogue reads them too.
const ORIGINAL_MODEL_OPTIONS = new Map(fixtures.models.map((m) => [m.id, JSON.stringify(m.allowed_options)]));
const ORIGINAL_MODEL_ACTIVE = new Map(fixtures.models.map((m) => [m.id, m.active]));
const ORIGINAL_POS_ACTIVE = new Map(fixtures.products.map((p) => [p.id, p.pos_active]));
const ORIGINAL_SEAT_PRICES = new Map(fixtures.products.map((p) => [p.id, p.seat_height_prices]));
const ORIGINAL_PRICES = new Map((fixtures.products as Row[]).map((p) => [p.id, { sell_price_sen: p.sell_price_sen, pwp_price_sen: p.pwp_price_sen, pos_tier_prices: p.pos_tier_prices }]));
function applyModelOptions(store: Store) {
  for (const m of fixtures.models as Row[]) {
    m.allowed_options = store.modelOptions?.[m.id] ?? JSON.parse(ORIGINAL_MODEL_OPTIONS.get(m.id) ?? '{}');
    m.active = store.modelActive?.[m.id] ?? ORIGINAL_MODEL_ACTIVE.get(m.id);
  }
  for (const p of fixtures.products as Row[]) {
    p.pos_active = store.skuPosActive?.[p.id] ?? ORIGINAL_POS_ACTIVE.get(p.id);
    p.seat_height_prices = store.skuSeatPrices?.[p.id] ?? ORIGINAL_SEAT_PRICES.get(p.id);
    Object.assign(p, ORIGINAL_PRICES.get(p.id), store.skuPrices?.[p.id]);
  }
}
const audit: Array<{ method: string; path: string; status: number }> = [];
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const now = () => new Date().toISOString();
const today = todayMY;
const uid = (kind: string) => {
  // A same-Wi-Fi HTTP preview is not a secure context, so randomUUID may be
  // absent even though getRandomValues is available. These are fictional
  // record identifiers, never credentials. Keep catalog initialization usable
  // without installing a crypto shim or changing production order hashing.
  const random = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `demo-${kind}-${random}`;
};
const money = (r: Row, field: string) => Number(r[`${field}Sen`] ?? r[`${field}Centi`] ?? 0);
/* My orders' showroom / roadshow pick, by Houzs's rule (its scm/lib/pos-sales-place.ts):
   an order linked to an event counts under it, every other order under its venue. */
const demoEventAt = (venue: unknown) => fixtures.demoEvents.find((e) => e.venue.toLowerCase() === String(venue ?? '').trim().toLowerCase());
const placeKeyOf = (o: Row): string => o.project_id != null ? `event:${o.project_id}` : `venue:${String(o.venue ?? '').trim().toLowerCase() || NO_VENUE}`;
const pickedPlace = (params: URLSearchParams): string | null => {
  const project = (params.get('project') ?? '').trim();
  if (/^[1-9]\d{0,9}$/.test(project)) return `event:${Number(project)}`;
  const venue = (params.get('venue') ?? '').trim();
  return venue ? `venue:${venue === NO_VENUE ? NO_VENUE : venue.toLowerCase()}` : null;
};
function placesOf(orders: StoredOrder[]): SalesPlaceEntry[] {
  const groups = new Map<string, { order: Row; count: number }>();
  for (const { salesOrder } of orders) {
    const key = placeKeyOf(salesOrder);
    const g = groups.get(key);
    if (g) g.count += 1; else groups.set(key, { order: salesOrder, count: 1 });
  }
  const venues: SalesPlaceEntry[] = [];
  const events: SalesPlaceEntry[] = [];
  for (const { order, count } of groups.values()) {
    if (order.project_id == null) {
      venues.push({ kind: 'venue', venue: String(order.venue ?? '').trim() || null, count });
      continue;
    }
    const e = fixtures.demoEvents.find((x) => x.projectId === order.project_id);
    events.push({ kind: 'event', projectId: order.project_id, venue: e?.venue ?? null, organizer: e?.organizer ?? null, solo: e?.solo ?? false, brand: e?.brand ?? null, startDate: e?.startDate ?? null, endDate: e?.endDate ?? null, count });
  }
  const name = (p: SalesPlaceEntry) => (p.kind === 'venue' ? p.venue : null);
  venues.sort((a, b) => (name(a) === null ? 1 : name(b) === null ? -1 : name(a)!.localeCompare(name(b)!)));
  return [...venues, ...events];
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' } });
const failure = (error: string, reason: string, status = 400) => json({ error, reason, simulation: true }, status);

function lineFromPayload(row: Row, i: number): Row {
  const qty = Number(row.qty ?? 1);
  const unit = money(row, 'unitPrice');
  const discount = money(row, 'discount');
  const product = fixtures.products.find((p) => p.code === row.itemCode);
  const group = row.itemGroup ?? product?.category.toLowerCase() ?? 'others';
  // Under Houzs's own names, as it keeps them: a sofa's depth is its seatHeight, and its sofaLegHeight its legHeight.
  return { id: uid(`line-${i}`), item_code: row.itemCode, item_group: group, description: row.description ?? product?.name ?? row.itemCode, description2: row.description2 ?? (buildVariantSummary(row.itemGroup, row.variants) || null), qty, variants: canonicalizeVariants(group, clone(row.variants ?? {})), remark: row.remark ?? row.variants?.remark ?? null, unit_price_sen: unit, unit_price_centi: unit, discount_sen: discount, discount_centi: discount, total_sen: qty * unit - discount, total_centi: qty * unit - discount, cancelled: false, line_delivery_date: row.lineDeliveryDate ?? null };
}
function linesFromPayload(row: Row, index: number): Row[] {
  if (row.itemGroup !== 'sofa' || !row.variants?.cells?.length) return [lineFromPayload(row, index)];
  const product = fixtures.products.find((p) => p.code === row.itemCode);
  const split = splitSofaBuildIntoModuleLines({ baseModel: product?.base_model, cells: row.variants.cells, buildUnitPriceSen: money(row, 'unitPrice'), buildUnitCostSen: 0, modulePrices: Object.fromEntries(fixtures.products.filter((p) => p.category === 'SOFA').map((p) => [p.code.replace('BOOQIT-', ''), p.sell_price_sen])), depth: row.variants.depth, evenSplitPrice: Number(row.variants.extraAddonAmountRM ?? 0) > 0 });
  if (!split?.length) return [lineFromPayload(row, index)];
  const { cells: _cells, ...variants } = row.variants;
  // Like Houzs: a build's discount is spread over its module rows by value.
  const shares = splitVoucherAcrossLines(
    Array.from({ length: row.qty }, (_, unit) => split.map((s, i) => ({ key: `${unit}:${i}`, lineTotalCenti: s.unitPriceSen }))).flat(),
    money(row, 'discount'),
  ).shares;
  return Array.from({ length: row.qty }, (_, unit) => {
    const buildKey = uid(`build-${index}-${unit}`);
    return split.map((s, i) => lineFromPayload({ ...row, itemCode: s.itemCode, description: s.description, qty: 1, unitPriceSen: s.unitPriceSen, discountSen: shares.find((x) => x.key === `${unit}:${i}`)?.discountCenti ?? 0, variants: { ...variants, buildKey, cellIndex: s.cellIndex, x: s.x, y: s.y, rot: s.rot, ...(s.depth ? { depth: s.depth } : {}) } }, i));
  }).flat();
}
function paymentFromPayload(row: Row, deposit = false): Row {
  const amount = money(row, 'amount');
  return { id: uid('payment'), paid_at: row.paidAt ?? today(), method: row.method ?? 'cash', amount_sen: amount, amount_centi: amount, approval_code: row.approvalCode ?? null, merchant_provider: row.merchantProvider ?? null, online_type: row.onlineType ?? null, installment_months: row.installmentMonths ?? null, slip_key: row.uploadSessionId ? `demo-slips/${row.uploadSessionId}` : null, upload_session_id: row.uploadSessionId ?? null, is_deposit: deposit, collected_by: 'demo-sales', created_at: now() };
}
function refreshTotals(order: StoredOrder) {
  const total = order.items.reduce((sum, l) => sum + (l.cancelled ? 0 : l.total_sen), 0);
  const paid = order.payments.reduce((sum, p) => sum + p.amount_sen, 0);
  Object.assign(order.salesOrder, { total_revenue_sen: total, total_revenue_centi: total, paid_sen_total: paid, paid_centi_total: paid, paid_sen: paid, paid_centi: paid, balance_sen: Math.max(0, total - paid), balance_centi: Math.max(0, total - paid), line_count: order.items.length, updated_at: now() });
}
function createStoredOrder(body: Row, docNo: string): StoredOrder {
  const items: Row[] = (body.items ?? []).flatMap(linesFromPayload);
  if (body.applyDeliveryFee) {
    const fee = orderDeliveryFee(body);
    if (fee) items.push(lineFromPayload({ itemCode: 'SVC-DELIVERY', itemGroup: 'service', description: 'Delivery fee', qty: 1, unitPriceSen: Math.round(fee * 100) }, items.length));
  }
  for (const a of body.addons ?? []) {
    const catalog = fixtures.addons.find((x) => x.id === a.id);
    if (!catalog) continue;
    const qty = catalog.kind === 'floors_items' ? Math.max(0, Number(a.floorsCount ?? 0) - 2) * Number(a.itemsCount ?? 0) : Number(a.qty ?? 1);
    items.push(lineFromPayload({ itemCode: catalog.serviceSku ?? 'SVC-ADDON', itemGroup: 'service', description: catalog.label, qty, unitPriceSen: (catalog.perFloorItem ?? catalog.price) * 100 }, items.length));
  }
  // As Houzs: whoever was picked, but only for a caller who may book for others.
  const seller = fixtures.SIMULATION_COLLEAGUES.find((s) => s.id === body.salespersonId && simulationPersona() === 'director');
  const paymentBodies = body.payments?.length ? body.payments : money(body, 'deposit') > 0 ? [{ ...body, method: body.paymentMethod, amountSen: money(body, 'deposit') }] : [];
  const order: StoredOrder = {
    salesOrder: { doc_no: docNo, debtor_name: body.debtorName, phone: body.phone ?? null, email: body.email ?? null, customer_id: body.customerId ?? 'demo-customer', customer_type: body.customerType ?? 'NEW', address1: body.address1 ?? null, address2: body.address2 ?? null, city: body.city ?? null, postcode: body.postcode ?? null, customer_state: body.customerState ?? null, building_type: body.buildingType ?? null, bill_to_address: body.billToAddress ?? null, emergency_contact_name: body.emergencyContactName ?? null, emergency_contact_phone: body.emergencyContactPhone ?? null, emergency_contact_relationship: body.emergencyContactRelationship ?? null, customer_race: body.customerRace ?? null, customer_birthday: body.customerBirthday ?? null, customer_gender: body.customerGender ?? null, customer_delivery_date: body.customerDeliveryDate ?? body.targetDate ?? null, target_date: body.targetDate ?? null, processing_date: body.processingDate ?? body.internalExpectedDd ?? null, internal_expected_dd: body.processingDate ?? body.internalExpectedDd ?? null, payment_method: body.paymentMethod ?? 'cash', approval_code: body.approvalCode ?? null, signature_b64: body.signatureB64 ?? null, note: body.note ?? null, so_date: today(), created_at: now(), status: 'CONFIRMED', proceeded_at: null, salesperson_id: seller?.id ?? 'demo-sales', salesperson_name: seller?.name ?? 'Demo Sales', staff_name: seller?.name ?? 'Demo Sales', venue_id: body.venueId ?? 'demo-venue', venue: body.venue ?? 'Demo Showroom', project_id: demoEventAt(body.venue)?.projectId ?? null, has_children: false },
    items,
    payments: paymentBodies.map((p: Row) => paymentFromPayload(p, true)),
  };
  refreshTotals(order);
  return order;
}
function initialStore(): Store {
  const seed = createStoredOrder({ ...fixtures.demoCustomer, customerRace: 'Chinese', customerBirthday: '1990-01-01', customerGender: 'Male', paymentMethod: 'cash', depositSen: 149500, note: 'Fictional sample order — local simulation only.', items: [{ itemCode: 'AKKA-FIRM MATT (K)', itemGroup: 'mattress', description: '2990 AKKA-FIRM MATTRESS (183X190X31CM)', qty: 1, unitPriceSen: 299000, variants: { sizeId: 'king', size: 'K', sizeCode: 'K' } }] }, 'DEMO-SO-0000');
  return { version: 1, serial: 1, cart: { lines: [], sourceQuoteId: null }, orders: [seed], quotes: [], picks: [], pwp: clone(fixtures.demoRewardCodes), slips: {}, redemptions: [], idempotency: {} };
}
function getStore(): Store {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(SIMULATION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Store;
      if (parsed.version === 1 && Array.isArray(parsed.orders)) {
        // Add new fictional exercise vouchers without resetting an existing
        // salesperson's demo order/payment evidence or reviving a used code.
        for (const code of fixtures.demoRewardCodes) if (!parsed.pwp.some((c) => c.code === code.code)) parsed.pwp.push(clone(code));
        applyModelOptions(parsed);
        return memory = parsed;
      }
    }
  } catch { /* unavailable or corrupt demo storage: start isolated fresh */ }
  memory = initialStore();
  applyModelOptions(memory);
  return memory;
}
function save() { try { localStorage.setItem(SIMULATION_STORAGE_KEY, JSON.stringify(getStore())); } catch { /* in-memory simulator still works with browser storage disabled */ } }
export function resetSimulation() { memory = initialStore(); applyModelOptions(memory); audit.length = 0; save(); }
export function getSimulationAudit() { return audit.map((x) => ({ ...x })); }
export function getSimulationSnapshot() { return clone(getStore()); }

function validatePayment(row: Row, store: Store): string | null {
  const amount = money(row, 'amount');
  if (!PAYMENT_METHOD_CODES.includes(row.method) || !Number.isInteger(amount) || amount <= 0) return 'Choose a payment method and a positive amount.';
  if (row.method === 'merchant' && !fixtures.dropdownOptions.payment_merchant!.some((m) => m.value === row.merchantProvider)) return 'Select the payment merchant.';
  if (row.method === 'installment' && ![3, 6, 12].includes(Number(row.installmentMonths))) return 'Select an installment term of 3, 6 or 12 months.';
  if (row.method !== 'cash' && (!row.approvalCode?.trim() || !store.slips[row.uploadSessionId]?.confirmed)) return 'Each non-cash payment requires its own reference and confirmed local proof.';
  return null;
}
function dateIssue(header: Row, items: Row[]): Response | null {
  const process = header.processing_date ?? header.internal_expected_dd;
  const delivery = header.customer_delivery_date;
  if (!!process !== !!delivery) return failure('processing_delivery_must_pair', 'Processing and delivery dates must be entered together.');
  if (process && (process < today() || delivery < today())) return failure('processing_date_past', 'Processing and delivery dates cannot be in the past.');
  if (process && process > delivery) return failure('invalid_dates', 'Processing date cannot follow delivery date.');
  if (process) {
    const offenders = items.filter((l) => missingVariantAxes(l.item_group, l.variants).length).map((l) => ({ itemCode: l.item_code, group: l.item_group, missing: missingVariantAxes(l.item_group, l.variants).map((a) => a.key) }));
    if (offenders.length) return json({ error: 'variants_incomplete', offenders, simulation: true }, 409);
    if (!meetsProcessingDatePaymentGate(header.paid_sen_total, header.total_revenue_sen)) return failure('processing_date_deposit_required', 'At least 30% must be paid before setting the Processing Date.', 409);
  }
  return null;
}
// Special Add-ons edited on the Products page; the fixtures until one is saved.
const specialAddonsOf = (store: Store): Row[] => store.specialAddons ?? clone(fixtures.specialAddons);
// Like Houzs's tbc-update: the specials are priced on the build's compartments,
// read off its module lines' codes.
function variantSurcharge(item: Row, variants: Row, compartments: string[] | null): number {
  const category = String(item.item_group).toUpperCase() as MfgPricingProduct['category'];
  const defs = specialAddonsOf(getStore()).map((s) => ({ code: String(s.code), sellingPriceSen: Number(s.sellingPriceSen), costPriceSen: Number(s.costPriceSen ?? 0), optionGroups: s.optionGroups ?? [], compartmentPrices: s.compartmentPrices ?? [] }));
  const specials = buildSpecialsPoolFromAddons(defs, variants.specials ?? [], variants.specialChoices ?? null, compartments);
  const priced = computeMfgLinePrice({ product: { category, basePriceSen: null }, qty: 1, divanHeight: variants.divanHeight, legHeight: variants.legHeight, sofaLegHeight: variants.sofaLegHeight, totalHeight: variants.totalHeight, specials: variants.specials ?? [], fabric: { tier: null, surchargeSen: String(variants.fabricCode ?? variants.colourId ?? '').startsWith('EZ') ? 12500 : 0 } }, { ...fixtures.maintenance, specials, sofaSpecials: specials });
  return priced.unitPriceSen + Math.round(Number(variants.extraAddonAmountRM ?? 0) * 100);
}
// Products › Combo Pricing by Houzs's rules (its scm/routes/pos-sofa-combos.ts):
// one set = Model + modules + sofa accessories, its newest version is the live
// one, an edit adds a version and a delete retires one. The fixtures until a save.
const combosOf = (store: Store): Row[] => store.combos ?? clone(fixtures.combos);
const comboSetKey = (c: Row) => JSON.stringify([c.baseModel, comboSlotsKey(c.modules), comboAccessoriesKey(c.accessories)]);
const newestCombo = (a: Row, b: Row) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt);
const versionsOf = (store: Store, baseModel: string | null) => combosOf(store).filter((c) => !baseModel || c.baseModel === baseModel).sort(newestCombo);
const liveCombosOf = (store: Store, baseModel: string | null) => {
  const live = versionsOf(store, baseModel).filter((c) => !c.deletedAt && c.effectiveFrom <= today());
  return live.filter((c, i) => live.findIndex((x) => comboSetKey(x) === comboSetKey(c)) === i);
};
/** A tier left empty is not kept. */
const pricedTiers = (tiers: Row): Row => Object.fromEntries(Object.entries(tiers)
  .filter(([, at]) => [at.sellingPricesByHeight, at.pwpPricesByHeight].some((grid) => Object.values(grid ?? {}).some((v) => v != null))));
// Price 1-6 by fabric (owner 2026-12-27), as Houzs answers and charges it. A
// bedframe's level is the sofa's until someone sets it apart.
const fabricTierOf = (store: Store, code: string): SofaPriceTier => store.fabricSofaTiers?.[code] ?? fixtures.fabricSofaTier(code);
const pricedColours = (store: Store) => fixtures.fabricColours.map((c) => {
  const sofaPriceTier = fabricTierOf(store, c.colourId);
  return { ...c, sofaPriceTier, bedframePriceTier: store.fabricBedframeTiers?.[c.colourId] ?? sofaPriceTier };
});
/** A series sells at its dearest colour's level while its colour is open. */
const pricedLibrary = (store: Store) => fixtures.fabrics.map((f) => {
  const colours = pricedColours(store).filter((c) => c.fabricId === f.id);
  const dearest = (field: 'sofaPriceTier' | 'bedframePriceTier') => [...SOFA_PRICE_TIERS].reverse().find((t) => colours.some((c) => c[field] === t)) ?? null;
  return { ...f, id: String(f.id), sofaPriceTier: dearest('sofaPriceTier'), bedframePriceTier: dearest('bedframePriceTier') };
});
/** Houzs names the two levels new on 2026-12-27 only to a POS that asks for them. */
const levelsFor = <R extends { sofaPriceTier: SofaPriceTier | null; bedframePriceTier: SofaPriceTier | null }>(params: URLSearchParams, rows: R[]): R[] => {
  const old = (t: SofaPriceTier | null) => (t === 'PRICE_HTL' ? 'PRICE_3' : t === 'PRICE_FTL' ? 'PRICE_4' : t);
  return params.get('priceLevels') === '6' ? rows : rows.map((r) => ({ ...r, sofaPriceTier: old(r.sofaPriceTier), bedframePriceTier: old(r.bedframePriceTier) }));
};
const levelOf = (store: Store, group: unknown, v: Row): SofaPriceTier =>
  (group === 'bedframe' ? bedframeTierOfFabric : sofaTierOfFabric)(v, pricedLibrary(store), pricedColours(store));
const sellingRowsOf = (base: string) => fixtures.products.filter((p) => p.base_model === base)
  .map((p) => ({ code: p.code, sellPriceSen: p.sell_price_sen, seatHeightPrices: p.seat_height_prices as never }));
const engineCombosOf = (store: Store, base: string) => liveCombosOf(store, base)
  .map((r) => ({ ...r, pricesByHeight: r.sellingPricesByHeight, tierPrices: comboTierPricesOf(r.tierPrices) })) as never;
/** What a new fabric does to a sofa or a bedframe on an order, in sen. */
function fabricChange(store: Store, item: Row, sofa: OrderedSofa, after: Row): { deltaSen: number } | { no: string } {
  const bedframe = item.item_group === 'bedframe' ? fixtures.products.find((p) => p.code === item.item_code) : undefined;
  if (item.item_group !== 'sofa' && !bedframe) return { deltaSen: 0 };
  const base = splitSofaCode(sofa.itemCode).baseModel;
  const prices = bedframe ? orderedBedframePrices(sofa, bedframe) : orderedSofaPrices(sofa, { sellingRows: sellingRowsOf(base), modelCode: base }, engineCombosOf(store, base));
  const moved = prices.change(levelOf(store, item.item_group, item.variants), levelOf(store, item.item_group, after));
  return moved.no === undefined ? { deltaSen: Math.round(moved.rm * 100) } : { no: moved.no };
}
/** Houzs refuses a line that nothing prices at its fabric's level (owner 2026-12-27). */
function notPriced(store: Store, line: Row): Response | null {
  const v: Row = line.variants ?? {};
  const level = levelOf(store, line.itemGroup, v);
  const product = fixtures.products.find((p) => p.code === line.itemCode);
  const refuse = (modules?: string[]) => json({ error: 'not_priced', reason: `${product?.name ?? line.itemCode} has no price in this fabric.`, itemCode: line.itemCode, level, ...(modules ? { modules } : {}) }, 409);
  if (v.freeItem || v.freeGift) return null;
  if (line.itemGroup === 'bedframe' && product) return bedframePriceAt(product, level).sellSen > 0 ? null : refuse();
  if (line.itemGroup !== 'sofa' || !Array.isArray(v.cells) || !v.cells.length) return null;
  const base = splitSofaCode(String(line.itemCode)).baseModel;
  // A sofa of several seat sizes reads 36" + 32", and its cells say which is whose.
  const depth = v.cells.some((c: Row) => c.depth) ? String(v.cells[0].depth ?? '24') : sofaHeightKey(v) || '24';
  const cells = v.cells.map((c: Row, i: number) => ({ id: `c${i}`, moduleId: normalizeCompartmentCode(c.moduleId), x: c.x ?? 0, y: c.y ?? 0, rot: c.rot ?? 0, ...(c.depth ? { depth: c.depth } : {}) }));
  const { unpricedCellIds } = computeSofaSellingAtTier(cells as never, depth, sofaModulePriceBookFromSkus(sellingRowsOf(base), base, depth), engineCombosOf(store, base), level);
  return unpricedCellIds.length ? refuse(cells.filter((c: Row) => unpricedCellIds.includes(c.id)).map((c: Row) => c.moduleId)) : null;
}
const buildCompartmentsOf = (members: Row[]): string[] =>
  members.map((l) => normalizeCompartmentCode(splitSofaCode(String(l.item_code)).sizeCode)).filter(Boolean);
function itemEditIssue(order: StoredOrder): Response | null {
  if (order.salesOrder.status !== 'CONFIRMED') return failure('so_locked', 'Only a confirmed, editable order can change products.', 409);
  if (order.salesOrder.processing_date && order.salesOrder.processing_date < today()) return failure('so_locked_processing', 'The Processing Date has passed; products and dates are locked.', 409);
  return null;
}
function filteredProducts(params: URLSearchParams) {
  return fixtures.products.filter((p) => (!params.get('id') || p.id === params.get('id')) && (!params.get('modelId') || p.model_id === params.get('modelId')) && (!params.get('baseModel') || p.base_model === params.get('baseModel')) && (!params.get('category') || p.category === params.get('category')) && (!params.get('search') || `${p.name} ${p.code}`.toLowerCase().includes(params.get('search')!.toLowerCase())));
}
function catalogPhotos(rows: typeof fixtures.products) {
  const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin;
  return rows.map((p) => ({ ...p, product_models: { ...p.product_models, photo_url: `${origin}/catalog/${p.category === 'SOFA' ? 'sofa-5539.jpg' : p.category === 'MATTRESS' ? 'mattress-2990s-firm.jpg' : p.category === 'BEDFRAME' ? 'bedframe-khj57.png' : 'mattress-bed.png'}` } }));
}

async function dispatch(path: string, params: URLSearchParams, method: string, body: Row, headers: Headers, rawBody: string): Promise<Response> {
  const store = getStore();
  if (path === '/simulation/audit') return json(getSimulationAudit());
  if (path === '/simulation/reset' && method === 'POST') { resetSimulation(); resetMarketingSimulation(); resetCommissionSimulation(); resetProductStories(); resetAiConnector(); resetProductLists(); resetProductPromos(); return json({ ok: true }); }
  const persona = simulationPersona();
  if (path === '/auth/me') {
    return json({ user: persona === 'marketing'
      ? { id: 'demo-sales', name: 'Marketing', position_name: 'Sales Marketing', permissions: [], capabilities: { 'org.sales.staff': true, 'scm.sales.viewAll': false, 'pos.marketing': true }, scm_config_writer: false }
      : persona === 'director'
        // The HR keys open OPEX ▸ Commission (simulation/commission.ts); the SO keys are the owner's.
        ? { id: 'demo-sales', name: 'Director', position_name: 'Sales Director', permissions: ['scm.hr.read', 'scm.hr.manage', 'scm.so.attribute_other', 'scm.so.remove_processing_date'], capabilities: { 'org.sales.staff': true, 'org.director': true, 'scm.sales.viewAll': true }, scm_config_writer: true }
        : { id: 'demo-sales', name: 'Demo Sales', permissions: [], capabilities: { 'org.sales.staff': true, 'scm.sales.viewAll': false }, scmConfigWriter: false } });
  }
  if (path === '/staff' || path === '/staff/pickable' || path === '/pos/sales-staff') {
    const who = persona === 'marketing' ? { name: 'Marketing', initials: 'MA', staffCode: 'MKT', staff_code: 'MKT' }
      : persona === 'director' ? { name: 'Director', initials: 'DR', staffCode: 'DIR', staff_code: 'DIR' }
      : null;
    return json({ staff: [who ? { ...fixtures.SIMULATION_STAFF, ...who } : fixtures.SIMULATION_STAFF, ...(path === '/staff/pickable' ? fixtures.SIMULATION_COLLEAGUES : [])] });
  }
  const lists = productListsDispatch(path, method, body, params);
  if (lists) return lists;
  const promos = productPromosDispatch(path, method, body, params, store.redemptions);
  if (promos) return promos;
  const marketing = marketingDispatch(path, method, body);
  if (marketing) return marketing;
  const stories = productStoriesDispatch(path, method, body, persona !== 'sales');
  if (stories) return stories;
  const ai = aiConnectorDispatch(path, method, body, params, persona);
  if (ai) return ai;
  const commission = commissionDispatch(path, method, body, params);
  if (commission) return commission;
  const commissionOrders = commissionOrdersDispatch(path, method, params);
  if (commissionOrders) return commissionOrders;
  // GET /sales-analysis/lines is never asked of the simulation: the POS shows
  // the design's sample data there instead (lib/sales-lines-queries.ts).
  if (path === '/pos/verify-pin' || path === '/pos/set-pin' || path === '/pos/my-pin') return json({ ok: true, valid: true });
  if (path === '/categories') return json({ categories: fixtures.categories });
  if (path === '/products') return json({ products: [] }); // Actual mfg catalogue is authoritative.
  // Like Houzs, only the paramless spine keeps to SKUs on the shelf.
  if (path === '/pos-pools/mfg-catalog') {
    const spine = !params.get('id') && !params.get('modelId') && !params.get('baseModel');
    return json({ products: catalogPhotos(filteredProducts(params).filter((p) => !spine || p.pos_active !== false)) });
  }
  if (path === '/mfg-products') return json({ products: filteredProducts(params) });
  if (path === '/product-models') return json({ models: fixtures.models.filter((m) => !params.get('category') || m.category === params.get('category')) });
  if (/^\/product-models\/[^/]+$/.test(path) && method === 'GET') {
    const model = fixtures.models.find((m) => m.id === path.split('/')[2]);
    return model ? json({ model, skus: fixtures.products.filter((p) => p.model_id === model.id) }) : failure('not_found', 'Demo model not found.', 404);
  }
  if (/^\/product-models\/[^/]+$/.test(path) && method === 'PATCH') {
    const model = fixtures.models.find((m) => m.id === path.split('/')[2]);
    if (!model) return failure('not_found', 'Demo model not found.', 404);
    if (body.allowedOptions && typeof body.allowedOptions === 'object') {
      store.modelOptions = { ...(store.modelOptions ?? {}), [model.id]: clone(body.allowedOptions) };
    }
    if (typeof body.active === 'boolean') store.modelActive = { ...(store.modelActive ?? {}), [model.id]: body.active };
    applyModelOptions(store);
    save();
    return json({ model });
  }
  if (/^\/mfg-products\/[^/]+$/.test(path) && method === 'PATCH' && typeof body.posActive === 'boolean') {
    const product = fixtures.products.find((p) => p.id === path.split('/')[2]);
    if (!product) return failure('not_found', 'Demo SKU not found.', 404);
    store.skuPosActive = { ...(store.skuPosActive ?? {}), [product.id]: body.posActive };
    applyModelOptions(store);
    save();
    return json({ ok: true, changed: 1 });
  }
  if (/^\/mfg-products\/[^/]+$/.test(path) && method === 'PATCH' && Array.isArray(body.seatHeightPrices)) {
    store.skuSeatPrices = { ...(store.skuSeatPrices ?? {}), [path.split('/')[2]!]: clone(body.seatHeightPrices) };
    applyModelOptions(store);
    save();
    return json({ ok: true, changed: 1 });
  }
  // The selling and the PWP price of a SKU that is no sofa module, and a bedframe's
  // at the other levels: only the ones named change, and null clears one.
  if (/^\/mfg-products\/[^/]+$/.test(path) && method === 'PATCH' && ('sellPriceSen' in body || 'pwpPriceSen' in body || 'posTierPrices' in body)) {
    const id = path.split('/')[2]!;
    const product = fixtures.products.find((p) => p.id === id);
    const levels = Object.entries((body.posTierPrices ?? {}) as PosTierPrices);
    if (levels.length && product?.category !== 'BEDFRAME') return failure('not_a_bedframe', 'Only a bedframe has prices by fabric here.', 409);
    if (levels.some(([t]) => t === ORDINARY_SOFA_TIER || !SOFA_PRICE_TIERS.includes(t as SofaPriceTier))) return failure('invalid_level', 'No such price level.');
    store.skuPrices = { ...(store.skuPrices ?? {}), [id]: {
      ...(store.skuPrices?.[id] ?? {}),
      ...('sellPriceSen' in body ? { sell_price_sen: body.sellPriceSen } : {}),
      ...('pwpPriceSen' in body ? { pwp_price_sen: body.pwpPriceSen } : {}),
      ...(levels.length ? { pos_tier_prices: { ...product!.pos_tier_prices, ...Object.fromEntries(levels.map(([t, at]) => [t, { ...product!.pos_tier_prices[t as SofaPriceTier], ...at }])) } } : {}),
    } };
    applyModelOptions(store);
    save();
    return json({ ok: true, changed: 1 });
  }
  if (/^\/mfg-products\/[^/]+\/price-history$/.test(path)) return json({ history: [] });
  if (path === '/fabric-library') return json({ fabrics: levelsFor(params, pricedLibrary(store)) });
  if (path === '/fabric-colours') return json({ colours: levelsFor(params, pricedColours(store)) });
  if (path === '/fabric-tracking' && method === 'GET') {
    const q = (params.get('search') ?? '').toLowerCase();
    return json({ fabrics: pricedColours(store).filter((c) => `${c.colourId} ${c.label}`.toLowerCase().includes(q)).map((c) => ({
      id: `demo-fabric-${c.colourId}`, fabric_code: c.colourId, fabric_description: `${c.colourId} ${c.label}`, fabric_category: 'S-FABR',
      price_tier: null, sofa_price_tier: fixtures.fabricSofaTier(c.colourId), pos_sofa_price_tier: c.sofaPriceTier, pos_bedframe_price_tier: store.fabricBedframeTiers?.[c.colourId] ?? null, bedframe_price_tier: 'PRICE_2',
      supplier_code: null, series: fixtures.fabrics.find((f) => f.id === c.fabricId)?.label ?? null, is_active: true,
    })) });
  }
  if (path === '/fabric-tracking/pos-sofa-tier' && method === 'PATCH') {
    const codes = (body.ids as string[]).map((id) => id.replace('demo-fabric-', ''));
    const field = body.category === 'BEDFRAME' ? 'fabricBedframeTiers' : 'fabricSofaTiers';
    store[field] = { ...(store[field] ?? {}), ...Object.fromEntries(codes.map((code) => [code, body.tier])) };
    save();
    return json({ ok: true, updated: codes.length });
  }
  if (path === '/fabric-tracking/lite') return json({ fabrics: fixtures.fabricColours.map((colour) => ({
    fabric_code: colour.colourId,
    series: fixtures.fabrics.find((fabric) => fabric.id === colour.fabricId)?.label ?? null,
  })) });
  if (path === '/pos-pools/size-library') return json({ rows: fixtures.sizeLibrary });
  if (path === '/maintenance-config/resolved') return json({ data: fixtures.maintenance, effectiveFrom: '2020-01-01', hasPendingPriceChange: false, pendingEffectiveFrom: null });
  const comboPath = /^(?:\/pos-pools)?\/sofa-combos(?:\/([^/]+))?$/.exec(path);
  if (comboPath) {
    const combos = combosOf(store);
    const id = comboPath[1];
    if (method === 'GET') {
      if (id === 'history') {
        const set = comboSetKey({ baseModel: params.get('baseModel'), modules: JSON.parse(params.get('modules') ?? '[]'), accessories: JSON.parse(params.get('accessories') ?? '[]') });
        return json({ rules: versionsOf(store, params.get('baseModel')).filter((c) => comboSetKey(c) === set) });
      }
      return json({ rules: liveCombosOf(store, params.get('baseModel')) });
    }
    const from = combos.find((c) => c.id === id);
    if (id && !from) return failure('not_found', 'Demo combo not found.', 404);
    if (method === 'DELETE') {
      store.combos = combos.map((c) => (c.id === id ? { ...c, deletedAt: now() } : c));
      save(); return json({ ok: true });
    }
    const set = from ?? { baseModel: body.baseModel, modules: canonicalizeComboModulesForStorage(body.modules) ?? body.modules, accessories: body.accessories ?? [], tier: body.tier ?? null };
    const saved = { id: uid('combo'), baseModel: set.baseModel, modules: set.modules, accessories: set.accessories ?? [], tier: set.tier, customerId: null, pricesByHeight: {}, sellingPricesByHeight: body.sellingPricesByHeight ?? {}, pwpPricesByHeight: body.pwpPricesByHeight ?? {}, tierPrices: body.tierPrices ? pricedTiers(body.tierPrices) : from?.tierPrices ?? {}, label: body.label ?? null, effectiveFrom: body.effectiveFrom, deletedAt: null, notes: body.notes ?? '', createdAt: now(), updatedAt: now(), createdBy: null };
    store.combos = [...combos, saved];
    save(); return json(saved, 201);
  }
  if (path.startsWith('/sofa-quick-picks')) {
    // The ones everyone sees: Houzs lets whoever may edit Products change them.
    const shared: Row[] = store.sharedPicks ?? clone(fixtures.quickPicks);
    if (method === 'GET') return json({ picks: shared.filter((p) => !params.get('baseModel') || p.baseModel === params.get('baseModel')) });
    if (persona !== 'director') return failure('forbidden', 'missing_scm_config_write', 403);
    if (method === 'DELETE') { store.sharedPicks = shared.filter((p) => p.id !== path.split('/')[2]); save(); return json({ ok: true }); }
    const pick = { ...body, id: uid('pick'), sortOrder: 0, createdAt: now(), createdBy: null };
    store.sharedPicks = [pick, ...shared]; save(); return json(pick, 201);
  }
  if (path.startsWith('/personal-quick-picks')) {
    if (method === 'POST') { const pick = { ...body, id: uid('pick'), modules: body.modules.map((m: string | string[]) => Array.isArray(m) ? m : [m]), sortOrder: store.picks.length, createdAt: now() }; store.picks.push(pick); save(); return json(pick, 201); }
    if (method === 'DELETE') { store.picks = store.picks.filter((p) => p.id !== path.split('/')[2]); save(); return json({ ok: true }); }
    return json({ picks: store.picks.filter((p) => !params.get('baseModel') || p.baseModel === params.get('baseModel')) });
  }
  if (['/pos-pools/bedframe-colours', '/pos-pools/bedframe-options', '/pos-pools/product-bundles', '/pos-pools/product-compartments', '/pos-pools/product-fabrics', '/pos-pools/product-bedframe-colours', '/pos-pools/product-size-variants'].includes(path)) return json({ rows: [] }); // Legacy UUID pools are unused by these mfg fixtures.
  if (path === '/special-addons') {
    const addons = specialAddonsOf(store);
    if (method === 'POST') {
      if (addons.some((a) => a.code === body.code)) return failure('duplicate_code', 'a special add-on with this code already exists', 409);
      const addon = { ...body, id: uid('special') };
      store.specialAddons = [...addons, addon]; save(); return json({ addon }, 201);
    }
    return json({ addons });
  }
  if (/^\/special-addons\/[^/]+$/.test(path) && (method === 'PATCH' || method === 'DELETE')) {
    const id = path.split('/')[2];
    const addons = specialAddonsOf(store);
    const addon = addons.find((a) => a.id === id);
    if (!addon) return failure('not_found', 'Demo add-on not found.', 404);
    store.specialAddons = method === 'DELETE' ? addons.filter((a) => a.id !== id) : addons.map((a) => (a.id === id ? { ...a, ...body } : a));
    save(); return json(method === 'DELETE' ? { ok: true } : { addon: { ...addon, ...body } });
  }
  if (path === '/addons') return json({ addons: fixtures.addons });
  if (path === '/model-free-gifts') return json(fixtures.modelGifts);
  if (path === '/delivery-fees') return json(fixtures.deliveryFees);
  if (path === '/upgrade-prices' && method === 'GET') return json({ changes: [], prices: [{
    from: '2000-01-01', addonConfig: fixtures.tierFees, modelOverrides: [], compartmentOverrides: [], specialAddons: [],
    fabrics: fixtures.fabrics.map((f) => ({ id: f.id, sofaTier: f.sofaTier, bedframeTier: f.bedframeTier })),
  }] });
  if (path === '/fabric-tier-addon') return json(fixtures.tierFees);
  if (['/fabric-tier-addon/special', '/fabric-tier-addon/compartment-special'].includes(path)) return json([]);
  if (path === '/so-dropdown-options') return json({ options: fixtures.dropdownOptions });
  if (path === '/so-settings') return json({ settings: [] });
  if (path === '/localities') return json({ localities: fixtures.localities });
  if (path === '/venues') return json({ venues: fixtures.venues });
  if (path === '/inventory/warehouses') return json({ warehouses: [{ id: 'demo-warehouse', name: 'Demo Warehouse', code: 'DEMO', active: true }] });
  if (path === '/state-warehouse-mappings') return json({ mappings: [] });
  if (path === '/mfg-sales-orders/active-venue') return json({ venueId: 'demo-venue', venueName: 'Demo Showroom', projectName: null, source: 'SHOWROOM' });
  if (path === '/pos-cart') {
    if (method === 'PUT') { store.cart = { lines: clone(body.lines ?? []), sourceQuoteId: body.sourceQuoteId ?? null }; save(); }
    return json(store.cart);
  }
  if (path === '/pwp-rules') return json({ rules: fixtures.pwpRules });
  if (path === '/pwp-codes/mine') return json({ codes: store.pwp.filter((p) => p.status === 'RESERVED') });
  if (path.startsWith('/pwp-codes/by-so/')) return json({ codes: store.pwp.filter((p) => p.sourceDocNo === decodeURIComponent(path.split('/').pop()!)) });
  if (path === '/pwp-codes/reserve') {
    if (method === 'DELETE') { store.pwp = store.pwp.filter((p) => p.cartLineKey !== params.get('cartLineKey') || p.status === 'USED'); save(); return json({ ok: true }); }
    const product = fixtures.products.find((p) => p.id === body.productId);
    const desired = product?.category === 'MATTRESS' && !body.rewardLine ? Math.max(0, Number(body.qty)) : 0;
    const current = store.pwp.filter((p) => p.cartLineKey === body.cartLineKey && p.status === 'RESERVED');
    for (let n = current.length; n < desired; n++) store.pwp.push({ ...clone(fixtures.demoPwp), code: `PWP-DEMO-${store.serial++}`, status: 'RESERVED', cartLineKey: body.cartLineKey, triggerItemCode: product!.code });
    if (desired < current.length) { const remove = new Set(current.slice(desired).map((p) => p.code)); store.pwp = store.pwp.filter((p) => !remove.has(p.code)); }
    save(); return json({ codes: store.pwp.filter((p) => p.cartLineKey === body.cartLineKey && p.status === 'RESERVED') });
  }
  if (path.startsWith('/pwp-codes/')) {
    const code = store.pwp.find((p) => p.code === decodeURIComponent(path.split('/')[2]!).toUpperCase());
    const valid = !!code && ['AVAILABLE', 'RESERVED'].includes(code.status) && (!params.get('rewardCategory') || params.get('rewardCategory') === code.rewardCategory) && (!params.get('rewardModelId') || code.eligibleRewardModelIds.includes(params.get('rewardModelId'))) && (!params.get('rewardComboId') || !code.rewardComboIds.length || code.rewardComboIds.includes(params.get('rewardComboId')));
    const scope = code ? { rewardCategory: code.rewardCategory, eligibleRewardModelIds: code.eligibleRewardModelIds, rewardComboIds: code.rewardComboIds, status: code.status, type: code.type } : {};
    return json(valid ? { ...scope, valid: true, pwpPriceSen: code!.type === 'promo' ? 0 : code!.rewardCategory === 'SOFA' ? 199000 : 149000, customerMatches: true } : { ...scope, valid: false, reason: !code ? 'No such PWP code.' : code.status === 'USED' ? 'This PWP code has already been used.' : `This code is for an eligible ${code.rewardCategory.toLowerCase()}.` });
  }
  if (/^\/campaign-promos\/[^/]+\/claim$/.test(path) && method === 'POST') {
    const campaign = fixtures.campaigns.find((c) => c.id === path.split('/')[2]);
    if (!campaign?.active) return failure('campaign_unavailable', 'Unknown local demo voucher, or switched off.');
    const remaining = campaign.stockTotal - store.redemptions.filter((r) => r.campaign_id === campaign.id && r.status !== 'RELEASED').length;
    const fingerprint = JSON.stringify(store.cart.lines);
    const outstanding = store.redemptions.filter((r) => r.campaign_id === campaign.id && r.status === 'RESERVED' && r.cart_fingerprint === fingerprint).length;
    if (outstanding >= campaign.maxPerOrder) return failure('campaign_limit', 'This order already has its maximum voucher reservation.', 409);
    const lines = store.cart.lines.map((line) => {
      const cfg = line.config ?? {};
      const isSofa = cfg.kind === 'sofa';
      const product = fixtures.products.find((p) => p.id === cfg.productId);
      const split = isSofa ? splitSofaBuildIntoModuleLines({ baseModel: product?.base_model, cells: cfg.cells, buildUnitPriceSen: Number(cfg.total ?? 0) * 100, buildUnitCostSen: 0, modulePrices: Object.fromEntries(fixtures.products.filter((p) => p.category === 'SOFA').map((p) => [p.code.replace('BOOQIT-', ''), p.sell_price_sen])), depth: cfg.depth, evenSplitPrice: Number(cfg.extraAddonAmountRM ?? 0) > 0 }) : null;
      return { key: line.key, qty: line.qty, lineTotalCenti: Number(cfg.total ?? 0) * Number(line.qty) * 100, isSofaBuild: isSofa, ...(split?.[0] ? { sofaLeadModuleCenti: split[0].unitPriceSen } : {}) };
    });
    const plan = planVoucher({ ...campaign, remaining }, lines);
    if (!plan.ok) return failure('campaign_unavailable', plan.message, 409);
    if (body.appliedCenti !== plan.appliedCenti) return failure('campaign_amount_changed', 'The voucher amount no longer matches this cart.', 409);
    const r = { id: uid('redemption'), campaign_id: campaign.id, status: 'RESERVED', applied_centi: plan.appliedCenti, terms_snapshot: campaign.terms, created_at: now(), cart_fingerprint: fingerprint };
    store.redemptions.push(r); save(); return json({ redemptionId: r.id, appliedCenti: r.applied_centi, termsSnapshot: campaign.terms });
  }
  if (/^\/campaign-promos\/redemptions\/[^/]+\/(confirm|release)$/.test(path)) {
    const row = store.redemptions.find((r) => r.id === path.split('/')[3]);
    if (!row) return failure('not_found', 'Local voucher reservation not found.', 404);
    Object.assign(row, path.endsWith('/confirm') ? { status: 'APPLIED', so_doc_no: body.soDocNo, customer_name: body.customerName, customer_phone: body.customerPhone } : { status: 'RELEASED', release_reason: body.reason, released_at: now() }); save(); return json({ ok: true });
  }
  if (path === '/quotes' || path.startsWith('/quotes/')) {
    const id = path.split('/')[2];
    if (method === 'GET') return json({ quotes: store.quotes });
    if (method === 'POST') { const quote = { id: uid('quote'), created_by: 'demo-sales', showroom_id: 'demo-showroom', customer_name: body.customerName, customer_phone: body.customerPhone ?? null, customer_email: body.customerEmail ?? null, cart: body.cart, addons: [], subtotal: body.subtotal, addon_total: 0, total: body.total, pricing_version: 'simulation', expires_at: null, promoted_to_order_id: null, created_at: now(), updated_at: now() }; store.quotes.push(quote); save(); return json(quote, 201); }
    // Houzs cancels a quote and has no DELETE for it.
    if (method === 'DELETE') return failure('not_found', 'There is no such route.', 404);
    if (method === 'PATCH' && path.endsWith('/cancel')) { store.quotes = store.quotes.filter((q) => q.id !== id); save(); return json({ quote: { id } }); }
    if (method === 'PATCH') { const quote = store.quotes.find((q) => q.id === id); if (quote) Object.assign(quote, body, { updated_at: now() }); }
    save(); return json({ ok: true });
  }
  if (path === '/slips/init' && method === 'POST') { const id = uid('slip'); store.slips[id] = { ...body, uploaded: false, confirmed: false }; save(); return json({ uploadSessionId: id, r2Key: `demo-slips/${id}`, putUrl: `/api/scm/slips/${id}/upload` }); }
  if (/^\/slips\/[^/]+\/(upload|confirm)$/.test(path)) {
    const slip = store.slips[path.split('/')[2]!];
    if (!slip) return failure('slip_not_found', 'Local upload session not found.', 404);
    if (path.endsWith('/upload')) { slip.uploaded = true; save(); return json({ ok: true }); }
    if (!slip.uploaded) return failure('slip_not_uploaded', 'Attach a local demonstration proof first.');
    slip.confirmed = true; save(); return json({ ok: true, uploadSessionId: path.split('/')[2], r2Key: `demo-slips/${path.split('/')[2]}` });
  }
  if (path === '/mfg-sales-orders/customer-search') return json({ customers: fixtures.demoCustomer.debtorName.toLowerCase().includes((params.get('name') ?? '').toLowerCase()) ? [fixtures.demoCustomer] : [] });
  if (path === '/mfg-sales-orders/mine') {
    const search = (params.get('q') ?? '').toLowerCase();
    const place = pickedPlace(params);
    const orders = store.orders.filter(({ salesOrder: o }) => search ? `${o.doc_no} ${o.debtor_name} ${o.phone}`.toLowerCase().includes(search) : (!params.get('from') || o.so_date >= params.get('from')!) && (!params.get('to') || o.so_date <= params.get('to')!) && (!place || placeKeyOf(o) === place));
    return json({ salesOrders: orders.slice().reverse().map((o) => ({ ...o.salesOrder, items: o.items })) });
  }
  if (path === '/pos/sales-stats') {
    const from = params.get('from');
    const to = params.get('to');
    const myNow = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const bounds = from || to ? rangeBoundsMy(from, to) : monthBoundsMy(myNow.getUTCFullYear(), myNow.getUTCMonth());
    const inPeriod = store.orders.filter(({ salesOrder: order }) =>
      !['CANCELLED', 'ON_HOLD', 'DRAFT'].includes(order.status)
      && (!bounds.startUtc || order.created_at >= bounds.startUtc)
      && (!bounds.endUtc || order.created_at < bounds.endUtc),
    );
    // The list is read before the pick narrows the cards, as on Houzs.
    const place = pickedPlace(params);
    const orders = place ? inPeriod.filter(({ salesOrder }) => placeKeyOf(salesOrder) === place) : inPeriod;
    const total = orders.reduce((sum, order) => sum + order.salesOrder.total_revenue_sen / 100, 0);
    const service = orders.reduce((sum, order) => sum + order.items.reduce((lineSum, item) => lineSum + (!item.cancelled && item.item_group === 'service' ? item.total_sen / 100 : 0), 0), 0);
    const products = Math.max(0, total - service);
    return json({ monthLabel: bounds.label, monthStart: bounds.startUtc, monthEnd: bounds.endUtc, staffName: 'Demo Sales', showroomScope: 'showroom', showroomTotal: total, showroomCount: orders.length, personalTotal: total, personalCount: orders.length, showroomProducts: products, showroomService: service, showroomKpi: 0, personalProducts: products, personalService: service, personalKpi: 0, places: placesOf(inPeriod) });
  }
  if (path === '/mfg-sales-orders/cross-category-eligibility') {
    const match = store.orders.find((o) => o.salesOrder.doc_no === params.get('docNo') && o.salesOrder.phone === params.get('phone'));
    return json({ eligible: !!match, debtorName: match?.salesOrder.debtor_name ?? null, message: match ? null : 'No matching earlier local order for this phone number.' });
  }
  if (path === '/mfg-sales-orders/cross-category-match') {
    const match = store.orders.slice().reverse().find((o) => o.salesOrder.debtor_name.toLowerCase() === params.get('name')?.toLowerCase() && o.salesOrder.phone === params.get('phone'));
    return json({ found: !!match, docNo: match?.salesOrder.doc_no, debtorName: match?.salesOrder.debtor_name });
  }
  if (path === '/mfg-sales-orders' && method === 'POST') {
    const idempotency = headers.get('Idempotency-Key');
    const previous = idempotency ? store.idempotency[idempotency] : undefined;
    if (previous) return previous.body === rawBody ? json({ docNo: previous.docNo }) : failure('idempotency_key_reused', 'Different payload under the same demo request key.', 409);
    if (!String(body.debtorName ?? '').trim() || !Array.isArray(body.items) || !body.items.length) return failure('invalid_order', 'Customer and at least one configured item are required.');
    if (!!body.customerDeliveryDate !== !!(body.processingDate ?? body.internalExpectedDd)) return failure('processing_delivery_must_pair', 'Processing and delivery dates must be entered together.');
    if (body.processingDate && body.processingDate > body.customerDeliveryDate) return failure('invalid_dates', 'Processing date cannot follow delivery date.');
    if (body.processingDate || body.internalExpectedDd) {
      const offenders = body.items.filter((l: Row) => missingVariantAxes(l.itemGroup, l.variants).length).map((l: Row) => ({ itemCode: l.itemCode, group: l.itemGroup, missing: missingVariantAxes(l.itemGroup, l.variants).map((a) => a.key) }));
      if (offenders.length) return json({ error: 'variants_incomplete', offenders, simulation: true }, 409);
    }
    for (const l of body.items) if (!Number.isFinite(money(l, 'unitPrice')) || Number(l.qty) <= 0 || money(l, 'unitPrice') < 0 || money(l, 'discount') > Number(l.qty) * money(l, 'unitPrice')) return failure('invalid_items', 'Check quantity, price and discount.');
    for (const line of body.items) { const refused = notPriced(store, line); if (refused) return refused; }
    const usedCodes = new Set<string>();
    for (const line of body.items) {
      const product = fixtures.products.find((p) => p.code === line.itemCode);
      const freeId = line.variants?.freeItem?.campaignId;
      if (freeId) {
        const applicable = campaignsCoveringLine({ category: line.itemGroup, modelId: product?.model_id ?? null, sizeCode: product?.size_code ?? null, builtModuleIds: (line.variants?.cells ?? []).map((c: Row) => c.moduleId) }, fixtures.freeItemCampaigns, new Map(fixtures.combos.map((c) => [c.id, c.modules]))).find((c) => c.id === freeId);
        if (!applicable || line.qty > applicable.maxFreeQty || money(line, 'unitPrice') !== 0) return failure('free_item_not_eligible', 'This item or quantity does not qualify for the selected free-item campaign.');
        if (line.variants?.pwpCode) return failure('free_and_pwp_exclusive', 'A free item and a voucher reward cannot be applied to the same line.');
        line.variants.freeItem.campaignName = applicable.name;
      }
      const code = line.variants?.pwpCode;
      if (!code) continue;
      const voucher = store.pwp.find((p) => p.code === code);
      if (!voucher || voucher.status === 'USED' || usedCodes.has(code) || line.qty !== 1 || line.itemGroup.toUpperCase() !== voucher.rewardCategory || !voucher.eligibleRewardModelIds.includes(product?.model_id)) return failure('pwp_code_rejected', 'One available code may be used for one eligible reward only.');
      if (voucher.rewardComboIds.length && !fixtures.combos.some((c) => voucher.rewardComboIds.includes(c.id) && matchComboSubset((line.variants?.cells ?? []).map((cell: Row) => cell.moduleId), c.modules))) return failure('pwp_code_rejected', 'Choose a sofa layout covered by this voucher.');
      usedCodes.add(code);
    }
    const triggers = buildFreeGiftTriggers(body.items.map((line: Row, i: number) => {
      const p = fixtures.products.find((p) => p.code === line.itemCode);
      return { triggerKey: line.cartLineKey ?? `line-${i}`, itemCode: line.itemCode, category: line.itemGroup.toUpperCase(), qty: line.qty, modelId: p?.model_id ?? null, sizeCode: p?.size_code ?? null, buildKey: line.cartLineKey ?? `line-${i}`, isFreeGift: !!line.variants?.freeGift, builtCompartments: (line.variants?.cells ?? []).map((c: Row) => c.moduleId), gifts: fixtures.modelGifts.find((g) => g.modelId === p?.model_id)?.gifts ?? [] };
    }));
    const claims = body.items.flatMap((line: Row, idx: number) => line.variants?.freeGift ? [{ idx, giftProductId: line.variants.freeGift.giftProductId, qty: line.qty }] : []);
    if (validateFreeGiftClaims(claims, triggers).rejected.length) return failure('free_gift_not_eligible', 'The included gift no longer matches its qualifying product.');
    const payments: Row[] = body.payments?.length ? body.payments : money(body, 'deposit') ? [{ ...body, method: body.paymentMethod, amountSen: money(body, 'deposit') }] : [];
    for (const p of payments) { const issue = validatePayment(p, store); if (issue) return failure('invalid_payments', issue); }
    const docNo = `DEMO-SO-${String(store.serial++).padStart(4, '0')}`;
    const order = createStoredOrder(body, docNo);
    const paid = order.salesOrder.paid_sen_total;
    if (paid < Math.ceil(order.salesOrder.total_revenue_sen * 0.5) || paid > order.salesOrder.total_revenue_sen) return failure('invalid_deposit', 'Collect between 50% and 100% of the payable total.');
    const dates = dateIssue(order.salesOrder, order.items); if (dates) return dates;
    if (meetsProceedGate({ hasCustomerName: !!order.salesOrder.debtor_name, hasEmail: !!order.salesOrder.email, hasAddress: !!order.salesOrder.address1, hasPostcode: !!order.salesOrder.postcode, hasDeliveryDate: !!order.salesOrder.customer_delivery_date, paid, total: order.salesOrder.total_revenue_sen })) order.salesOrder.proceeded_at = now();
    store.orders.push(order);
    for (const code of store.pwp) {
      const consumed = body.items.some((it: Row) => it.variants?.pwpCode === code.code || it.variants?.pwp?.code === code.code);
      if (consumed) Object.assign(code, { status: 'USED', sourceDocNo: docNo });
      else if (code.status === 'RESERVED') Object.assign(code, { status: 'AVAILABLE', sourceDocNo: docNo, cartLineKey: null });
    }
    if (idempotency) store.idempotency[idempotency] = { body: rawBody, docNo };
    save(); return json({ docNo, simulation: true }, 201);
  }
  const orderMatch = /^\/mfg-sales-orders\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (orderMatch) {
    const order = store.orders.find((o) => o.salesOrder.doc_no === decodeURIComponent(orderMatch[1]!));
    if (!order) return failure('not_found', 'No local demo order has this number.', 404);
    const rest = orderMatch[2];
    if (!rest && method === 'GET') return json({ salesOrder: order.salesOrder, items: order.items, hasDownstream: false, pwpCodes: store.pwp.filter((p) => p.sourceDocNo === order.salesOrder.doc_no) });
    if (!rest && method === 'PATCH') {
      const map: Record<string, string> = { debtorName: 'debtor_name', phone: 'phone', email: 'email', address1: 'address1', address2: 'address2', city: 'city', postcode: 'postcode', customerState: 'customer_state', customerDeliveryDate: 'customer_delivery_date', internalExpectedDd: 'internal_expected_dd', processingDate: 'processing_date', note: 'note', proceededAt: 'proceeded_at', approvalCode: 'approval_code', buildingType: 'building_type', emergencyContactName: 'emergency_contact_name', emergencyContactPhone: 'emergency_contact_phone', emergencyContactRelationship: 'emergency_contact_relationship' };
      const next = { ...order.salesOrder };
      for (const [key, column] of Object.entries(map)) if (key in body) next[column] = body[key];
      if (body.processingDate !== undefined || body.internalExpectedDd !== undefined) next.processing_date = next.internal_expected_dd = body.processingDate ?? body.internalExpectedDd;
      // Like Houzs: the Processing Date taken off takes the delivery date with it.
      if (order.salesOrder.processing_date && !next.processing_date && !('customerDeliveryDate' in body)) next.customer_delivery_date = null;
      const hasDateChange = ['processingDate', 'internalExpectedDd', 'customerDeliveryDate'].some((key) => key in body);
      if (hasDateChange || body.proceededAt) { const issue = dateIssue(next, order.items); if (issue) return issue; }
      if (body.proceededAt && !meetsProceedGate({ hasCustomerName: !!next.debtor_name, hasEmail: !!next.email, hasAddress: !!next.address1, hasPostcode: !!next.postcode, hasDeliveryDate: !!next.customer_delivery_date, paid: next.paid_sen_total, total: next.total_revenue_sen })) return failure('proceed_incomplete', 'Complete customer details, address, delivery date and 50% payment before proceeding.', 409);
      order.salesOrder = next;
      refreshTotals(order); save(); return json({ ok: true, deliveryRedetected: false });
    }
    if (rest === 'payments') {
      if (method === 'GET') return json({ payments: order.payments });
      const issue = validatePayment(body, store); if (issue) return failure('invalid_payment', issue);
      if (money(body, 'amount') > order.salesOrder.balance_sen) return failure('overpayment', 'Amount is more than the remaining balance.', 409);
      order.payments.push(paymentFromPayload(body)); refreshTotals(order); save(); return json({ ok: true }, 201);
    }
    if (rest === 'items' && method === 'POST') {
      const blocked = itemEditIssue(order) ?? notPriced(store, body); if (blocked) return blocked;
      const additions = linesFromPayload(body, order.items.length);
      const issue = dateIssue(order.salesOrder, [...order.items, ...additions]); if (issue) return issue;
      order.items.push(...additions); refreshTotals(order); save(); return json({ ok: true }, 201);
    }
    if (rest?.startsWith('items/')) {
      const blocked = itemEditIssue(order); if (blocked) return blocked;
      const [_, itemId, action] = rest.split('/');
      const item = order.items.find((i) => i.id === itemId); if (!item) return failure('item_not_found', 'Local order item not found.', 404);
      if (action === 'tbc-update') {
        const { sofaLegHeight, ...others } = body.variants ?? {};
        const patch: Row = sofaLegHeight === undefined ? others : { legHeight: sofaLegHeight, ...others };
        const variants = { ...item.variants, ...patch };
        if (order.salesOrder.processing_date && missingVariantAxes(item.item_group, variants).length) return failure('variants_incomplete', 'Remove the dates before returning required variants to Confirm later.', 409);
        const members = item.variants.buildKey ? order.items.filter((l) => l.variants?.buildKey === item.variants.buildKey) : [item];
        const compartments = item.item_group === 'sofa' ? buildCompartmentsOf(members) : null;
        const fabric = fabricChange(store, item, {
          itemCode: item.item_code, variants: item.variants, isPwp: Boolean(item.variants.pwp),
          buildCells: members.map((m) => ({ moduleId: splitSofaCode(String(m.item_code)).sizeCode, x: m.variants.x ?? 0, y: m.variants.y ?? 0, rot: m.variants.rot ?? 0, ...(members.length > 1 && m.variants.seatHeight ? { depth: m.variants.seatHeight } : {}) })),
        }, variants);
        if ('no' in fabric) return json({ error: 'not_priced', reason: fabric.no, itemCode: item.item_code, simulation: true }, 409);
        const delta = variantSurcharge(item, variants, compartments) - variantSurcharge(item, item.variants, compartments) + fabric.deltaSen;
        if (delta < 0) return failure('price_floor', 'The edited variants cannot reduce this booked item below its current price.', 409);
        for (const member of members) {
          member.variants = { ...member.variants, ...patch };
          member.description2 = buildVariantSummary(member.item_group, member.variants) || null;
        }
        item.unit_price_sen += delta;
        item.unit_price_centi = item.unit_price_sen;
        item.total_sen = item.qty * item.unit_price_sen - item.discount_sen;
        item.total_centi = item.total_sen;
      }
      else if (action === 'tbc-swap') {
        const p = fixtures.products.find((p) => p.code === body.itemCode);
        if (!p || p.category === 'SOFA') return failure('product_not_eligible', 'Choose an active non-sofa product.', 409);
        const reward = item.variants.pwpCode ? store.pwp.find((c) => c.code === item.variants.pwpCode) : null;
        if (reward && (reward.rewardCategory !== p.category || !reward.eligibleRewardModelIds.includes(p.model_id))) return failure('pwp_line_locked', 'The replacement must stay within this voucher’s eligible range.', 409);
        const nextVariants = { ...item.variants, ...(p.size_code ? { sizeId: MFG_SIZE_CODE_TO_LIB[p.size_code] } : {}) };
        const base = reward ? reward.type === 'promo' ? 0 : p.pwp_price_sen ?? 0 : p.sell_price_sen;
        const price = base + variantSurcharge({ ...item, item_group: p.category.toLowerCase() }, nextVariants, null);
        if (price < item.unit_price_sen) return failure('so_total_below_original', 'The replacement cannot reduce the original sales order total.', 409);
        Object.assign(item, { item_code: p.code, item_group: p.category.toLowerCase(), description: p.name, description2: buildVariantSummary(p.category, nextVariants), unit_price_sen: price, unit_price_centi: price, total_sen: price * item.qty - item.discount_sen, total_centi: price * item.qty - item.discount_sen, variants: nextVariants });
      }
      else if (action === 'tbc-swap-sofa') {
        if (!body.item?.itemCode || body.item.itemGroup !== 'sofa') return failure('item_code_required', 'The replacement sofa build is missing.');
        const refused = notPriced(store, body.item); if (refused) return refused;
        const oldMembers = item.variants.buildKey ? order.items.filter((l) => l.variants?.buildKey === item.variants.buildKey) : [item];
        const oldTotal = oldMembers.reduce((sum, l) => sum + l.total_sen, 0);
        const replacements = linesFromPayload(body.item, order.items.length);
        if (replacements.reduce((sum, l) => sum + l.total_sen, 0) < oldTotal) return failure('so_total_below_original', 'The replacement cannot reduce the original sales order total.', 409);
        const oldIds = new Set(oldMembers.map((l) => l.id));
        const nextItems = order.items.filter((l) => !oldIds.has(l.id));
        nextItems.push(...replacements);
        const issue = dateIssue(order.salesOrder, nextItems); if (issue) return issue;
        order.items = nextItems;
      }
      else return failure('simulation_route_missing', `${method} ${path} has not been implemented.`, 501);
      refreshTotals(order); save(); return json({ ok: true, item });
    }
  }
  return failure('simulation_route_missing', `${method} ${path} has not been implemented. No network request was made.`, 501);
}

export async function handleSimulationRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const source = input instanceof Request ? input.url : String(input);
  const url = new URL(source, typeof location === 'undefined' ? 'http://localhost' : location.origin);
  const path = url.pathname.replace(/^\/simulation/, '').replace(/^\/api\/scm(?=\/|$)/, '').replace(/^\/api(?=\/|$)/, '') || '/';
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  let rawBody = typeof init?.body === 'string' ? init.body : '';
  if (!rawBody && input instanceof Request && !['GET', 'HEAD'].includes(method) && input.headers.get('content-type')?.includes('json')) rawBody = await input.clone().text();
  let body: Row = {};
  try { if (rawBody) body = JSON.parse(rawBody) as Row; } catch { const r = failure('invalid_json', 'The local simulator expected a JSON body.'); audit.push({ method, path, status: r.status }); return r; }
  let response: Response;
  try { response = await dispatch(path, url.searchParams, method, body, headers, rawBody); }
  catch (error) { response = failure('simulation_error', error instanceof Error ? error.message : String(error), 500); }
  audit.push({ method, path, status: response.status });
  if (audit.length > 300) audit.shift();
  return response;
}
