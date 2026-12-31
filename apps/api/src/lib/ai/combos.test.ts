import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, screen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

const inDays = (n: number): string => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const combosNow = async (): Promise<any[]> => (await screen('GET', '/pos-pools/sofa-combos')).rules;
const lastWrite = (): any => writes().at(-1);
/** A level left blank is still named: Houzs keeps the prices of one that is not. */
const NONE = { sellingPricesByHeight: {}, pwpPricesByHeight: {} };
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

describe('combo prices', () => {
  it('lists them by sofa, and says in which fabrics one is not sold as a set', async () => {
    const boss = await app('boss');
    const all = await boss.look('combo_prices');
    expect(all).toMatchObject({ total: 3, sofas: [{ sofa: 'BOOQIT' }, { sofa: 'NORDA', combos: [{ name: 'NORDA 1A + 2A', compartments: '1A(LHF) / 1A(RHF) + 2A(LHF) / 2A(RHF)', prices: { 'Price 2': '26″ RM 3,490' } }] }] });
    const one = await boss.look('combo_prices', { product: 'booqit', combo: '1A(LHF) + 1NA + 1A(RHF)' });
    expect(one).toMatchObject({ prices: { 'Price 2': '24″ RM 2,990, 28″ RM 2,990' }, no_price_so_not_sold_as_a_set_at: 'Price 1, Price 3 (HL), Price 4 (HTL), Price 5 (FL), Price 6 (FTL)' });
    expect(one.history).toEqual([expect.objectContaining({ starts_on: expect.stringMatching(/^\d{4}-/), saved_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) })]);
    expect((await boss.look('combo_prices', { product: 'BOOQIT', combo: 'Nothing' })).refused).toMatch(/No combo of BOOQIT matches/);
    expect((await (await app('sales')).look('combo_prices')).refused).toBeTruthy();
  });

  it('makes one that sells either way round, with its accessories in it', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('create_combo', {
      product: 'BOOQIT', layout: '1b lhf + 2A(RHF)', either_way_round: true, includes: [{ name: 'Back cushion', quantity: 2 }], prices: [{ price_rm: 3990, pwp_price_rm: 2990 }, { price_level: 'Price 5 (FL)', seat_size: '28', price_rm: 5990.5 }], notes: 'Year end', starts_on: inDays(-1),
    });
    expect(ask.shown).toContain('1B(LHF) / 1B(RHF) + 2A(LHF) / 2A(RHF)');
    expect(ask.shown).toContain('Price 2: empty → 24″ RM 3,990, 28″ RM 3,990');
    expect(ask.shown).toContain('Price 5 (FL): empty → 28″ RM 5,990.50');
    expect(ask.shown).toContain('2 × Back cushion');
    expect(ask.shown).not.toContain('this way round only');
    expect(writes()).toEqual([]);
    await ask.yes();
    expect(lastWrite()).toMatchObject({
      method: 'POST', path: '/pos-pools/sofa-combos',
      body: {
        baseModel: 'BOOQIT', modules: [['1B(LHF)', '1B(RHF)'], ['2A(RHF)', '2A(LHF)']], accessories: [{ modelId: 'demo-model-back-cushion', qty: 2 }], tier: 'PRICE_2', customerId: null, sellingPricesByHeight: { 24: 399000, 28: 399000 }, pwpPricesByHeight: { 24: 299000, 28: 299000 },
        tierPrices: { PRICE_1: NONE, PRICE_3: NONE, PRICE_HTL: NONE, PRICE_4: { sellingPricesByHeight: { 28: 599050 }, pwpPricesByHeight: {} }, PRICE_FTL: NONE }, label: '1B(LHF) / 1B(RHF) + 2A(LHF) / 2A(RHF) + DEMO-BC × 2', effectiveFrom: inDays(-1), notes: 'Year end',
      },
    });
    // The tablet sells the mirrored sofa at it, cushions and all.
    const sold = await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '2A(LHF) + 1B(RHF)', seat_size: '28', fabric: 'CG', sofa_accessories: [{ name: 'Back cushion', quantity: 2 }] }] });
    expect(sold).toMatchObject({ products: 'RM 3,990' });
    expect(sold.items[1]).toMatch(/Back cushion.*in the combo price/);
  });

  it('refuses what Combo Pricing refuses', async () => {
    const boss = await app('boss');
    const no = (more: object) => boss.refused('create_combo', { product: 'BOOQIT', layout: '2A(LHF) + 2A(RHF)', prices: [{ price_rm: 4990 }], ...more });
    expect(await no({ layout: '1A(LHF) + 1NA + 1A(RHF)' })).toMatch(/already has a combo that sells this: 1A\(LHF\) \+ 1NA \+ 1A\(RHF\)/);
    expect(await no({ layout: '1A(LHF) / 1A(RHF)' })).toMatch(/one compartment only: with a choice of two/);
    expect(await no({ layout: 'CNR + SOFA' })).toMatch(/SOFA is not a compartment/);
    expect(await no({ prices: [{ seat_size: '32', price_rm: 4990 }] })).toBe('BOOQIT does not come in seat size 32. It comes in 24″, 28″.');
    expect(await no({ prices: [{ pwp_price_rm: 4990 }] })).toMatch(/Give a selling price/);
    expect(await no({ prices: [{ seat_size: '28' }] })).toMatch(/needs a price_rm/);
    expect(await no({ includes: [{ name: 'Square pillow', quantity: 1 }] })).toMatch(/No Sofa Accessory of BOOQIT matches/);
    expect(await no({ includes: [{ name: 'Back cushion', quantity: 1 }, { name: 'DEMO-BC', quantity: 2 }] })).toMatch(/Back cushion is listed twice/);
    expect(await no({ prices: [{ price_rm: 0 }] })).toMatch(/price_rm/);
    expect(await no({ product: 'AKKA-FIRM' })).toMatch(/No sofa matches/);
    // One way round, a compartment that is off, and a day to come: said, not refused.
    const ask = await boss.propose('create_combo', { product: 'NORDA', layout: '2A(LHF) + CNR + 1A(RHF)', prices: [{ seat_size: '30', price_rm: 5990 }], starts_on: inDays(9) });
    expect(ask.shown).toContain('this way round only');
    expect(ask.shown).toContain('does not show in Combo Pricing before that day');
    expect((await boss.propose('create_combo', { product: 'NORDA', layout: '1A(LHF) + 1A(RHF)', prices: [{ price_rm: 2490 }] })).shown).toContain(`Sells from: empty → ${inDays(0)}`);
  });

  it('changes one price and leaves the rest, as a new version', async () => {
    const boss = await app('boss');
    const combo = '1B(LHF) + CNR + 2A(RHF)';
    instead['GET /pwp-rules'] = () => ({ rules: [{ id: 'r', rewardComboIds: ['demo-combo-corner', combosId.corner] }] });
    const combosId = { corner: (await combosNow()).find((c) => c.label === combo).id };
    const ask = await boss.propose('edit_combo', { product: 'BOOQIT', combo, prices: [{ seat_size: '28"', price_rm: 3190 }], take_off: [{ price_level: 'Price 5 (FL)', what: 'the price', seat_size: '24' }] });
    expect(ask.shown).toContain('Price 2: 24″ RM 2,990, 28″ RM 2,990 → 24″ RM 2,990, 28″ RM 3,190');
    expect(ask.shown).toContain('Price 5 (FL): 24″ RM 5,490, 28″ RM 5,490 → 28″ RM 5,490');
    expect(ask.shown).toContain('A PWP & Promo rule names this combo. Choose the combo there again afterwards');
    await ask.yes();
    expect(lastWrite()).toMatchObject({ method: 'PUT', path: `/pos-pools/sofa-combos/${combosId.corner}`, body: { sellingPricesByHeight: { 24: 299000, 28: 319000 }, pwpPricesByHeight: { 24: 199000, 28: 199000 }, tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: null, 28: 549000 } } }, label: combo, effectiveFrom: '2020-01-01' } });
    expect((await boss.look('combo_prices', { product: 'BOOQIT', combo })).history).toHaveLength(2);
    expect(await boss.refused('edit_combo', { product: 'BOOQIT', combo, prices: [{ seat_size: '28', price_rm: 3190 }] })).toBe('Nothing to change: it already says this.');
    expect(await boss.refused('edit_combo', { product: 'NORDA', combo: 'NORDA', take_off: [{ what: 'both' }] })).toMatch(/without a price. To stop selling it, use delete_combo/);
  });

  it('knows of prices that start on a later day, which Combo Pricing does not show yet', async () => {
    const boss = await app('boss');
    const combo = '1B(LHF) + CNR + 2A(RHF)';
    const later = await boss.propose('edit_combo', { product: 'BOOQIT', combo, prices: [{ price_rm: 3500 }], starts_on: inDays(9) });
    expect(later.shown).toContain('Until then it sells as it does now');
    await later.yes();
    expect((await boss.look('combo_prices', { product: 'BOOQIT', combo })).prices).toMatchObject({ 'Price 2': '24″ RM 2,990, 28″ RM 2,990' });
    const now = await boss.propose('edit_combo', { product: 'BOOQIT', combo, prices: [{ price_rm: 3190 }] });
    expect(now.shown).toContain(`The prices already set to start on ${inDays(9)} take over that day.`);
    expect(await boss.refused('edit_combo', { product: 'BOOQIT', combo, prices: [{ price_rm: 3190 }], starts_on: '2019-12-31' })).toMatch(/started on 2020-01-01.*would never sell/);

    expect(await boss.refused('delete_combo', { product: 'BOOQIT', combo, only_prices_from: inDays(3) })).toBe(`${combo} has prices set to start on ${inDays(9)}.`);
    const back = await boss.propose('delete_combo', { product: 'BOOQIT', combo, only_prices_from: inDays(9) });
    expect(back.shown).toContain(`Price 2, from ${inDays(9)}: 24″ RM 3,500, 28″ RM 3,500; with a PWP voucher`);
    expect(back.shown).toContain('It goes on selling as it does now.');
    await back.yes();
    expect(await boss.refused('delete_combo', { product: 'BOOQIT', combo, only_prices_from: inDays(9) })).toBe(`${combo} has no prices set to start on a later day.`);
    expect((await boss.look('combo_prices', { product: 'BOOQIT', combo })).prices).toMatchObject({ 'Price 2': '24″ RM 2,990, 28″ RM 2,990' });

    const layout = { product: 'NORDA', layout: '1A(LHF) + 1A(RHF)', prices: [{ price_rm: 2490 }] };
    await (await boss.propose('create_combo', { ...layout, starts_on: inDays(5) })).yes();
    expect(await boss.refused('create_combo', layout)).toBe(`NORDA already has this combo. It starts to sell on ${inDays(5)} and shows in Combo Pricing from that day.`);
  });

  it('tells apart combos that share a name, and leaves alone one that cannot be saved', async () => {
    const boss = await app('boss');
    const [corner] = await combosNow();
    const set = (id: string, modules: string[][], more: object = {}) => ({ ...corner, id, label: 'L-shape', modules, tierPrices: {}, ...more });
    instead['GET /pos-pools/sofa-combos'] = () => ({ rules: [
      set('a', [['2A(LHF)'], ['CNR'], ['1A(RHF)']]), set('b', [['1A(LHF)'], ['CNR'], ['2A(RHF)']]), set('c', [['2A(LHF)'], ['CNR'], ['1A(RHF)']], { accessories: [{ modelId: 'demo-model-back-cushion', qty: 2 }] }),
      set('d', [['1S', '2NA']], { label: 'Seats' }),
    ] });
    instead['PUT /pos-pools/sofa-combos/a'] = () => ({ ok: true });
    const to = (combo: string) => ({ product: 'BOOQIT', combo, prices: [{ price_rm: 3500 }] });
    expect(await boss.refused('edit_combo', to('L-shape'))).toMatch(/matches "L-shape": 2A\(LHF\) \+ CNR \+ 1A\(RHF\), 1A\(LHF\) \+ CNR \+ 2A\(RHF\), 2A\(LHF\) \+ CNR \+ 1A\(RHF\) with 2 × Back cushion\. Say which one/);
    const ask = await boss.propose('edit_combo', to('2A(LHF) + CNR + 1A(RHF)'));
    expect(ask.shown).toContain('Change the combo 2A(LHF) + CNR + 1A(RHF) of BOOQIT');
    await ask.yes();
    expect(lastWrite().path).toBe('/pos-pools/sofa-combos/a');
    expect((await boss.propose('delete_combo', { product: 'BOOQIT', combo: '2A(LHF) + CNR + 1A(RHF) with 2 × Back cushion' })).shown).toContain('Delete the combo 2A(LHF) + CNR + 1A(RHF) with 2 × Back cushion of BOOQIT');
    expect(await boss.refused('edit_combo', to('Seats'))).toMatch(/Seats is one compartment, 1S or 2NA, so its whole price goes to either piece/);
  });

  it('takes away one price, or the combo with every version of it', async () => {
    const boss = await app('boss');
    const combo = '1B(LHF) + CNR + 2A(RHF)';
    const one = await boss.propose('delete_combo', { product: 'BOOQIT', combo, only_price_level: 'Price 5 (FL)' });
    expect(one.shown).toContain('Its Price 2 stays. Price 5 (FL) fabrics then pay for each piece by itself. A piece with no price there is then not sold.');
    await one.yes();
    expect(lastWrite()).toMatchObject({ method: 'PUT', body: { sellingPricesByHeight: { 24: 299000, 28: 299000 }, tierPrices: { PRICE_1: NONE, PRICE_3: NONE, PRICE_HTL: NONE, PRICE_4: NONE, PRICE_FTL: NONE } } });
    expect(await boss.refused('delete_combo', { product: 'BOOQIT', combo, only_price_level: 'Price 3 (HL)' })).toMatch(/has no price of its own at Price 3 \(HL\)\. It has Price 2/);

    const all = await boss.propose('delete_combo', { product: 'BOOQIT', combo });
    expect(all.shown).toContain('Its compartments then sell at their own prices.');
    await all.yes();
    // Two versions, and the one on sale goes last.
    expect(writes().filter((w) => w.method === 'DELETE')).toHaveLength(2);
    expect((await combosNow()).some((c) => c.label === combo)).toBe(false);
    expect(await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '1B(LHF) + CNR + 2A(RHF)', seat_size: '28', fabric: 'CG' }] })).toMatchObject({ products: 'RM 6,470' });
  });
});

