import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, orders, screen, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

const inDays = (n: number): string => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const NEW = {
  customer_name: 'Lim Wei Ling', phone: '012-345 6789', email: 'lim@example.com', race: 'Chinese', birthday: '1990-02-03', gender: 'Female', address: '12 Jalan Bukit', postcode: '47300', building_type: 'Condo',
  emergency_contact: { name: 'Lim Ah Kow', relationship: 'Parent', phone: '012-999 8888' },
};
type Person = Awaited<ReturnType<typeof app>>;
/** An order in the simulation, placed the way a person would. */
async function placed(who: Person, items: object[], amount_rm: number): Promise<string> {
  await (await who.propose('create_order', { ...NEW, items, payments: [{ amount_rm, method: 'Cash', slip_file: await who.file() }] })).yes();
  return orders().at(-1)!.salesOrder.doc_no as string;
}
const SOFA = { product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'EZ' };

describe('finding and reading orders', () => {
  it('finds this month\'s, or searches in every period', async () => {
    const boss = await app('boss');
    expect(await boss.look('find_orders')).toMatchObject({ total: 1, sales: 'RM 2,990', still_to_collect: 'RM 1,495', orders: [{ order: 'DEMO-SO-0000', customer: 'Demo Customer', stage: 'Order placed', items: ['1 × 2990 AKKA-FIRM MATTRESS (183X190X31CM)'] }] });
    expect(seen.find((s) => s.path.startsWith('/mfg-sales-orders/mine'))!.path).toMatch(/salesperson=all.*from=\d{4}-\d{2}-01/);
    expect((await boss.look('find_orders', { search: 'nobody' })).total).toBe(0);
    expect((await boss.look('find_orders', { stage: 'Delivered' })).total).toBe(0);
    expect((await boss.look('find_orders', { showroom_or_event: 'Demo Showroom' }))).toMatchObject({ total: 1, showroom_or_event: 'Demo Showroom' });
  });

  it('reads one, with what it still needs', async () => {
    const boss = await app('boss');
    const o = await boss.look('get_order', { order: 'demo customer' });
    expect(o).toMatchObject({ order: 'DEMO-SO-0000', total: 'RM 2,990', paid: 'RM 1,495', still_to_collect: 'RM 1,495', needs_before_it_can_proceed: ['a delivery date'], payments: [{ method: 'Cash', amount: 'RM 1,495' }] });
    expect((await boss.look('get_order', { order: '2612-999' })).refused).toBe('There is no order 2990-SO-2612-999 that this account can see.');
    expect(await boss.look('sales_figures', {})).toMatchObject({ places: ['Demo Showroom: 1 orders'] });
  });
});

