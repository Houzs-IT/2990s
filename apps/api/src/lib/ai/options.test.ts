import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, screen, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

const inDays = (n: number): string => new Date(Date.now() + 8 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
const options = async (id: string): Promise<any> => (await screen('GET', `/product-models/${id}`)).model.allowed_options;
const lists = async (): Promise<any> => (await screen('GET', '/maintenance-config/resolved?scope=master')).data;
const saved = (): any => writes().find((w) => w.path === '/maintenance-config/changes')?.body;

describe('looking', () => {
  it('lists every product, and shows one with what is on and off', async () => {
    const boss = await app('boss');
    const all = await boss.look('product_options', { category: 'Sofa' });
    expect(all).toMatchObject({ total: 3, products: [{ name: 'BOOQIT', category: 'Sofa', on_the_pos: 'Yes', skus: 11, photo: 'No' }, { name: 'LINEA' }, { name: 'NORDA' }] });
    const sofa = await boss.look('product_options', { product: 'BOOQIT', fabric: 'NAPPA-HL' });
    expect(sofa).toMatchObject({
      sizes: { on: ['24', '28'] }, compartments: { off: ['L(LHF)', 'L(RHF)', '7FT', '6FT', '5FT', '4FT', 'CURVE'] }, compartments_without_a_sku: ['L(LHF)', 'L(RHF)', '7FT', '6FT', '5FT', '4FT', 'CURVE'], complete_without_arms: 'Off',
      special_add_ons: { on: ['Sofa Full Fabric', 'Separate Backrest Packing'] }, sofa_accessories: { on: ['Back cushion', 'Sand back', 'Long pillow (12"x24")', 'Arm rest'] }, needed_to_order: { off: ['Arm rest', 'Back cushion', 'Back support', 'Lumbar pillow'] },
      colours: { on: ['LHL-01 Pearl', 'LHL-02 Sand'] },
    });
    expect(sofa.fabrics).toContain('CG: 4 of 4 on');
    expect(sofa.fabrics).toContain('BF: 0 of 17 on');
    expect(await boss.look('product_options', { product: 'AKKA-FIRM' })).toMatchObject({ category: 'Mattress', sizes: { on: ['Queen', 'King'] } });
    expect(await boss.look('product_options', { product: 'Back cushion' })).toMatchObject({ on_the_sofa: 'On', goes: 'Back cushion', sofas_that_offer_it: ['BOOQIT', 'LINEA'] });
    expect(await boss.look('product_options', { product: 'Square pillow' })).toMatchObject({ on_the_sofa: 'Off', show_in_pos: 'On', note: 'No colour is ticked, so it comes in every one.' });
    expect((await (await app('sales')).look('product_options')).refused).toBeTruthy();
  });
});

describe('one product\'s switches', () => {
  it('turns options on and off, and leaves the rest as it was', async () => {
    const boss = await app('boss');
    const before = await options('demo-model-booqit');
    const ask = await boss.propose('edit_product_options', { products: ['booqit'], turn_on: { sizes: ['30"'], fabrics: ['BF'] }, turn_off: { colours: ['CG-002'], leg_heights: ['6'] } });
    expect(ask.shown).toBe('Change the options of BOOQIT. Sizes 30: Off → On. Leg heights 6: On → Off. Fabrics CG-002 Sand: On → Off. Fabrics BF (all 17 colours): Off → On. Also put on the POS, because a sofa here offers it: Long pillow (12"x24").');
    expect(writes()).toEqual([]);
    expect(await ask.yes()).toMatch(/^Done/);
    const after = await options('demo-model-booqit');
    expect(after.sizes).toEqual(['24', '28', '30']);
    expect(after.leg_heights).toEqual([]);
    expect(after.fabrics).toHaveLength(before.fabrics.length - 1 + 17);
    expect({ ...after, sizes: 0, leg_heights: 0, fabrics: 0 }).toEqual({ ...before, sizes: 0, leg_heights: 0, fabrics: 0 });
    expect(await boss.refused('edit_product_options', { products: ['BOOQIT'], turn_on: { sizes: ['30'] } })).toMatch(/Nothing to change: this product is set this way already/);
  });

  it('keeps what it does not know', async () => {
    const boss = await app('boss');
    await (await boss.propose('edit_product_options', { products: ['AKKA-FIRM'], turn_off: { sizes: ['Queen'] } })).yes();
    expect(await options('demo-model-akka')).toEqual({ sizes: ['K'], thickness: '31' });
    expect(await boss.refused('edit_product_options', { products: ['AKKA-FIRM'], turn_off: { sizes: ['King'] } })).toMatch(/At least one of the sizes of AKKA-FIRM has to stay on/);
  });

  it('makes a compartment\'s SKU for one sofa, and says it has no price', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_product_options', { products: ['BOOQIT'], turn_on: { compartments: ['L LHF'] } });
    expect(ask.shown).toContain('Houzs makes a new SKU, BOOQIT-L(LHF), without a price');
    instead['PATCH /product-models/demo-model-booqit'] = () => ({ model: {}, autoCreatedSkus: ['BOOQIT-L(LHF)'], autoCreateFailed: [] });
    expect(await ask.yes()).toContain('New SKUs without a price: BOOQIT-L(LHF).');
    expect((writes()[0]!.body as any).allowedOptions.compartments).toContain('L(LHF)');
  });

  it('asks each sofa for a kind it offers, and drops the kind with its last piece', async () => {
    const boss = await app('boss');
    expect(await boss.refused('edit_product_options', { products: ['LINEA'], turn_on: { needed_to_order: ['Lumbar pillow'] } })).toMatch(/LINEA offers no lumbar pillow, so it cannot need one/);
    await (await boss.propose('edit_product_options', { products: ['LINEA'], turn_on: { needed_to_order: ['Arm rest', 'Back cushion'] }, complete_without_arms: true })).yes();
    expect(await options('demo-model-linea')).toMatchObject({ sofa_accessories_needed: ['arm', 'back'], arms_optional: true });
    const ask = await boss.propose('edit_product_options', { products: ['LINEA'], turn_off: { sofa_accessories: ['Arm rest'] } });
    expect(ask.shown).toContain('Sofa Accessories Arm rest: On → Off. Needed to order: Arm rest, Back cushion → Back cushion.');
    await ask.yes();
    expect((await options('demo-model-linea')).sofa_accessories_needed).toEqual(['back']);
  });

  it('puts a piece on the POS with the sofa that starts to offer it', async () => {
    const boss = await app('boss');
    const row = (await screen('GET', '/mfg-products?category=FABRIC_ACCESSORY')).products.find((p: any) => p.model_id === 'demo-model-long-pillow');
    await screen('PATCH', `/mfg-products/${row.id}`, { posActive: false });
    const ask = await boss.propose('edit_product_options', { products: ['LINEA'], turn_on: { sofa_accessories: ['Long pillow'] } });
    expect(ask.shown).toContain('Also put on the POS, because a sofa here offers it: Long pillow (12"x24").');
    await ask.yes();
    expect((await screen('GET', '/mfg-products?category=FABRIC_ACCESSORY')).products.find((p: any) => p.id === row.id).pos_active).toBe(true);
  });

  it('sets where an accessory goes, takes it off the sofa, and shows or hides it', async () => {
    const boss = await app('boss');
    const arm = await boss.propose('edit_product_options', { products: ['Arm rest'], arm_width_cm: 25 });
    expect(arm.shown).toContain('Where it goes: Extra arm, 20 cm wide → Extra arm, 25 cm wide.');
    await arm.yes();
    expect(await options('demo-model-arm')).toEqual({ placement: { role: 'arm', armWidthCm: 25 } });
    expect(await boss.refused('edit_product_options', { products: ['Back cushion'], arm_width_cm: 25 })).toMatch(/does not go on as an arm/);
    expect(await boss.refused('edit_product_options', { products: ['Back cushion'], show_in_pos: false })).toMatch(/it has no Show in POS switch: it is sold with each sofa/);
    expect(await boss.refused('edit_product_options', { products: ['Back cushion'], turn_on: { fabrics: ['CG'] } })).toMatch(/it comes in the sofa's colours/);

    const off = await boss.propose('edit_product_options', { products: ['Sand back'], on_the_sofa: false, show_in_pos: false, turn_on: { fabrics: ['CG'] } });
    expect(off.shown).toContain('Fabrics CG (all 4 colours): Off → On. On the sofa: On → Off. Show in POS: On → Off.');
    await off.yes();
    expect(await options('demo-model-sand-back')).toMatchObject({ on_sofa: false, fabrics: ['CG-001', 'CG-002', 'CG-003', 'CG-004'] });
    expect(await boss.look('product_options', { product: 'Sand back' })).toMatchObject({ show_in_pos: 'Off' });
    expect(await boss.look('product_options', { product: 'Throw blanket' })).toMatchObject({ show_in_pos: 'Off' });
    await (await boss.propose('edit_product_options', { products: ['Throw blanket'], show_in_pos: true })).yes();
    expect(await boss.look('product_options', { product: 'Throw blanket' })).toMatchObject({ show_in_pos: 'On' });
  });

  it('says why a switch is not one of this product\'s', async () => {
    const boss = await app('boss');
    const why = (args: object) => boss.refused('edit_product_options', args);
    expect(await why({ products: ['AKKA-FIRM'], turn_on: { compartments: ['CNR'] } })).toBe('AKKA-FIRM is a mattress, so it has no compartments.');
    expect(await why({ products: ['BOOQIT'], show_in_pos: false })).toMatch(/has no Show in POS switch\. Its sizes and compartments decide/);
    expect(await why({ products: ['ARIA'], on_the_sofa: true })).toBe('ARIA is a bedframe. Only a Sofa Accessory goes on a sofa.');
    expect(await why({ products: ['BOOQIT'], turn_on: { fabrics: ['EMBRACE'] } })).toMatch(/No fabrics switch matches "EMBRACE"\. There are: CG, EZ, BF/);
    expect(await why({ products: ['BOOQIT'], turn_on: { fabrics: ['CG'] }, turn_off: { colours: ['CG-001'] } })).toMatch(/is in both turn_on and turn_off/);
    expect(await why({ products: ['BOOQIT'] })).toBe('Say what to turn on or off.');
    // 2 is not 12, though 12 has a 2 in it.
    expect(await why({ products: ['ARIA'], turn_on: { divan_heights: ['2'] } })).toBe('No divan heights switch matches "2". There are: 4, 5, 6, 8, 10, 12, 14, 16.');
    expect(await why({ turn_on: { fabrics: ['CG'] } })).toMatch(/Say which products/);
  });
});

describe('many products at once', () => {
  it('changes a whole category, each product from its own options, and names what stays off', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_product_options', { every_product_in: 'Sofa', except: ['NORDA'], turn_on: { sizes: ['30'], compartments: ['STOOL'] } });
    expect(ask.shown).toContain('Change the options of 2 products. Sizes 30: Off for BOOQIT, LINEA → On.');
    expect(ask.shown).toContain('STOOL stays off on LINEA, which has no SKU for it');
    expect(await ask.yes()).toMatch(/^Done/);
    expect((await options('demo-model-booqit')).sizes).toEqual(['24', '28', '30']);
    expect((await options('demo-model-linea')).compartments).not.toContain('STOOL');
    expect((await options('demo-model-norda')).sizes).toEqual(['26', '30', '36']);
  });

  it('hides accessories by their SKUs, not by retiring them', async () => {
    const boss = await app('boss');
    await (await boss.propose('edit_product_options', { products: ['PROTECTOR-K', 'PROTECTOR-Q'], show_in_pos: false })).yes();
    expect(writes().map((w) => [w.path, w.body])).toEqual([['/mfg-products/mfg-demo-protector-k', { posActive: false }], ['/mfg-products/mfg-demo-protector-q', { posActive: false }]]);
    expect((await boss.look('product_options', { product: 'PROTECTOR-K' })).show_in_pos).toBe('Off');
  });

  it('says which were saved when Houzs refuses one', async () => {
    const boss = await app('boss');
    instead['PATCH /product-models/demo-model-norda'] = () => Response.json({ error: 'forbidden', reason: 'Not this one today.' }, { status: 403 });
    expect(await (await boss.propose('edit_product_options', { every_product_in: 'Sofa', turn_on: { sizes: ['32'] } })).yes()).toMatch(/^This much was done: (BOOQIT is saved; LINEA|LINEA is saved; BOOQIT) is saved\. Then it stopped\. Not this one today\.$/);
  });
});

