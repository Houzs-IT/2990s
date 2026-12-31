// ----------------------------------------------------------------------------
// Selling, for the AI Connector: what the Catalog, the configurator, the cart, Quotes and the
// handover do on the tablet (owner 2026-12-25). An order placed here is the order the tablet
// would send: the same lines, checks and prices (./configure.ts, ./basket.ts), and Houzs prices
// every line once more before it keeps it.
//
// The one thing missing is the customer's signature. Nobody can sign through an app.
// ----------------------------------------------------------------------------

import { GENDER_OPTIONS, RACE_OPTIONS, buildComboLabel, fabricTierAddon, normalizePhone, orderSofaCellsLeftToRight, type DefaultFreeGift, type FabricTier } from '@2990s/shared';
import { accessoryOfKey, cartSubtotal, isFreeItemLine, isPwpReward, type CartLine } from '@2990s/shared/pos/cart';
import { matchCustomerIdentity, type CustomerSearchHit } from '@2990s/shared/pos/customer';
import { deliveryFeeRemovalNote } from '@2990s/shared/pos/delivery-fee-removal';
import { getStepBlockers, type HandoverForm } from '@2990s/shared/pos/handover-helpers';
import { cartLinesToSoItems, resolveItemCodes, soMoneyPayload, soProcessingDatePayload, type PosHandoffPayload } from '@2990s/shared/pos/so-items';
import { SOFA_ACCESSORY_ROLE_LABEL, isPriced } from '@2990s/shared/pos/sofa-accessories';
import { comboName } from '@2990s/shared/pos/sofa-combo-rule';
import { isMixed, sofaCodes } from '@2990s/shared/pos/sofa-mixed-sizes';
import { sofaOffer } from '@2990s/shared/pos/sofa-offer';
import { bedframeTierOfFabric, sofaTierOfFabric } from '@2990s/shared/pos/sofa-price-tiers';
import { sizeAtLevel } from '@2990s/shared/pos/catalogue';
import { makeSofaQuickPickLayout, priceSofaQuickPickLayout, resolveSofaQuickPickLayout, type SofaQuickPickLayout } from '@2990s/shared/pos/sofa-quick-pick-layout';
import { z } from 'zod';
import { SO_FOR_OTHERS, callerHas } from '../houzs-identity';
import { addonArg, basketOf, billOf, earliestDelivery, fill, giveBack, lineArg, newOnes, openPicks, pwpRules, sayAll, sayLine, saySpare, spentOn, titleOf, vouchersHold, withCodes, type AskedLine, type Basket } from './basket';
import { CATEGORY_NAME, SIZE_NAME, baseOf, cards, fabricAddons, fabrics, overrideFor, pickCard, pickFabric, productOf, rowsOf, type Fabric, type Product, type QuickPick } from './catalogue';
import { atSeat, comboLaid, comesWith, depthOf, depthsOf, itemShape, laidOut, pricingOf, seatName, sumOf, waysOf, type Sofa } from './configure';
import {
  EVERYONE, MAINTAIN, Refusal, SELLERS, anyone, but, change, changed, day, dayOf, filled, mustChange, myr, name, opensMaintain, pick, read, rm, rmOr, same, sells, sen, today, words,
  type Doing, type Kit, type Line, type Tool,
} from './kit';
import { labelOf } from './layout';
import { choiceOf, placeOf, sellers, venues } from './lists';
import { emailArg, openOrder, payShape, payment, phoneOf, sendSlip } from './orders';
import { onlyWith } from './targets';

const text = (v: unknown): string => (v == null ? '' : String(v));
const link = (doc: string): string => `https://pos.2990shome.com/print/sales-order/${encodeURIComponent(doc)}`;

/* ── one product ──────────────────────────────────────────────────────────── */

const pricesAreFor = (f: Fabric | null): string => (f ? `${f.fabricLabel}${f.colourLabel ? ` / ${f.colourLabel}` : ', its dearest colour'}` : 'an ordinary fabric');
const LAYOUTS_SHOWN = 80;
/** A sofa: its layouts, compartments and pieces, with what each costs at each seat size. */
async function sofaFacts(k: Kit, p: Sofa, a: { seat_size?: string; fabric?: string; colour?: string }): Promise<Record<string, unknown>> {
  const [all, add] = await Promise.all([fabrics(k), fabricAddons(k)]);
  const fabric = pickFabric(p.series, a);
  const tier = sofaTierOfFabric(fabric, all.library, all.colours);
  const depths = a.seat_size ? [depthOf(p, a.seat_size)] : depthsOf(p);
  const options = new Map(p.model.accessories.map((o) => [o.modelId, o]));
  const more = (modules: string[]): number => (fabric ? sen(fabricTierAddon('SOFA', fabric.sofaTier as FabricTier | null, add.config, overrideFor(add, p.model.modelId, modules))) : 0);
  const priced = (id: string): boolean => { const o = options.get(id); return !!o && isPriced(o); };
  const offers = new Map(depths.map((d) => [d, sofaOffer(p.model.compartments.map((c) => c.normalizedCode), d, pricingOf(p, d, tier), priced)]));
  const at = (say: (d: (typeof depths)[number]) => string | null): Record<string, string> => Object.fromEntries(depths.map((d) => [atSeat(d), say(d)]).filter((x): x is [string, string] => !!x[1]));

  type Built = SofaQuickPickLayout | null;
  const costs = (build: (d: (typeof depths)[number]) => Built): Record<string, string> => at((d) => {
    const layout = build(d);
    if (!layout) return null;
    const r = priceSofaQuickPickLayout(layout, d, pricingOf(p, d, tier), options);
    return r.unsold.length ? 'no price, not sold' : rm(r.totalSen + more(layout.cells.map((c) => c.moduleId)));
  });
  const saved = [
    ...p.quickPicks.map((q) => {
      const name = q.label ?? labelOf(q.modules);
      return { name, kind: q.mine ? 'your Quick Pick' : 'Quick Pick', compartments: labelOf(q.modules), includes: [] as string[], build: (d: (typeof depths)[number]): Built => resolveSofaQuickPickLayout(q.modules, q.layout, d, false, options, q.depth as typeof d) };
    }),
    ...p.combos.filter((c) => !p.quickPicks.some((q) => q.label && q.label === comboName(c))).map((c) => ({
      name: comboName(c), kind: 'combo', compartments: buildComboLabel(c.modules), includes: comesWith(c, options),
      build: (d: (typeof depths)[number]): Built => { const [codes] = waysOf(p, c.modules as string[][], d, undefined, 1); return codes ? comboLaid(c, codes, d, options) : null; },
    })),
  ];
  const layouts = saved.slice(0, LAYOUTS_SHOWN).map((s) => { const price = costs(s.build); return filled({ name: s.name, kind: s.kind, compartments: s.compartments === s.name ? '' : s.compartments, includes: s.includes, price: Object.keys(price).length ? price : 'only laid out by hand on the tablet' }); });
  const compartments = p.model.compartments.map((c) => ({ code: c.normalizedCode, ...at((d) => { const offer = offers.get(d)!; const own = offer.prices.get(c.normalizedCode); return own === undefined ? null : own === null ? 'no price, only sold in a set' : rm(own); }) })).filter((c) => Object.keys(c).length > 1);
  return {
    seat_sizes: depthsOf(p).map(seatName), layouts, ...(saved.length > LAYOUTS_SHOWN ? { more_layouts: saved.length - LAYOUTS_SHOWN } : {}), compartments,
    prices_are_for: pricesAreFor(fabric),
    leg_heights: p.legs.map((l) => `${l.value}${l.surcharge ? ` (+${myr(l.surcharge)})` : ''}`),
    sofa_accessories: p.model.accessories.map((o) => ({ name: o.name, goes: SOFA_ACCESSORY_ROLE_LABEL[o.role], price: rmOr(o.priceSen, 'no price yet'), ...(o.seatSizes?.length ? { only_on_seat_sizes: o.seatSizes.map(seatName) } : {}) })),
    needed_on_every_one: p.model.accessoriesNeeded.map((o) => SOFA_ACCESSORY_ROLE_LABEL[o.role]).filter((x, i, xs) => xs.indexOf(x) === i),
    can_be_without_arms: p.model.armsOptional ? 'Yes' : '', can_mix_seat_sizes: p.model.mixedSizes ? 'Yes, with seat_sizes: each compartment is charged at its own size' : '',
  };
}
async function factsOf(k: Kit, p: Product, a: { seat_size?: string; fabric?: string; colour?: string }): Promise<Record<string, unknown>> {
  if (p.kind === 'sofa') return sofaFacts(k, p, a);
  if (a.seat_size) throw new Refusal(`${p.card.name} has no seat size.`);
  if (p.kind === 'flat' || p.kind === 'accessory') return { price: rmOr(p.priceSen, 'no price yet') };
  const fabric = p.kind === 'bedframe' ? pickFabric(p.series, a) : null;
  const all = fabric ? await fabrics(k) : null;
  const tier = bedframeTierOfFabric(fabric, all?.library, all?.colours);
  const extra = (kind: string) => (p.kind === 'bedframe' ? p.options.filter((o) => o.kind === kind).map((o) => `${o.value}${o.surcharge ? ` (+${myr(o.surcharge)})` : ''}`) : []);
  return {
    sizes: p.sizes.filter((s) => s.active).map((s) => (p.kind === 'bedframe' ? sizeAtLevel(s, tier) : s)).map((s) => filled({ size: SIZE_NAME[s.sizeId], price: s.price ? myr(s.price) : p.kind === 'bedframe' ? 'no price, not sold' : 'no price yet', price_with_a_pwp_voucher: s.pwpPrice ? myr(s.pwpPrice) : '' })),
    prices_are_for: p.kind === 'bedframe' ? pricesAreFor(fabric) : '',
    mattress_gaps: extra('gap'), leg_heights: extra('leg_height'), divan_heights: extra('divan_height'),
  };
}

