// ----------------------------------------------------------------------------
// My orders, for the AI Connector: finding an order, reading it, and every button of its
// drawer (the POS's pages/OrderStatus.tsx and components/TbcLineEditor.tsx). The orders are
// Houzs's: it decides whose a person may see, which are locked, and what a price is.
// ----------------------------------------------------------------------------

import { fabricTierAddon, isValidMalaysianPhone, normalizePhone, splitSofaCode, type Cell, type FabricTier, type FreeItemCampaign } from '@2990s/shared';
import { ALLOWED_SLIP_MIMES, MAX_SLIP_SIZE_BYTES } from '@2990s/shared/schemas';
import { PROCEED_PAID_THRESHOLD, meetsProceedGate, meetsProcessingDatePaymentGate } from '@2990s/shared/order-rules';
import { PAYMENT_METHOD_DEFAULT_LABELS, type PaymentMethodCode } from '@2990s/shared/payment-methods';
import { modelOf, sizeIdToMfgCode } from '@2990s/shared/pos/catalogue';
import { readMoney, readPaidTotal } from '@2990s/shared/pos/houzs-money-keys';
import { placeLabel, placeParams, placeTitle, placeValue, type SalesPlaceEntry } from '@2990s/shared/pos/sales-place';
import { cartLinesToSoItems, resolveItemCodes, soMoneyPayload, soProcessingDatePayload, type PosHandoffItem } from '@2990s/shared/pos/so-items';
import { getSoEditScope } from '@2990s/shared/pos/so-edit-scope';
import { orderedBedframePrices, orderedSofaPrices } from '@2990s/shared/pos/sofa-fabric-change';
import { sofaSeatText } from '@2990s/shared/pos/sofa-mixed-sizes';
import { seatInches } from '@2990s/shared/pos/sofa-offer';
import { bedframeTierOfFabric, sofaTierOfFabric } from '@2990s/shared/pos/sofa-price-tiers';
import { sofaBuildCompartments, specialSelSurchargeRM } from '@2990s/shared/pos/special-addons';
import { groupSoLinesForDisplay, sortSoLinesByGroupRank } from '@2990s/shared/so-line-display';
import { z } from 'zod';
import { fabricAddons, fabrics, openChoices, overrideFor, pickCard, pickFabric, productOf, rowsOf, specialAddons, type Card, type Product } from './catalogue';
import { codeVoucher, configure, itemShape, sofaItem, type Item, type Voucher } from './configure';
import {
  EVERYONE, MOVES_BACK, Refusal, SELLERS, anyone, change, changed, day, dayOf, filled, movesBack, mustChange, name, pick, read, rm, same, sells, sen, today, words,
  type Doing, type Kit, type Line, type Tool,
} from './kit';
import { choices, placeOf, sellers } from './lists';

const SO = '/mfg-sales-orders';
const at = (doc: string, more = ''): string => `${SO}/${encodeURIComponent(doc)}${more}`;
type Row = Record<string, unknown>;
const text = (v: unknown): string => (v == null ? '' : String(v));
const ymd = (v: unknown): string => text(v).slice(0, 10);

/* ── one order ────────────────────────────────────────────────────────────── */

export interface SoLine {
  id: string; item_code: string; item_group: string | null; description: string | null; qty: number | null; variants: Row | null; remark?: string | null; cancelled?: boolean | null;
}
export interface Order { doc: string; so: Row; lines: SoLine[] }

/** An order by its number, however it was typed, or by its customer when that names one order only. */
export async function openOrder(k: Kit, asked: string): Promise<Order> {
  const said = asked.trim();
  const number = /^(?:2990-)?(?:SO-?)?(\d{4}-\d{2,5})$/i.exec(said)?.[1];
  const doc = number ? `2990-SO-${number}` : /^[\w-]+-\d{4}-\d+$/.test(said) ? said.toUpperCase() : null;
  if (doc) return load(k, doc);
  const found = await list(k, { q: said });
  if (found.length === 1) return load(k, text(found[0]!.doc_no));
  throw new Refusal(found.length ? `More than one order matches "${said}": ${found.slice(0, 12).map((o) => `${text(o.doc_no)} (${text(o.debtor_name)}, ${dayOf(o.created_at)})`).join('; ')}. Give the order number.` : `No order this account can see matches "${said}".`);
}
async function load(k: Kit, doc: string): Promise<Order> {
  try {
    const r = await k.houzs<{ salesOrder: Row; items?: SoLine[] }>(at(doc));
    return { doc: text(r.salesOrder.doc_no) || doc, so: r.salesOrder, lines: (r.items ?? []).filter((l) => l.cancelled !== true) };
  } catch (e) {
    throw e instanceof Refusal && e.code === 'not_found' ? new Refusal(`There is no order ${doc} that this account can see.`) : e;
  }
}
const list = async (k: Kit, params: Record<string, string>): Promise<Row[]> =>
  // "all" only widens the list for someone Houzs lets see every order; for anyone else it is their own.
  (await k.houzs<{ salesOrders?: Row[] }>(`${SO}/mine?${new URLSearchParams({ salesperson: 'all', ...params })}`)).salesOrders ?? [];

const totalOf = (so: Row): number => readMoney(so, 'total_revenue') || readMoney(so, 'local_total');
const paidOf = (so: Row): number => readPaidTotal(so);
const processingOf = (so: Row): string => ymd(so.processing_date ?? so.internal_expected_dd);
const STATUS: Record<string, string> = {
  DRAFT: 'Draft, not confirmed', IN_PRODUCTION: 'Proceeded: in production', READY_TO_SHIP: 'Proceeded: ready to ship', SHIPPED: 'Proceeded: shipped', DELIVERED: 'Delivered', INVOICED: 'Delivered and invoiced',
  CLOSED: 'Delivered and closed', ON_HOLD: 'On hold', CANCELLED: 'Cancelled',
};
const stageOf = (so: Row): string => (so.status === 'CONFIRMED' ? (processingOf(so) || so.proceeded_at ? 'Proceeded' : 'Order placed') : STATUS[text(so.status)] ?? text(so.status));
const LANES = ['Order placed', 'Proceeded', 'Delivered'] as const;
const laneOf = (so: Row): string => LANES.find((l) => stageOf(so).startsWith(l)) ?? 'Order placed';

/** One item of an order: a sofa is one, however many rows it is kept in. `line`: the row its changes are saved on.
 *  `layout`: its compartments from left to right, where its name does not say them. */