describe('Special Add-ons', () => {
  const dates = (prices: unknown[] = [], changes: unknown[] = []) => { instead['GET /upgrade-prices'] = () => ({ prices, changes }); };

  it('makes one with questions and prices by compartment', async () => {
    const boss = await app('boss');
    dates();
    const ask = await boss.propose('set_special_add_on', {
      name: 'Latex seat', for: ['Sofa'], price_rm: 500, compartment_prices: [{ compartment: 'cnr', price_rm: 800 }], questions: [{ question: 'Firmness', choices: [{ name: 'Soft' }, { name: 'Firm', extra_rm: 50 }] }, { question: 'Side', must_be_answered: false, choices: [{ name: 'Left' }] }],
    });
    expect(ask.shown).toContain('CNR +RM 800');
    expect(ask.shown).toContain('Firmness: Soft, Firm +RM 50; Side (may be left blank): Left');
    await ask.yes();
    expect(lastWrite()).toMatchObject({ method: 'POST', path: '/special-addons', body: { code: 'Latex seat', label: 'Latex seat', categories: ['SOFA'], sellingPriceSen: 50000, costPriceSen: 0, active: true, sortOrder: 0, compartmentPrices: [{ compartment: 'CNR', sellingPriceSen: 80000 }], optionGroups: [{ label: 'Firmness', required: true, choices: [{ label: 'Soft', extraSen: 0 }, { label: 'Firm', extraSen: 5000 }] }, { label: 'Side', required: false }] } });
    expect((await boss.look('add_ons_and_fees', { only: 'Special Add-ons' })).special_add_ons.at(-1)).toMatchObject({ name: 'Latex seat', for: 'Sofa', price: '+RM 500' });

    expect(await boss.refused('set_special_add_on', { name: 'latex SEAT', for: ['Sofa'] })).toMatch(/already a Special Add-on called Latex seat/);
    expect(await boss.refused('set_special_add_on', { name: 'Quiet drawer' })).toMatch(/Say what it is for/);
    expect(await boss.refused('set_special_add_on', { name: 'Quiet drawer', for: ['Bedframe'], compartment_prices: [{ compartment: 'CNR', price_rm: 1 }] })).toMatch(/Only an add-on for sofas/);
    expect(await boss.refused('set_special_add_on', { name: 'Extra', for: ['Sofa'], compartment_prices: [{ compartment: 'CNR', price_rm: 1 }, { compartment: 'CNR', price_rm: 2 }] })).toMatch(/CNR is listed twice/);
  });

  it('changes the price now, or from a day to come', async () => {
    const boss = await app('boss');
    dates();
    await (await boss.propose('set_special_add_on', { add_on: 'Left Drawer', price_rm: 280 })).yes();
    expect(lastWrite()).toMatchObject({ method: 'PATCH', path: '/special-addons/demo-special-DRAWER-L', body: { sellingPriceSen: 28000 } });
    expect(Object.keys(lastWrite().body)).toEqual(['sellingPriceSen']);

    // By that day another change is planned already: it is the price then that changes.
    dates([{ from: '2026-01-01', specialAddons: [] }, { from: inDays(5), specialAddons: [{ code: 'DRAWER-R', sellingPriceSen: 27000, optionGroups: [], compartmentPrices: [] }] }]);
    instead['POST /upgrade-prices'] = () => ({ ok: true });
    const later = await boss.propose('set_special_add_on', { add_on: 'Right Drawer', price_rm: 300, printed_as: 'Right pull-out drawer', prices_start_on: inDays(10) });
    expect(later.shown).toContain(`Price from ${inDays(10)}: +RM 270 → +RM 300`);
    await later.yes();
    expect(writes().slice(-2)).toMatchObject([
      { method: 'POST', path: '/upgrade-prices', body: { kind: 'special', ref: 'DRAWER-R', startsOn: inDays(10), changes: { sellingPriceSen: 30000, optionGroups: [], compartmentPrices: [] } } }, { method: 'PATCH', path: '/special-addons/demo-special-DRAWER-R', body: { soDescription: 'Right pull-out drawer' } },
    ]);
    expect(await boss.refused('set_special_add_on', { add_on: 'Right Drawer', price_rm: 1, prices_start_on: inDays(-1) })).toMatch(/That day has passed/);
    expect(await boss.refused('set_special_add_on', { add_on: 'Front Drawer', on: true })).toBe('Nothing to change: it already says this.');
    await (await boss.propose('set_special_add_on', { add_on: 'Front Drawer', on: false })).yes();
    expect(lastWrite().body).toEqual({ active: false });
  });

  it('lists the price changes by day, and deletes one', async () => {
    const boss = await app('boss');
    const change = (id: string, startsOn: string, waiting: boolean) => ({ id, kind: 'special', ref: 'DRAWER-L', startsOn, waiting, was: { sellingPriceSen: 25000 }, now: { sellingPriceSen: 26000 } });
    dates([], [change('old', inDays(-3), false), { id: 'm', kind: 'model', ref: 'x', startsOn: inDays(1), waiting: true, was: {}, now: {} }, change('new', inDays(6), true)]);
    expect((await boss.look('add_ons_and_fees', { only: 'Special Add-ons' })).price_changes).toEqual([{ add_on: 'Left Drawer', starts_on: inDays(6), not_started_yet: 'Yes', price: '+RM 250 → +RM 260' }, { add_on: 'Left Drawer', starts_on: inDays(-3), price: '+RM 250 → +RM 260' }]);
    const ask = await boss.propose('delete_add_on', { what: 'Special Add-on', name: 'Left Drawer' });
    expect(ask.shown).toContain('Orders already placed with it keep it.');
    await ask.yes();
    expect((await screen('GET', '/special-addons')).addons.some((a: any) => a.label === 'Left Drawer')).toBe(false);
  });
});

