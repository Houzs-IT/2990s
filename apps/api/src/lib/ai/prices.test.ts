import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, screen, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(async () => {
  await start();
  instead['GET /upgrade-prices'] = () => DATED;
});
afterEach(() => { vi.unstubAllGlobals(); });

const inDays = (n: number): string => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const AMOUNTS = { sofaTier2Delta: 125, sofaTier3Delta: 250, bedframeTier2Delta: 125, bedframeTier3Delta: 250 };
const DATED = {
  prices: [
    { from: '2000-01-01', addonConfig: AMOUNTS, fabrics: [{ id: 'CG', sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1' }], modelOverrides: [], compartmentOverrides: [], specialAddons: [] },
    { from: inDays(10), addonConfig: { ...AMOUNTS, sofaTier2Delta: 150 }, fabrics: [{ id: 'CG', sofaTier: 'PRICE_2', bedframeTier: 'PRICE_1' }], modelOverrides: [], compartmentOverrides: [], specialAddons: [] },
  ],
  changes: [
    { id: 'old', kind: 'amounts', ref: '', startsOn: '2026-10-01', waiting: false, was: { sofaTier2Delta: 100 }, now: { sofaTier2Delta: 125 } },
    { id: 'a1', kind: 'amounts', ref: '', startsOn: inDays(10), waiting: true, was: { sofaTier2Delta: 125 }, now: { sofaTier2Delta: 150 } },
    { id: 's1', kind: 'series', ref: 'CG', startsOn: inDays(10), waiting: true, was: { sofaTier: null }, now: { sofaTier: 'PRICE_2' } },
    { id: 'm1', kind: 'model', ref: 'demo-model-booqit', startsOn: inDays(20), waiting: true, was: {}, now: { tier2Delta: 300, tier3Delta: null } },
    { id: 'x1', kind: 'special', ref: 'SOFA-FULL', startsOn: inDays(5), waiting: true, was: { sellingPriceSen: 25000 }, now: { sellingPriceSen: 30000 } },
  ],
};
const booqit = async (code: string): Promise<any> => (await screen('GET', '/mfg-products')).products.find((p: any) => p.code === `BOOQIT-${code}`);
const patches = () => writes().map((w) => [w.method, w.path, w.body]);

describe('looking at SKU prices', () => {
  it('says each price of a SKU, and what a blank one means', async () => {
    const boss = await app('boss');
    const { total, skus } = await boss.look('sku_prices', { search: 'booqit-1na' });
    expect(total).toBe(1);
    expect(skus[0]).toEqual({
      code: 'BOOQIT-1NA', name: 'BOOQIT 1NA', category: 'Sofa', on_the_pos: 'Yes', branding: '2990',
      prices: Object.fromEntries(['24″', '28″'].map((x) => [`seat ${x}`, 'P2 RM 1,490; P5 (FL) RM 2,490; P1, P3 (HL), P4 (HTL), P6 (FTL) no price, not sold'])),
    });
    expect((await boss.look('sku_prices', { search: 'booqit-1na', seat_size: '28', fabric_price: 'Price 3 (HL)' })).skus[0].prices).toEqual({ 'seat 28″': 'no price, not sold' });
    // At 26" the 1A and the 2A are priced together only.
    expect((await boss.look('sku_prices', { search: 'NORDA-1A(LHF)', seat_size: '26', fabric_price: 'Price 2' })).skus[0].prices).toEqual({ 'seat 26″': 'P2 no price, only sold in a set' });
    // A bedframe has one at each level, not at each seat size.
    expect((await boss.look('sku_prices', { search: 'ARIA-(K)' })).skus[0]).toEqual({
      code: 'ARIA-(K)', name: 'ARIA BEDFRAME KING', category: 'Bedframe', size: 'King', on_the_pos: 'Yes', branding: '2990',
      prices: { 'Price 1': 'no price, not sold', 'Price 2': 'RM 2,990, with a PWP voucher RM 1,490', 'Price 3 (HL)': 'no price, not sold', 'Price 4 (HTL)': 'no price, not sold', 'Price 5 (FL)': 'RM 4,590, with a PWP voucher RM 2,490', 'Price 6 (FTL)': 'no price, not sold' },
    });
  });

  it('finds what has no price, and never a cost', async () => {
    const boss = await app('boss');
    const { skus } = await boss.look('sku_prices', { without_price: true });
    expect(skus.map((s: any) => s.code.split('-')[0])).toContain('NORDA');
    expect(skus.some((s: any) => s.code.startsWith('BOOQIT'))).toBe(false);
    const flat = await boss.look('sku_prices', { category: 'Mattress' });
    expect(flat.skus[0]).toEqual({ code: 'AKKA-FIRM MATT (K)', name: '2990 AKKA-FIRM MATTRESS (183X190X31CM)', category: 'Mattress', size: 'King', on_the_pos: 'Yes', branding: '2990', selling_price: 'RM 2,990' });
    // In full leather only the King bedframe has a price.
    expect((await boss.look('sku_prices', { category: 'Bedframe', without_price: true, fabric_price: 'Price 5 (FL)' })).skus.map((s: any) => s.code)).toEqual(['ARIA-(Q)', 'ARIA-(SK)']);
    expect((await boss.look('sku_prices', { category: 'Rockets' })).refused).toMatch(/No category matches "Rockets".*Mattress/);
  });

  it('reads a long list page by page, to its end', async () => {
    const boss = await app('boss');
    const { products } = await screen('GET', '/mfg-products');
    instead['GET /mfg-products'] = () => ({ products: Array.from({ length: 130 }, (_, i) => ({ ...products[0], id: `s${i}`, code: `S-${i}` })) });
    const pages = await Promise.all([1, 2, 3].map((page) => boss.look('sku_prices', { page })));
    expect(pages.map((p) => [p.total, p.skus.length, p.note])).toEqual([
      [130, 60, 'Page 1 of 3. For the rest, ask for page 2, or narrow it down.'], [130, 60, 'Page 2 of 3. For the rest, ask for page 3, or narrow it down.'], [130, 10, 'Page 3 of 3.'],
    ]);
    expect(new Set(pages.flatMap((p) => p.skus.map((s: any) => s.code))).size).toBe(130);
    expect((await boss.look('sku_prices', { page: 4 })).refused).toBe('There are 3 pages only.');
  });

  it('shows who supplies one, as the truck beside it does', async () => {
    const boss = await app('boss');
    instead['GET /mfg-products/mfg-demo-akka-k/suppliers'] = () => ({ suppliers: [{ supplier_sku: 'AK1', unit_price_sen: 120050, currency: 'MYR', lead_time_days: 14, moq: 2, is_main_supplier: true, suppliers: { name: 'Demo Foam', phone: '03-1' } }] });
    expect((await boss.look('sku_prices', { search: 'AKKA-FIRM MATT (K)', suppliers: true })).skus[0].suppliers).toEqual([{ supplier: 'Demo Foam', main: 'Yes', their_code: 'AK1', price: 'RM 1,200.50', lead_days: 14, smallest_order: 2, phone: '03-1' }]);
    expect((await boss.look('sku_prices', { suppliers: true })).refused).toMatch(/five or fewer/);
  });

  it('is only for those who can open Maintain', async () => {
    for (const who of ['sales', 'mkt']) {
      const p = await app(who);
      expect((await p.look('sku_prices')).refused).toBeTruthy();
      expect((await p.look('edit_skus', { items: [{ sku: 'ARIA', size: 'King', selling_price_rm: 1 }] })).refused).toBeTruthy();
    }
  });
});

describe('setting prices', () => {
  it('sets many sofa prices in one go, each SKU saved whole', async () => {
    const boss = await app('boss');
    const was = await booqit('1A(LHF)');
    const ask = await boss.propose('edit_skus', { items: [
      { sku: 'BOOQIT', compartment: '1a', seat_size: 'all', selling_price_rm: 2090 },
      { sku: 'BOOQIT', compartment: '1A LHF', seat_size: '28', fabric_price: 'Price 3 (HL)', selling_price_rm: 2490.5 },
      { sku: 'BOOQIT-1NA', compartment: '1NA', seat_size: '24"', fabric_price: 'Price 5 (FL)', selling_price_rm: 0 },
    ] });
    expect(ask.shown).toContain('BOOQIT 1A(LHF), seat 24″, Price 2: RM 1,990 → RM 2,090');
    expect(ask.shown).toContain('BOOQIT 1A(RHF), seat 28″, Price 2: RM 1,990 → RM 2,090');
    expect(ask.shown).toContain('BOOQIT 1A(LHF), seat 28″, Price 3 (HL): no price, not sold → RM 2,490.50');
    expect(ask.shown).toContain('BOOQIT 1NA, seat 24″, Price 5 (FL): RM 2,490 → no price, not sold');
    expect(ask.shown).toContain('What has no price is not sold in those fabrics, and does not show on the tablets.');
    expect(writes()).toEqual([]);
    expect(await ask.yes()).toMatch(/^Done/);
    expect(writes().map((w) => w.path)).toEqual([was.id, (await booqit('1A(RHF)')).id, (await booqit('1NA')).id].map((id) => `/mfg-products/${id}`));
    const [first, , last] = writes().map((w) => (w.body as any).seatHeightPrices);
    expect(first).toEqual([
      { height: '24', tier: 'PRICE_2', sellingPriceSen: 209000 }, { height: '24', tier: 'PRICE_4', sellingPriceSen: 299000 }, { height: '28', tier: 'PRICE_2', sellingPriceSen: 209000 }, { height: '28', tier: 'PRICE_4', sellingPriceSen: 299000 },
      { height: '28', tier: 'PRICE_3', sellingPriceSen: 249050 },
    ]);
    // A price taken away stays as a slot that says so: Houzs would put a missing one back.
    expect(last).toContainEqual({ height: '24', tier: 'PRICE_4', sellingPriceSen: null });
    expect((await boss.look('sku_prices', { search: 'booqit-1a(lhf)', seat_size: '28' })).skus[0].prices).toEqual({ 'seat 28″': 'P2 RM 2,090; P3 (HL) RM 2,490.50; P5 (FL) RM 2,990; P1, P4 (HTL), P6 (FTL) no price, not sold' });
  });

  it('says it when a blank price is really the other hand\'s', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_skus', { items: [{ sku: 'NORDA', compartment: '1A(RHF)', seat_size: '30', selling_price_rm: 0 }] });
    expect(ask.shown).toContain('RM 1,590 → blank, sells at RM 1,590 (its other hand\'s price)');
    expect((await boss.look('sku_prices', { search: 'NORDA-1NA', seat_size: '36' })).skus[0].prices).toEqual({ 'seat 36″': 'no price, not sold' });
  });

  it('sets a price, a PWP price, a name and a branding on a SKU with one price', async () => {
    const boss = await app('boss');
    instead['PATCH /mfg-products/mfg-demo-aria-k'] = () => ({ ok: true, changed: 1 });
    instead['PATCH /mfg-products/mfg-demo-aria-q'] = () => ({ ok: true, changed: 1 });
    instead['PATCH /mfg-products/mfg-demo-aria-sk'] = () => ({ ok: true, changed: 1 });
    const ask = await boss.propose('edit_skus', { items: [{ sku: 'ARIA', size: 'All sizes', selling_price_rm: 3190, pwp_price_rm: 0, branding: '' }, { sku: 'ARIA-(Q)', new_name: 'ARIA BEDFRAME (Q)' }] });
    expect(ask.shown).toContain('ARIA King, selling price, Price 2: RM 2,990 → RM 3,190');
    expect(ask.shown).toContain('ARIA King, PWP price, Price 2: RM 1,490 → none');
    expect(ask.shown).toContain('ARIA Queen, name: ARIA BEDFRAME QUEEN → ARIA BEDFRAME (Q)');
    await ask.yes();
    expect(patches()).toEqual([
      ['PATCH', '/mfg-products/mfg-demo-aria-k', { sellPriceSen: 319000, pwpPriceSen: 0, branding: null }],
      ['PATCH', '/mfg-products/mfg-demo-aria-q', { sellPriceSen: 319000, pwpPriceSen: 0, branding: null, name: 'ARIA BEDFRAME (Q)' }],
      ['PATCH', '/mfg-products/mfg-demo-aria-sk', { sellPriceSen: 319000, pwpPriceSen: 0, branding: null }],
    ]);
  });

  it('sets a bedframe\'s price at each level by its name, in one save', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_skus', { items: [
      { sku: 'ARIA', size: 'King', fabric_price: 'Price 4 (HTL)', selling_price_rm: 3990, pwp_price_rm: 1990 }, { sku: 'ARIA', size: 'King', fabric_price: 'Price 5 (FL)', pwp_price_rm: 0 },
    ] });
    expect(ask.shown).toContain('ARIA King, selling price, Price 4 (HTL): no price, not sold → RM 3,990');
    expect(ask.shown).toContain('ARIA King, PWP price, Price 5 (FL): RM 2,490 → none');
    await ask.yes();
    expect(patches()).toEqual([['PATCH', '/mfg-products/mfg-demo-aria-k', { posTierPrices: { PRICE_HTL: { sellingPriceSen: 399000, pwpPriceSen: 199000 }, PRICE_4: { pwpPriceSen: null } } }]]);
    expect((await boss.look('sku_prices', { search: 'ARIA-(K)' })).skus[0].prices).toMatchObject({ 'Price 4 (HTL)': 'RM 3,990, with a PWP voucher RM 1,990', 'Price 5 (FL)': 'RM 4,590' });
  });

  it('asks which one is meant, and refuses what the screen has no cell for', async () => {
    const boss = await app('boss');
    const why = (item: object) => boss.refused('edit_skus', { items: [item] });
    expect(await why({ sku: 'BOOQIT', selling_price_rm: 1 })).toMatch(/Say which compartment of BOOQIT: 1A\(LHF\)/);
    expect(await why({ sku: 'BOOQIT', compartment: '9Z', seat_size: '24', selling_price_rm: 1 })).toMatch(/has no compartment 9Z/);
    expect(await why({ sku: 'BOOQIT', compartment: 'CNR', selling_price_rm: 1 })).toBe('Say which seat size of BOOQIT: 24″, 28″, or "all".');
    expect(await why({ sku: 'BOOQIT', compartment: 'CNR', seat_size: '99', selling_price_rm: 1 })).toMatch(/There is no seat size 99/);
    expect(await why({ sku: 'BOOQIT', compartment: 'CNR', pwp_price_rm: 1 })).toMatch(/its PWP price is on its combos/);
    expect(await why({ sku: 'ARIA', selling_price_rm: 1 })).toMatch(/ARIA comes in King, Queen, Super King. Say which size/);
    expect(await why({ sku: 'ARIA', size: 'King', seat_size: '24', selling_price_rm: 1 })).toMatch(/is not a sofa/);
    expect(await why({ sku: 'AKKA-FIRM', size: 'King', fabric_price: 'Price 5 (FL)', selling_price_rm: 1 })).toBe('AKKA-FIRM King has one selling price, whatever the fabric.');
    expect(await why({ sku: 'ARIA', size: 'All sizes', new_code: 'X' })).toMatch(/A name or a code is for one/);
    expect(await why({ sku: 'ARIA', size: 'King', new_code: 'aria-(q)' })).toMatch(/ARIA BEDFRAME QUEEN has the code ARIA-\(Q\) already/);
    expect(await why({ sku: 'ARIA', size: 'King' })).toMatch(/Say what to change on ARIA King/);
    expect(await why({ sku: 'ARIA', size: 'King', selling_price_rm: 2990 })).toBe('Nothing to change: it already says this.');
    expect(writes()).toEqual([]);
  });

  it('warns of a seat size that is not sold and of a sofa code that stops working', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_skus', { items: [{ sku: 'BOOQIT', compartment: 'CNR', seat_size: '32', selling_price_rm: 1590 }, { sku: 'BOOQIT-STOOL', new_code: 'STOOL-9' }] });
    expect(ask.shown).toContain('Not sold yet: BOOQIT at seat 32″.');
    expect(ask.shown).toContain('the tablet no longer finds this one');
  });

  it('stops at the first one Houzs refuses, and says what was saved', async () => {
    const boss = await app('boss');
    instead['PATCH /mfg-products/mfg-demo-aria-k'] = () => ({ ok: true });
    instead['PATCH /mfg-products/mfg-demo-aria-q'] = () => Response.json({ error: 'duplicate_code', reason: 'Another SKU already uses that code.' }, { status: 409 });
    expect(await (await boss.propose('edit_skus', { items: [{ sku: 'ARIA', size: 'All sizes', selling_price_rm: 1 }] })).yes()).toBe('This much was done: ARIA King is saved. Then it stopped. Another SKU already uses that code.');
  });

  it('deletes SKUs, keeps the ones in use, and wipes more only when told to', async () => {
    const boss = await app('boss');
    instead['DELETE /mfg-products/mfg-demo-pillow'] = () => new Response(null, { status: 204 });
    instead['DELETE /mfg-products/mfg-demo-akka-k'] = (_b, url) => (url.searchParams.get('force') ? new Response(null, { status: 204 }) : Response.json({ error: 'sku_in_use', reason: '“AKKA-FIRM MATT (K)” is used in a sales order (2990-SO-1) and can’t be deleted.' }, { status: 409 }));
    const ask = await boss.propose('delete_skus', { skus: [{ sku: 'CONTOUR-PILLOW' }, { sku: 'AKKA-FIRM', size: 'King' }] });
    expect(ask.shown).toContain('CONTOUR-PILLOW, Contour pillow');
    expect(await ask.yes()).toMatch(/^Done.*Not deleted: AKKA-FIRM MATT \(K\): “AKKA-FIRM MATT \(K\)” is used in a sales order/);
    expect(await (await boss.propose('delete_skus', { skus: [{ sku: 'AKKA-FIRM', size: 'King' }] })).yes()).toMatch(/^Nothing was changed/);
    const wipe = await boss.propose('delete_skus', { skus: [{ sku: 'AKKA-FIRM', size: 'King' }], with_stock_and_suppliers: true });
    expect(wipe.shown).toContain('stock records and supplier prices in Houzs are wiped too');
    await wipe.yes();
    expect(writes().at(-1)!.path).toBe('/mfg-products/mfg-demo-akka-k?force=true');
  });
});