interface OrderItem { line: SoLine; rows: SoLine[]; name: string; layout: string; qty: number; unitSen: number; discountSen: number; totalSen: number; isSofa: boolean; remark: string }
function itemsOf(o: Order): OrderItem[] {
  return groupSoLinesForDisplay(sortSoLinesByGroupRank(o.lines, (l) => l.item_group)).map((g) => {
    const first = g.lines[0]!;
    const cell = (l: SoLine) => (typeof l.variants?.cellIndex === 'number' ? l.variants.cellIndex : Number.MAX_SAFE_INTEGER);
    const line = g.kind === 'sofa-build' ? [...g.lines].sort((x, y) => cell(x) - cell(y))[0]! : first;
    const d = g.kind === 'sofa-build' ? g.display : undefined;
    return {
      line, rows: g.lines, isSofa: text(line.item_group) === 'sofa', name: d?.description ?? (text(first.description) || first.item_code), layout: d?.composition ?? '', qty: d?.qty ?? Number(first.qty ?? 1),
      unitSen: readMoney(line, 'unit_price'), discountSen: readMoney(line, 'discount'), totalSen: d?.totalCenti ?? readMoney(first, 'total'), remark: text(d?.remark ?? first.remark),
    };
  });
}
const isService = (i: OrderItem): boolean => text(i.line.item_group) === 'service' || i.line.item_code.startsWith('SVC-');
const openOf = (i: OrderItem): string[] => [...new Set(i.rows.flatMap((l) => openChoices(l.item_group, l.variants)))];
/** The leg of an item, as its printed order has it. The POS sends a sofa's as sofaLegHeight; Houzs keeps it as legHeight. */
const legOf = (v: Row): unknown => v.legHeight ?? v.sofaLegHeight;
/** Its seat size: 32, or 36" + 32" for a sofa of several, each compartment being a row of its own. */
const seatOf = (i: OrderItem): unknown => {
  const own = i.line.variants?.seatHeight ?? i.line.variants?.depth;
  const cells = cellsOf(i);
  return new Set(cells.map((c) => c.depth)).size > 1 ? sofaSeatText(cells as Cell[], text(own)) : own;
};
const choicesOf = (i: OrderItem): Record<string, unknown> => {
  const v = i.line.variants ?? {};
  return filled({
    seat_size: seatOf(i), fabric: v.fabricLabel, colour: v.fabricLabel ? v.colourLabel ?? 'KIV, to confirm' : v.colourLabel, leg_height: legOf(v),
    mattress_gap: v.gapLabel ?? v.gap, divan_height: v.divanHeightLabel ?? v.divanHeight, special_add_ons: v.specialLabels, extra_charge: v.extraAddonNote ? `${text(v.extraAddonNote)}: RM ${Number(v.extraAddonAmountRM ?? 0)}` : '',
    pwp_voucher: v.pwpCode, free: v.freeGift ? 'Free gift' : v.freeItem ? 'Free item' : '',
  });
};
/** The other compartments of its model, where a sofa was entered in Houzs ERP: each is an item by itself there, and nothing says they are one sofa. */
function apartFrom(o: Order, i: OrderItem): { said: string; many: boolean } | null {
  const loose = (l: SoLine) => text(l.item_group) === 'sofa' && !l.variants?.buildKey && !Array.isArray(l.variants?.cells);
  const model = splitSofaCode(i.line.item_code).baseModel;
  const others = loose(i.line) ? o.lines.filter((l) => l.id !== i.line.id && loose(l) && splitSofaCode(l.item_code).baseModel === model) : [];
  const many = others.length > 1;
  return others.length ? { many, said: `${others.map((l) => text(l.description) || l.item_code).join(' and ')} ${many ? 'are items of their own' : 'is an item of its own'} on this order` } : null;
}
/** Houzs keeps a sofa apart from mattresses and bedframes. An order from before that rule, with both on it already, may still change. */
function keepsApart(o: Order, coming: string, leaving?: OrderItem): void {
  const mixed = (groups: string[]) => groups.includes('sofa') && groups.some((g) => g === 'mattress' || g === 'bedframe');
  const [now, next] = [o.lines, o.lines.filter((l) => !leaving?.rows.includes(l))].map((ls) => ls.map((l) => text(l.item_group).toLowerCase())) as [string[], string[]];
  if (!mixed(now) && mixed([...next, coming.toLowerCase()])) throw new Refusal(`A sofa goes on an order of its own: it cannot share one with a mattress or a bedframe. Make a new order for it with create_order, and give ${o.doc} as goes_with_order for the lower delivery fee.`);
}
const pickItem = (o: Order, asked: string): OrderItem => {
  const items = itemsOf(o).filter((i) => !isService(i));
  return items.find((i) => i.rows.some((l) => l.id === asked)) ?? pick(items, asked, (i) => [i.name, i.line.item_code], `item on ${o.doc}`);
};

/** What still stands between an order and Proceed, in words. */
function needsBeforeProceed(so: Row, dates: { delivery: string }): string[] {
  const [total, paid] = [totalOf(so), paidOf(so)];
  return [
    ...(text(so.debtor_name).trim() ? [] : ['the customer\'s name']), ...(text(so.email).trim() ? [] : ['the customer\'s email']), ...(text(so.address1).trim() ? [] : ['the address']),
    ...(text(so.postcode).trim() ? [] : ['the postcode']), ...(dates.delivery ? [] : ['a delivery date']),
    ...(total <= 0 || paid / total >= PROCEED_PAID_THRESHOLD ? [] : [`at least half paid (${rm(paid)} of ${rm(total)} is paid)`]),
  ];
}

const link = (doc: string): string => `https://pos.2990shome.com/print/sales-order/${encodeURIComponent(doc)}`;
const orderArg = name('The order number, e.g. 2990-SO-2612-003. The customer\'s name works too when they have only one order', 80);
const customerOf = (so: Row): string => text(so.debtor_name) || 'the customer';

/* ── the drawer's changes ─────────────────────────────────────────────────── */

const FIELDS = { name: 'debtorName', phone: 'phone', email: 'email', address: 'address1', address_line_2: 'address2', city: 'city', postcode: 'postcode', state: 'customerState' } as const;
type Field = keyof typeof FIELDS;
const COLUMN: Record<Field, string> = { name: 'debtor_name', phone: 'phone', email: 'email', address: 'address1', address_line_2: 'address2', city: 'city', postcode: 'postcode', state: 'customer_state' };
const LABEL: Record<Field, string> = { name: 'Name', phone: 'Phone', email: 'Email', address: 'Address', address_line_2: 'Address line 2', city: 'City', postcode: 'Postcode', state: 'State' };

export const phoneOf = (raw: string): string => {
  const phone = normalizePhone(raw);
  if (!phone || (phone.startsWith('+60') && !isValidMalaysianPhone(phone))) throw new Refusal(`${raw} is not a phone number. Write it as 012-345 6789, or with its country code.`);
  return phone;
};
export const emailArg = () => z.string().trim().max(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'is not an email address');

/** The whole customer block, as the drawer saves it. */
const header = (so: Row, next: Partial<Record<Field, string>> = {}): Row =>
  Object.fromEntries((Object.keys(FIELDS) as Field[]).map((f) => [FIELDS[f], (next[f] ?? text(so[COLUMN[f]])).trim() || null]));

/** What may be changed on an order now: the tablet's own rule. */
const scopeOf = (o: Order) => getSoEditScope({ status: text(o.so.status), proceededAt: (o.so.proceeded_at as string | null) ?? null, processingDate: processingOf(o.so) || null });
/** The customer, the address and payments: until it is delivered. */
const notDelivered = (o: Order): void => {
  if (o.so.status === 'CANCELLED') throw new Refusal(`${o.doc} is cancelled.`);
  if (scopeOf(o).isDeliveredLane) throw new Refusal(`${o.doc} is ${stageOf(o.so).toLowerCase()}, so it is closed to changes here. The office looks after it in Houzs ERP.`);
};
/** Its items and dates: only until it proceeds. Production works from them. */
const notProceeded = (o: Order): void => {
  notDelivered(o);
  if (scopeOf(o).editablePlaced) return;
  const [stage, date] = [stageOf(o.so), processingOf(o.so)];
  throw new Refusal(`${o.doc} ${stage.startsWith('Proceeded') ? 'has proceeded already' : `is ${stage.toLowerCase()}`}${date ? `, with processing date ${date}` : ''}, so its items and dates are locked. ${date && date >= today() ? 'Whoever may can move it back first, with move_order_back.' : 'The office handles a change to it.'}`);
};
/** Both dates, as Houzs takes them: together, in order, and with nothing left to confirm. A processing date sends the order to production. */
function checkDates(o: Order, delivery: string, processing: string): void {
  if (!delivery || !processing) throw new Refusal('The delivery date and the processing date go together, so give both. A processing date sends the order to production.');
  if (processing < today()) throw new Refusal('That processing date has passed already.');
  if (delivery !== ymd(o.so.customer_delivery_date)) checkDelivery(o.so, delivery);
  if (processing > delivery) throw new Refusal(`The processing date cannot be after the delivery date (${delivery}).`);
  const open = itemsOf(o).filter((i) => openOf(i).length);
  if (open.length) throw new Refusal(`Some items still have choices to confirm: ${open.map((i) => `${i.name} needs ${openOf(i).join(', ')}`).join('; ')}. Fill them in with edit_order_item first.`);
}
/** What the customer has paid so far, in sen. */
const paidOn = async (k: Kit, o: Order): Promise<number> => ((await k.houzs<{ payments?: Row[] }>(at(o.doc, '/payments'))).payments ?? []).reduce((n, p) => n + readMoney(p, 'amount'), 0);
/** This person's own entry in the list of staff. */
const ownStaffId = async (k: Kit): Promise<string | undefined> =>
  ((await k.houzs<{ staff?: Array<{ id: string; userId?: number | null }> }>('/staff/pickable')).staff ?? []).find((s) => s.userId === k.caller.userId)?.id;