describe('order add-ons', () => {
  it('makes one with a service code of its own, whether or not the code is there already', async () => {
    const boss = await app('boss');
    instead['POST /mfg-products'] = () => Response.json({ error: 'duplicate_code' }, { status: 409 });
    instead['POST /addons'] = () => ({ ok: true });
    const ask = await boss.propose('set_order_add_on', { name: 'Dispose old wardrobe', about: 'Take one away', price_rm: 180, unit: 'wardrobe', service_code: 'svc-dispose-wardrobe' });
    expect(ask.shown).toContain('RM 180 for each piece (wardrobe)');
    expect(await ask.yes()).toMatch(/^Done/);
    expect(writes()).toMatchObject([
      { path: '/mfg-products', body: { code: 'SVC-DISPOSE-WARDROBE', name: 'Dispose old wardrobe', category: 'SERVICE' } },
      { path: '/addons', body: { id: 'dispose-old-wardrobe', label: 'Dispose old wardrobe', description: 'Take one away', icon: 'package', kind: 'qty', price: 180, perFloorItem: null, unit: 'wardrobe', stock: null, enabled: true, showAtHandover: true, serviceSku: 'SVC-DISPOSE-WARDROBE', sortOrder: 3 } },
    ]);
    // Any other trouble with the code stops it before the add-on is made.
    instead['POST /mfg-products'] = () => Response.json({ error: 'forbidden', reason: 'You may not add products.' }, { status: 403 });
    expect(await (await boss.propose('set_order_add_on', { name: 'Assembly', price_rm: 90, service_code: 'SVC-ASSEMBLY' })).yes()).toMatch(/You may not add products/);
    expect(writes().filter((w) => w.path === '/addons')).toHaveLength(1);
    expect(await boss.refused('set_order_add_on', { name: 'Staircase carry', price_rm: 5 })).toMatch(/already an order add-on called Staircase carry/);
    expect(await boss.refused('set_order_add_on', { name: 'Free thing' })).toMatch(/Say its price/);
  });

  it('changes a price or switches one off, on both the list and the handover', async () => {
    const boss = await app('boss');
    instead['PATCH /addons/lift-carry'] = () => ({ ok: true });
    const ask = await boss.propose('set_order_add_on', { add_on: 'Staircase', price_rm: 120, on: false });
    expect(ask.shown).toContain('RM 100 → RM 120');
    await ask.yes();
    expect(writes()).toMatchObject([{ method: 'PATCH', path: '/addons/lift-carry', body: { perFloorItem: 120, enabled: false, showAtHandover: false } }]);
    expect(await boss.refused('set_order_add_on', { add_on: 'Staircase', unit: 'chair' })).toMatch(/cannot be changed. Switch Staircase carry off/);
    instead['DELETE /addons/dispose-mattress'] = () => Response.json({ error: 'in_use', reason: 'still referenced by existing orders' }, { status: 409 });
    expect(await (await boss.propose('delete_add_on', { what: 'order add-on', name: 'Dispose old mattress' })).yes()).toMatch(/still referenced by existing orders/);
  });
});