describe('the customer, the dates and the money', () => {
  it('changes what was asked and nothing else', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_order', { order: 'DEMO-SO-0000', postcode: '40000', phone: '013-222 3333' });
    expect(ask.shown).toMatch(/Shah Alam[\s\S]*Houzs looks the customer up again/);
    await ask.yes();
    expect(orders()[0]!.salesOrder).toMatchObject({ postcode: '40000', city: 'Shah Alam', phone: '+60132223333', debtor_name: 'Demo Customer', email: 'demo@example.test', address1: '1 Demo Lane' });
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', postcode: '99999' })).toMatch(/not in the list of/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', phone: '12' })).toMatch(/not a phone number/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', city: 'Shah Alam' })).toBe('Nothing to change: it already says this.');
  });

  it('sets the two dates together, once there is enough paid and nothing left to confirm', async () => {
    const boss = await app('boss');
    const dates = { delivery_date: inDays(60), processing_date: inDays(3) };
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', delivery_date: inDays(60) })).toMatch(/go together, so give both/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', ...dates, delivery_date: inDays(5) })).toMatch(/thirty days after it was placed/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', ...dates, processing_date: inDays(61) })).toMatch(/cannot be after the delivery date/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', ...dates, processing_date: inDays(-1) })).toMatch(/has passed already/);
    instead['GET /mfg-sales-orders/DEMO-SO-0000/payments'] = () => ({ payments: [{ amount_sen: 50_000 }] });
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', ...dates })).toBe('A processing date needs at least 30% of the order paid. RM 500 of RM 2,990 is paid.');
    // A third is enough here, as on the tablet. Its Proceed button asks for half.
    instead['GET /mfg-sales-orders/DEMO-SO-0000/payments'] = () => ({ payments: [{ amount_sen: 100_000 }] });
    expect(await boss.refused('proceed_order', { order: 'DEMO-SO-0000', ...dates })).toMatch(/at least half paid \(RM 1,000 of RM 2,990 is paid\)/);
    const ask = await boss.propose('edit_order', { order: 'DEMO-SO-0000', ...dates });
    expect(ask.shown).toContain('it goes to production, and its items and dates are locked from then on');
    expect(await ask.yes()).toMatch(/^Done/);
    expect(orders()[0]!.salesOrder).toMatchObject({ processing_date: inDays(3), customer_delivery_date: inDays(60) });

    const doc = await placed(boss, [SOFA], 2200);
    expect(await boss.refused('edit_order', { order: doc, ...dates })).toMatch(/still have choices to confirm: SOFA BOOQIT needs fabric and colour/);
  });

  it('locks the items and the dates once it proceeds, for everyone, as the tablet does', async () => {
    const boss = await app('boss');
    await (await boss.propose('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(3), delivery_date: inDays(40) })).yes();
    const from = writes().length;
    for (const [tool, args] of [
      ['edit_order', { delivery_date: inDays(50) }], ['edit_order', { processing_date: inDays(4), delivery_date: inDays(50) }], ['proceed_order', { processing_date: inDays(4) }], ['edit_order_item', { item: 'AKKA', extra_charge_rm: 10, extra_charge_note: 'x' }],
      ['swap_order_item', { item: 'AKKA', new_product: 'ARIA' }], ['swap_order_sofa', { item: 'AKKA', product: 'BOOQIT' }], ['add_order_item', { product: 'Contour pillow' }],
    ] as const) {
      expect(await boss.refused(tool, { order: 'DEMO-SO-0000', ...args }), tool).toBe(`DEMO-SO-0000 has proceeded already, with processing date ${inDays(3)}, so its items and dates are locked. Whoever may can move it back first, with move_order_back.`);
    }
    // The customer and the address stay open, until the day has passed.
    await (await boss.propose('edit_order', { order: 'DEMO-SO-0000', postcode: '40000' })).yes();
    expect(writes()).toHaveLength(from + 1);
    const o = await screen('GET', '/mfg-sales-orders/DEMO-SO-0000');
    const as = (so: object) => { instead['GET /mfg-sales-orders/DEMO-SO-0000'] = () => ({ ...o, salesOrder: { ...o.salesOrder, ...so } }); };
    as({ status: 'IN_PRODUCTION', processing_date: inDays(-1) });
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', postcode: '47300' })).toMatch(/postcode, city and state are locked/);
    expect((await boss.propose('edit_order', { order: 'DEMO-SO-0000', address: '9 Jalan Baru' })).shown).toContain('9 Jalan Baru');
    expect(await boss.refused('add_order_item', { order: 'DEMO-SO-0000', product: 'Contour pillow' })).toMatch(/The office handles a change to it/);
    expect(await boss.refused('move_order_back', { order: 'DEMO-SO-0000' })).toMatch(/has passed/);
    as({ status: 'READY_TO_SHIP' });
    expect(await boss.refused('move_order_back', { order: 'DEMO-SO-0000' })).toBe('DEMO-SO-0000 is ready to ship, so it cannot be moved back.');
    as({ status: 'DELIVERED' });
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', phone: '013-222 3333' })).toMatch(/is delivered, so it is closed to changes here/);
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 5, method: 'Cash' })).toMatch(/closed to changes here/);
  });

  it('proceeds an order once it has what it needs, and moves it back', async () => {
    const boss = await app('boss');
    expect(await boss.refused('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(3) })).toMatch(/still needs a delivery date/);
    const ask = await boss.propose('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(3), delivery_date: inDays(40) });
    expect(writes()).toEqual([]);
    await ask.yes();
    expect(orders()[0]!.salesOrder).toMatchObject({ processing_date: inDays(3), customer_delivery_date: inDays(40) });
    const sales = await app('sales');
    expect((await sales.look('move_order_back', { order: 'DEMO-SO-0000' })).refused).toBeTruthy();
    const back = await boss.propose('move_order_back', { order: 'DEMO-SO-0000' });
    expect(back.shown).toContain(`Processing date: ${inDays(3)} → empty. Delivery date: ${inDays(40)} → empty.`);
    expect(await back.yes()).toMatch(/^Done/);
    expect(orders()[0]!.salesOrder).toMatchObject({ processing_date: null, customer_delivery_date: null });
    expect(await boss.refused('move_order_back', { order: 'DEMO-SO-0000' })).toMatch(/has no processing date/);
  });

  it('records a payment only with its slip', async () => {
    const boss = await app('boss');
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Cash' })).toMatch(/Get a link with upload_link/);
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Cash', slip_file: crypto.randomUUID() })).toMatch(/No file has arrived under that id/);
    const slip_file = await boss.file();
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Cash', slip_file: await boss.file('video/mp4') })).toBe('A slip is a photo or a PDF.');
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Cash', slip_file: await boss.file('application/pdf', 'a.pdf', new Uint8Array(6 * 1024 * 1024)) })).toMatch(/larger than 5 MB/);
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Cash', slip_file, paid_on: inDays(1) })).toMatch(/cannot be in the future/);
    // Whoever records it is the one who collected it, as on the tablet.
    instead['GET /staff/pickable'] = () => ({ staff: [{ id: 'staff-tan', name: 'Tan', userId: 3 }, { id: 'staff-boss', name: 'Owner', userId: 1 }] });
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Card', approval_code: 'X', slip_file })).toMatch(/needs its bank: GHL, MBB, PBB, HLB/);
    const ask = await boss.propose('record_payment', { order: 'DEMO-SO-0000', amount_rm: 1495, method: 'Bank transfer', transfer_type: 'TNG', approval_code: 'REF9', slip_file, reason: 'Paid at the fair' });
    expect(ask.shown).toContain('RM 2,990 of RM 2,990');
    expect(ask.shown).toContain('Reason: empty → Paid at the fair');
    expect(await ask.yes()).toMatch(/fully paid/);
    const sent = writes().find((w) => w.path.endsWith('/payments'))!;
    expect(sent.body).toMatchObject({ amountSen: 149500, amountCenti: 149500, method: 'transfer', onlineType: 'TNG', approvalCode: 'REF9', collectedBy: 'staff-boss', reason: 'Paid at the fair' });
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 1, method: 'Cash', slip_file })).toBe('DEMO-SO-0000 is fully paid already: RM 2,990 of RM 2,990.');
    expect(sent.headers.get('Idempotency-Key')).toBeTruthy();
    // The slip itself went to Houzs first, byte for byte.
    expect(writes().map((w) => w.path.replace(/\/demo-slip-[^/]+/, '/:id')).slice(0, 3)).toEqual(['/slips/init', '/slips/:id/upload', '/slips/:id/confirm']);
  });
});