/** Houzs lets one person at a time change the items of an order: take the turn, work, give it back. */
async function withTurn<T>(d: Doing, o: Order, work: (headers: Record<string, string>) => Promise<T>): Promise<T> {
  const token = crypto.randomUUID();
  const got = await d.send<{ version: number; leaseToken?: string }>({ to: 'houzs', method: 'PATCH', path: at(o.doc), body: { version: Number(o.so.version), reserveLineWrites: true, lineWriteLeaseToken: token } });
  const lease = got.leaseToken || token;
  try {
    return await work({ 'X-SO-Edit-Lease': lease });
  } finally {
    await d.send({ to: 'houzs', method: 'PATCH', path: at(o.doc), body: { version: got.version, completeLineWrites: true, lineWriteLeaseToken: lease } }).catch(() => undefined);
  }
}

/** The product behind an item, with all it can be ordered with. */
async function productOfLine(k: Kit, line: SoLine): Promise<Product> {
  const { products } = await k.houzs<{ products?: Array<{ id: string; code: string }> }>(`/mfg-products?search=${encodeURIComponent(line.item_code)}`);
  const sku = (products ?? []).find((p) => p.code === line.item_code);
  const row = sku && (await rowsOf(k, { id: sku.id }))[0];
  if (!row) throw new Refusal(`${line.item_code} is no longer in the catalogue, so this item cannot be changed here.`);
  const model = modelOf(row);
  const card: Card = { name: model?.name ?? row.name, code: model?.model_code ?? row.code, category: row.category, modelId: row.model_id, row };
  return productOf(k, card);
}
/** One cart line as an order's item. */
async function asItem(k: Kit, item: Item): Promise<PosHandoffItem> {
  const line = item.lines[0]!;
  const codes = await resolveItemCodes([line], (params) => rowsOf(k, { ...params }));
  return cartLinesToSoItems([line], undefined, codes)[0]!;
}

/* ── payments ─────────────────────────────────────────────────────────────── */

export const METHOD = { Card: 'merchant', 'Bank transfer': 'transfer', Installment: 'installment', Cash: 'cash' } as const satisfies Record<string, PaymentMethodCode>;
export const METHODS = Object.keys(METHOD) as [keyof typeof METHOD, ...Array<keyof typeof METHOD>];
export const payShape = {
  amount_rm: z.number().positive().max(1_000_000).describe('In RM'), method: z.enum(METHODS),
  bank: words(80, 'Card: the bank or terminal').optional(), transfer_type: words(80, 'Bank transfer: which kind, e.g. DuitNow').optional(),
  installment_months: z.number().int().min(1).max(60).optional().describe('Installment, or a card payment by installment'), approval_code: words(120, 'The approval code or bank reference. Needed unless it is cash').optional(),
  slip_file: words(60, 'The file_id upload_link gave for the photo or PDF of the slip or receipt. Every payment needs one').optional(),
};
export type Pay = z.infer<z.ZodObject<typeof payShape>>;
/** A payment as the order form takes it, checked, and in words. A new order does not keep which kind of transfer it was. */
export async function payment(k: Kit, p: Pay, onNewOrder = false): Promise<{ method: PaymentMethodCode; fields: Row; said: string; slip: string }> {
  const method = METHOD[p.method];
  const from = async (category: 'payment_merchant' | 'online_type', asked: string | undefined, what: string): Promise<string | null> => {
    const all = await choices(k, category);
    if (!asked) throw new Refusal(`A ${p.method.toLowerCase()} payment needs its ${what}${all.length ? `: ${all.map((o) => o.label || o.value).join(', ')}` : ''}.`);
    return pick(all, asked, (o) => [o.label, o.value], what).value;
  };
  if (!p.slip_file) throw new Refusal('A payment is saved with a photo of its slip or receipt. Get a link with upload_link, ask the person to send it there, then call this again with its file_id as slip_file.');
  if (method !== 'cash' && !p.approval_code) throw new Refusal('Give the approval code or bank reference on the slip.');
  const slip = await k.file(p.slip_file);
  if (!(ALLOWED_SLIP_MIMES as readonly string[]).includes(slip.type)) throw new Refusal('A slip is a photo or a PDF.');
  if (slip.size > MAX_SLIP_SIZE_BYTES) throw new Refusal(`That slip is larger than ${MAX_SLIP_SIZE_BYTES / 1024 / 1024} MB. Ask for a photo of it instead.`);
  const months = p.installment_months ?? null;
  if (method === 'installment' && !months) throw new Refusal(`Say over how many months: ${(await choices(k, 'installment_plan')).map((o) => o.label || o.value).join(', ')}.`);
  const fields: Row = {
    ...(method === 'merchant' ? { merchantProvider: await from('payment_merchant', p.bank, 'bank') } : {}), ...(method === 'merchant' || method === 'installment' ? { installmentMonths: months } : {}),
    ...(method === 'transfer' && !onNewOrder ? { onlineType: await from('online_type', p.transfer_type, 'type') } : {}), ...(p.approval_code ? { approvalCode: p.approval_code } : {}),
  };
  const said = [`${rm(sen(p.amount_rm))} by ${p.method.toLowerCase()}`, text(fields.merchantProvider ?? fields.onlineType), months ? `${months} months` : '', p.approval_code ? `reference ${p.approval_code}` : '', `slip "${slip.name}"`].filter(Boolean).join(', ');
  return { method, fields, said, slip: p.slip_file };
}
/** Hand a slip to Houzs, and get the id it goes on the payment by. */
export async function sendSlip(k: Kit, d: Doing, fileId: string): Promise<string> {
  const f = await k.file(fileId);
  const data = await f.read();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const { uploadSessionId: id } = await d.send<{ uploadSessionId: string }>({ to: 'houzs', method: 'POST', path: '/slips/init', body: { fileSize: data.byteLength, contentType: f.type, contentHash: hash } });
  await d.send({ to: 'houzs', method: 'POST', path: `/slips/${id}/upload`, body: data, headers: { 'content-type': f.type } });
  await d.send({ to: 'houzs', method: 'POST', path: `/slips/${id}/confirm` });
  return id;
}

/* ── the tools ────────────────────────────────────────────────────────────── */

