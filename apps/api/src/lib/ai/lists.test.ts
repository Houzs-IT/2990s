import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(async () => { await start(); houzsLists(); });
afterEach(() => { vi.unstubAllGlobals(); });

/* The simulation only shows these lists. This keeps them as Houzs's own routes do
   (their so-dropdown-options, venues, localities and state-warehouse-mappings). */
interface Option { id: string; category: string; value: string; label: string; sortOrder: number; active: boolean }
interface Place { id: string; postcode: string; city: string; state: string; stateCode: string; country: string; warehouseId: string | null }
let options: Option[];
let venues: Array<{ id: string; name: string; address: string | null; active: boolean }>;
let places: Place[];
let states: Array<{ state: string; warehouseId: string | null; notes: string | null }>;
const HOUSES = [{ id: 'w1', code: 'KL', name: 'Balakong', is_active: true }, { id: 'w2', code: 'PG', name: 'Penang Hub', is_active: true }, { id: 'w3', code: 'OLD', name: 'Old store', is_active: false }];

function houzsLists(): void {
  const o = (category: string, sortOrder: number, value: string, label = value, active = true): Option => ({ id: `${category}-${sortOrder}`, category, value, label, sortOrder, active });
  options = [o('payment_merchant', 1, 'Maybank'), o('payment_merchant', 2, 'CIMB'), o('payment_merchant', 5, 'RHB', 'RHB Bank', false), o('payment_method', 1, 'Cash'), o('payment_method', 2, 'Voucher'), o('customer_type', 1, 'NEW', 'New customer')];
  venues = [{ id: '11', name: 'PJ Showroom', address: 'Jalan Utara', active: true }, { id: '12', name: 'Mid Valley Fair', address: null, active: false }];
  const p = (id: number, postcode: string, city: string, state: string, stateCode: string, warehouseId: string | null = null): Place => ({ id: `p${id}`, postcode, city, state, stateCode, country: 'Malaysia', warehouseId });
  places = [p(1, '47300', 'Petaling Jaya', 'Selangor', 'SGR'), p(2, '46200', 'Petaling Jaya', 'Selangor', 'SGR', 'w2'), p(3, '43300', 'Balakong', 'Selangor', 'SGR'), p(4, '43300', 'Seri Kembangan', 'Selangor', 'SGR'), p(5, '10000', 'George Town', 'Pulau Pinang', 'PNG')];
  states = [{ state: 'Selangor', warehouseId: 'w1', notes: 'Monday to Friday' }];

  instead['GET /so-dropdown-options'] = (_, url) => {
    const shown = options.filter((x) => x.active || url.searchParams.get('includeInactive') === '1');
    return { options: Object.fromEntries([...new Set(options.map((x) => x.category))].map((c) => [c, shown.filter((x) => x.category === c)])) };
  };
  instead['GET /venues'] = (_, url) => ({ venues: venues.filter((v) => v.active || url.searchParams.get('active') === 'false') });
  instead['GET /localities'] = () => ({ localities: places });
  instead['GET /inventory/warehouses'] = () => ({ warehouses: HOUSES });
  instead['GET /state-warehouse-mappings'] = () => ({ mappings: states.map((s) => ({ ...s, warehouse: HOUSES.find((h) => h.id === s.warehouseId) ?? null })) });
  for (const p of places) instead[`PATCH /localities/${p.id}`] = (body) => { Object.assign(p, body, 'warehouseId' in body ? { warehouseId: body.warehouseId || null } : {}); return { locality: p }; };
}