describe('the items', () => {
  it('fills in a colour, and moves a price only up', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [{ ...SOFA, fabric: 'CG' }], 2200);
    const o = await boss.look('get_order', { order: doc });
    expect(o.items[0]).toMatchObject({ colour: 'KIV, to confirm', total: 'RM 3,980', still_to_confirm: ['fabric and colour'] });
    const ask = await boss.propose('edit_order_item', { order: doc, item: o.items[0].item_id, colour: 'CG-002', leg_height: '6' });
    expect(ask.shown).toContain('CG / CG-002 Sand');
    expect(ask.shown).toContain('The price stays the same.');
    await ask.yes();
    expect((await boss.look('get_order', { order: doc })).items[0]).toMatchObject({ colour: 'CG-002 Sand', leg_height: '6', total: 'RM 3,980' });
    // A dearer fabric adds its add-on; going back would take it off a bill that was agreed.
    const up = await boss.propose('edit_order_item', { order: doc, item: 'BOOQIT', fabric: 'EZ', colour: 'EZ001', special_add_ons: [{ name: 'Separate Backrest' }] });
    expect(up.shown).toMatch(/RM 3,980 → RM 4,355/);
    await up.yes();
    expect((await boss.look('get_order', { order: doc })).items[0].total).toBe('RM 4,355');
    expect(await boss.refused('edit_order_item', { order: doc, item: 'BOOQIT', fabric: 'CG', colour: 'CG-001' })).toMatch(/take RM 125 off the item/);
  });

  // Owner 2026-12-27: a bedframe has a price for each kind of fabric too, and none where nobody set one.
  it('moves a bedframe to the price of its new fabric, or says it is not sold in it', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [{ product: 'ARIA', size: 'King', fabric: 'BF', colour: 'BF-01' }], 3000);
    const to = (fabric: string, colour: string) => ({ order: doc, item: 'ARIA', fabric, colour });
    expect(await boss.refused('edit_order_item', to('NAPPA-HL', 'LHL-01'))).toBe('ARIA BEDFRAME KING has no price in this fabric (Price 3 (HL)). Choose another fabric, or set the price in SKU Master.');
    const ask = await boss.propose('edit_order_item', to('NAPPA-FL', 'LFL-01'));
    expect(ask.shown).toContain('ARIA BEDFRAME KING: price: RM 2,990 → RM 4,590');
    await ask.yes();
    expect(orders().at(-1)!.items[0]).toMatchObject({ unit_price_sen: 459_000, variants: { colourId: 'LFL-01' } });
  });

  it('exchanges an item or a sofa, never for less than was agreed', async () => {
    const boss = await app('boss');
    expect(await boss.refused('swap_order_item', { order: 'DEMO-SO-0000', item: 'AKKA', new_product: 'Contour pillow' })).toMatch(/below the RM 2,990 that was agreed/);
    const ask = await boss.propose('swap_order_item', { order: 'DEMO-SO-0000', item: 'AKKA', new_product: 'ARIA', size: 'King' });
    expect(ask.shown).toContain('ARIA BEDFRAME KING');
    await ask.yes();
    expect(orders()[0]!.items[0]).toMatchObject({ item_code: 'ARIA-(K)' });

    const doc = await placed(boss, [SOFA], 2200);
    expect(await boss.refused('swap_order_sofa', { order: doc, item: 'BOOQIT', product: 'BOOQIT', layout: '1A(LHF) + 1NA + 1A(RHF)', seat_size: '28', fabric: 'EZ' })).toMatch(/below the RM 4,105 that was agreed/);
    await (await boss.propose('swap_order_sofa', { order: doc, item: 'BOOQIT', product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'EZ' })).yes();
    expect((await boss.look('get_order', { order: doc })).items[0]).toMatchObject({ total: 'RM 5,105' });

    // Sold with the delivery fee taken off it, RM 125 on each of its two compartments. Houzs carries over the
    // discount of the one the exchange is made on, so that is the price the person is shown.
    await (await boss.propose('create_order', { ...NEW, items: [SOFA], remove_delivery_fee: true, payments: [{ amount_rm: 2200, method: 'Cash', slip_file: await boss.file() }] })).yes();
    const off = orders().at(-1)!.salesOrder.doc_no as string;
    expect((await boss.propose('swap_order_sofa', { order: off, item: 'BOOQIT', product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'EZ' })).shown).toContain('Price: RM 3,855 → RM 4,980');
  });

  it('adds an item at today\'s price, or free under a campaign', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('add_order_item', { order: 'DEMO-SO-0000', product: 'Contour pillow', quantity: 2 });
    expect(ask.shown).toContain('RM 198');
    await ask.yes();
    expect(orders()[0]!.items).toHaveLength(2);
    instead['POST /mfg-sales-orders/DEMO-SO-0000/items'] = () => ({ ok: true });
    await (await boss.propose('add_order_item', { order: 'DEMO-SO-0000', product: 'Contour pillow', free_under: 'complimentary' })).yes();
    expect(writes().at(-1)!.body).toMatchObject({ itemCode: 'CONTOUR-PILLOW', freeItemCampaignId: 'demo-free-pillow' });
    const mkt = await app('mkt');
    expect((await mkt.look('add_order_item', { order: 'x', product: 'y' })).refused).toBeTruthy();
  });

  it('pays with the voucher the order earned, as the tablet does by itself', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [{ product: 'AKKA-FIRM', size: 'King' }], 1700);
    const [{ code }] = (await screen('GET', `/pwp-codes/by-so/${doc}`)).codes;
    const bed = { order: doc, product: 'ARIA', size: 'King' };
    const ask = await boss.propose('add_order_item', bed);
    expect(ask.shown).toMatch(new RegExp(`At its PWP price, with voucher ${code}[\\s\\S]*RM 1,490[\\s\\S]*This order earned that voucher`));
    expect((await boss.propose('add_order_item', { ...bed, at_full_price: true })).shown).not.toMatch(/voucher/);
    // One voucher pays for one of them, and something it does not cover is sold at its own price.
    const two = (await boss.propose('add_order_item', { ...bed, quantity: 2 })).shown;
    expect(two).toMatch(new RegExp(`earned voucher ${code}, which pays for one of them`));
    expect((await boss.propose('add_order_item', { order: doc, product: 'Contour pillow' })).shown).not.toMatch(/voucher/);
    instead[`POST /mfg-sales-orders/${doc}/items`] = () => ({ ok: true });
    await ask.yes();
    expect(writes().at(-1)!.body).toMatchObject({ itemCode: 'ARIA-(K)', unitPriceSen: 149000, variants: { pwp: true, pwpCode: code } });
  });

  it('counts an add-on that is on the item already at today\'s price, switched off since or not', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [{ ...SOFA, special_add_ons: [{ name: 'Separate Backrest' }] }], 2400);
    const { addons } = await screen('GET', '/special-addons');
    instead['GET /special-addons'] = () => ({ addons: addons.map((x: any) => (/Separate Backrest/.test(x.label) ? { ...x, active: false } : x)) });
    const ask = await boss.propose('edit_order_item', { order: doc, item: 'BOOQIT', special_add_ons: [{ name: 'Separate Backrest' }, { name: 'Sofa Full Fabric' }] });
    const [, from, to] = /price: RM ([\d,.]+) → RM ([\d,.]+)/.exec(ask.shown)!.map((x) => Number(x.replace(/,/g, '')));
    const full = addons.find((x: any) => x.label === 'Sofa Full Fabric');
    expect(to! - from!).toBe(full.sellingPriceSen / 100);
    expect(await boss.refused('edit_order_item', { order: doc, item: 'BOOQIT', special_add_ons: [] })).toMatch(/off the item/);
  });

  it('says what a sofa is made of, and knows the leg it has', async () => {
    const { data: cfg } = await screen('GET', '/maintenance-config/resolved?scope=master');
    instead['GET /maintenance-config/resolved'] = () => ({ data: { ...cfg, sofaLegHeights: [...cfg.sofaLegHeights, { ...cfg.sofaLegHeights[0], value: '4' }] }, effectiveFrom: '2026-01-01', pendingEffectiveFrom: null });
    const { model } = await screen('GET', '/product-models/demo-model-booqit');
    await screen('PATCH', '/product-models/demo-model-booqit', { allowedOptions: { ...model.allowed_options, leg_heights: ['6', '4'] } });
    const boss = await app('boss');
    const doc = await placed(boss, [{ ...SOFA, colour: 'EZ001', leg_height: '6' }], 2200);
    const o = await boss.look('get_order', { order: doc });
    expect(o.items[0]).toMatchObject({ name: 'SOFA BOOQIT', layout: '1A(LHF) + 1A(RHF)', leg_height: '6' });
    expect((await boss.look('find_orders', { search: doc })).orders[0].items).toEqual(['1 × SOFA BOOQIT, 1A(LHF) + 1A(RHF)']);
    const rows = () => orders().at(-1)!.items.filter((l) => l.item_group === 'sofa').map((l) => [l.variants.legHeight, l.variants.sofaLegHeight]);
    expect(rows()).toEqual([['6', undefined], ['6', undefined]]);
    expect(await boss.refused('edit_order_item', { order: doc, item: 'BOOQIT', leg_height: '6' })).toBe('Nothing to change: it already says this.');
    const ask = await boss.propose('edit_order_item', { order: doc, item: 'BOOQIT', leg_height: '4' });
    expect(ask.shown).toContain('leg height: 6 → 4');
    await ask.yes();
    expect(rows()).toEqual([['4', undefined], ['4', undefined]]);
    expect((await boss.propose('swap_order_sofa', { order: doc, item: 'BOOQIT', product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'EZ' })).shown)
      .toContain('Sofa: SOFA BOOQIT: 1A(LHF) + 1A(RHF), seat 28″, EZ / EZ001 Pearl → BOOQIT: 1A(LHF) + 2A(RHF), seat 28″');
    // One made of lengths turns into an L here too.
    const l = { order: doc, item: 'BOOQIT', product: 'LINEA', layout: '7FT + 6FT', seat_size: '28' };
    expect((await boss.propose('swap_order_sofa', { ...l, turned: 'right end' })).shown).toMatch(/LINEA: 7FT \+ 6FT, the 6FT comes forward at the right end/);
    expect((await boss.propose('swap_order_sofa', l)).shown).not.toMatch(/comes forward/);
  });

  it('reads a sofa that was entered in Houzs ERP: a row for each compartment, and nothing that says they are one', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [{ ...SOFA, fabric: 'CG', colour: 'CG-002' }], 2200);
    const o = await screen('GET', `/mfg-sales-orders/${doc}`);
    for (const l of o.items) if (l.item_group === 'sofa') Object.assign(l.variants, { buildKey: undefined, fabricLabel: 'KN390', colourLabel: 'Sand' });
    instead[`GET /mfg-sales-orders/${doc}`] = () => o;
    expect((await boss.look('get_order', { order: doc })).items.map((i: any) => i.name).slice(0, 2)).toEqual(['SOFA BOOQIT 1A(LHF)', 'SOFA BOOQIT 1A(RHF)']);
    const half = { order: doc, item: 'SOFA BOOQIT 1A(LHF)' };
    // Its fabric has another name there, but it is the same one: a colour by itself is still found in it.
    expect(await boss.refused('edit_order_item', { ...half, colour: 'CG-002' })).toBe('Nothing to change: it already says this.');
    expect((await boss.propose('edit_order_item', { ...half, colour: 'CG-001' })).shown).toMatch(/fabric: KN390 \/ Sand → CG \/ CG-001.*SOFA BOOQIT 1A\(RHF\) is an item of its own on this order and stays as it is\. If they are one sofa, change it too\./s);
    expect((await boss.propose('edit_order_item', { ...half, extra_charge_rm: 50, extra_charge_note: 'Express' })).shown).not.toMatch(/item of its own/);
    expect((await boss.propose('swap_order_sofa', { ...half, product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'CG' })).shown)
      .toMatch(/SOFA BOOQIT 1A\(RHF\) is an item of its own on this order and would stay on it\. If they are one sofa, the office makes this exchange in Houzs ERP\./);
  });

  it('keeps a sofa and a mattress on orders of their own, before anyone is asked', async () => {
    const boss = await app('boss');
    const apart = /A sofa goes on an order of its own.*goes_with_order/s;
    const sofa = await placed(boss, [SOFA], 2200);
    expect(await boss.refused('add_order_item', { order: sofa, product: 'AKKA-FIRM', size: 'King' })).toMatch(apart);
    expect((await boss.propose('add_order_item', { order: sofa, product: 'Contour pillow' })).shown).toContain('RM 99');
    expect(await boss.refused('add_order_item', { order: 'DEMO-SO-0000', ...SOFA })).toMatch(apart);
    expect((await boss.propose('add_order_item', { order: 'DEMO-SO-0000', product: 'ARIA', size: 'King' })).shown).toContain('ARIA');
    // An order from before the rule has both already, and may still change.
    const o = await screen('GET', '/mfg-sales-orders/DEMO-SO-0000');
    instead['GET /mfg-sales-orders/DEMO-SO-0000'] = () => ({ ...o, items: [...o.items, { ...o.items[0], id: 'old-sofa', item_code: 'BOOQIT-2S', item_group: 'sofa', description: 'SOFA BOOQIT 2S', variants: {} }] });
    expect((await boss.propose('add_order_item', { order: 'DEMO-SO-0000', product: 'ARIA', size: 'King' })).shown).toContain('ARIA');
  });

  it('works an order\'s items one at a time, and gives the turn back when Houzs refuses', async () => {
    const boss = await app('boss');
    const doc = await placed(boss, [SOFA], 2200);
    const from = writes().length;
    instead[`PATCH /mfg-sales-orders/${doc}`] = (body) => ({ version: 7, leaseToken: body.lineWriteLeaseToken });
    const id = orders().at(-1)!.items[0]!.id as string;
    instead[`POST /mfg-sales-orders/${doc}/items/${id}/tbc-update`] = () => Response.json({ error: 'so_edit_lease_conflict' }, { status: 409 });
    expect(await (await boss.propose('edit_order_item', { order: doc, item: 'BOOQIT', colour: 'EZ003' })).yes()).toMatch(/Someone else is saving this order/);
    const [take, work, back] = writes().slice(from) as [any, any, any];
    expect(take.body).toMatchObject({ reserveLineWrites: true });
    expect(work.headers.get('X-SO-Edit-Lease')).toBe(take.body.lineWriteLeaseToken);
    expect(back.body).toMatchObject({ completeLineWrites: true, version: 7, lineWriteLeaseToken: take.body.lineWriteLeaseToken });
  });
});
