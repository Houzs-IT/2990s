import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, orders, seen, start, writes } from '../../../test/connector';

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
    const ask = await boss.propose('edit_order', { order: 'DEMO-SO-0000', postcode: '40000', delivery_date: inDays(60) });
    expect(ask.shown).toContain('Shah Alam');
    // Dates go in pairs: without a processing date Houzs refuses this one, and says why.
    expect(await ask.yes()).toMatch(/processing date and the delivery date go together/);
    await (await boss.propose('edit_order', { order: 'DEMO-SO-0000', postcode: '40000', phone: '013-222 3333' })).yes();
    expect(orders()[0]!.salesOrder).toMatchObject({ postcode: '40000', city: 'Shah Alam', phone: '+60132223333', debtor_name: 'Demo Customer', email: 'demo@example.test', address1: '1 Demo Lane' });
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', postcode: '99999' })).toMatch(/not in the list of/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', phone: '12' })).toMatch(/not a phone number/);
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', city: 'Shah Alam' })).toBe('Nothing to change: it already says this.');
    expect(await boss.refused('edit_order', { order: 'DEMO-SO-0000', delivery_date: inDays(5) })).toMatch(/thirty days after it was placed/);
  });

  it('proceeds an order once it has what it needs, and moves it back', async () => {
    const boss = await app('boss');
    expect(await boss.refused('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(3) })).toMatch(/still needs a delivery date/);
    const ask = await boss.propose('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(3), delivery_date: inDays(40) });
    expect(writes()).toEqual([]);
    await ask.yes();
    expect(orders()[0]!.salesOrder).toMatchObject({ processing_date: inDays(3), customer_delivery_date: inDays(40) });
    expect(await boss.refused('proceed_order', { order: 'DEMO-SO-0000', processing_date: inDays(4) })).toMatch(/has proceeded already/);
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
    expect(await boss.refused('record_payment', { order: 'DEMO-SO-0000', amount_rm: 500, method: 'Card', approval_code: 'X', slip_file })).toMatch(/needs its bank: GHL, MBB, PBB, HLB/);
    const ask = await boss.propose('record_payment', { order: 'DEMO-SO-0000', amount_rm: 1495, method: 'Bank transfer', transfer_type: 'TNG', approval_code: 'REF9', slip_file });
    expect(ask.shown).toContain('RM 2,990 of RM 2,990');
    expect(await ask.yes()).toMatch(/fully paid/);
    const sent = writes().find((w) => w.path.endsWith('/payments'))!;
    expect(sent.body).toMatchObject({ amountSen: 149500, amountCenti: 149500, method: 'transfer', onlineType: 'TNG', approvalCode: 'REF9' });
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