/* ── a customer ───────────────────────────────────────────────────────────── */

const customersCalled = async (k: Kit, asked: string): Promise<CustomerSearchHit[]> => (await k.houzs<{ customers?: CustomerSearchHit[] }>(`/mfg-sales-orders/customer-search?name=${encodeURIComponent(asked)}`)).customers ?? [];
const person = {
  customer_name: name('The customer\'s full name'), phone: words(40).describe('With the country code if it is not Malaysian'), email: emailArg().optional(), customer_type: words(80, 'Works itself out: new, or existing when they ordered before').optional(),
  address: words(300, 'House number and street').optional(), address_line_2: words(300).optional(), postcode: z.string().trim().max(10).optional().describe('Fills in the city and state by itself'), city: words(100).optional(), state: words(100).optional(),
  building_type: words(80, 'See order_form_lists').optional(),
};

/* ── the cart and quotes ──────────────────────────────────────────────────── */

interface Cart { lines: CartLine[]; sourceQuoteId: string | null }
const cartNow = async (k: Kit): Promise<Cart> => { const c = await k.houzs<Partial<Cart>>('/pos-cart'); return { lines: c.lines ?? [], sourceQuoteId: c.sourceQuoteId ?? null }; };
interface Quote { id: string; customer_name: string; customer_phone: string | null; customer_email: string | null; cart: CartLine[]; total: number; created_at: string }
const quotesNow = async (k: Kit): Promise<Quote[]> => (await k.houzs<{ quotes?: Quote[] }>('/quotes')).quotes ?? [];
const pickQuote = async (k: Kit, asked: string): Promise<Quote> => pick(await quotesNow(k), asked, (q) => [q.id, q.customer_name], 'saved quote');
const quoteBody = (lines: CartLine[]) => { const total = Math.round(cartSubtotal(lines)); return { cart: lines, subtotal: total, total }; };
/** The tablet reads its cart when it is opened, and not again. */
const RELOAD = 'If the POS is open on a tablet, close it there and open it again. Until then it shows the cart as it was, and a change made there replaces this one.';

const FIX_QUOTE = 'Take it out of the quote with edit_quote, and add it again.';

