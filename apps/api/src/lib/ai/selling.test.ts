import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, db, instead, orders, screen, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

const CAMPAIGN = { id: '11111111-1111-4111-8111-111111111111', name: 'RM 50 Home Voucher', value_centi: 5000, stock_total: 10, stock_used: 0, min_purchase_qty: 1, max_per_order: 1, terms: 'One an order.', active: true, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
beforeEach(() => start({ campaign_promos: [{ ...CAMPAIGN }] }));
afterEach(() => { vi.unstubAllGlobals(); });

const inDays = (n: number): string => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const SOFA = { product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_size: '28', fabric: 'EZ', colour: 'EZ001', leg_height: '6' };
const NEW = {
  customer_name: 'Lim Wei Ling', phone: '012-345 6789', email: 'lim@example.com', race: 'Chinese', birthday: '1990-02-03', gender: 'Female',
  address: '12 Jalan Bukit', postcode: '47300', building_type: 'Condo', emergency_contact: { name: 'Lim Ah Kow', relationship: 'Parent', phone: '012-999 8888' },
};
const cash = (amount_rm: number, slip_file: string) => ({ amount_rm, method: 'Cash', slip_file });

describe('looking at products and prices', () => {
  it('lists what can be sold, and what each thing costs', async () => {
    const boss = await app('boss');
    const all = await boss.look('browse_catalog', { category: 'Sofa Accessory' });
    expect(all).toMatchObject({ total: 1, products: [{ name: 'Square pillow', price: 'RM 39.50' }] });

    const sofa = await boss.look('product_details', { product: 'booqit' });
    expect(sofa.layouts).toContainEqual({ name: '1A(LHF) + 1NA + 1A(RHF)', kind: 'Quick Pick', price: { 'seat 24″': 'RM 2,990', 'seat 28″': 'RM 2,990' } });
    expect(sofa.sofa_accessories).toContainEqual({ name: 'Sand back', goes: 'Back support', price: 'RM 160.50' });
    // Leather sells at its own price, and the prices shown are that fabric's.
    const leather = await boss.look('product_details', { product: 'BOOQIT', fabric: 'NAPPA-FL', seat_size: '28' });
    expect(leather).toMatchObject({ prices_are_for: 'NAPPA-FL, its dearest colour', colours: ['LFL-01 Pearl', 'LFL-02 Sand'] });
    expect(leather.compartments.find((c: any) => c.code === '1NA')).toEqual({ code: '1NA', 'seat 28″': 'RM 2,490' });

    // Half leather has no price here, so nothing of it is sold in it.
    const half = await boss.look('product_details', { product: 'BOOQIT', fabric: 'NAPPA-HL', seat_size: '28' });
    expect(half.compartments).toBeUndefined();
    expect(half.layouts[0].price).toEqual({ 'seat 28″': 'no price, not sold' });

    const bed = await boss.look('product_details', { product: 'ARIA' });
    expect(bed).toMatchObject({ prices_are_for: 'an ordinary fabric' });
    expect(bed.sizes).toContainEqual({ size: 'Queen', price: 'RM 2,990', price_with_a_pwp_voucher: 'RM 1,490' });
    const inLeather = await boss.look('product_details', { product: 'ARIA', fabric: 'NAPPA-FL' });
    expect(inLeather.sizes).toEqual([{ size: 'King', price: 'RM 4,590', price_with_a_pwp_voucher: 'RM 2,490' }, { size: 'Queen', price: 'no price, not sold' }, { size: 'Super King', price: 'no price, not sold' }]);
    expect((await boss.look('product_details', { product: 'AKKA-FIRM' })).comes_with_free).toContain('2 × Contour pillow');
    expect((await boss.look('product_details', { product: 'Sofa X' })).refused).toMatch(/No product in the Catalog matches/);
  });

  it('sells the 200 × 200 at its own price', async () => {
    const boss = await app('boss');
    const { items } = await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'Super King' }, { product: 'ARIA', size: 'Super King', fabric: 'BF' }] });
    expect(items).toContain('1 × AKKA-FIRM, Super King: RM 4,990');
    expect(items.some((x: string) => x.startsWith('1 × ARIA, Super King') && x.endsWith('RM 3,990'))).toBe(true);
  });

  it('works out a basket as the tablet does: gifts, vouchers earned and used, delivery', async () => {
    const boss = await app('boss');
    const one = await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'King' }] });
    expect(one).toMatchObject({ products: 'RM 2,990', delivery_fee: 'RM 250', total: 'RM 3,240', smallest_first_payment: 'RM 1,620', vouchers_it_earns: ['AKKA-FIRM earns 1 PWP voucher for a bedframe'] });
    expect(one.items).toEqual(['1 × AKKA-FIRM, King: RM 2,990', '1 × King waterproof mattress protector: free gift (Sleep essentials)', '2 × Contour pillow: free gift (Sleep essentials)']);

    // The bedframe is bought with the voucher the mattress earns, whichever is named first.
    const two = await boss.look('price_check', { items: [{ product: 'ARIA', size: 'King', at_voucher_price: true }, { product: 'AKKA-FIRM', size: 'King' }] });
    expect(two).toMatchObject({ products: 'RM 4,480', total: 'RM 4,730' });
    expect(two.vouchers_it_earns).toBeUndefined();
    expect((await boss.look('price_check', { items: [{ product: 'ARIA', size: 'King', at_voucher_price: true }] })).refused).toMatch(/No other item here earns a voucher/);
    // One mattress pays for one bedframe, not two.
    expect((await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'King' }, { product: 'ARIA', size: 'King', at_voucher_price: true }, { product: 'ARIA', size: 'Queen', at_voucher_price: true }] })).refused).toMatch(/earns a voucher/);
    // A voucher the customer brings.
    expect(await boss.look('price_check', { items: [{ product: 'ARIA', size: 'King', pwp_code: 'pwp-demo-bed' }] })).toMatchObject({ products: 'RM 1,490' });
    expect((await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'King', pwp_code: 'PWP-DEMO-BED' }] })).refused).toBe('That voucher cannot be used for this item.');
  });

  // Owner 2026-12-27: a price nobody has set is not another level's price.
  it('sells a sofa and a bedframe at the price of their own fabric, or not at all', async () => {
    const boss = await app('boss');
    const check = (item: object) => boss.look('price_check', { items: [item] });
    const bed = (fabric: string, more: object = {}) => ({ product: 'ARIA', size: 'King', fabric, ...more });
    expect(await check(bed('NAPPA-FL'))).toMatchObject({ products: 'RM 4,590' });
    expect(await check(bed('NAPPA-FL', { pwp_code: 'PWP-DEMO-BED' }))).toMatchObject({ products: 'RM 2,490' });
    expect((await check(bed('NAPPA-HL'))).refused).toBe('ARIA King has no price in this fabric (Price 3 HL), so it is not sold in it. Choose another fabric, or set the price in SKU Master.');
    expect((await check(bed('NAPPA-FL', { size: 'Queen' }))).refused).toMatch(/^ARIA Queen has no price in this fabric \(Price 5 FL\)/);
    expect((await check({ ...SOFA, fabric: 'NAPPA-HL', colour: undefined })).refused).toBe('1A(LHF) and 1A(RHF) have no price at 28″ in this fabric (Price 3 HL).');
    expect(await check({ ...SOFA, fabric: 'NAPPA-FL', colour: undefined })).toMatchObject({ products: 'RM 5,980' });
    // A set of a sofa sells in the set only.
    const norda = { product: 'NORDA', seat_size: '26', fabric: 'CG' };
    expect(await check({ ...norda, layout: '1A(LHF) + 2A(RHF)' })).toMatchObject({ products: 'RM 3,490' });
    expect((await check({ ...norda, layout: '1A(LHF) + 1A(RHF)' })).refused).toBe('1A(LHF) and 1A(RHF) are only sold in a set. Add 2A for 1A + 2A.');
  });

  it('takes one voucher for one item', async () => {
    const boss = await app('boss');
    const bed = { product: 'ARIA', size: 'King', pwp_code: 'PWP-DEMO-BED' };
    expect((await boss.look('price_check', { items: [bed, { ...bed, pwp_code: 'pwp-demo-bed', size: 'Queen' }] })).refused).toMatch(/Voucher PWP-DEMO-BED is on another item here already/);
    expect((await boss.look('price_check', { items: [{ ...bed, quantity: 2 }] })).refused).toMatch(/A voucher pays for one item/);
    // Two bought with the vouchers of two are two items, each with its own.
    const two = await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'King', quantity: 2 }, { product: 'ARIA', size: 'King', at_voucher_price: true, quantity: 2 }] });
    expect(two.items.filter((x: string) => x.includes('ARIA'))).toEqual(['1 × ARIA, King · Fabric to confirm (PWP price): RM 1,490', '1 × ARIA, King · Fabric to confirm (PWP price): RM 1,490']);
    expect((await boss.look('price_check', { items: [{ product: 'AKKA-FIRM', size: 'King' }, { product: 'ARIA', size: 'King', at_voucher_price: true, quantity: 2 }] })).refused).toMatch(/earns a voucher/);
  });

  it('says all that an item carries, also what the tablet\'s own line leaves out', async () => {
    const boss = await app('boss');
    const said = async (item: object): Promise<string> => (await boss.look('price_check', { items: [item] })).items[0];
    expect(await said({ product: 'AKKA-FIRM', size: 'King', extra_charge_rm: 700, extra_charge_note: 'Express handling', remark: 'Third floor' })).toBe('1 × AKKA-FIRM, King, Express handling +RM 700. Remark: Third floor: RM 3,690');
    expect(await said({ product: 'ARIA', size: 'King', pwp_code: 'PWP-DEMO-BED' })).toContain('(PWP price, with voucher PWP-DEMO-BED)');
    // Which way a sofa of two lengths turns is not in the list of its compartments.
    const linea = { product: 'LINEA', layout: '7FT + 6FT', seat_size: '24' };
    const [straight, turned] = [await said(linea), await said({ ...linea, turned: 'right end' })];
    expect(straight).not.toMatch(/comes forward/);
    expect(turned).toContain('the 6FT comes forward at the right end');
    expect(await said({ ...linea, turned: 'left end' })).toContain('the 7FT comes forward at the left end');
    await (await boss.propose('change_cart', { add: [{ product: 'AKKA-FIRM', size: 'King' }] })).yes();
    const { lines } = await screen('GET', '/pos-cart');
    Object.assign(lines[0].config, { specialIds: ['TOP'], specialLabels: ['Firmer top'], specialChoices: { TOP: ['Both sides'] } });
    await screen('PUT', '/pos-cart', { lines, sourceQuoteId: null });
    expect((await boss.look('see_cart')).items[0]).toBe('1. 1 × AKKA-FIRM, King, Firmer top (Both sides): RM 2,990');
  });

  it('prices a sofa with its pieces, fabric, legs and add-ons', async () => {
    const boss = await app('boss');
    const r = await boss.look('price_check', { items: [{ ...SOFA, sofa_accessories: [{ name: 'Back cushion', quantity: 2 }], special_add_ons: [{ name: 'Sofa Full Fabric' }], extra_charge_rm: 80, extra_charge_note: 'Longer legs', remark: 'Call first' }] });
    // 2 × 1,990, the fabric's 125, the add-on's 250 and the charge of 80, and two cushions at 135.
    expect(r).toMatchObject({ products: 'RM 4,705', delivery_fee: 'RM 250' });
    expect(r.items[0]).toMatch(/^1 × BOOQIT · 1A\(LHF\) \+ 1A\(RHF\), .*EZ001.*LONGER LEGS.*Remark: Call first: RM 4,435$/i);
    expect(r.items[1]).toBe('2 × Back cushion, Sofa accessory · EZ / EZ001 Pearl: RM 270');
    expect(r.still_to_confirm).toBeUndefined();
    const refused = async (more: object) => (await boss.look('price_check', { items: [{ ...SOFA, ...more }] })).refused;
    expect(await refused({ layout: '1A(LHF) + 1NA' })).toMatch(/This sofa is not complete/);
    expect(await refused({ layout: '3S' })).toMatch(/BOOQIT is not made with|No Quick Pick or combo/);
    expect(await refused({ seat_size: '32' })).toBe('BOOQIT does not come in seat size 32. It comes in 24″, 28″.');
    expect(await refused({ size: 'King' })).toBe('A sofa does not take size.');
    expect(await refused({ extra_charge_rm: 80 })).toMatch(/Say what the extra charge is for/);
    expect((await boss.look('price_check', { items: [SOFA, { product: 'AKKA-FIRM', size: 'King' }] })).refused).toMatch(/A sofa goes on an order of its own/);
  });

  it('writes a known sofa in its standard compartments, with its pieces still on it', async () => {
    const boss = await app('boss');
    const r = await boss.look('price_check', { items: [{ ...SOFA, layout: '2a-lhf + 1A (rhf)', sofa_accessories: [{ name: 'Back cushion', quantity: 2 }] }] });
    expect(r.items).toEqual([expect.stringMatching(/1A\(LHF\) \+ 2A\(RHF\)/), '2 × Back cushion, Sofa accessory · EZ / EZ001 Pearl: RM 270']);
  });

  it('sells a combo by its name, once it is clear how it stands', async () => {
    const boss = await app('boss');
    const norda = (more: object) => boss.look('price_check', { items: [{ product: 'NORDA', layout: 'NORDA 1A + 2A', seat_size: '26', ...more }] });
    expect((await norda({})).refused).toMatch(/is made either way round: 1A\(LHF\) \+ 2A\(RHF\), or 2A\(LHF\) \+ 1A\(RHF\)\. Ask which/);
    expect((await norda({ mirrored: false })).items).toEqual([expect.stringMatching(/1A\(LHF\) \+ 2A\(RHF\).*RM 3,490$/)]);
    expect((await norda({ mirrored: true })).items).toEqual([expect.stringMatching(/2A\(LHF\) \+ 1A\(RHF\).*RM 3,490$/)]);
    // One that has cushions in its price is shown, and sold, with them on.
    await (await boss.propose('create_combo', { product: 'BOOQIT', layout: '2A(LHF) + CNR + 1A(RHF)', either_way_round: true, name: 'The family corner', includes: [{ name: 'Back cushion', quantity: 3 }], prices: [{ price_rm: 4490 }] })).yes();
    const { layouts } = await boss.look('product_details', { product: 'BOOQIT', seat_size: '28' });
    expect(layouts.find((l: any) => l.name === 'The family corner')).toMatchObject({ kind: 'combo', includes: ['3 × Back cushion'], price: { 'seat 28″': 'RM 4,490' } });
    const corner = (more: object) => boss.look('price_check', { items: [{ product: 'BOOQIT', seat_size: '28', layout: 'the family corner', mirrored: true, ...more }] });
    expect(await corner({})).toMatchObject({ products: 'RM 4,490', items: [expect.stringMatching(/RM 4,490$/), expect.stringMatching(/^3 × Back cushion.*in the combo price$/)] });
    // A quantity is what is on the sofa in all: one more than the combo has is paid for.
    expect(await corner({ sofa_accessories: [{ name: 'Back cushion', quantity: 4 }] })).toMatchObject({ products: 'RM 4,625' });
  });

  it('counts a voucher a combo earns, also once the combo is saved again', async () => {
    const boss = await app('boss');
    const layout = '1A(LHF) + 1NA + 1A(RHF)';
    const { rules: [rule] } = await screen('GET', '/pwp-rules');
    const combo = (await screen('GET', '/pos-pools/sofa-combos?baseModel=BOOQIT')).rules.find((c: any) => c.modules.length === 3 && c.modules[1].includes('1NA'));
    instead['GET /pwp-rules'] = () => ({ rules: [{ ...rule, triggerCategory: 'SOFA', triggerEligibleModelIds: [], triggerComboIds: [combo.id] }] });
    const earned = async (l: string) => (await boss.look('price_check', { items: [{ ...SOFA, layout: l }] })).vouchers_it_earns;
    const one = [`BOOQIT · ${layout} earns 1 PWP voucher for a bedframe`];
    expect(await earned(layout)).toEqual(one);
    expect(await earned('1A(LHF) + 1A(RHF)')).toBeUndefined();
    await (await boss.propose('edit_combo', { product: 'BOOQIT', combo: layout, prices: [{ price_rm: 3190 }] })).yes();
    expect((await screen('GET', '/pos-pools/sofa-combos?baseModel=BOOQIT')).rules.map((c: any) => c.id)).not.toContain(combo.id);
    expect(await earned(layout)).toEqual(one);
  });

  it('takes a home voucher and the delivery fee off the products', async () => {
    const boss = await app('boss');
    const items = [{ product: 'AKKA-FIRM', size: 'King' }];
    expect(await boss.look('price_check', { items, home_voucher: 'home', remove_delivery_fee: true, order_add_ons: [{ name: 'Dispose old mattress', quantity: 2 }, { name: 'Staircase', floors: 4, items: 2 }] }))
      .toMatchObject({ order_add_ons: '2 × Dispose old mattress, Staircase carry, 2 items to floor 4: RM 600', delivery_fee: 'RM 250, RM 250 of it removed and taken off the products', home_voucher: 'RM 50 Home Voucher: less RM 50', total: 'RM 3,540' });
    expect(await boss.look('price_check', { items, goes_with_order: 'DEMO-SO-0000' })).toMatchObject({ delivery_fee: 'RM 125, at the rate for a second order' });
    // Free under a campaign: two of the three, and the third is paid for.
    expect((await boss.look('price_check', { items: [{ product: 'Contour pillow', quantity: 3, free_under: 'complimentary' }] })).items)
      .toEqual(['1 × Contour pillow: RM 99', '2 × Contour pillow: free under Demo complimentary sleep accessory']);
    expect((await boss.look('price_check', { items: [{ product: 'ARIA', size: 'King', free_under: 'complimentary' }] })).refused).toMatch(/does not cover/);
  });
});