describe('the option lists', () => {
  it('reads them, and one list\'s history', async () => {
    const boss = await app('boss');
    const all = await boss.look('option_lists');
    expect(all['Divan heights']).toContain('10, +RM 125');
    expect(all['Mattress sizes']).toEqual(['Q, 5FT, 152X190CM', 'K, 6FT, 183X190CM']);
    expect(all['Sofa compartments']).toContain('CNR, Corner');
    const cfg = await lists();
    instead['GET /maintenance-config/history'] = () => ({ history: [
      { config: { ...cfg, gaps: ['4', '5'] }, effectiveFrom: inDays(9), createdAt: '2026-12-20T02:00:00Z', notes: '', isPending: true },
      { config: { ...cfg, gaps: ['4'], sofaSizes: [] }, effectiveFrom: '2026-12-01', createdAt: '2026-12-01T02:00:00Z', notes: '', isPending: false },
      { config: { ...cfg, gaps: ['4'] }, effectiveFrom: '2026-11-01', createdAt: '2026-11-01T02:00:00Z', notes: 'First', isPending: false },
    ] });
    expect((await boss.look('option_lists', { list: 'Mattress gaps', history: true })).versions).toEqual([{ from: inDays(9), saved: '2026-12-20', waiting: 'Yes', entries: ['4', '5'] }, { from: '2026-11-01', saved: '2026-11-01', note: 'First', entries: ['4'] }]);
  });

  it('adds, prices, moves and switches off, and sends every list back whole', async () => {
    const boss = await app('boss');
    const cfg = await lists();
    instead['POST /maintenance-config/changes'] = () => ({ ok: true });
    const ask = await boss.propose('edit_option_list', { list: 'Divan heights', add: [{ name: '18"', price_rm: 750 }], change: [{ name: '8', price_rm: 50, position: 1 }, { name: '16', on: false }] });
    expect(ask.shown).toContain('8, place in the list: 4 → 1');
    expect(ask.shown).toContain('Divan heights: 8 → 8, +RM 50.');
    expect(ask.shown).toContain('Divan heights: 16, +RM 500 → 16, +RM 500, off.');
    expect(ask.shown).toContain('New in Divan heights: empty → 18", +RM 750');
    expect(ask.shown).toContain('1 product that has it on stops offering 16.');
    await ask.yes();
    const { config, ...rest } = saved();
    expect(rest).toEqual({ scope: 'master', effectiveFrom: inDays(0) });
    expect(config.divanHeights.map((o: any) => o.value)).toEqual(['8', '4', '5', '6', '10', '12', '14', '16', '18"']);
    expect(config.divanHeights[0]).toMatchObject({ value: '8', sellingPriceSen: 5000, priceSen: 0 });
    expect(config.divanHeights.at(-1)).toEqual({ value: '18"', priceSen: 0, sellingPriceSen: 75000 });
    expect(config.divanHeights.at(-2).active).toBe(false);
    expect({ ...config, divanHeights: 0 }).toEqual({ ...cfg, divanHeights: 0 });
  });

  it('starts from the change that waits for that day, and warns of a later one', async () => {
    const boss = await app('boss');
    const cfg = await lists();
    instead['GET /maintenance-config/resolved'] = (_b, url) => (url.searchParams.get('asOf')
      ? { data: { ...cfg, gaps: ['4', '99'] }, effectiveFrom: inDays(5), hasPendingPriceChange: true, pendingEffectiveFrom: inDays(30) } : { data: cfg, effectiveFrom: '2026-01-01', hasPendingPriceChange: true, pendingEffectiveFrom: inDays(5) });
    instead['POST /maintenance-config/changes'] = () => ({ ok: true });
    const ask = await boss.propose('edit_option_list', { list: 'Mattress gaps', add: [{ name: '21' }], starts_on: inDays(10) });
    expect(ask.shown).toContain(`waiting for ${inDays(30)}`);
    await ask.yes();
    expect(saved()).toMatchObject({ effectiveFrom: inDays(10), config: { gaps: ['4', '99', '21'] } });
    expect(await boss.refused('edit_option_list', { list: 'Mattress gaps', add: [{ name: '22' }], starts_on: inDays(-1) })).toMatch(/That day has passed/);
  });

  it('names what each list keeps', async () => {
    const boss = await app('boss');
    const why = (args: object) => boss.refused('edit_option_list', args);
    expect(await why({ list: 'Mattress gaps', add: [{ name: '4' }] })).toBe('Mattress gaps already has 4.');
    expect(await why({ list: 'Mattress gaps', add: [{ name: '40', price_rm: 10 }] })).toBe('Mattress gaps have no price.');
    expect(await why({ list: 'Sofa compartments', change: [{ name: 'CNR', price_rm: 10 }] })).toMatch(/priced for each sofa, in SKU Master/);
    expect(await why({ list: 'Sofa compartments', add: [{ name: '3A LHF' }] })).toMatch(/It has no spaces/);
    expect(await why({ list: 'Brandings', change: [{ name: '2990', dimensions: '1X1' }] })).toMatch(/Only bedframe and mattress sizes do/);
    expect(await why({ list: 'Mattress gaps', change: [{ name: '4', new_name: '4' }] })).toBe('Nothing to change: it already says this.');
  });

  it('renames a compartment only while nothing uses it, everywhere at once', async () => {
    const boss = await app('boss');
    expect(await boss.refused('edit_option_list', { list: 'Sofa compartments', change: [{ name: 'CNR', new_name: 'CORNER' }] })).toMatch(/CNR is part of the code of 1 SKU, so its own code cannot change/);
    const cfg = await lists();
    instead['GET /maintenance-config/resolved'] = () => ({ data: { ...cfg, sofaCompartments: [...cfg.sofaCompartments, '3A(LHF)', '3A(RHF)'] }, effectiveFrom: '2026-01-01', pendingEffectiveFrom: null });
    instead['POST /maintenance-config/sofa-compartments/rename'] = () => ({ ok: true, applied: true });
    instead['POST /maintenance-config/changes'] = () => ({ ok: true });
    await (await boss.propose('edit_option_list', { list: 'Sofa compartments', change: [{ name: '3A LHF', new_name: '3B(LHF)' }] })).yes();
    expect(writes().map((w) => [w.path, w.body])).toEqual([['/maintenance-config/sofa-compartments/rename', { from: '3A(LHF)', to: '3B(LHF)', apply: true }]]);
    // With more to change, the lists are saved after it, under the new code.
    await (await boss.propose('edit_option_list', { list: 'Sofa compartments', change: [{ name: '3A(RHF)', new_name: '3B(RHF)', description: 'Three seats' }] })).yes();
    expect(saved().config.sofaCompartments).toContain('3B(RHF)');
    expect(saved().config.sofaCompartments).not.toContain('3A(RHF)');
    expect(saved().config.sofaCompartmentMeta['3B(RHF)']).toEqual({ description: 'Three seats' });
  });

  it('tells how many products stop offering what is renamed or taken off', async () => {
    const boss = await app('boss');
    instead['POST /maintenance-config/changes'] = () => ({ ok: true });
    expect((await boss.propose('edit_option_list', { list: 'Sofa leg heights', change: [{ name: '6', new_name: '6.5' }] })).shown).toContain('3 products have 6 on, and stop offering it until 6.5 is turned on for them');
    const ask = await boss.propose('remove_from_option_list', { list: 'Sofa seat sizes', names: ['24', '20'] });
    expect(ask.shown).toContain('2 products offer 24 now, and stop.');
    await ask.yes();
    expect(saved().config.sofaSizes).not.toContain('24');
    expect(saved().config.sofaSizes).toContain('28');
  });

  it('starts an empty brand list from the brands in use', async () => {
    const boss = await app('boss');
    const cfg = await lists();
    instead['GET /maintenance-config/resolved'] = () => ({ data: { ...cfg, brandings: [] }, effectiveFrom: '2026-01-01', pendingEffectiveFrom: null });
    instead['POST /maintenance-config/changes'] = () => ({ ok: true });
    const ask = await boss.propose('edit_option_list', { list: 'Brandings', add: [{ name: 'HILTON' }] });
    expect(ask.shown).toContain('The list was empty, so the brands that products have go into it first: 2990.');
    await ask.yes();
    expect(saved().config.brandings).toEqual(['2990', 'HILTON']);
  });
});