const editShape = {
  add: z.array(lineArg).max(30).optional(), remove: z.array(name('An item, by its name or its number in the list')).max(30).optional(),
  set_quantity: z.array(z.object({ item: name('The item, by its name or its number in the list'), quantity: z.number().int().min(1).max(99) }).strict()).max(30).optional(),
};
interface Edits { add?: AskedLine[]; remove?: string[]; set_quantity?: Array<{ item: string; quantity: number }> }
/** The lines after a change, and the change in words. */
async function edited(k: Kit, now: CartLine[], a: Edits): Promise<{ basket: Basket; lines: Line[]; gone: CartLine[] }> {
  const was = await basketOf(k, now);
  const mine = was.lines.filter((l) => !accessoryOfKey(l.config) && !(l.config as { isFreeGift?: boolean }).isFreeGift);
  const the = (asked: string): CartLine => (/^\d{1,2}$/.test(asked) ? was.lines[Number(asked) - 1] : undefined) ?? pick(mine, asked, (l) => [titleOf(was, l)], 'item there');
  const own = (l: CartLine): CartLine => {
    if (accessoryOfKey(l.config)) throw new Refusal(`${titleOf(was, l)} belongs to a sofa. Take that sofa out, and add it again as it should be.`);
    if ((l.config as { isFreeGift?: boolean }).isFreeGift) throw new Refusal(`${titleOf(was, l)} is a free gift: it follows the item it comes with.`);
    return l;
  };
  const gone = (a.remove ?? []).map((x) => own(the(x)));
  const sizes = new Map((a.set_quantity ?? []).map((x) => {
    const l = own(the(x.item));
    if (isPwpReward(l.config) || isFreeItemLine(l.config)) throw new Refusal(`${titleOf(was, l)} is ${isPwpReward(l.config) ? 'bought with a voucher, one for each' : 'given free'}, so its quantity stays.`);
    return [l.key, x.quantity] as const;
  }));
  // What an item earned a voucher for cannot stay without it.
  const paying = (await spentOn(k, now)).filter((v) => !gone.some((g) => g.key === v.pays));
  const each = new Map((await pwpRules(k)).map((r) => [r.id, Math.max(1, Math.floor(r.qtyPerTrigger || 1))]));
  for (const l of was.lines) {
    const pays = paying.filter((v) => v.by === l.key);
    const left = gone.includes(l) ? 0 : sizes.get(l.key) ?? l.qty;
    const over = pays.find((v) => pays.filter((x) => x.rule === v.rule).length > left * (each.get(v.rule) ?? 1));
    const on = over && was.lines.find((x) => x.key === over.pays);
    if (on) throw new Refusal(`${titleOf(was, on)} is bought with the voucher that ${titleOf(was, l)} earns. Take it out too.`);
  }
  const kept = was.lines.filter((l) => !gone.some((g) => g.key === l.key || g.key === accessoryOfKey(l.config))).map((l) => {
    const by = sizes.get(l.key);
    const sofa = accessoryOfKey(l.config);
    const per = (l.config as { accessoryPerSofa?: number }).accessoryPerSofa ?? 1;
    return by ? { ...l, qty: by } : sofa && sizes.has(sofa) ? { ...l, qty: per * sizes.get(sofa)! } : l;
  });
  const basket = vouchersHold(await fill(k, a.add ?? [], kept), 'Take it out in the same change, and add it again if it is still wanted.');
  const before = new Map(was.lines.map((l) => [l.key, sayLine(was, l)]));
  const after = new Map(basket.lines.map((l) => [l.key, sayLine(basket, l)]));
  const lines = [
    ...was.lines.filter((l) => !after.has(l.key)).map((l) => ({ what: 'Taken out', from: before.get(l.key)!, to: '' })),
    ...basket.lines.filter((l) => before.has(l.key) && before.get(l.key) !== after.get(l.key)).map((l) => ({ what: titleOf(basket, l), from: before.get(l.key)!, to: after.get(l.key)! })),
    ...basket.lines.filter((l) => !before.has(l.key)).map((l) => ({ what: 'Added', from: '', to: after.get(l.key)! })),
  ];
  return { basket, lines: [...mustChange(lines), ...changed([{ what: 'Subtotal', from: rm(sumOf(was.lines)), to: rm(sumOf(basket.lines)) }])], gone };
}
async function shown(k: Kit, lines: CartLine[]): Promise<Record<string, unknown>> {
  const b = await basketOf(k, lines);
  return filled({ items: b.lines.map((l, i) => `${i + 1}. ${sayLine(b, l)}`), subtotal: rm(sumOf(b.lines)), still_to_confirm: await openPicks(k, b), vouchers_it_earns: saySpare(b), voucher_does_not_hold_any_more: b.lapsed.map((l) => titleOf(b, l)) });
}

/** What is being bought: items in words, a saved quote or the cart. */
const source = { items: z.array(lineArg).min(1).max(30).optional(), quote: words(120, 'Or a saved quote, by its customer\'s name or its number').optional(), from_cart: z.boolean().optional().describe('Or what is in the cart of this person\'s tablet') };
async function bought(k: Kit, a: { items?: AskedLine[]; quote?: string; from_cart?: boolean }): Promise<{ basket: Basket; quote: Quote | null; cart: boolean }> {
  if ([a.items, a.quote, a.from_cart].filter(Boolean).length !== 1) throw new Refusal('Say what is bought in one way: items, a saved quote, or from_cart.');
  if (a.items) return { basket: vouchersHold(await fill(k, a.items), 'Give another voucher, or leave it out.'), quote: null, cart: false };
  if (a.quote) { const quote = await pickQuote(k, a.quote); return { basket: vouchersHold(await basketOf(k, quote.cart), FIX_QUOTE), quote, cart: false }; }
  const cart = await cartNow(k);
  if (!cart.lines.length) throw new Refusal('The cart is empty.');
  return { basket: vouchersHold(await basketOf(k, cart.lines), 'Take it out of the cart with change_cart, and add it again.'), quote: cart.sourceQuoteId ? (await quotesNow(k)).find((q) => q.id === cart.sourceQuoteId) ?? null : null, cart: true };
}
const extras = {
  order_add_ons: addonArg, additional_delivery_fee_rm: z.number().int().min(0).max(100_000).optional().describe('On top of the delivery fee, in whole RM: outstation, urgent or oversized'),
  remove_delivery_fee: z.boolean().optional().describe('true: the customer does not pay the delivery fee. It comes off the products, and so off the salesperson\'s sales'),
  home_voucher: words(120, 'A home voucher campaign, by its name').optional(),
  goes_with_order: words(80, 'An earlier order of this customer for another kind of product: the delivery is charged at its lower rate').optional(),
};
/** An earlier order this one may go with, or why it cannot. */
async function goesWith(k: Kit, asked: string, phone?: string): Promise<string> {
  const o = await openOrder(k, asked);
  const r = await k.houzs<{ eligible: boolean; message?: string | null }>(`/mfg-sales-orders/cross-category-eligibility?${new URLSearchParams({ docNo: o.doc, phone: phone ?? text(o.so.phone) })}`);
  if (!r.eligible) throw new Refusal(r.message || `${o.doc} cannot be used for this: it has to be an earlier order of the same customer, for another kind of product.`);
  return o.doc;
}

/* ── Quick Picks ──────────────────────────────────────────────────────────── */

const sofaCalled = async (k: Kit, asked: string): Promise<Sofa> => { const p = await productOf(k, await pickCard(k, asked)); if (p.kind !== 'sofa') throw new Refusal(`${p.card.name} is not a sofa.`); return p; };
const pickOf = (p: Sofa, asked: string, only?: 'mine'): QuickPick => pick(only ? p.quickPicks.filter((q) => q.mine) : p.quickPicks, asked, (q) => [q.label, labelOf(q.modules)], `${only ? 'Quick Pick of yours' : 'Quick Pick'} of ${p.card.name}`);
const pathOf = (q: QuickPick): string => `/${q.mine ? 'personal' : 'sofa'}-quick-picks/${encodeURIComponent(q.id)}`;

/* ── the tools ────────────────────────────────────────────────────────────── */