describe('the cart and quotes', () => {
  it('fills the cart of the tablet, changes it and empties it', async () => {
    const boss = await app('boss');
    expect(await boss.look('see_cart')).toMatchObject({ items: [] });
    const put = await boss.propose('change_cart', { add: [{ product: 'AKKA-FIRM', size: 'King' }, { product: 'ARIA', size: 'King', at_voucher_price: true }] });
    expect(put.shown).toContain('1 × ARIA, King');
    expect(writes()).toEqual([]);
    expect(await put.yes()).toMatch(/^Done/);
    const cart = (await screen('GET', '/pos-cart')).lines;
    expect(cart.map((l: any) => [l.config.productName, l.qty, l.config.total])).toEqual([['2990 AKKA-FIRM MATTRESS (183X190X31CM)', 1, 2990], ['ARIA BEDFRAME KING', 1, 1490], ['King waterproof mattress protector', 1, 0], ['Contour pillow', 2, 0]]);
    // The bedframe carries the very code Houzs gave for the mattress.
    const codes = (await screen('GET', '/pwp-codes/mine')).codes;
    expect(codes).toMatchObject([{ cartLineKey: cart[0].key, code: cart[1].config.pwpCode }]);

    expect(await boss.refused('change_cart', { remove: ['AKKA-FIRM'] })).toBe('ARIA is bought with the voucher that AKKA-FIRM earns. Take it out too.');
    // Its one voucher is spent: a second bedframe has to be bought at its own price.
    expect(await boss.refused('change_cart', { add: [{ product: 'ARIA', size: 'Queen', at_voucher_price: true }] })).toMatch(/No other item here earns a voucher/);
    expect((await boss.look('see_cart')).vouchers_it_earns).toBeUndefined();
    expect(await boss.refused('change_cart', { set_quantity: [{ item: 'ARIA', quantity: 2 }] })).toMatch(/one for each/);
    expect(await boss.refused('change_cart', { remove: ['3'] })).toMatch(/free gift: it follows/);
    await (await boss.propose('change_cart', { remove: ['2'], set_quantity: [{ item: 'AKKA-FIRM', quantity: 2 }] })).yes();
    expect((await boss.look('see_cart'))).toMatchObject({ items: ['1. 2 × AKKA-FIRM, King: RM 5,980', '2. 2 × King waterproof mattress protector: free gift (Sleep essentials)', '3. 4 × Contour pillow: free gift (Sleep essentials)'], subtotal: 'RM 5,980' });
    await (await boss.propose('change_cart', { empty: true })).yes();
    expect((await screen('GET', '/pos-cart')).lines).toEqual([]);
    expect((await screen('GET', '/pwp-codes/mine')).codes).toEqual([]);
  });

  it('puts a voucher that still holds in the place of one that is gone, as the tablet does', async () => {
    const boss = await app('boss');
    const both = [{ product: 'AKKA-FIRM', size: 'King' }, { product: 'ARIA', size: 'King', at_voucher_price: true }];
    const pay = async () => ({ ...NEW, payments: [cash(3000, await boss.file())] });
    const code = async (): Promise<unknown> => (await screen('GET', '/pos-cart')).lines.find((l: any) => l.config.pwp)?.config.pwpCode;
    const live = async (): Promise<string[]> => (await screen('GET', '/pwp-codes/mine')).codes.map((c: any) => c.code);

    // An order from the cart that Houzs refuses leaves the cart, and its voucher, as they were.
    await (await boss.propose('change_cart', { add: both })).yes();
    const before = await code();
    instead['POST /mfg-sales-orders'] = () => Response.json({ error: 'pricing_drift', itemCode: 'X', client: 1, server: 2 }, { status: 400 });
    expect(await (await boss.propose('create_order', { ...await pay(), from_cart: true })).yes()).toMatch(/^Nothing was changed/);
    expect(await live()).toEqual([before]);
    delete instead['POST /mfg-sales-orders'];

    // A quote and the cart it was loaded into share their vouchers: emptying the cart leaves the quote whole.
    await (await boss.propose('save_quote', { customer_name: 'Lim', from_cart: true })).yes();
    await (await boss.propose('change_cart', { load_quote: 'Lim' })).yes();
    await (await boss.propose('change_cart', { empty: true })).yes();
    expect(await live()).toEqual([before]);
    // Even when it was given back by somebody else meanwhile.
    const [mattress] = (await screen('GET', '/quotes')).quotes[0].cart;
    await screen('DELETE', `/pwp-codes/reserve?cartLineKey=${mattress.key}`);
    expect(await live()).toEqual([]);
    expect(await (await boss.propose('create_order', { ...await pay(), quote: 'Lim' })).yes()).toMatch(/Order .* is placed/);
    const [paid] = orders().at(-1)!.items.filter((i) => i.item_group === 'bedframe');
    expect(paid.variants.pwpCode).not.toBe(before);
  });

  it('keeps the voucher of the item that stays when there are fewer that earn one', async () => {
    const boss = await app('boss');
    await (await boss.propose('change_cart', { add: [{ product: 'AKKA-FIRM', size: 'King', quantity: 2 }, { product: 'ARIA', size: 'King', at_voucher_price: true, quantity: 2 }] })).yes();
    await (await boss.propose('change_cart', { remove: ['2'], set_quantity: [{ item: 'AKKA-FIRM', quantity: 1 }] })).yes();
    const { lines } = await screen('GET', '/pos-cart');
    expect((await screen('GET', '/pwp-codes/mine')).codes.map((c: any) => c.code)).toEqual([lines.find((l: any) => l.config.pwp).config.pwpCode]);
  });

  it('counts how many vouchers one item earns', async () => {
    const boss = await app('boss');
    const { rules } = await screen('GET', '/pwp-rules');
    instead['GET /pwp-rules'] = () => ({ rules: rules.map((r: any) => ({ ...r, qtyPerTrigger: 2 })) });
    // Houzs gives two for one mattress under this rule. The simulation gives one for each asked for.
    instead['POST /pwp-codes/reserve'] = (body) => (body.productId.includes('akka') ? screen('POST', '/pwp-codes/reserve', { ...body, qty: body.qty * 2 }) : { codes: [] });
    await (await boss.propose('change_cart', { add: [{ product: 'AKKA-FIRM', size: 'King' }, { product: 'ARIA', size: 'King', at_voucher_price: true, quantity: 2 }] })).yes();
    expect((await boss.propose('change_cart', { add: [{ product: 'Contour pillow' }] })).shown).toContain('Contour pillow');
    expect(await boss.refused('change_cart', { remove: ['AKKA-FIRM'] })).toMatch(/is bought with the voucher that AKKA-FIRM earns/);
  });

  it('sells nothing at a voucher\'s price once the voucher is gone and there is no other', async () => {
    const boss = await app('boss');
    await (await boss.propose('change_cart', { add: [{ product: 'ARIA', size: 'King', pwp_code: 'PWP-DEMO-BED' }] })).yes();
    instead['GET /pwp-codes/PWP-DEMO-BED'] = () => ({ valid: false, reason: 'already_used' });
    expect(await boss.look('see_cart')).toMatchObject({ voucher_does_not_hold_any_more: ['ARIA'] });
    expect((await boss.look('price_check', { from_cart: true })).refused).toMatch(/^ARIA is at a voucher's price, and the voucher does not hold any more.*Take it out of the cart with change_cart/);
    expect(await boss.refused('change_cart', { add: [{ product: 'Contour pillow' }] })).toMatch(/Take it out in the same change/);
    await (await boss.propose('change_cart', { remove: ['ARIA'], add: [{ product: 'ARIA', size: 'King' }] })).yes();
    expect(await boss.look('see_cart')).toMatchObject({ subtotal: 'RM 2,990' });
  });

  it('saves a quote, changes it, loads it and deletes it', async () => {
    const boss = await app('boss');
    const save = await boss.propose('save_quote', { customer_name: 'Mr Tan', phone: '0123456789', items: [{ ...SOFA, colour: undefined }] });
    expect(save.shown).toMatch(/Still to confirm: BOOQIT.*fabric and colour/);
    expect(await save.yes()).toMatch(/^Done/);
    expect(await boss.look('find_quotes', { search: 'tan' })).toMatchObject({ total: 1, quotes: [{ customer: 'Mr Tan', phone: '+60123456789', total: 'RM 4,105' }] });
    await (await boss.propose('edit_quote', { quote: 'Mr Tan', add: [{ product: 'Contour pillow', quantity: 2 }] })).yes();
    expect((await boss.look('find_quotes')).quotes[0]).toMatchObject({ total: 'RM 4,303', subtotal: 'RM 4,303' });
    await (await boss.propose('change_cart', { load_quote: 'Mr Tan' })).yes();
    expect((await screen('GET', '/pos-cart')).sourceQuoteId).toBe((await screen('GET', '/quotes')).quotes[0].id);
    await (await boss.propose('delete_quote', { quote: 'Mr Tan' })).yes();
    expect((await screen('GET', '/quotes')).quotes).toEqual([]);
    expect((await boss.look('find_quotes', {})).total).toBe(0);
  });
});

describe('placing an order', () => {
  it('asks for what the handover asks for, before it offers anything', async () => {
    const boss = await app('boss');
    const slip = await boss.file();
    const items = [{ product: 'AKKA-FIRM', size: 'King' }];
    const why = await boss.refused('create_order', { items, customer_name: 'Lim', phone: '0123456789', payments: [cash(500, slip)] });
    expect(why).toContain('Email required');
    expect(why).toContain('Birthday required');
    expect(why).toContain('Emergency contact name is required');
    expect(why).toContain('Building type required');
    expect(why).toContain('Total collected must be at least RM 1,620 (50% deposit)');
    expect(await boss.refused('create_order', { ...NEW, items, payments: [{ amount_rm: 1620, method: 'Card', bank: 'GHL' }] })).toMatch(/Get a link with upload_link/);
    expect(await boss.refused('create_order', { ...NEW, items, payments: [{ amount_rm: 1620, method: 'Card', bank: 'GHL', slip_file: slip }] })).toMatch(/approval code/);
    expect(await boss.refused('create_order', { ...NEW, items, delivery_date: inDays(3), processing_date: inDays(2), payments: [cash(1620, slip)] })).toMatch(/earliest delivery date for these items is/);
    expect(await boss.refused('create_order', { ...NEW, items: [{ product: 'ARIA', size: 'King' }], delivery_date: inDays(40), processing_date: inDays(20), payments: [cash(3240, slip)] })).toMatch(/For further notice[\s\S]*Still to confirm: ARIA BEDFRAME KING/);
    expect(await boss.refused('create_order', { ...NEW, items, payments: [cash(5000, slip)] })).toMatch(/exceeds the order total/);
    expect(orders()).toHaveLength(1);
  });

  it('places it with its slip, dates, voucher and add-ons, and tidies up', async () => {
    const boss = await app('boss');
    await (await boss.propose('save_quote', { customer_name: 'Lim Wei Ling', items: [{ product: 'AKKA-FIRM', size: 'King' }] })).yes();
    const slip = await boss.file();
    const seenBefore = writes().length;
    const ask = await boss.propose('create_order', {
      ...NEW, quote: 'Lim Wei Ling', home_voucher: 'home', order_add_ons: [{ name: 'Dispose old mattress' }], delivery_date: inDays(40), processing_date: inDays(20),
      payments: [{ amount_rm: 1000, method: 'Card', bank: 'GHL', approval_code: 'A1', slip_file: slip }, { amount_rm: 700, method: 'Bank transfer', approval_code: 'B2', slip_file: slip }],
    });
    expect(ask.shown).toContain('RM 3,290');
    expect(ask.shown).toContain('RM 1,590');
    expect(ask.shown).toContain('Lim Wei Ling, +60123456789, lim@example.com, new customer, Chinese, Female, 1990-02-03');
    expect(ask.shown).toContain('no customer signature');
    expect(writes()).toHaveLength(seenBefore);
    const done = await ask.yes();
    const [, doc] = /Order (DEMO-SO-\d+) is placed\..*The customer has earned: PWP-DEMO-\d+ \(PWP, for a bedframe\)/.exec(done)!;

    const made = orders()[1]!;
    expect(made.salesOrder).toMatchObject({ debtor_name: 'Lim Wei Ling', phone: '+60123456789', customer_type: 'NEW', postcode: '47300', city: 'Petaling Jaya', customer_state: 'Selangor', building_type: 'Condo', customer_delivery_date: inDays(40), processing_date: inDays(20), emergency_contact_phone: '+60129998888', venue: 'Demo Showroom', total_revenue_sen: 329000, paid_sen_total: 170000 });
    expect(made.payments).toHaveLength(2);
    expect(made.items.filter((i) => i.variants?.freeGift)).toHaveLength(2);
    const sent = writes().find((w) => w.path === '/mfg-sales-orders')!;
    expect(sent.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect((sent.body as any).signatureB64).toBeUndefined();
    expect(db.tables.campaign_promo_redemptions).toMatchObject([{ status: 'APPLIED', applied_centi: 5000, so_doc_no: doc, customer_name: 'Lim Wei Ling', redeemed_by_name: 'Owner' }]);
    expect((await screen('GET', '/quotes')).quotes).toEqual([]);
  });

  it('uses a voucher earned in the same order, and removes the delivery fee', async () => {
    const boss = await app('boss');
    const slip = await boss.file();
    const bed = { product: 'ARIA', size: 'King', fabric: 'BF', colour: 'BF-01', gap: '10', leg_height: '2', divan_height: '8' };
    const facts = await boss.look('product_details', { product: 'ARIA' });
    const first = (xs: string[]) => xs[0]!.replace(/ \(.*/, '');
    const items = [{ product: 'AKKA-FIRM', size: 'King' }, { ...bed, gap: first(facts.mattress_gaps), leg_height: first(facts.leg_heights), divan_height: first(facts.divan_heights), at_voucher_price: true }];
    const ask = await boss.propose('create_order', { ...NEW, items, remove_delivery_fee: true, payments: [cash(4000, slip)] });
    expect(ask.shown).toMatch(/PWP price/);
    await ask.yes();
    const made = orders()[1]!;
    const pwp = made.items.find((i) => i.item_group === 'bedframe')!;
    expect(pwp.variants.pwpCode).toMatch(/^PWP-DEMO-/);
    expect(made.items.reduce((n, i) => n + i.discount_sen, 0)).toBe(25000);
    expect(made.salesOrder.note).toBe('Delivery fee RM 250 removed at POS by Owner. Discounted from products.');
  });

  it('fills in a returning customer, and says so', async () => {
    const boss = await app('boss');
    const slip = await boss.file();
    const ask = await boss.propose('create_order', { customer_name: 'demo customer', phone: '012-000 0000', items: [{ product: 'AKKA-FIRM', size: 'King' }], payments: [cash(1620, slip)] });
    expect(ask.shown).toContain('1 Demo Lane, 47300, Petaling Jaya, Selangor, Landed');
    expect(ask.shown).toContain('existing customer');
    expect(ask.shown).toContain('from their last order, DEMO-SO-0000');
    await ask.yes();
    expect(orders()[1]!.salesOrder).toMatchObject({ customer_type: 'EXISTING', address1: '1 Demo Lane', emergency_contact_name: 'Demo Contact', customer_delivery_date: null });
  });

  it('gives the vouchers back when Houzs refuses the order', async () => {
    const boss = await app('boss');
    const slip = await boss.file();
    instead['POST /mfg-sales-orders'] = () => Response.json({ error: 'pricing_drift', itemCode: 'AKKA-FIRM MATT (K)', client: 299000, server: 319000, lineIdx: 0 }, { status: 400 });
    const items = [{ product: 'AKKA-FIRM', size: 'King' }];
    const said = await (await boss.propose('create_order', { ...NEW, items, home_voucher: 'home', payments: [cash(1700, slip)] })).yes();
    expect(said).toMatch(/Houzs prices AKKA-FIRM MATT \(K\) at RM 3,190, not RM 2,990/);
    expect(db.tables.campaign_promo_redemptions).toMatchObject([{ status: 'RELEASED' }]);
    expect(db.tables.campaign_promos![0]!.stock_used).toBe(0);
    expect((await screen('GET', '/pwp-codes/mine')).codes).toEqual([]);
    // Then the person may take the price Houzs gave, as the tablet offers. Never a lower one.
    expect(await boss.look('price_check', { items: [{ ...items[0], houzs_price_rm: 3190 }] })).toMatchObject({ products: 'RM 3,190' });
    expect((await boss.look('price_check', { items: [{ ...items[0], houzs_price_rm: 2000 }] })).refused).toMatch(/only be taken when it is higher/);
  });

  it('says so when Houzs placed the order and could not book the payment', async () => {
    const boss = await app('boss');
    instead['POST /mfg-sales-orders'] = () => ({ docNo: '2990-SO-2612-900', paymentErrors: ['The deposit of RM 1,700.00 (cash) was NOT recorded: busy.'] });
    const said = await (await boss.propose('create_order', { ...NEW, items: [{ product: 'AKKA-FIRM', size: 'King' }], payments: [cash(1700, await boss.file())] })).yes();
    expect(said).toMatch(/Order 2990-SO-2612-900 is placed\. The deposit of RM 1,700\.00 \(cash\) was NOT recorded: busy\. Record it again with record_payment\./);
  });

  it('lists the customers of a name, and gives the details of one', async () => {
    const sales = await app('sales');
    const c = (name: string, phone: string) => ({ debtorName: name, phone, email: `${name}@x.com`, address1: 'Jalan 1', birthday: '1990-01-01', race: 'Chinese', lastDocNo: 'SO-1', lastOrderAt: '2026-11-02T02:00:00Z' });
    instead['GET /mfg-sales-orders/customer-search'] = () => ({ customers: [c('Tan Ah', '+60123456789'), c('Tan Be', '+60198765432')] });
    const all = await sales.look('find_customers', { name: 'Tan' });
    expect(all.customers).toEqual([{ name: 'Tan Ah', phone: '+60123456789', last_order: 'SO-1', last_ordered: '2026-11-02' }, { name: 'Tan Be', phone: '+60198765432', last_order: 'SO-1', last_ordered: '2026-11-02' }]);
    expect(all.note).toMatch(/Give the phone/);
    expect((await sales.look('find_customers', { name: 'Tan', phone: '019-876 5432' })).customers).toMatchObject([{ name: 'Tan Be', address: 'Jalan 1', birthday: '1990-01-01' }]);
  });

  it('is not for the marketing account, and only the office starts an empty one', async () => {
    const mkt = await app('mkt');
    await expect(mkt.look('create_order')).resolves.toMatchObject({ refused: expect.stringMatching(/not for this account|marketing/i) });
    instead['POST /mfg-sales-orders'] = (body) => ({ docNo: `EMPTY-${body.items.length}` });
    const boss = await app('boss');
    const ask = await boss.propose('create_empty_order', { customer_name: 'Office', phone: '0123456789', postcode: '47300', address: '1 Road' });
    expect(ask.shown).toContain('1 Road, 47300, Petaling Jaya, Selangor');
    expect(await ask.yes()).toContain('EMPTY-0');
    const sales = await app('sales');
    expect((await sales.look('create_empty_order', { customer_name: 'x' })).refused).toBeTruthy();
  });
});

describe('Quick Picks', () => {
  it('saves one for everyone, with its pieces, and prices it again from its name', async () => {
    const boss = await app('boss');
    await (await boss.propose('save_quick_pick', { product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', name: 'Family corner', sofa_accessories: [{ name: 'Back cushion', quantity: 1 }] })).yes();
    const sent = writes().at(-1)!;
    expect(sent).toMatchObject({ path: '/sofa-quick-picks', body: { baseModel: 'BOOQIT', modules: [['2A(LHF)'], ['1A(RHF)']], depth: '28', label: 'Family corner' } });
    expect((await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: 'family corner', seat_size: '24' }] })).items).toHaveLength(2);
    expect(await boss.refused('save_quick_pick', { product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_size: '28', name: 'family corner' })).toMatch(/already has a Quick Pick called/);
    await (await boss.propose('delete_quick_pick', { product: 'BOOQIT', quick_pick: 'Family corner' })).yes();
    expect((await boss.look('product_details', { product: 'BOOQIT' })).layouts.some((l: any) => l.name === 'Family corner')).toBe(false);
  });

  it('keeps a salesperson\'s own to themselves, for an owner to share', async () => {
    const sales = await app('sales');
    await (await sales.propose('save_quick_pick', { product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_size: '28', name: 'Mine' })).yes();
    expect(writes().at(-1)).toMatchObject({ path: '/personal-quick-picks', body: { label: 'Mine' } });
    expect((await sales.look('share_quick_pick', { product: 'BOOQIT', quick_pick: 'Mine' })).refused).toBeTruthy();
    const boss = await app('boss');
    await (await boss.propose('share_quick_pick', { product: 'BOOQIT', quick_pick: 'Mine' })).yes();
    expect((await screen('GET', '/personal-quick-picks')).picks).toEqual([]);
    expect((await screen('GET', '/sofa-quick-picks?baseModel=BOOQIT')).picks[0]).toMatchObject({ label: 'Mine' });
    expect(seen.some((s) => s.method === 'DELETE' && s.path.startsWith('/personal-quick-picks/'))).toBe(true);
  });
});