const periodArgs = { from: day('The first day. This month if left out').optional(), to: day('The last day').optional() };
const month = (): { from: string; to: string } => { const t = today(); return { from: `${t.slice(0, 7)}-01`, to: new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).toISOString().slice(0, 10) }; };
interface Stats { places?: SalesPlaceEntry[]; reports?: Array<{ id: string; name: string }>; [key: string]: unknown }
const stats = (k: Kit, params: Record<string, string>): Promise<Stats> => k.houzs<Stats>(`~/pos/sales-stats?${new URLSearchParams(params)}`);
/** A showroom, or a roadshow event, by its name on the My orders screen. */
async function pickPlace(k: Kit, period: Record<string, string>, asked: string): Promise<{ params: Record<string, string>; label: string }> {
  const { places } = await stats(k, period);
  const p = pick(places ?? [], asked, (x) => [placeLabel(x), placeTitle(x)], 'showroom or event with orders in that period');
  return { params: placeParams(placeValue(p)), label: placeLabel(p) };
}
/** Someone whose orders this person may look at. */
async function pickSeller(k: Kit, asked: string): Promise<{ id: string; name: string }> {
  const [all, { reports }] = await Promise.all([sellers(k), stats(k, month())]);
  return pick([...all, ...(reports ?? []).filter((r) => !all.some((s) => s.id === r.id))], asked, (s) => [s.name, (s as { staffCode?: string }).staffCode], 'salesperson');
}

const addressArgs = {
  address: words(300).optional(), address_line_2: words(300).optional(), postcode: z.string().trim().regex(/^\d{5}$/, 'is five digits').optional().describe('Fills in the city and state by itself'), city: words(100).optional(), state: words(100).optional(),
};