describe('the name of an order add-on and how it is charged', () => {
  it('can be changed, and its amount moves along', async () => {
    const boss = await app('boss');
    instead['PATCH /addons/lift-carry'] = () => ({ ok: true });
    const ask = await boss.propose('set_order_add_on', { add_on: 'Staircase', name: 'Carry upstairs', charged: 'once' });
    expect(ask.shown).toContain('Name: Staircase carry → Carry upstairs. Charged: for each item and floor → once.');
    await ask.yes();
    expect(lastWrite().body).toEqual({ label: 'Carry upstairs', kind: 'flat', price: 100, perFloorItem: null, unit: null });
    expect(await boss.refused('set_order_add_on', { add_on: 'Staircase', name: 'dispose old MATTRESS' })).toBe('There is already an order add-on called Dispose old mattress.');
  });
});

describe('delivery fees', () => {
  it('changes the fees and the days', async () => {
    const boss = await app('boss');
    instead['PATCH /delivery-fees'] = () => ({ ok: true });
    const ask = await boss.propose('set_delivery_fees', { fee_rm: 280, days_for_a_sofa: 35 });
    expect(ask.shown).toMatch(/Delivery fee: RM 250 → RM 280.*Days needed for a sofa: 30 → 35/s);
    await ask.yes();
    expect(lastWrite().body).toEqual({ baseFee: 280, sofaLeadDays: 35 });
    expect(await boss.refused('set_delivery_fees', { fee_rm: 250 })).toBe('Nothing to change: it already says this.');
  });

  it('gives products a fee of their own, by size, combo or compartment', async () => {
    const boss = await app('boss');
    instead['PUT /delivery-fees/special'] = () => ({ ok: true, id: 'new' });
    const combo = (await combosNow()).find((c) => c.label === '1A(LHF) + 1NA + 1A(RHF)').id as string;
    const products = [{ product: 'AKKA-FIRM', sizes: ['King'] }, { product: 'BOOQIT', combos: ['1A(LHF) + 1NA + 1A(RHF)'] }, { product: 'NORDA', compartments: ['2A(LHF)'] }, { product: 'ARIA' }];
    const ask = await boss.propose('set_delivery_rule', { products, fee_rm: 350, with_an_earlier_order_rm: 0, name: 'Heavy pieces' });
    expect(ask.shown).toContain('AKKA-FIRM (King); BOOQIT (1A(LHF) + 1NA + 1A(RHF)); NORDA (with 2A(LHF)); ARIA');
    expect(ask.shown).toContain('does not make the delivery free');
    await ask.yes();
    const target = [{ modelId: 'demo-model-akka', scope: 'variant', sizeCodes: ['K'] }, { modelId: 'demo-model-booqit', scope: 'combo', comboIds: [combo] }, { modelId: 'demo-model-norda', scope: 'compartment', compartments: ['2A(LHF)'] }, { modelId: 'demo-model-aria', scope: 'model' }];
    expect(lastWrite()).toMatchObject({ method: 'PUT', path: '/delivery-fees/special', body: { target, standaloneFee: 350, crossCatFollowupFee: 0, label: 'Heavy pieces' } });
    expect(lastWrite().body.id).toBeUndefined();

    instead['GET /delivery-fees/special'] = () => [{ id: 'rule-1', target, standaloneFee: 350, crossCatFollowupFee: 0, label: 'Heavy pieces' }];
    expect((await boss.look('add_ons_and_fees', { only: 'Delivery fees' })).products_with_a_delivery_fee_of_their_own).toMatchObject([{ name: 'Heavy pieces', fee: 'RM 350' }]);
    await (await boss.propose('set_delivery_rule', { rule: 'heavy', with_an_earlier_order_rm: 175 })).yes();
    expect(lastWrite().body).toMatchObject({ id: 'rule-1', target, standaloneFee: 350, crossCatFollowupFee: 175, label: 'Heavy pieces' });
    instead['DELETE /delivery-fees/special/rule-1'] = () => ({ ok: true });
    await (await boss.propose('delete_add_on', { what: 'delivery fee rule', name: 'Heavy pieces' })).yes();
    expect(lastWrite()).toMatchObject({ method: 'DELETE', path: '/delivery-fees/special/rule-1' });

    const no = (product: object) => boss.refused('set_delivery_rule', { products: [product], fee_rm: 1, with_an_earlier_order_rm: 1 });
    expect(await no({ product: 'AKKA-FIRM', sizes: ['Single'] })).toBe('AKKA-FIRM does not come in Single. It comes in Queen, King, Super King.');
    expect(await no({ product: 'BOOQIT', sizes: ['King'] })).toMatch(/BOOQIT is not chosen by size/);
    expect(await no({ product: 'ARIA', combos: ['x'] })).toMatch(/is not a sofa/);
    expect(await no({ product: 'BOOQIT', combos: ['x'], compartments: ['CNR'] })).toMatch(/one way only/);
    expect(await no({ product: 'NORDA', compartments: ['CNR'] })).toMatch(/NORDA is not made with CNR/);
    expect(await boss.refused('set_delivery_rule', { products: [{ product: 'ARIA' }, { product: 'aria' }], fee_rm: 1, with_an_earlier_order_rm: 1 })).toMatch(/ARIA is in the list twice/);
    expect(await boss.refused('set_delivery_rule', { products: [{ product: 'ARIA' }] })).toMatch(/A new rule needs its products/);
  });
});