describe('the order form\'s choices', () => {
  it('shows them, with the ones switched off only to whoever keeps them', async () => {
    const boss = await (await app('boss')).look('order_form_lists');
    expect(boss.banks).toEqual(['Maybank', 'CIMB', 'RHB Bank (off)']);
    expect(boss.venues).toEqual([{ name: 'PJ Showroom', address: 'Jalan Utara' }, { name: 'Mid Valley Fair', off: 'Off' }]);
    expect(boss).toMatchObject({ customer_types: ['New customer'], races: expect.arrayContaining(['Chinese']), delivery: { fee: 'RM 250' } });
    const sales = await (await app('sales')).look('order_form_lists');
    expect(sales.banks).toEqual(['Maybank', 'CIMB']);
    expect(sales.venues).toEqual([{ name: 'PJ Showroom', address: 'Jalan Utara' }]);
    expect(sales.salespeople.length).toBeGreaterThan(0);
  });

  it('adds a choice at the end of its list, and never the same one twice', async () => {
    instead['POST /so-dropdown-options'] = () => ({ option: {} });
    const boss = await app('boss');
    const ask = await boss.propose('add_form_choice', { list: 'Banks', name: 'Public Bank' });
    expect(ask.shown).toContain('Public Bank');
    expect(await ask.yes()).toBe('Done. Add Public Bank to Banks.');
    expect(writes()).toMatchObject([{ path: '/so-dropdown-options', body: { category: 'payment_merchant', value: 'Public Bank', label: 'Public Bank', sortOrder: 6 } }]);
    expect(await boss.refused('add_form_choice', { list: 'Banks', name: 'maybank' })).toMatch(/already has Maybank/);
    expect(await boss.refused('add_form_choice', { list: 'Banks', name: 'rhb bank' })).toMatch(/switched off: switch it on/);
    expect(await boss.refused('add_form_choice', { list: 'Payment methods', name: 'Crypto' })).toMatch(/fixed/);
    // It is the maintainer's list, as the screen is.
    expect(await (await app('sales')).refused('add_form_choice', { list: 'Banks', name: 'Public Bank' })).toBeTruthy();
  });

  it('renames, moves, and switches a choice on or off', async () => {
    instead['PATCH /so-dropdown-options/payment_merchant-5'] = () => ({ option: {} });
    instead['PATCH /so-dropdown-options/payment_method-1'] = () => ({ option: {} });
    const boss = await app('boss');
    const on = await boss.propose('edit_form_choice', { list: 'Banks', choice: 'RHB', on: true, position: 0 });
    expect(on.shown).toMatch(/Off → On/);
    await on.yes();
    expect(writes()[0]!.body).toEqual({ sortOrder: 0, active: true });
    await (await boss.propose('edit_form_choice', { list: 'Payment methods', choice: 'Cash', new_name: 'Cash in hand' })).yes();
    expect(writes()[1]!.body).toEqual({ label: 'Cash in hand' });
    expect(await boss.refused('edit_form_choice', { list: 'Payment methods', choice: 'Cash', on: false })).toMatch(/not switched off/);
    expect(await boss.refused('edit_form_choice', { list: 'Payment methods', choice: 'Cash', stored_as: 'Tunai' })).toMatch(/stored as something else/);
    expect((await boss.propose('edit_form_choice', { list: 'Payment methods', choice: 'Voucher', on: false })).shown).toMatch(/On → Off/);
    expect(await boss.refused('edit_form_choice', { list: 'Banks', choice: 'CIMB', new_name: 'CIMB' })).toMatch(/Nothing to change/);
  });

  it('deletes a choice, but no payment method', async () => {
    instead['DELETE /so-dropdown-options/payment_merchant-2'] = () => ({ ok: true });
    const boss = await app('boss');
    const ask = await boss.propose('delete_form_choice', { list: 'Banks', choice: 'cimb' });
    expect(ask.shown).toContain('Orders already placed with it stay as they are.');
    expect(await ask.yes()).toMatch(/^Done/);
    expect(writes()).toMatchObject([{ method: 'DELETE', path: '/so-dropdown-options/payment_merchant-2' }]);
    expect(await boss.refused('delete_form_choice', { list: 'Payment methods', choice: 'Voucher' })).toMatch(/none can be deleted/);
  });

  it('says it when Houzs refuses', async () => {
    instead['DELETE /so-dropdown-options/payment_merchant-2'] = () => Response.json({ error: 'forbidden' }, { status: 403 });
    expect(await (await (await app('boss')).propose('delete_form_choice', { list: 'Banks', choice: 'CIMB' })).yes()).toMatch(/^Nothing was changed\./);
  });
});

describe('venues', () => {
  it('adds one, brings one back, and edits one', async () => {
    instead['POST /venues'] = () => ({ venue: {} });
    instead['PATCH /venues/11'] = () => ({ ok: true });
    const boss = await app('boss');
    await (await boss.propose('add_venue', { name: 'Setia City', address: 'Shah Alam' })).yes();
    expect((await boss.propose('add_venue', { name: 'mid valley fair' })).shown).toContain('Bring back the venue Mid Valley Fair');
    expect(await boss.refused('add_venue', { name: 'PJ showroom' })).toMatch(/already a venue/);
    const ask = await boss.propose('edit_venue', { venue: 'PJ Showroom', new_name: 'PJ Gallery', on: false });
    expect(ask.shown).toMatch(/PJ Showroom → PJ Gallery[\s\S]*On → Off/);
    await ask.yes();
    expect(writes().map((w) => w.body)).toEqual([{ name: 'Setia City', address: 'Shah Alam' }, { name: 'PJ Gallery', address: 'Jalan Utara', active: false }]);
    expect(await boss.refused('edit_venue', { venue: 'PJ Showroom', new_name: 'Mid Valley Fair' })).toMatch(/already a venue/);
  });
});