export const ORDER_TOOLS: Tool[] = [
  read({
    name: 'find_orders', title: 'Find orders', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Customer orders with their total, what is paid, dates and stage. Each person sees the orders Houzs lets them see.',
    hint: 'A search looks in every period. Without one, it is this month\'s. It lists 300 at most.',
    args: {
      search: words(120, 'Part of an order number, a customer\'s name or a phone number').optional(), ...periodArgs, stage: z.enum(LANES).optional(),
      showroom_or_event: words(120, 'Only the orders of this showroom or roadshow event').optional(), salesperson: words(120, 'Only this salesperson\'s').optional(),
      unpaid_only: z.boolean().optional().describe('true: only orders with money still to collect'),
    },
    run: async (k, a) => {
      const period = { from: a.from ?? (a.to ? a.to : month().from), to: a.to ?? (a.from ? today() : month().to) };
      const place = a.showroom_or_event && !a.search ? await pickPlace(k, period, a.showroom_or_event) : null;
      const who = a.salesperson ? await pickSeller(k, a.salesperson) : null;
      const all = await list(k, { ...(a.search ? { q: a.search } : { ...period, ...place?.params }), ...(who ? { salesperson: who.id } : {}) });
      const found = all.filter((o) => (!a.stage || laneOf(o) === a.stage) && (!a.unpaid_only || paidOf(o) < totalOf(o)));
      return {
        ...(a.search ? {} : period), ...(place ? { showroom_or_event: place.label } : {}), total: found.length, sales: rm(found.reduce((n, o) => n + totalOf(o), 0)), still_to_collect: rm(found.reduce((n, o) => n + Math.max(0, totalOf(o) - paidOf(o)), 0)),
        ...(all.length >= 300 ? { note: 'Only the newest 300 are here. Ask for a shorter period.' } : {}),
        orders: found.map((o) => filled({
          order: o.doc_no, customer: o.debtor_name, phone: o.phone, placed: dayOf(o.created_at), stage: stageOf(o), total: rm(totalOf(o)), paid: rm(paidOf(o)), city: o.city,
          processing_date: processingOf(o), delivery_date: ymd(o.customer_delivery_date),
          items: itemsOf({ doc: '', so: o, lines: (o.items as SoLine[] | null) ?? [] }).filter((i) => !isService(i)).map((i) => `${i.qty} × ${i.name}${i.layout ? `, ${i.layout}` : ''}`),
        })),
      };
    },
  }),
  read({
    name: 'get_order', title: 'Read an order', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'One order in full: the customer, address, dates, every item with its choices and what is still to confirm, payments, vouchers, and what it needs before it can proceed.',
    args: { order: orderArg },
    run: async (k, a) => {
      const o = await openOrder(k, a.order);
      const [{ payments }, codes] = await Promise.all([
        k.houzs<{ payments?: Row[] }>(at(o.doc, '/payments')),
        k.houzs<{ codes?: Array<{ code: string; status: string; type: string; rewardCategory: string }> }>(`/pwp-codes/by-so/${encodeURIComponent(o.doc)}`).catch(() => ({ codes: [] })),
      ]);
      const { so } = o;
      const items = itemsOf(o);
      const paid = (payments ?? []).reduce((n, p) => n + readMoney(p, 'amount'), 0);
      const total = totalOf(so);
      const placed = stageOf(so) === 'Order placed';
      const needs = placed ? needsBeforeProceed({ ...so, paid_sen_total: paid }, { delivery: ymd(so.customer_delivery_date) }) : [];
      return filled({
        order: o.doc, stage: stageOf(so), placed: dayOf(so.created_at), salesperson: so.agent ?? so.salesperson_name, venue: so.venue,
        customer: filled({ name: so.debtor_name, phone: so.phone, email: so.email, type: so.customer_type, address: [so.address1, so.address2, so.postcode, so.city, so.customer_state].filter(Boolean).join(', '), building: so.building_type, billing_address: so.bill_to_address }),
        emergency_contact: filled({ name: so.emergency_contact_name, phone: so.emergency_contact_phone, relationship: so.emergency_contact_relationship }),
        processing_date: processingOf(so), delivery_date: ymd(so.customer_delivery_date), note: so.note,
        items: items.map((i) => filled({
          item_id: isService(i) ? '' : i.line.id, name: i.name, layout: i.layout, code: i.isSofa ? '' : i.line.item_code, quantity: i.qty, total: rm(i.totalSen), discount: i.discountSen ? rm(i.discountSen) : '', ...choicesOf(i), remark: i.remark, still_to_confirm: openOf(i),
        })),
        total: rm(total), paid: rm(paid), still_to_collect: rm(Math.max(0, total - paid)),
        payments: (payments ?? []).map((p) => filled({ date: ymd(p.paid_at), amount: rm(readMoney(p, 'amount')), method: PAYMENT_METHOD_DEFAULT_LABELS[p.method as PaymentMethodCode] ?? p.method, bank: p.merchant_provider ?? p.online_type, reference: p.approval_code, has_slip: !!p.slip_key, collected_by: p.collected_by_name })),
        pwp_vouchers: (codes.codes ?? []).map((c) => `${c.code}: ${c.status.toLowerCase()}, for a ${c.rewardCategory.toLowerCase()}`),
        needs_before_it_can_proceed: needs, open_in_the_pos: link(o.doc),
      });
    },
  }),
  read({
    name: 'sales_figures', title: 'See sales figures', area: 'Sales figures', who: EVERYONE, may: anyone,
    about: 'The totals on the My orders screen: this person\'s own sales and their showroom\'s, split into products and services, and the KPI amount.',
    hint: 'Give a period for another month. showroom_or_event narrows both to one place; the answer lists the places there are.',
    args: { ...periodArgs, showroom_or_event: words(120).optional(), salesperson: words(120, 'For a manager: this salesperson\'s figures').optional() },
    run: async (k, a) => {
      const period = { from: a.from ?? month().from, to: a.to ?? (a.from ? today() : month().to) };
      const place = a.showroom_or_event ? await pickPlace(k, period, a.showroom_or_event) : null;
      const who = a.salesperson ? await pickSeller(k, a.salesperson) : null;
      const s = await stats(k, { ...period, ...place?.params, ...(who ? { salesperson: who.id } : {}) });
      const ringgit = (v: unknown) => `RM ${Number(v ?? 0).toLocaleString('en-MY', { maximumFractionDigits: 2 })}`;
      const part = (p: 'personal' | 'showroom' | 'team') => ({ orders: s[`${p}Count`], total: ringgit(s[`${p}Total`]), products: ringgit(s[`${p}Products`]), service: ringgit(s[`${p}Service`]), kpi_items: ringgit(s[`${p}Kpi`]) });
      return filled({
        ...period, showroom_or_event: place?.label, [`own (${text(s.staffName)})`]: part('personal'), [s.showroomScope === 'company' ? 'whole_company' : 'whole_showroom']: part('showroom'),
        ...(s.teamName ? { [`team (${text(s.teamName)})`]: part('team') } : {}), places: (s.places ?? []).map((p) => `${placeLabel(p)}: ${p.count} orders`),
      });
    },
  }),

  change({
    name: 'edit_order', title: 'Change an order\'s customer or dates', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Changes the customer\'s name, phone, email or address on an order, or sets its delivery and processing dates before it proceeds.',
    hint: 'Send only what should change. The two dates go together, and at least 30% has to be paid for them. A processing date sends the order to production, as proceed_order does.',
    args: {
      order: orderArg, name: name('The customer\'s name').optional(), phone: words(40).optional(), email: emailArg().optional(), ...addressArgs,
      delivery_date: day().optional(), processing_date: day('When production starts, on or before the delivery date').optional(),
    },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      notDelivered(o);
      const { so } = o;
      const dated = a.delivery_date !== undefined || a.processing_date !== undefined;
      if (dated) notProceeded(o);
      if (!scopeOf(o).canEditControlledAddress && [a.postcode, a.city, a.state].some((x) => x !== undefined)) throw new Refusal(`The processing date of ${o.doc} has passed, so its postcode, city and state are locked. The rest of the address can still change.`);
      const was = { postcode: text(so.postcode), city: text(so.city), state: text(so.customer_state) };
      const next: Partial<Record<Field, string>> = {
        ...await placeOf(k, was, a), ...(a.name ? { name: a.name } : {}), ...(a.phone ? { phone: phoneOf(a.phone) } : {}), ...(a.email ? { email: a.email } : {}),
        ...(a.address !== undefined ? { address: a.address } : {}), ...(a.address_line_2 !== undefined ? { address_line_2: a.address_line_2 } : {}),
      };
      const [delivery, processing] = [ymd(so.customer_delivery_date), processingOf(so)];
      const [toDelivery, toProcessing] = [a.delivery_date ?? delivery, a.processing_date ?? processing];
      if (dated) {
        checkDates(o, toDelivery, toProcessing);
        const paid = await paidOn(k, o);
        if (!meetsProcessingDatePaymentGate(paid, totalOf(so))) throw new Refusal(`A processing date needs at least 30% of the order paid. ${rm(paid)} of ${rm(totalOf(so))} is paid.`);
      }
      const lines = mustChange([
        ...(Object.keys(FIELDS) as Field[]).map((f) => ({ what: LABEL[f], from: text(so[COLUMN[f]]), to: next[f] ?? text(so[COLUMN[f]]) })),
        { what: 'Delivery date', from: delivery, to: toDelivery }, { what: 'Processing date', from: processing, to: toProcessing },
      ]);
      return {
        title: `Change ${o.doc} for ${customerOf(so)}`, lines,
        note: [
          lines.some((l) => ['Name', 'Phone'].includes(l.what)) ? 'Houzs looks the customer up again by the new name and phone, and works the delivery fee out again.' : '',
          toProcessing !== processing ? 'With a processing date it goes to production, and its items and dates are locked from then on.' : '',
        ].filter(Boolean).join(' ') || undefined,
        calls: [{
          to: 'houzs', method: 'PATCH', path: at(o.doc), body: {
            ...header(so, next), ...(toDelivery !== delivery ? { customerDeliveryDate: toDelivery } : {}), ...(toProcessing !== processing ? soProcessingDatePayload(toProcessing) : {}), recustomer: true, version: Number(so.version),
          },
        }],
      };
    },
  }),
  change({
    name: 'proceed_order', title: 'Proceed an order', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Sends an order on to production by setting its processing date, like the Proceed button.',
    hint: 'It needs the customer\'s name, email, address and postcode, a delivery date, at least half paid, and every item\'s choices confirmed.',
    args: { order: orderArg, processing_date: day('When production starts, on or before the delivery date'), delivery_date: day('Only if it is not set yet, or changes').optional() },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      notProceeded(o);
      const { so } = o;
      const delivery = a.delivery_date ?? ymd(so.customer_delivery_date);
      const paid = await paidOn(k, o);
      const total = totalOf(so);
      const ready = meetsProceedGate({
        hasCustomerName: !!text(so.debtor_name).trim(), hasEmail: !!text(so.email).trim(), hasAddress: !!text(so.address1).trim(), hasPostcode: !!text(so.postcode).trim(), hasDeliveryDate: !!delivery, paid, total,
      });
      if (!ready) throw new Refusal(`${o.doc} cannot proceed yet. It still needs ${needsBeforeProceed({ ...so, paid_sen_total: paid }, { delivery }).join(', ')}.`);
      checkDates(o, delivery, a.processing_date);
      return {
        title: `Proceed ${o.doc} for ${customerOf(so)}`, note: `It goes to production, and its items and dates are locked from then on. ${movesBack(k.caller) ? 'Until that day it can be moved back, with move_order_back.' : 'Only a manager can move it back.'}`,
        lines: changed([{ what: 'Processing date', from: '', to: a.processing_date }, { what: 'Delivery date', from: ymd(so.customer_delivery_date), to: delivery }]),
        calls: [{ to: 'houzs', method: 'PATCH', path: at(o.doc), body: { ...header(so), ...(a.delivery_date ? { customerDeliveryDate: a.delivery_date } : {}), ...soProcessingDatePayload(a.processing_date), version: Number(so.version) } }],
      };
    },
  }),
  change({
    name: 'move_order_back', title: 'Move an order back to editing', area: 'My orders', who: MOVES_BACK, may: movesBack,
    about: 'Takes the processing date off an order that has proceeded, so that it can be edited again. Its delivery date goes with it.',
    args: { order: orderArg },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      const date = processingOf(o.so);
      if (!date) throw new Refusal(`${o.doc} has no processing date to take off.`);
      if (!['CONFIRMED', 'IN_PRODUCTION'].includes(text(o.so.status))) throw new Refusal(`${o.doc} is ${stageOf(o.so).replace('Proceeded: ', '').toLowerCase()}, so it cannot be moved back.`);
      if (date < today()) throw new Refusal(`The processing date (${date}) has passed, so ${o.doc} stays as it is.`);
      return {
        title: `Move ${o.doc} for ${customerOf(o.so)} back to editing`, // Houzs keeps the two dates together: with one gone it clears the other.
        lines: changed([{ what: 'Processing date', from: date, to: '' }, { what: 'Delivery date', from: ymd(o.so.customer_delivery_date), to: '' }]),
        note: 'To send it off again it needs both dates.',
        calls: [{ to: 'houzs', method: 'PATCH', path: at(o.doc), body: { ...soProcessingDatePayload(null), version: Number(o.so.version) } }],
      };
    },
  }),
  change({
    name: 'record_payment', title: 'Record a payment', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Records money collected from the customer on an order, with its slip or receipt.',
    hint: 'First upload_link, for the photo of the slip. Never make up an amount or a reference: they are on the slip.',
    args: { order: orderArg, ...payShape, paid_on: day('The day on the slip. Today if left out').optional(), reason: words(500, 'Only for an account Houzs asks a reason of').optional() },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      notDelivered(o);
      const { order: _o, paid_on, reason, ...pay } = a;
      if (paid_on && paid_on > today()) throw new Refusal('The day on the slip cannot be in the future.');
      const paid = await paidOn(k, o);
      const total = totalOf(o.so);
      if (paid >= total) throw new Refusal(`${o.doc} is fully paid already: ${rm(paid)} of ${rm(total)}.`);
      const [p, collectedBy] = await Promise.all([payment(k, pay), ownStaffId(k)]);
      const after = paid + sen(a.amount_rm);
      return {
        title: `Record a payment on ${o.doc} for ${customerOf(o.so)}`, note: after > total ? `That is ${rm(after - total)} more than the order's total of ${rm(total)}.` : undefined,
        lines: [{ what: 'Payment', from: '', to: `${p.said}, on ${paid_on ?? today()}` }, { what: 'Paid so far', from: `${rm(paid)} of ${rm(total)}`, to: `${rm(after)} of ${rm(total)}` }, ...(reason ? [{ what: 'Reason', from: '', to: reason }] : [])],
        run: async (d) => {
          const uploadSessionId = await sendSlip(k, d, p.slip);
          await d.send({
            to: 'houzs', method: 'POST', path: at(o.doc, '/payments'), headers: { 'Idempotency-Key': d.id },
            body: { paidAt: paid_on ?? today(), method: p.method, ...soMoneyPayload('amount', sen(a.amount_rm)), ...p.fields, ...(collectedBy ? { collectedBy } : {}), uploadSessionId, ...(reason ? { reason } : {}) },
          });
          return total > after ? `${rm(total - after)} is still to collect.` : 'The order is fully paid.';
        },
      };
    },
  }),

  change({
    name: 'edit_order_item', title: 'Change an item\'s choices', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Fills in or changes what an item on an order is made with: fabric, colour, leg height, mattress gap, divan height, Special Add-ons or a special order charge.',
    hint: 'Read get_order first for the item_id and what is still to confirm. Send only what changes. special_add_ons is the full new list; send [] for none.',
    args: { order: orderArg, item: name('The item_id get_order gives, or the item\'s name'), fabric: itemShape.fabric, colour: itemShape.colour, leg_height: itemShape.leg_height, gap: itemShape.gap, divan_height: itemShape.divan_height, special_add_ons: itemShape.special_add_ons, extra_charge_rm: itemShape.extra_charge_rm, extra_charge_note: itemShape.extra_charge_note },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      notProceeded(o);
      const i = pickItem(o, a.item);
      const p = await productOfLine(k, i.line);
      const v = i.line.variants ?? {};
      const patch: Row = {};
      const lines: Line[] = [];
      let deltaRm = 0;
      const put = (what: string, from: unknown, to: string, values: Row, more: number) => { if (text(from) !== to) { lines.push({ what: `${i.name}: ${what}`, from: text(from), to }); Object.assign(patch, values); deltaRm += more; } };

      if (a.fabric || a.colour) {
        if (!('series' in p)) throw new Refusal(`${i.name} has no fabric to choose.`);
        // A colour alone is a colour of the fabric it has already. An item changed in Houzs ERP names that by its code there.
        const f = pickFabric(p.series, { ...a, fabric: a.fabric ?? (p.series.find((s) => s.colours.some((c) => c.fabric.id === v.fabricId)) ?? p.series.find((s) => same(s.label, text(v.fabricLabel))))?.label })!;
        const said = (label: unknown, colour: unknown) => (label ? `${text(label)} / ${text(colour) || 'Colour KIV'}` : '');
        let more = 0;
        if (p.kind === 'sofa' || p.kind === 'bedframe') {
          const [all, add] = await Promise.all([fabrics(k), fabricAddons(k)]);
          const category = p.kind === 'sofa' ? 'SOFA' : 'BEDFRAME';
          const cells = cellsOf(i);
          const own = overrideFor(add, p.card.modelId, cells.map((c) => c.moduleId));
          const addon = (fabricId: string | undefined) => {
            const row = all.library.find((x) => x.id === fabricId);
            return fabricId ? fabricTierAddon(category, (p.kind === 'sofa' ? row?.sofaTier : row?.bedframeTier) as FabricTier | null, add.config, own) : 0;
          };
          more += addon(f.fabricId) - addon(v.fabricId as string | undefined);
          const size = p.kind === 'bedframe' ? p.rows.find((r) => r.code === i.line.item_code) : undefined;
          const prices = p.kind === 'sofa' ? orderedSofaPrices({ itemCode: i.line.item_code, variants: v, buildCells: cells, isPwp: !!v.pwp }, p.model, p.combos)
            : size && orderedBedframePrices({ variants: v, isPwp: !!v.pwp }, size);
          const levelOf = p.kind === 'sofa' ? sofaTierOfFabric : bedframeTierOfFabric;
          const moved = prices?.change(levelOf({ fabricId: v.fabricId as string, colourId: v.colourId as string }, all.library, all.colours), levelOf(f, all.library, all.colours));
          if (moved?.no !== undefined) throw new Refusal(moved.no);
          more += moved?.rm ?? 0;
        }
        const had = f.colourId && f.colourId === v.colourId ? said(f.fabricLabel, f.colourLabel) : said(v.fabricLabel, v.colourLabel);
        put('fabric', had, said(f.fabricLabel, f.colourLabel), { fabricId: f.fabricId, fabricLabel: f.fabricLabel, colourId: f.colourId, colourLabel: f.colourLabel, colourHex: f.colourHex, fabricCode: f.colourId }, more);
      }
      const option = (asked: string | undefined, what: string, had: unknown, all: Array<{ value: string; surcharge: number }>, values: (to: string) => Row) => {
        if (!asked) return;
        if (!all.length) throw new Refusal(`${i.name} has no ${what} to choose.`);
        const to = pick(all, asked, (x) => [x.value], `${what} of ${i.name}`);
        put(what, had, to.value, values(to.value), to.surcharge - (all.find((x) => x.value === had)?.surcharge ?? 0));
      };
      const bed = (kind: string) => (p.kind === 'bedframe' ? p.options.filter((x) => x.kind === kind) : []);
      if (p.kind === 'sofa') option(a.leg_height, 'leg height', legOf(v), p.legs, (to) => ({ sofaLegHeight: to }));
      else option(a.leg_height, 'leg height', legOf(v), bed('leg_height'), (to) => ({ legHeight: to, legHeightLabel: to }));
      option(a.gap, 'mattress gap', v.gap, bed('gap'), (to) => ({ gap: to, gapLabel: to }));
      option(a.divan_height, 'divan height', v.divanHeight, bed('divan_height'), (to) => ({ divanHeight: to, divanHeightLabel: to }));
      const others = lines.length ? apartFrom(o, i) : null;
      if (a.special_add_ons) {
        const modules = i.isSofa ? sofaBuildCompartments(cellsOf(i)) : null;
        // Those on the item already count at today's price, switched off since or not: Houzs works the difference out that way.
        const [all, had] = [await specialAddons(k), (v.specialIds as string[] | undefined) ?? []];
        const offered = [...p.specials, ...all.filter((x) => had.includes(x.code) && !p.specials.some((s) => s.code === x.code))];
        const now = a.special_add_ons.map((want) => {
          const addon = pick(offered, want.name, (x) => [x.label, x.code], `Special Add-on for ${i.name}`);
          const picked = addon.optionGroups.map((g, n) => (want.choices?.[n] ? pick(g.choices, want.choices[n], (c) => [c.label], `answer to "${g.label}"`).label : g.required ? ask(addon.label, g) : ''));
          return { id: addon.code, label: addon.label, choices: picked, cost: specialSelSurchargeRM(addon, picked, modules) };
        });
        const before = had.map((id, n) => {
          const addon = all.find((x) => x.code === id);
          const picked = (v.specialChoices as Record<string, string[]> | undefined)?.[id] ?? [];
          return { label: addon?.label ?? (v.specialLabels as string[] | undefined)?.[n] ?? id, choices: picked, cost: addon ? specialSelSurchargeRM(addon, picked, modules) : 0 };
        });
        const said = (xs: Array<{ label: string; choices: string[] }>) => xs.map((x) => `${x.label}${x.choices.filter(Boolean).length ? ` (${x.choices.filter(Boolean).join(', ')})` : ''}`).join(', ');
        const ids = now.map((x) => x.id);
        put('Special Add-ons', said(before), said(now), { specials: ids, specialIds: ids, specialLabels: now.map((x) => x.label), specialChoices: Object.fromEntries(now.map((x) => [x.id, x.choices])) },
          now.reduce((n, x) => n + x.cost, 0) - before.reduce((n, x) => n + x.cost, 0));
      }
      if (a.extra_charge_note !== undefined || a.extra_charge_rm !== undefined) {
        const [note, cost] = [a.extra_charge_note ?? text(v.extraAddonNote), a.extra_charge_rm ?? Number(v.extraAddonAmountRM ?? 0)];
        if (cost && !note) throw new Refusal('Say what the extra charge is for, in extra_charge_note.');
        const said = (n: unknown, c: number) => (n ? `${text(n)}, RM ${c}` : '');
        put('special order', said(v.extraAddonNote, Number(v.extraAddonAmountRM ?? 0)), said(note, cost), note ? { extraAddonNote: note, extraAddonAmountRM: cost } : { extraAddonNote: null, extraAddonAmountRM: null }, (note ? cost : 0) - Number(v.extraAddonAmountRM ?? 0));
      }
      mustChange(lines);
      if (deltaRm < 0) throw new Refusal(`That would take RM ${-deltaRm} off the item, and the bill of an order cannot go below what was agreed. The coordinator handles this one.`);
      if (deltaRm > 0) lines.push({ what: `${i.name}: price`, from: rm(i.totalSen), to: rm(i.totalSen + sen(deltaRm) * i.qty) });
      return {
        title: `Change ${i.name} on ${o.doc} for ${customerOf(o.so)}`, lines,
        note: [deltaRm ? '' : 'The price stays the same.', others ? `${others.said} and ${others.many ? 'stay as they are' : 'stays as it is'}. If they are one sofa, change ${others.many ? 'them' : 'it'} too.` : ''].filter(Boolean).join(' ') || undefined,
        run: async (d) => {
          const r = await withTurn(d, o, (headers) => d.send<{ totalSen?: number }>({ to: 'houzs', method: 'POST', path: at(o.doc, `/items/${i.line.id}/tbc-update`), headers, body: { variants: patch } }));
          return r.totalSen != null && !i.isSofa ? `The item is ${rm(r.totalSen)} now.` : undefined;
        },
      };
    },
  }),
  change({
    name: 'swap_order_item', title: 'Exchange an item', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Exchanges a mattress, bedframe or accessory on an order for another product.',
    hint: 'For a sofa use swap_order_sofa. The bill cannot go below what was agreed.',
    args: { order: orderArg, item: name('The item_id get_order gives, or the item\'s name'), new_product: name('The new product, by its name or code'), size: itemShape.size },
    plan: async (k, a) => {
      const o = await openOrder(k, a.order);
      notProceeded(o);
      const i = pickItem(o, a.item);
      if (i.isSofa) throw new Refusal('This is a sofa. Exchange it with swap_order_sofa.');
      const code = text(i.line.variants?.pwpCode).trim();
      const reward = i.line.variants?.pwp ? (code ? await k.houzs<{ rewardCategory?: string; eligibleRewardModelIds?: string[]; type?: string }>(`/pwp-codes/${encodeURIComponent(code)}`) : {}) : null;
      if (reward && !reward.rewardCategory) throw new Refusal('This is a PWP item whose voucher cannot be found, so the coordinator handles the exchange.');
      interface Sku { code: string; name: string; category: string; sell_price_sen: number | null; pwp_price_sen: number | null; model_id: string | null; pos_active: boolean | null; status: string; size_code?: string | null; product_models?: { name?: string } | null }
      const { products } = await k.houzs<{ products?: Sku[] }>(`/mfg-products?search=${encodeURIComponent(a.new_product)}`);
      const wanted = a.size && sizeIdToMfgCode(a.size.toLowerCase().replace(' ', '-'));
      const on = (products ?? []).filter((x) => x.status === 'ACTIVE' && x.pos_active === true && x.category !== 'SOFA' && (!wanted || !x.size_code || x.size_code.toUpperCase() === wanted)
        && (!reward || (x.category === reward.rewardCategory && (!reward.eligibleRewardModelIds?.length || (x.model_id != null && reward.eligibleRewardModelIds.includes(x.model_id))))));
      const to = pick(on, a.new_product, (x) => [x.name, x.code], reward ? 'product this PWP voucher covers' : 'product on the POS');
      keepsApart(o, to.category, i);
      const price = Number((reward ? to.pwp_price_sen : to.sell_price_sen) ?? 0);
      if (price <= 0 && !(reward?.type === 'promo')) throw new Refusal(reward ? `${to.name} has no PWP price yet. Set it in SKU Master first.` : `${to.name} has no selling price yet.`);
      if (to.code === i.line.item_code) throw new Refusal('Nothing to change: it is this product already.');
      const after = i.qty * price - i.discountSen;
      if (after < i.totalSen) throw new Refusal(`${to.name} comes to ${rm(after)}, below the ${rm(i.totalSen)} that was agreed for ${i.name}. The coordinator handles this one.`);
      return {
        title: `Exchange ${i.name} on ${o.doc} for ${customerOf(o.so)}`, note: 'Its fabric, sizes and other choices have to be confirmed again.',
        lines: [{ what: 'Item', from: i.name, to: `${to.name} (${to.code})` }, ...changed([{ what: 'Price', from: rm(i.totalSen), to: rm(after) }])],
        run: async (d) => { await withTurn(d, o, (headers) => d.send({ to: 'houzs', method: 'POST', path: at(o.doc, `/items/${i.line.id}/tbc-swap`), headers, body: { itemCode: to.code } })); },
      };
    },
  }),
  change({
    name: 'swap_order_sofa', title: 'Exchange a sofa', area: 'My orders', who: EVERYONE, may: anyone,
    about: 'Exchanges a sofa on an order for another layout, seat size, fabric or model.',
    hint: 'Describe the whole new sofa. Look at product_details first. The bill cannot go below what was agreed.',
    args: { order: orderArg, item: name('The item_id get_order gives, or the sofa\'s name'), product: name('The new sofa, or the same one'), layout: itemShape.layout, mirrored: itemShape.mirrored, turned: itemShape.turned, seat_size: itemShape.seat_size, seat_sizes: itemShape.seat_sizes, fabric: itemShape.fabric, colour: itemShape.colour, leg_height: itemShape.leg_height, special_add_ons: itemShape.special_add_ons, remark: itemShape.remark, extra_charge_rm: itemShape.extra_charge_rm, extra_charge_note: itemShape.extra_charge_note },
    plan: async (k, a) => {
      const { order, item, ...asked } = a;
      const o = await openOrder(k, order);
      notProceeded(o);
      const i = pickItem(o, item);
      if (!i.isSofa) throw new Refusal('This is not a sofa. Exchange it with swap_order_item.');
      const pieces = o.lines.filter((l) => text(l.item_group).toLowerCase() === 'fabric_accessory').map((l) => ({ code: l.item_code, description: text(l.description), qty: Number(l.qty ?? 1) }));
      const p = await productOf(k, await pickCard(k, asked.product));
      if (p.kind !== 'sofa') throw new Refusal(`${p.card.name} is not a sofa.`);
      const made = await sofaItem(k, p, asked, pieces);
      if (made.lines.length > 1) throw new Refusal('This layout has Sofa Accessories in it, and those cannot be added to an order that is placed. Choose one without them.');
      // A discount on the sofa there now stays on the one that takes its place.
      const after = made.unit - i.discountSen;
      if (after < i.totalSen) throw new Refusal(`This sofa comes to ${rm(after)}, below the ${rm(i.totalSen)} that was agreed. The bill cannot go below that.`);
      const [body, others] = [await asItem(k, made), apartFrom(o, i)];
      const { seat_size, fabric, colour } = choicesOf(i);
      const was = [[i.name, i.layout].filter(Boolean).join(': '), seat_size ? `seat ${seatInches(text(seat_size)) ?? seat_size}` : '', [fabric, colour].filter(Boolean).join(' / ')].filter(Boolean).join(', ');
      return {
        title: `Exchange the sofa on ${o.doc} for ${customerOf(o.so)}`,
        note: [
          made.open.length ? `Still to confirm: ${made.open.join(', ')}.` : '',
          others ? `${others.said} and would stay on it. If they are one sofa, the office makes this exchange in Houzs ERP.` : '',
        ].filter(Boolean).join(' ') || undefined,
        lines: [{ what: 'Sofa', from: was, to: `${p.card.name}: ${made.said.join('; ')}` }, ...changed([{ what: 'Price', from: rm(i.totalSen), to: rm(after) }])],
        run: async (d) => { await withTurn(d, o, (headers) => d.send({ to: 'houzs', method: 'POST', path: at(o.doc, `/items/${i.line.id}/tbc-swap-sofa`), headers, body: { item: body } })); },
      };
    },
  }),
  change({
    name: 'add_order_item', title: 'Add an item to an order', area: 'My orders', who: SELLERS, may: sells,
    about: 'Adds a product to an order that is placed and has not proceeded, at today\'s price. Where a voucher the order earned pays for it, that is used.',
    args: {
      order: orderArg, ...itemShape, free_under: words(120, 'Give it free under this free item campaign').optional(),
      at_full_price: z.boolean().optional().describe('true: keep a voucher this order earned for another time'),
    },
    plan: async (k, a) => {
      const { order, free_under, at_full_price, ...asked } = a;
      const o = await openOrder(k, order);
      notProceeded(o);
      if (o.so.has_children) throw new Refusal(`${o.doc} already has a delivery order or an invoice, so nothing more can be added.`);
      const own = asked.pwp_code || free_under || at_full_price ? null : await earnedOn(k, o.doc);
      const several = (asked.quantity ?? 1) > 1;
      const made = own && !several ? await configure(k, asked, own) : await configure(k, asked);
      if (own && several) await configure(k, { ...asked, quantity: 1 }, own);
      keepsApart(o, made.card.category);
      if (made.lines.length > 1) throw new Refusal('A sofa with Sofa Accessories on it cannot be added to an order that is placed. Make a new order for it.');
      const free = free_under ? await freeCampaign(k, free_under, asked.pwp_code) : null;
      const body = await asItem(k, made);
      const price = free ? 0 : made.total;
      return {
        title: `Add ${made.card.name} to ${o.doc} for ${customerOf(o.so)}`,
        note: [
          made.open.length ? `Still to confirm: ${made.open.join(', ')}.` : '',
          own?.code ? (several ? `This order earned voucher ${own.code}, which pays for one of them: add one by itself to use it.` : `This order earned that voucher.`) : '',
        ].filter(Boolean).join(' ') || undefined,
        lines: [
          { what: 'Item', from: '', to: `${made.lines[0]!.qty} × ${made.card.name}${made.said.length ? `: ${made.said.join('; ')}` : ''}` }, { what: 'Price', from: '', to: free ? `Free under ${free.name}` : rm(price) },
          { what: 'Order total', from: rm(totalOf(o.so)), to: `${rm(totalOf(o.so) + price)}, before any change to the delivery fee` },
        ],
        run: async (d) => { await d.send({ to: 'houzs', method: 'POST', path: at(o.doc, '/items'), headers: { 'Idempotency-Key': d.id }, body: { ...body, ...(free ? { freeItemCampaignId: free.id } : {}) } }); },
      };
    },
  }),
];