export const SELLING_TOOLS: Tool[] = [
  read({
    name: 'browse_catalog', title: 'Browse the catalogue', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'Every product on the POS that can be sold, with its category and the price it starts from.',
    hint: 'For one product\'s layouts, sizes, fabrics and add-ons use product_details.',
    args: { search: words(100, 'Part of a name or code').optional(), category: z.enum(['Sofa', 'Mattress', 'Bedframe', 'Accessory', 'Sofa Accessory', 'Service']).optional() },
    run: async (k, a) => {
      const rows = await rowsOf(k);
      const q = a.search?.toLowerCase();
      const found = (await cards(k)).filter((c) => (!q || `${c.name} ${c.code} ${c.row.code}`.toLowerCase().includes(q)) && (!a.category || CATEGORY_NAME[c.category] === a.category));
      const from = (c: (typeof found)[number]): string => {
        if (c.category === 'SOFA') return 'by layout';
        const prices = (c.modelId && c.category !== 'ACCESSORY' ? rows.filter((r) => r.model_id === c.modelId) : [c.row]).map((r) => r.sell_price_sen).filter((x): x is number => !!x);
        return prices.length ? `${prices.length > 1 && Math.min(...prices) !== Math.max(...prices) ? 'from ' : ''}${rm(Math.min(...prices))}` : 'no price yet';
      };
      return { total: found.length, products: found.map((c) => filled({ name: c.name, code: c.code === c.name ? '' : c.code, category: CATEGORY_NAME[c.category], price: from(c) })) };
    },
  }),
  read({
    name: 'product_details', title: 'See what a product comes in', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'One product with everything it can be ordered with and what each costs: sofa layouts, compartments, seat sizes and accessories, mattress and bedframe sizes, fabrics, leg heights and Special Add-ons.',
    hint: 'Name a fabric to see its colours, and the prices in that fabric.',
    args: { product: itemShape.product, fabric: itemShape.fabric, colour: itemShape.colour, seat_size: words(20, 'Sofa: only this seat size').optional() },
    run: async (k, a) => {
      const p = await productOf(k, await pickCard(k, a.product));
      const gifts = p.card.modelId ? (await k.houzs<Array<{ modelId: string; gifts: DefaultFreeGift[] }>>('/model-free-gifts')).find((g) => g.modelId === p.card.modelId)?.gifts ?? [] : [];
      const combo = (id: string): string => { const c = p.kind === 'sofa' && p.combos.find((x) => x.id === id); return c ? comboName(c) : 'a combo that is gone'; };
      const names = await Promise.all(gifts.map(async (g) => { const only = onlyWith(g.condition, combo); return `${g.qty} × ${(await rowsOf(k, { id: g.giftProductId }))[0]?.name ?? 'a gift'}${only ? `, only with ${only}` : ''}`; }));
      const series = 'series' in p ? p.series : [];
      const one = a.fabric ? pick(series, pickFabric(series, a)!.fabricLabel, (s) => [s.label], 'fabric') : null;
      return filled({
        product: p.card.name, code: p.card.code === p.card.name ? '' : p.card.code, category: CATEGORY_NAME[p.card.category], ...await factsOf(k, p, a),
        fabrics: one ? '' : series.map((s) => `${s.label} (${s.colours.length} colours)`), colours: one ? one.colours.map((c) => c.card) : '',
        special_add_ons: p.specials.map((s) => filled({ name: s.label, price: s.sellingPriceSen ? `+${rm(s.sellingPriceSen)}` : 'free', price_with: s.compartmentPrices.map((c) => `${c.compartment}: +${rm(c.sellingPriceSen)}`), questions: s.optionGroups.map((g) => `${g.label}: ${g.choices.map((c) => `${c.label}${c.extraSen ? ` (+${rm(c.extraSen)})` : ''}`).join(', ')}`) })),
        comes_with_free: names,
      });
    },
  }),
  read({
    name: 'price_check', title: 'Work out a price', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'What a set of items comes to, worked out as the tablet does it: each item, free gifts, delivery fee, order add-ons and vouchers. Nothing is saved.',
    args: { ...source, ...extras },
    run: async (k, a) => {
      const { basket } = await bought(k, a);
      const bill = await billOf(k, basket, { ...a, followsOrder: !!(a.goes_with_order && await goesWith(k, a.goes_with_order)) });
      return filled({
        items: sayAll(basket).map((l) => l.to), ...Object.fromEntries(bill.said.map((l) => [l.what.toLowerCase().replace(/[ -]/g, '_'), l.to])), smallest_first_payment: rm(Math.round(bill.total / 2)),
        still_to_confirm: await openPicks(k, basket), earliest_delivery: await earliestDelivery(k, basket, today()), vouchers_it_earns: saySpare(basket),
      });
    },
  }),

  read({
    name: 'see_cart', title: 'See the cart', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'What is in the cart of this person\'s tablet now.', args: {},
    run: async (k) => { const c = await cartNow(k); return c.lines.length ? { ...await shown(k, c.lines), ...(c.sourceQuoteId ? { from_quote: c.sourceQuoteId } : {}) } : { items: [], note: 'The cart is empty.' }; },
  }),
  change({
    name: 'change_cart', title: 'Change the cart', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'Puts items in the cart of this person\'s tablet, takes them out, changes how many, empties it, or loads a saved quote into it.',
    hint: 'To go on with a sale on the tablet. An order can be placed straight from items with create_order.',
    args: { ...editShape, load_quote: words(120, 'Replace the cart with this saved quote').optional(), empty: z.boolean().optional().describe('true takes everything out') },
    plan: async (k, a) => {
      const cart = await cartNow(k);
      if ([a.empty, a.load_quote, a.add || a.remove || a.set_quantity].filter(Boolean).length !== 1) throw new Refusal('Say one thing: empty the cart, load a quote, or change its items.');
      if (a.empty) {
        const was = await basketOf(k, cart.lines);
        return { title: 'Empty the cart', lines: mustChange(was.lines.map((l) => ({ what: 'Taken out', from: sayLine(was, l), to: '' })), 'The cart is empty already.'), run: async (d) => {
          // A cart that came from a saved quote shares its vouchers with it.
          if (!cart.sourceQuoteId) await giveBack(d, was.lines.filter(was.mayEarn));
          await d.send({ to: 'houzs', method: 'PUT', path: '/pos-cart', body: { lines: [], sourceQuoteId: null } });
        } };
      }
      if (a.load_quote) {
        const q = await pickQuote(k, a.load_quote);
        const [was, b] = [await basketOf(k, cart.lines), vouchersHold(await basketOf(k, q.cart), FIX_QUOTE)];
        return {
          title: `Load the quote for ${q.customer_name} into the cart`, note: RELOAD, lines: [...was.lines.map((l) => ({ what: 'Taken out', from: sayLine(was, l), to: '' })), ...b.lines.map((l) => ({ what: 'Added', from: '', to: sayLine(b, l) }))],
          run: async (d) => { await d.send({ to: 'houzs', method: 'PUT', path: '/pos-cart', body: { lines: await withCodes(k, d, b), sourceQuoteId: q.id } }); },
        };
      }
      const { basket, lines, gone } = await edited(k, cart.lines, a);
      return {
        title: 'Change the cart', lines, note: RELOAD,
        run: async (d) => { await giveBack(d, gone); await d.send({ to: 'houzs', method: 'PUT', path: '/pos-cart', body: { lines: await withCodes(k, d, basket), sourceQuoteId: cart.sourceQuoteId } }); },
      };
    },
  }),

  read({
    name: 'find_quotes', title: 'Find saved quotes', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'The saved quotes this person can see, with their items and total. The newest 100.',
    args: { search: words(120, 'Part of a customer\'s name or phone number').optional() },
    run: async (k, a) => {
      const q = a.search?.toLowerCase();
      const found = (await quotesNow(k)).filter((x) => !q || `${x.customer_name} ${x.customer_phone ?? ''} ${x.id}`.toLowerCase().includes(q));
      const rows = found.length <= 5;
      return {
        total: found.length,
        quotes: await Promise.all(found.map(async (x) => filled({ quote: x.id, customer: x.customer_name, phone: x.customer_phone, email: x.customer_email, saved: dayOf(x.created_at), total: myr(x.total), ...(rows ? await shown(k, x.cart) : { items: x.cart.map((l) => `${l.qty} × ${l.config.productName}`) }) }))),
      };
    },
  }),
  change({
    name: 'save_quote', title: 'Save a quote', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'Saves items as a quote for a customer, to open again on any tablet or turn into an order.',
    args: { customer_name: person.customer_name, phone: words(40).optional(), email: person.email, items: source.items, from_cart: source.from_cart },
    plan: async (k, a) => {
      const { basket, cart } = await bought(k, a);
      const phone = a.phone ? phoneOf(a.phone) : null;
      const open = await openPicks(k, basket);
      return {
        title: `Save a quote for ${a.customer_name}`, note: [open.length ? `Still to confirm: ${open.join('; ')}.` : '', cart ? `The cart is emptied, as it is on the tablet. ${RELOAD}` : ''].filter(Boolean).join(' ') || undefined,
        lines: [...changed([{ what: 'Phone', from: '', to: phone ?? '' }, { what: 'Email', from: '', to: a.email ?? '' }]), ...sayAll(basket), { what: 'Total', from: '', to: rm(sumOf(basket.lines)) }],
        run: async (d) => {
          const lines = await withCodes(k, d, basket);
          const { quote } = await d.send<{ quote?: { id: string } }>({ to: 'houzs', method: 'POST', path: '/quotes', body: { customerName: a.customer_name, ...(phone ? { customerPhone: phone } : {}), ...(a.email ? { customerEmail: a.email } : {}), ...quoteBody(lines) } });
          d.did(`The quote for ${a.customer_name} is saved.`);
          if (cart) await d.send({ to: 'houzs', method: 'PUT', path: '/pos-cart', body: { lines: [], sourceQuoteId: null } });
          return quote?.id ? `The quote is ${quote.id}.` : undefined;
        },
      };
    },
  }),
  change({
    name: 'edit_quote', title: 'Change a saved quote', area: 'Selling', who: EVERYONE, may: anyone,
    about: 'Adds items to a saved quote, takes them out, or changes how many.',
    args: { quote: name('The quote, by its customer\'s name or its number', 120), ...editShape },
    plan: async (k, a) => {
      const q = await pickQuote(k, a.quote);
      const { basket, lines, gone } = await edited(k, q.cart, a);
      if (!basket.lines.length) throw new Refusal('That would leave the quote empty. Delete it with delete_quote.');
      return {
        title: `Change the quote for ${q.customer_name}`, lines,
        run: async (d) => { await giveBack(d, gone); await d.send({ to: 'houzs', method: 'PATCH', path: `/quotes/${encodeURIComponent(q.id)}`, body: quoteBody(await withCodes(k, d, basket)) }); },
      };
    },
  }),
  change({
    name: 'delete_quote', title: 'Delete a saved quote', area: 'Selling', who: EVERYONE, may: anyone, removes: true,
    about: 'Takes a quote off the list of saved quotes.',
    args: { quote: name('The quote, by its customer\'s name or its number', 120) },
    plan: async (k, a) => {
      const q = await pickQuote(k, a.quote);
      const b = await basketOf(k, q.cart);
      return {
        title: `Delete the quote for ${q.customer_name}`, lines: [{ what: `Quote ${q.id}`, from: `${b.lines.map((l) => `${l.qty} × ${titleOf(b, l)}`).join(', ')}: ${myr(q.total)}`, to: '' }],
        run: async (d) => { await d.send({ to: 'houzs', method: 'PATCH', path: `/quotes/${encodeURIComponent(q.id)}/cancel` }); await giveBack(d, b.lines.filter(b.mayEarn)); },
      };
    },
  }),

  read({
    name: 'find_customers', title: 'Find a customer', area: 'Selling', who: SELLERS, may: sells,
    about: 'Customers who ordered before, with the details of their last order, to fill in a new one.',
    args: { name: z.string().trim().min(2).max(120).describe('Part of their name'), phone: words(40, 'Their phone, when more than one customer has that name').optional() },
    run: async (k, a) => {
      const end = (s: string | null | undefined): string => (s ?? '').replace(/\D/g, '').slice(-8);
      const found = (await customersCalled(k, a.name)).filter((h) => !a.phone || end(h.phone) === end(a.phone));
      // As on the tablet: a list of names and phones, and the rest of the one that is chosen.
      const one = found.length === 1;
      return {
        customers: found.map((h) => filled({
          name: h.debtorName, phone: h.phone, last_order: h.lastDocNo, last_ordered: dayOf(h.lastOrderAt), ...(one ? {
            email: h.email, address: [h.address1, h.address2, h.postcode, h.city, h.customerState].filter(Boolean).join(', '), building_type: h.buildingType, race: h.race, birthday: h.birthday, gender: h.gender,
            emergency_contact: [h.emergencyContactName, h.emergencyContactRelationship, h.emergencyContactPhone].filter(Boolean).join(', '),
          } : {}),
        })), ...(found.length > 1 ? { note: 'Give the phone as well for the details of one of them.' } : {}),
      };
    },
  }),
  change({
    name: 'create_order', title: 'Place an order', area: 'Selling', who: SELLERS, may: sells,
    about: 'Places a customer\'s order, with everything the tablet\'s handover asks: the customer, address, emergency contact, dates, add-ons, delivery fee, voucher and the first payment.',
    hint: 'Run price_check first and tell the person the total. A returning customer needs only their name and phone: the rest is taken from their last order. At least half is paid, and every payment needs its slip (upload_link). Leave the dates out while anything is still to confirm, or when the customer will say later. Never make up a detail, an amount or a reference.',
    args: {
      ...source, ...person, race: z.enum(RACE_OPTIONS).optional(), birthday: day().optional(), gender: z.enum(GENDER_OPTIONS).optional(),
      address_later: z.boolean().optional().describe('true: the customer gives the address later'), billing_address: words(500, 'Only if it is not the delivery address: the whole address').optional(),
      emergency_contact: z.object({ name: name('Their name'), relationship: name('See order_form_lists', 80), phone: name('Their phone', 40) }).strict().optional(),
      venue: words(200, 'Where it is sold: a showroom or roadshow venue. Works itself out from where this person is').optional(), salesperson: words(120, 'Only when it is another person\'s sale').optional(),
      delivery_date: day('Leave out when the customer will say later').optional(), processing_date: day('When production starts, on or before the delivery date. Needed with a delivery date').optional(),
      ...extras, payments: z.array(z.object(payShape).strict()).min(1).max(10),
    },
    plan: async (k, a) => {
      const { basket, quote, cart } = await bought(k, a);
      const phone = phoneOf(a.phone);
      const known = matchCustomerIdentity(await customersCalled(k, a.customer_name), a.customer_name, phone);
      const kept = known && !a.address_later && !a.address ? known : null;
      const place = await placeOf(k, { postcode: kept?.postcode ?? '', city: kept?.city ?? '', state: kept?.customerState ?? '' }, a);
      const later = a.address_later === true;
      const contact = a.emergency_contact ?? (known?.emergencyContactName ? { name: known.emergencyContactName, relationship: known.emergencyContactRelationship ?? '', phone: known.emergencyContactPhone ?? '' } : null);
      const [all, active] = await Promise.all([venues(k), k.houzs<{ venueId: string | null; venueName: string | null }>('/mfg-sales-orders/active-venue').catch(() => ({ venueId: null, venueName: null }))]);
      const venue = a.venue ? pick(all, a.venue, (v) => [v.name], 'venue') : active.venueName ? { id: active.venueId ?? '', name: active.venueName } : null;
      if (!venue && all.length) throw new Refusal(`Say which venue it is sold at: ${all.map((v) => v.name).slice(0, 40).join(', ')}.`);
      if (a.salesperson && !callerHas(k.caller, SO_FOR_OTHERS)) throw new Refusal('This account can only place its own orders, so leave the salesperson out.');
      const seller = a.salesperson ? pick(await sellers(k), a.salesperson, (s) => [s.name, s.staffCode], 'salesperson') : null;
      const building = a.building_type ? await choiceOf(k, 'building_type', a.building_type, 'building type') : later ? '' : known?.buildingType ?? '';
      const relation = contact && a.emergency_contact ? await choiceOf(k, 'relationship', contact.relationship, 'relationship') : contact?.relationship ?? '';
      const type = a.customer_type ? await choiceOf(k, 'customer_type', a.customer_type, 'customer type') : known ? 'EXISTING' : 'NEW';

      const linked = a.goes_with_order ? await goesWith(k, a.goes_with_order, phone) : null;
      const bill = await billOf(k, basket, { ...a, followsOrder: !!linked });
      const open = await openPicks(k, basket);
      if (a.processing_date && !a.delivery_date) throw new Refusal('A processing date goes with a delivery date. Give both, or neither.');
      if (a.delivery_date) {
        const first = await earliestDelivery(k, basket, today());
        if (a.delivery_date < first) throw new Refusal(`The earliest delivery date for these items is ${first}.`);
      }
      const pays = await Promise.all(a.payments.map((p) => payment(k, p, true)));
      const main = pays[0]!;
      const form: HandoverForm = {
        name: a.customer_name, phone, email: a.email ?? known?.email ?? '', salespersonId: seller?.id ?? '', customerType: type, venueId: venue?.id ?? '', venueName: venue?.name ?? '',
        addressLater: later, fullAddress: later ? '' : a.address ?? kept?.address1 ?? '', addressLine2: later ? '' : a.address_line_2 ?? kept?.address2 ?? '', postcode: later ? '' : place.postcode, city: later ? '' : place.city, state: later ? '' : place.state, buildingType: building,
        billingSame: true, billingAddress: '', billingAddressLine2: '', billingPostcode: '', billingCity: '', billingState: '',
        emergencyName: contact?.name ?? '', emergencyRelation: relation, emergencyPhone: contact?.phone ? normalizePhone(contact.phone) ?? contact.phone : '', race: a.race ?? known?.race ?? '', birthday: a.birthday ?? text(known?.birthday).slice(0, 10), gender: a.gender ?? known?.gender ?? '',
        deliveryDate: a.delivery_date ?? '', deliveryDateLater: !a.delivery_date, processDate: a.processing_date ?? '', addons: {}, paymentMethod: main.method, installmentMonths: (main.fields.installmentMonths as number | null | undefined) ?? null, merchantProvider: (main.fields.merchantProvider as string | undefined) ?? null,
        amountPaid: a.payments[0]!.amount_rm, extraPayments: a.payments.slice(1).map((p, i) => ({ uid: String(i), method: pays[i + 1]!.method, amount: p.amount_rm, approvalCode: p.approval_code ?? '', merchantProvider: (pays[i + 1]!.fields.merchantProvider as string | undefined) ?? null, installmentMonths: p.installment_months ?? null, slipUploadSessionId: pays[i + 1]!.slip })),
        additionalDeliveryFee: a.additional_delivery_fee_rm ?? 0, crossCategorySourceSo: linked ?? '', paymentPreset: 'custom', approvalCode: a.payments[0]!.approval_code ?? '', slipUploadSessionId: main.slip, paymentRecorded: true, signed: true, acknowledgedTerms: true,
      };
      const [subtotal, addons, fee, off] = [bill.subtotal, bill.addonTotal, bill.fee.total, (bill.voucher?.applied ?? 0) + bill.fee.removed].map((x) => x / 100) as [number, number, number, number];
      const missing = (['customer', 'address', 'emergency', 'target', 'addons', 'confirm'] as const).flatMap((step) => getStepBlockers(step, form, subtotal, addons, fee, open.length > 0, off));
      if (missing.length) throw new Refusal(`This order cannot be placed yet:\n${missing.map((m) => `- ${m}`).join('\n')}${open.length && a.delivery_date ? `\nStill to confirm: ${open.join('; ')}.` : ''}`);

      const paid = a.payments.reduce((n, p) => n + sen(p.amount_rm), 0);
      const match = linked ? null : await k.houzs<{ found: boolean; docNo?: string }>(`/mfg-sales-orders/cross-category-match?${new URLSearchParams({ name: a.customer_name, phone })}`).catch(() => null);
      const lines: Line[] = [
        ...sayAll(basket), ...bill.said, ...pays.map((p) => ({ what: 'Payment', from: '', to: p.said })), { what: 'Still to collect', from: '', to: rm(bill.total - paid) },
        ...changed([
          { what: 'Customer', from: '', to: [form.name, form.phone, form.email, `${type.toLowerCase()} customer`, form.race, form.gender, form.birthday].filter(Boolean).join(', ') },
          { what: 'Address', from: '', to: later ? 'To be given later' : [form.fullAddress, form.addressLine2, form.postcode, form.city, form.state, building].filter(Boolean).join(', ') }, { what: 'Billing address', from: '', to: a.billing_address ?? '' },
          { what: 'Emergency contact', from: '', to: [form.emergencyName, relation, form.emergencyPhone].filter(Boolean).join(', ') }, { what: 'Delivery', from: '', to: a.delivery_date ? `${a.delivery_date}, production from ${a.processing_date}` : 'For further notice' },
          { what: 'Sold at', from: '', to: venue?.name ?? '' }, { what: 'Salesperson', from: '', to: seller?.name ?? '' }, { what: 'Goes with order', from: '', to: linked ?? '' },
        ]),
      ];
      return {
        title: `Place an order for ${a.customer_name}`, lines,
        note: [
          'There is no customer signature on it: print it from the link that follows and have it signed.', known && (!a.address || !a.emergency_contact) ? `Details that were not given are from their last order, ${known.lastDocNo}.` : '',
          open.length ? `Still to confirm: ${open.join('; ')}.` : '', match?.found && match.docNo ? `This customer has an earlier order, ${match.docNo}. If this one goes with it, goes_with_order can lower the delivery fee.` : '', quote ? 'The saved quote is taken off the list.' : '', cart ? 'The cart is emptied.' : '',
        ].filter(Boolean).join(' '),
        run: async (d) => placeIt(k, d, { a, basket, bill, form, pays, linked, seller: seller?.id, quote, cart, dated: !!a.delivery_date && !open.length }),
      };
    },
  }),
  change({
    name: 'create_empty_order', title: 'Start an empty order', area: 'Selling', who: MAINTAIN, may: opensMaintain,
    about: 'Makes an order with only the customer on it, for the office to fill in later, like the New order page.',
    args: { ...person, phone: words(40).optional(), note: words(2000).optional() },
    plan: async (k, a) => {
      const place = await placeOf(k, { postcode: '', city: '', state: '' }, a);
      const [type, building] = [a.customer_type ? await choiceOf(k, 'customer_type', a.customer_type, 'customer type') : '', a.building_type ? await choiceOf(k, 'building_type', a.building_type, 'building type') : ''];
      const body = filled({ debtorName: a.customer_name, phone: a.phone ? phoneOf(a.phone) : '', email: a.email, address1: a.address, address2: a.address_line_2, customerState: place.state, city: place.city, postcode: place.postcode, buildingType: building, customerType: type, note: a.note });
      return {
        title: `Start an empty order for ${a.customer_name}`, note: 'It has no items and no payment.',
        lines: changed([
          { what: 'Customer', from: '', to: [a.customer_name, body.phone, a.email, type].filter(Boolean).join(', ') }, { what: 'Address', from: '', to: [a.address, a.address_line_2, place.postcode, place.city, place.state, building].filter(Boolean).join(', ') }, { what: 'Note', from: '', to: a.note ?? '' },
        ]),
        run: async (d) => { const r = await d.send<{ docNo?: string; doc_no?: string }>({ to: 'houzs', method: 'POST', path: '/mfg-sales-orders', headers: { 'Idempotency-Key': d.id }, body: { ...body, items: [] } }); return `The order is ${r.docNo ?? r.doc_no}.`; },
      };
    },
  }),

  change({
    name: 'save_quick_pick', title: 'Save a Quick Pick', area: 'Selling', who: but('for everyone to see', MAINTAIN), may: anyone,
    about: 'Saves a sofa layout, with any accessories on it, as a Quick Pick of that sofa. For those who can open Maintain it is there for everyone; for anyone else it is their own.',
    args: { product: itemShape.product, layout: itemShape.layout, mirrored: itemShape.mirrored, seat_size: itemShape.seat_size, seat_sizes: itemShape.seat_sizes, sofa_accessories: itemShape.sofa_accessories, name: words(120, 'What to call it').optional() },
    plan: async (k, a) => {
      const p = await sofaCalled(k, a.product);
      const { depth, layout, options } = laidOut(p, a);
      const everyone = opensMaintain(k.caller);
      const modules = orderSofaCellsLeftToRight(layout.cells, depth).map((c) => c.moduleId);
      const called = a.name || (everyone ? null : modules.join(' + '));
      const pieces = [...new Set(layout.accessories.map((x) => x.modelId))].map((id) => `${layout.accessories.filter((x) => x.modelId === id).length} × ${options.get(id)?.name ?? id}`);
      if (called && p.quickPicks.some((q) => q.label && same(q.label, called))) throw new Refusal(`${p.card.name} already has a Quick Pick called ${called}.`);
      return {
        title: `Save a Quick Pick of ${p.card.name}${everyone ? ' for everyone' : ''}`, lines: changed([{ what: 'Name', from: '', to: called ?? '' }, { what: 'Layout', from: '', to: `${sofaCodes(layout.cells, depth).join(' + ')}${isMixed(layout.cells, depth) ? '' : `, seat ${seatName(depth)}`}` }, { what: 'On it', from: '', to: pieces.join(', ') }]),
        calls: [{ to: 'houzs', method: 'POST', path: everyone ? '/sofa-quick-picks' : '/personal-quick-picks', body: { baseModel: baseOf(p.card.row), modules: modules.map((m) => [m]), layout: makeSofaQuickPickLayout(layout.cells, layout.accessories), depth: String(depth), label: called } }],
      };
    },
  }),
  change({
    name: 'share_quick_pick', title: 'Share a Quick Pick with everyone', area: 'Selling', who: MAINTAIN, may: opensMaintain,
    about: 'Moves one of this person\'s own Quick Picks to the ones everyone sees.',
    args: { product: itemShape.product, quick_pick: name('The Quick Pick, by its name') },
    plan: async (k, a) => {
      const p = await sofaCalled(k, a.product);
      const q = pickOf(p, a.quick_pick, 'mine');
      return {
        title: `Share the Quick Pick ${q.label ?? labelOf(q.modules)} of ${p.card.name}`, lines: [{ what: 'Who sees it', from: 'Only you', to: 'Everyone' }],
        run: async (d) => {
          await d.send({ to: 'houzs', method: 'POST', path: '/sofa-quick-picks', body: { baseModel: q.baseModel, modules: q.modules, ...(q.layout ? { layout: q.layout } : {}), depth: q.depth, label: q.label } });
          d.did('Everyone sees the Quick Pick.');
          await d.send({ to: 'houzs', method: 'DELETE', path: pathOf(q) });
        },
      };
    },
  }),
  change({
    name: 'delete_quick_pick', title: 'Delete a Quick Pick', area: 'Selling', who: but('one that everyone sees', MAINTAIN), may: anyone, removes: true,
    about: 'Takes a saved layout off the Quick Picks of a sofa.',
    args: { product: itemShape.product, quick_pick: name('The Quick Pick, by its name') },
    plan: async (k, a) => {
      const p = await sofaCalled(k, a.product);
      const q = pickOf(p, a.quick_pick, opensMaintain(k.caller) ? undefined : 'mine');
      return { title: `Delete a Quick Pick of ${p.card.name}`, lines: [{ what: q.mine ? 'Your Quick Pick' : 'Quick Pick everyone sees', from: `${q.label ?? ''} ${labelOf(q.modules)}`.trim(), to: '' }], calls: [{ to: 'houzs', method: 'DELETE', path: pathOf(q) }] };
    },
  }),
];