describe('photos', () => {
  it('sends a photo to a product or a compartment, and takes it off', async () => {
    const boss = await app('boss');
    const photo_file = await boss.file('image/jpeg', 'sofa.jpg');
    instead['POST /product-models/demo-model-booqit/photo'] = () => ({ photoUrl: 'x' });
    const ask = await boss.propose('set_product_photo', { product: 'BOOQIT', photo_file });
    expect(ask.shown).toContain('"sofa.jpg"');
    await ask.yes();
    const form = writes()[0]!.body as FormData;
    const sent = form.get('file') as unknown as File;
    expect([sent.name, sent.type, sent.size]).toEqual(['sofa.jpg', 'image/jpeg', 7]);

    instead['POST /maintenance-config/sofa-compartments/1A(LHF)/photo'] = () => ({ photoUrl: 'x' });
    instead['POST /maintenance-config/sofa-compartments/1A%28LHF%29/photo'] = () => ({ photoUrl: 'x' });
    await (await boss.propose('set_product_photo', { compartment: '1a lhf', photo_file })).yes();
    expect(seen.at(-1)!.path).toMatch(/^\/maintenance-config\/sofa-compartments\/1A(\(|%28)LHF/);

    expect(await boss.refused('delete_product_photo', { compartment: '1A(LHF)' })).toMatch(/it shows its drawing/);
    expect(await boss.refused('delete_product_photo', { product: 'BOOQIT' })).toBe('BOOQIT has no photo.');
    expect(await boss.refused('set_product_photo', { photo_file })).toMatch(/Say whose photo/);

    const all = await screen('GET', '/product-models');
    const cfg = await lists();
    instead['GET /product-models'] = () => ({ ...all, models: all.models.map((m: any) => (m.id === 'demo-model-booqit' ? { ...m, photo_url: 'x' } : m)) });
    instead['GET /maintenance-config/resolved'] = () => ({ data: { ...cfg, sofaCompartmentMeta: { ...cfg.sofaCompartmentMeta, '1A(LHF)': { ...cfg.sofaCompartmentMeta?.['1A(LHF)'], imageKey: 'sofa-compartments/1.jpg' } } }, effectiveFrom: '2026-01-01', pendingEffectiveFrom: null });
    for (const at of ['/product-models/demo-model-booqit/photo', '/maintenance-config/sofa-compartments/1A(LHF)/photo', '/maintenance-config/sofa-compartments/1A%28LHF%29/photo']) instead[`DELETE ${at}`] = () => ({ ok: true });
    expect(await (await boss.propose('delete_product_photo', { product: 'BOOQIT' })).yes()).toBe('Done. Take the photo off BOOQIT.');
    expect(seen.at(-1)).toMatchObject({ method: 'DELETE', path: '/product-models/demo-model-booqit/photo' });
    const drawn = await boss.propose('delete_product_photo', { compartment: '1A(LHF)' });
    expect(drawn.shown).toContain('Its drawing');
    expect(await drawn.yes()).toMatch(/^Done/);
    expect(await boss.refused('set_product_photo', { product: 'BOOQIT', photo_file: await boss.file('application/pdf', 'a.pdf') })).toMatch(/not a photo/);
  });
});