describe('postcodes and warehouses', () => {
  it('finds postcodes, with the warehouse that delivers there', async () => {
    const boss = await app('boss');
    expect((await boss.look('find_postcodes')).states).toEqual([{ state: 'Pulau Pinang', country: 'Malaysia', postcodes: 1 }, { state: 'Selangor', country: 'Malaysia', postcodes: 4, warehouse: 'Balakong', note: 'Monday to Friday' }]);
    // A city's own warehouse goes before its state's.
    expect((await boss.look('find_postcodes', { city: 'petaling' })).postcodes).toEqual([{ postcode: '47300', city: 'Petaling Jaya', state: 'Selangor', warehouse: 'Balakong' }, { postcode: '46200', city: 'Petaling Jaya', state: 'Selangor', warehouse: 'Penang Hub' }]);
    // Houzs keeps its list of warehouses from sales: a city with one of its own must not read as the state's.
    expect(await (await app('sales')).look('find_postcodes', { city: 'petaling' })).toMatchObject({ postcodes: [{ postcode: '47300', city: 'Petaling Jaya', state: 'Selangor', warehouse: 'Balakong' }, { postcode: '46200', city: 'Petaling Jaya', state: 'Selangor' }] });
    expect(JSON.stringify(await (await app('sales')).look('find_postcodes', { postcode: '46200' }))).not.toContain('Balakong');
    expect((await boss.look('find_postcodes', { postcode: '433' })).total).toBe(2);
  });

  it('adds and deletes a postcode, saying that Houzs shares the list', async () => {
    instead['POST /localities'] = () => ({ locality: {} });
    instead['DELETE /localities/p4'] = () => ({ ok: true });
    const boss = await app('boss');
    const ask = await boss.propose('add_postcode', { postcode: '47301', city: 'petaling jaya', state: 'selangor' });
    expect(ask.shown).toContain('Houzs uses the same list of postcodes');
    await ask.yes();
    // Written as the list writes them, so that it is not a second Petaling Jaya.
    expect(writes()[0]!.body).toEqual({ postcode: '47301', city: 'Petaling Jaya', state: 'Selangor', stateCode: 'SGR', country: 'Malaysia' });
    expect(await boss.refused('add_postcode', { postcode: '47300', city: 'Petaling Jaya', state: 'Selangor' })).toMatch(/in the list already/);
    expect(await boss.refused('add_postcode', { postcode: '018956', city: 'Singapore', state: 'Singapore' })).toMatch(/short code/);
    expect((await boss.propose('add_postcode', { postcode: '018956', city: 'Singapore', state: 'Singapore', state_code: 'sg', country: 'Singapore' })).shown).toContain('018956 Singapore, Singapore (SG), Singapore');
    expect(await boss.refused('delete_postcode', { postcode: '43300' })).toMatch(/Balakong, Selangor; Seri Kembangan, Selangor/);
    await (await boss.propose('delete_postcode', { postcode: '43300', city: 'seri kembangan' })).yes();
    expect(writes()[1]).toMatchObject({ method: 'DELETE', path: '/localities/p4' });
  });

  it('sets the warehouse of a state, or of one city', async () => {
    const saved: unknown[] = [];
    instead['PUT /state-warehouse-mappings/Selangor'] = (b) => { saved.push(b); return { mapping: {} }; };
    instead['DELETE /state-warehouse-mappings/Selangor'] = () => { saved.push('cleared'); return { ok: true }; };
    const boss = await app('boss');
    const ask = await boss.propose('set_delivery_warehouse', { state: 'selangor', warehouse: 'Penang Hub' });
    expect(ask.shown).toContain('Balakong → Penang Hub');
    await ask.yes();
    // A warehouse taken off keeps the note, and a note keeps the warehouse.
    await (await boss.propose('set_delivery_warehouse', { state: 'Selangor', warehouse: 'none' })).yes();
    await (await boss.propose('set_delivery_warehouse', { state: 'Selangor', note: 'Weekdays' })).yes();
    await (await boss.propose('set_delivery_warehouse', { state: 'Selangor', warehouse: 'none', note: '' })).yes();
    expect(saved).toEqual([{ warehouseId: 'w2', notes: 'Monday to Friday' }, { warehouseId: null, notes: 'Monday to Friday' }, { warehouseId: 'w1', notes: 'Weekdays' }, 'cleared']);
    expect(await boss.refused('set_delivery_warehouse', { state: 'Selangor', warehouse: 'Old store' })).toMatch(/warehouse/);

    const city = await boss.propose('set_delivery_warehouse', { state: 'Selangor', city: 'Petaling Jaya', warehouse: 'PG' });
    expect(city.shown).toContain('Houzs uses the same list of postcodes');
    await city.yes();
    expect(places.filter((p) => p.warehouseId === 'w2').map((p) => p.id)).toEqual(['p1', 'p2']);
    await (await boss.propose('set_delivery_warehouse', { state: 'Selangor', city: 'Petaling Jaya', warehouse: 'none' })).yes();
    expect(places.every((p) => p.warehouseId === null)).toBe(true);
  });

  it('moves a state to another country, and says how far it got when it is stopped', async () => {
    const boss = await app('boss');
    expect(await (await boss.propose('move_state', { state: 'Pulau Pinang', to_country: 'Penang' })).yes()).toMatch(/^Done/);
    expect(places[4]!.country).toBe('Penang');
    instead['PATCH /localities/p3'] = () => Response.json({ error: 'update_failed', reason: 'busy' }, { status: 409 });
    expect(await (await boss.propose('move_state', { state: 'Selangor', to_country: 'Singapore' })).yes()).toMatch(/^This much was done: 3 of 4 postcodes are changed\. Then it stopped\./);
  });
});