/* ── placing it ───────────────────────────────────────────────────────────── */

type Placing = {
  a: { payments: Array<{ amount_rm: number }>; billing_address?: string; additional_delivery_fee_rm?: number; delivery_date?: string; processing_date?: string };
  basket: Basket; bill: Awaited<ReturnType<typeof billOf>>; form: HandoverForm; pays: Array<Awaited<ReturnType<typeof payment>>>; linked: string | null; seller?: string; quote: Quote | null; cart: boolean; dated: boolean;
};
/** Send the slips, take the vouchers, save the order, then tidy up, in the order the tablet does it. */
async function placeIt(k: Kit, d: Doing, p: Placing): Promise<string> {
  const { a, basket, bill, form: f, pays } = p;
  const slips: string[] = [];
  for (const x of pays) slips.push(await sendSlip(k, d, x.slip));
  const lines = await withCodes(k, d, basket);
  const undo = (): Promise<void> => giveBack(d, newOnes(basket));
  const held = bill.voucher ? await d.send<{ redemptionId: string }>({ method: 'POST', path: `/campaign-promos/${bill.voucher.id}/claim`, body: { appliedCenti: bill.voucher.applied, redeemedByName: k.caller.name } }).catch(async (e) => { await undo(); throw e; }) : null;

  const money = pays.map((x, i) => {
    const { method, fields } = x;
    return { method, ...soMoneyPayload('amount', sen(a.payments[i]!.amount_rm)), uploadSessionId: slips[i]!, ...(fields.approvalCode ? { approvalCode: text(fields.approvalCode) } : {}), ...(fields.merchantProvider ? { merchantProvider: text(fields.merchantProvider) } : {}), ...(fields.installmentMonths ? { installmentMonths: Number(fields.installmentMonths) } : {}) };
  });
  const { method: paymentMethod, amountSen, amountCenti: _, ...first } = money[0]!;
  const maybe = <T extends object>(on: unknown, o: T): Partial<T> => (on ? o : {});
  const items = cartLinesToSoItems(lines, undefined, await resolveItemCodes(lines, (params) => rowsOf(k, { ...params })), bill.discounts);
  const payload: PosHandoffPayload = {
    debtorName: f.name, ...maybe(f.email, { email: f.email }), customerType: f.customerType, ...maybe(p.seller, { salespersonId: p.seller }), ...maybe(f.venueName, { venue: f.venueName }), ...maybe(f.venueId, { venueId: f.venueId }), phone: f.phone,
    ...maybe(f.fullAddress, { address1: f.fullAddress }), ...maybe(f.addressLine2, { address2: f.addressLine2 }), ...maybe(f.city, { city: f.city }), ...maybe(f.postcode, { postcode: f.postcode }), ...maybe(f.state, { customerState: f.state }), ...maybe(f.buildingType, { buildingType: f.buildingType }), ...maybe(a.billing_address, { billToAddress: a.billing_address }),
    emergencyContactName: f.emergencyName, emergencyContactPhone: f.emergencyPhone, emergencyContactRelationship: f.emergencyRelation, customerRace: f.race, customerBirthday: f.birthday, customerGender: f.gender,
    ...(p.dated ? { targetDate: a.delivery_date, customerDeliveryDate: a.delivery_date, ...soProcessingDatePayload(a.processing_date!) } : {}),
    ...first, paymentMethod, ...soMoneyPayload('deposit', amountSen), ...(money.length > 1 ? { payments: money } : {}),
    applyDeliveryFee: true, additionalDeliveryFee: f.additionalDeliveryFee, ...maybe(bill.fee.removed, { note: deliveryFeeRemovalNote(bill.fee.removed / 100, k.caller.name) }), ...maybe(p.linked, { crossCategorySourceDocNo: p.linked ?? undefined }),
    ...maybe(bill.addons.length, { addons: bill.addons.map(({ id, selection: s }) => ({ id, ...(s.qty !== undefined ? { qty: s.qty } : {}), ...(s.floorsCount !== undefined ? { floorsCount: s.floorsCount } : {}), ...(s.itemsCount !== undefined ? { itemsCount: s.itemsCount } : {}) })) }),
    items,
  };
  let doc: string;
  let unpaid: string[] = [];
  try {
    const r = await d.send<{ docNo?: string; paymentErrors?: string[] }>({ to: 'houzs', method: 'POST', path: '/mfg-sales-orders', headers: { 'Idempotency-Key': d.id }, body: payload });
    if (!r.docNo) throw new Error('Houzs gave no order number.');
    doc = r.docNo;
    unpaid = r.paymentErrors ?? [];
  } catch (e) {
    // Only a clear no is undone: an order that may have landed keeps its vouchers.
    if (e instanceof Refusal) {
      if (held) await d.send({ method: 'POST', path: `/campaign-promos/redemptions/${held.redemptionId}/release`, body: { reason: 'order submission failed' } }).catch(() => undefined);
      await undo();
    }
    throw e;
  }
  d.did(`Order ${doc} is placed.`);
  const said = [`Order ${doc} is placed.`, ...(unpaid.length ? [...unpaid, 'Record it again with record_payment.'] : [])];
  if (held) {
    await d.send({ method: 'POST', path: `/campaign-promos/redemptions/${held.redemptionId}/confirm`, body: { soDocNo: doc, customerName: f.name, customerPhone: f.phone } })
      .catch(() => said.push(`Its home voucher ${bill.voucher!.name} still shows as held: release and check it in Campaign Promos.`));
  }
  if (p.quote) await d.send({ to: 'houzs', method: 'PATCH', path: `/quotes/${encodeURIComponent(p.quote.id)}/cancel` }).catch(() => said.push('The quote is still on the list: delete it with delete_quote.'));
  if (p.cart) await d.send({ to: 'houzs', method: 'PUT', path: '/pos-cart', body: { lines: [], sourceQuoteId: null } }).then(() => said.push('Before the next sale, close the POS on the tablet and open it again: until then it still shows this cart.'), () => said.push('The cart could not be emptied, so empty it on the tablet.'));
  const codes = await k.houzs<{ codes?: Array<{ code: string; status: string; type: string; rewardCategory: string }> }>(`/pwp-codes/by-so/${encodeURIComponent(doc)}`).then((r) => r.codes ?? [], () => []);
  const earned = codes.filter((c) => c.status === 'AVAILABLE');
  if (earned.length) said.push(`The customer has earned: ${earned.map((c) => `${c.code} (${c.type === 'promo' ? 'promo' : 'PWP'}, for a ${c.rewardCategory.toLowerCase()})`).join(', ')}.`);
  said.push(`To print it and have it signed: ${link(doc)}`);
  return said.join(' ');
}