describe('fabrics', () => {
  it('shows a series, its fabrics and the add-on, with what is to come', async () => {
    const boss = await app('boss');
    const all = await boss.look('fabric_prices');
    expect(all.series).toContainEqual({ series: 'NAPPA-FL', fabrics: 2, sofas_sell_at: 'Price 5 (FL)', bedframes_sell_at: 'Price 5 (FL)' });
    expect(all.fabrics).toBeUndefined();
    expect(all.add_on_amounts).toEqual({ 'Sofa, Add-on A': '+RM 125', 'Sofa, Add-on B': '+RM 250', 'Bedframe, Add-on A': '+RM 125', 'Bedframe, Add-on B': '+RM 250' });
    expect(all.series_add_on).toContainEqual({ series: 'EZ', sofa: 'Add-on A', bedframe: 'Add-on A' });
    expect(all.changes_to_come).toEqual([
      { starts_on: inDays(5), what: 'Sofa Full Fabric', change: 'Price: +RM 250 → +RM 300' }, { starts_on: inDays(20), what: 'BOOQIT', change: 'Add-on A: the standard amount → +RM 300; Add-on B: the standard amount → the standard amount' },
      { starts_on: inDays(10), what: 'CG', change: 'Sofa: No add-on → Add-on A' }, { starts_on: inDays(10), what: 'Standard amounts', change: 'Sofa, Add-on A: +RM 125 → +RM 150' },
    ]);
    expect(all.changes_already_made).toHaveLength(1);
    expect((await boss.look('fabric_prices', { search: 'lhl' })).fabrics[0]).toEqual({ code: 'LHL-01', description: 'LHL-01 Pearl', series: 'NAPPA-HL', sofas_sell_at: 'Price 3 (HL)', bedframes_sell_at: 'Price 3 (HL)', bedframe_cost: 'Price 2' });
  });

  it('moves a whole series to another price, and only when it differs', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_fabrics', { items: [{ series: 'NAPPA-HL', sofas_sell_at: 'Price 5 (FL)' }] });
    expect(ask.shown).toContain('NAPPA-HL (2 fabrics), sofas sell at: Price 3 (HL) → Price 5 (FL)');
    // Nobody has set a bedframe's level on it, so that one goes along.
    expect(ask.shown).toContain('NAPPA-HL (2 fabrics), bedframes sell at: Price 3 (HL) → Price 5 (FL)');
    await ask.yes();
    expect(patches()).toEqual([['PATCH', '/fabric-tracking/pos-sofa-tier', { ids: ['demo-fabric-LHL-01', 'demo-fabric-LHL-02'], tier: 'PRICE_4' }]]);
    expect(await boss.look('fabric_prices', { search: 'NAPPA-HL' })).toMatchObject({ series: [{ sofas_sell_at: 'Price 5 (FL)' }] });
    expect(await boss.refused('edit_fabrics', { items: [{ series: 'NAPPA-HL', sofas_sell_at: 'Price 5 (FL)' }] })).toBe('Nothing to change: it already says this.');
    // The sofa in it now sells at the leather price.
    expect((await boss.look('product_details', { product: 'BOOQIT', fabric: 'NAPPA-HL', colour: 'LHL-01', seat_size: '28' })).compartments.find((c: any) => c.code === '1NA')['seat 28″']).toBe('RM 2,490');
  });

  it('keeps what a bedframe in a fabric sells at apart from what a sofa does', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_fabrics', { items: [{ series: 'NAPPA-HL', sofas_sell_at: 'Price 4 (HTL)', bedframes_sell_at: 'Price 3 (HL)' }] });
    expect(ask.shown).toContain('sofas sell at: Price 3 (HL) → Price 4 (HTL)');
    expect(ask.shown).not.toContain('bedframes sell at'); // as it is already
    await ask.yes();
    // Saved all the same: left out, it would follow the sofa's.
    expect(patches().map(([, , body]) => body)).toEqual([
      { ids: ['demo-fabric-LHL-01', 'demo-fabric-LHL-02'], tier: 'PRICE_HTL' }, { ids: ['demo-fabric-LHL-01', 'demo-fabric-LHL-02'], tier: 'PRICE_3', category: 'BEDFRAME' },
    ]);
    expect((await boss.look('fabric_prices', { search: 'LHL-01' })).fabrics[0]).toMatchObject({ sofas_sell_at: 'Price 4 (HTL)', bedframes_sell_at: 'Price 3 (HL)' });
  });

  it('edits the words of a fabric, one save each', async () => {
    const boss = await app('boss');
    for (const part of ['series', 'description', 'supplier-code', 'tier']) instead[`PATCH /fabric-tracking/demo-fabric-CG-001/${part}`] = () => ({ ok: true });
    const ask = await boss.propose('edit_fabrics', { items: [{ fabric: 'CG-001', new_series: 'COGNAC', description: '', supplier_code: 'S-9', bedframe_cost: 'Price 1' }] });
    expect(ask.shown).toContain('CG-001, description: CG-001 Pearl → empty');
    await ask.yes();
    expect(patches().map(([, path, body]) => [path, body])).toEqual([
      ['/fabric-tracking/demo-fabric-CG-001/series', { series: 'COGNAC' }], ['/fabric-tracking/demo-fabric-CG-001/description', { description: null }], ['/fabric-tracking/demo-fabric-CG-001/supplier-code', { supplierCode: 'S-9' }],
      ['/fabric-tracking/demo-fabric-CG-001/tier', { field: 'bedframePriceTier', tier: 'PRICE_1' }],
    ]);
    expect(await boss.refused('edit_fabrics', { items: [{ series: 'CG', description: 'x' }] })).toMatch(/for one fabric: name the fabric/);
    expect(await boss.refused('edit_fabrics', { items: [{ sofas_sell_at: 'Price 2' }] })).toMatch(/Give a fabric or a series/);
  });

  it('deletes a fabric, or says why it cannot be', async () => {
    const boss = await app('boss');
    instead['DELETE /fabric-tracking/demo-fabric-CG-001'] = () => Response.json({ error: 'fabric_in_use', reason: 'Fabric is referenced by a product or PO; remove those links first.' }, { status: 409 });
    expect(await (await boss.propose('delete_fabrics', { fabrics: ['CG-001'] })).yes()).toBe('Nothing was changed. CG-001: Fabric is referenced by a product or PO; remove those links first.');
  });
});