/** The vouchers this order earned and has not used, for the item that one of them pays for. The tablet puts it on by itself. */
async function earnedOn(k: Kit, doc: string): Promise<Voucher | null> {
  const free = ((await k.houzs<{ codes?: Array<{ code: string; status: string }> }>(`/pwp-codes/by-so/${encodeURIComponent(doc)}`)).codes ?? []).filter((c) => c.status === 'AVAILABLE');
  const own: Voucher = {
    code: '', ifItFits: true, covers: async (q) => {
      for (const { code } of free) { const r = await codeVoucher(k, code).covers(q); if (r.valid) { own.code = code; return r; } }
      return { valid: false };
    },
  };
  return free.length ? own : null;
}
function ask(addon: string, g: { label: string; choices: Array<{ label: string }> }): never {
  throw new Refusal(`${addon} asks "${g.label}": ${g.choices.map((c) => c.label).join(', ')}. Say which.`);
}
/** The tablet offers no delivery date in the thirty days after the order was placed. */
function checkDelivery(so: Row, date: string): void {
  const first = new Date(Date.parse(dayOf(so.created_at)) + 30 * 86_400_000).toISOString().slice(0, 10);
  if (date < first) throw new Refusal(`The earliest delivery date for this order is ${first}: thirty days after it was placed.`);
  if (date < today()) throw new Refusal('The delivery date has passed already.');
}
/** The compartments of a sofa on an order, where they stand. */
interface OrderedCell { moduleId: string; x: number; y: number; rot: number; depth?: string }
function cellsOf(i: OrderItem): OrderedCell[] {
  const n = (v: unknown): number => (typeof v === 'number' ? v : 0);
  if (Array.isArray(i.line.variants?.cells)) return i.line.variants.cells as OrderedCell[];
  return [...i.rows].sort((a, b) => n(a.variants?.cellIndex) - n(b.variants?.cellIndex)).map((l) => ({ moduleId: splitSofaCode(l.item_code).sizeCode || l.item_code, x: n(l.variants?.x), y: n(l.variants?.y), rot: n(l.variants?.rot), ...(text(l.variants?.seatHeight ?? l.variants?.depth) ? { depth: text(l.variants?.seatHeight ?? l.variants?.depth) } : {}) }));
}
/** A free item campaign that is on, by its name. */
export async function freeCampaign(k: Kit, asked: string, pwpCode?: string): Promise<FreeItemCampaign> {
  if (pwpCode) throw new Refusal('One item cannot be both a free item and a PWP reward.');
  return pick(await k.houzs<FreeItemCampaign[]>('/free-item-campaigns?active=1'), asked, (c) => [c.name], 'free item campaign that is on');
}