describe('the Fabric Add-on', () => {
  it('sets amounts, series, a product\'s own and a compartment\'s, today', async () => {
    const boss = await app('boss');
    instead['GET /fabric-tier-addon/special'] = () => [{ modelId: 'demo-model-booqit', modelName: 'BOOQIT', tier2Delta: 300, tier3Delta: null }];
    for (const w of ['PATCH /fabric-tier-addon', 'PATCH /fabric-library/CG/tier', 'DELETE /fabric-tier-addon/special/demo-model-booqit', 'PUT /fabric-tier-addon/compartment-special']) instead[w] = () => ({ ok: true });
    const ask = await boss.propose('set_fabric_add_on', {
      sofa_add_on_a_rm: 150, series: [{ series: 'CG', sofa: 'Add-on B', bedframe: 'No add-on' }], own_amounts: [{ product: 'BOOQIT', back_to_standard: ['Add-on A'] }, { compartment: 'CNR', add_on_a_rm: 0 }],
    });
    expect(ask.shown).toContain('Sofa, Add-on A: +RM 125 → +RM 150');
    expect(ask.shown).toContain('CG, sofa: No add-on → Add-on B');
    expect(ask.shown).toContain('BOOQIT, Add-on A: +RM 300 → the standard amount');
    expect(ask.shown).toContain('CNR, Add-on A: the standard amount → +RM 0');
    await ask.yes();
    expect(patches()).toEqual([
      ['PATCH', '/fabric-tier-addon', { ...AMOUNTS, sofaTier2Delta: 150 }], ['PATCH', '/fabric-library/CG/tier', { field: 'sofaTier', tier: 'PRICE_3' }],
      ['DELETE', '/fabric-tier-addon/special/demo-model-booqit', undefined], ['PUT', '/fabric-tier-addon/compartment-special', { compartmentId: 'CNR', tier2Delta: 0, tier3Delta: null }],
    ]);
  });

  it('starts it on a later day, against the prices of that day', async () => {
    const boss = await app('boss');
    instead['POST /upgrade-prices'] = () => ({ ok: true });
    const starts_on = inDays(12);
    const ask = await boss.propose('set_fabric_add_on', { starts_on, sofa_add_on_a_rm: 200, series: [{ series: 'CG', sofa: 'No add-on' }], own_amounts: [{ product: 'BOOQIT', add_on_a_rm: 400 }] });
    expect(await boss.refused('set_fabric_add_on', { own_amounts: [{ product: 'BOOQIT', add_on_a_rm: 400 }, { product: 'booqit', add_on_b_rm: 500 }] })).toMatch(/BOOQIT is in own_amounts twice/);
    // By then Add-on A is RM 150 already, and CG carries it.
    expect(ask.shown).toContain('Sofa, Add-on A: +RM 150 → +RM 200');
    expect(ask.shown).toContain('CG, sofa: Add-on A → No add-on');
    expect(ask.shown).toContain(`It starts by itself on ${starts_on}.`);
    await ask.yes();
    expect(writes().map((w) => w.body)).toEqual([
      { kind: 'amounts', ref: '', startsOn: starts_on, changes: { ...AMOUNTS, sofaTier2Delta: 200 } }, { kind: 'series', ref: 'CG', startsOn: starts_on, changes: { sofaTier: 'PRICE_1' } },
      { kind: 'model', ref: 'demo-model-booqit', startsOn: starts_on, changes: { tier2Delta: 400, tier3Delta: null } },
    ]);
    expect(await boss.refused('set_fabric_add_on', { starts_on: '2026-01-01', sofa_add_on_a_rm: 1 })).toMatch(/has passed/);
    instead['GET /upgrade-prices'] = () => ({ prices: [], changes: [] });
    expect(await boss.refused('set_fabric_add_on', { starts_on, sofa_add_on_a_rm: 1 })).toMatch(/can only start today/);
    expect(seen.some((s) => s.path === '/upgrade-prices')).toBe(true);
  });

  it('cancels a change that has not started', async () => {
    const boss = await app('boss');
    instead['DELETE /upgrade-prices/s1'] = () => ({ ok: true });
    const ask = await boss.propose('cancel_price_change', { change: 'CG' });
    expect(ask.shown).toContain('Sofa: No add-on → Add-on A');
    await ask.yes();
    expect(writes().map((w) => w.path)).toEqual(['/upgrade-prices/s1']);
    expect(await boss.refused('cancel_price_change', { change: 'Standard amounts', starts_on: '2026-10-01' })).toMatch(/No price change to come on 2026-10-01 matches/);
  });
});
