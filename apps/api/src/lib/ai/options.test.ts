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
    expect(await boss.look('product_options', { product: 'AKKA-FIRM' })).toMatchObject({ category: 'Mattress', sizes: { on: ['Queen', 'King', 'Super King'] } });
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
    await (await boss.propose('edit_product_options', { products: ['AKKA-FIRM'], turn_off: { sizes: ['Queen', 'Super King'] } })).yes();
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
    expect(all['Mattress sizes']).toEqual(['Q, 5FT, 152X190CM', 'K, 6FT, 183X190CM', 'SK, 200X200CM']);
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

/* Houzs keeps all the lists as one block, with a version of it for each day something changes. One that
   waits has every list as it was when it was made, and takes the place of the others on its day
   (owner 2026-12-27). These work on the practice lists, which are kept by the same rules. */
describe('a version of the lists that waits for a later day', () => {
  const [TODAY, FIRST, NEXT] = [inDays(0), inDays(30), inDays(60)];
  const on = async (day: string): Promise<any> => (await screen('GET', `/maintenance-config/resolved?scope=master&asOf=${day}`)).data;
  const plan = async (day: string, change: (cfg: any) => object): Promise<void> => {
    const cfg = await on(day);
    await screen('POST', '/maintenance-config/changes', { scope: 'master', config: { ...cfg, ...change(cfg) }, effectiveFrom: day });
  };
  const divan = (cfg: any, name: string): any => cfg.divanHeights.find((o: any) => o.value === name);
  const priced = (cfg: any, name: string, sellingPriceSen: number) => ({ divanHeights: cfg.divanHeights.map((o: any) => (o.value === name ? { ...o, sellingPriceSen } : o)) });
  const days = (): string[] => writes().filter((w) => w.path === '/maintenance-config/changes').map((w) => (w.body as any).effectiveFrom);

  it('gets a change of today as well, and keeps what was planned in it', async () => {
    const boss = await app('boss');
    await plan(FIRST, (cfg) => ({ ...priced(cfg, '10', 55500), gaps: [...cfg.gaps, '40'] }));
    const before = { today: await on(TODAY), first: await on(FIRST) };
    const ask = await boss.propose('edit_option_list', { list: 'Divan heights', add: [{ name: '18', price_rm: 490 }], change: [{ name: '12', price_rm: 300 }, { name: '16', on: false }, { name: '4', position: 2 }] });
    expect(ask.shown).toContain(`It also goes into the change that waits for ${FIRST}, so it still counts from that day on.`);
    expect(ask.shown).not.toContain('as already planned');
    expect(await ask.yes()).toMatch(/^Done/);
    // The later day first: when the save of today is refused, asking again finds it is still missing.
    expect(days()).toEqual([FIRST, TODAY]);
    const after = { today: await on(TODAY), first: await on(FIRST) };
    for (const cfg of [after.today, after.first]) {
      expect(cfg.divanHeights.map((o: any) => o.value)).toEqual(['5', '4', '6', '8', '10', '12', '14', '16', '18']);
      expect([divan(cfg, '18').sellingPriceSen, divan(cfg, '12').sellingPriceSen, divan(cfg, '16').active]).toEqual([49000, 30000, false]);
    }
    expect([divan(after.today, '10').sellingPriceSen, divan(after.first, '10').sellingPriceSen]).toEqual([12500, 55500]);
    expect({ ...after.today, divanHeights: 0 }).toEqual({ ...before.today, divanHeights: 0 });
    expect({ ...after.first, divanHeights: 0 }).toEqual({ ...before.first, divanHeights: 0 });
  });

  it('keeps what it says of the same option, and the person is told', async () => {
    const boss = await app('boss');
    await plan(FIRST, (cfg) => { const own = priced(cfg, '8', 8000); return { divanHeights: own.divanHeights.filter((o: any) => o.value !== '10') }; });
    const ask = await boss.propose('edit_option_list', { list: 'Divan heights', change: [{ name: '8', price_rm: 50 }, { name: '10', price_rm: 100 }] });
    expect(ask.shown).toContain(`But from ${FIRST} it is 8, +RM 80, as already planned. But from ${FIRST} there is no 10, as already planned.`);
    expect(ask.shown).not.toContain('It also goes into');
    await ask.yes();
    expect(days()).toEqual([TODAY]);
    expect([divan(await on(TODAY), '8').sellingPriceSen, divan(await on(FIRST), '8').sellingPriceSen, divan(await on(FIRST), '10')]).toEqual([5000, 8000, undefined]);
    // Part of a change goes in, and part of it was planned otherwise: that is a line of its own.
    const both = await boss.propose('edit_option_list', { list: 'Divan heights', change: [{ name: '8', price_rm: 60, on: false }] });
    expect(both.shown).toContain('Divan heights: 8, +RM 50 → 8, +RM 60, off.');
    expect(both.shown).toContain(`Divan heights from ${FIRST}: 8, +RM 80 → 8, +RM 80, off.`);
    await both.yes();
    expect(divan(await on(FIRST), '8')).toMatchObject({ sellingPriceSen: 8000, active: false });
    // One option in two parts of a change is still told of once.
    const twice = await boss.propose('edit_option_list', { list: 'Divan heights', change: [{ name: '8', new_name: '8.5' }, { name: '8.5', on: true }] });
    expect(twice.shown.match(new RegExp(`from ${FIRST}`, 'g'))).toHaveLength(1);
    expect(twice.shown).toContain(`Divan heights from ${FIRST}: 8, +RM 80, off → 8.5, +RM 80.`);
  });

  it('is where a change for its day starts from, and the ones after it get that too', async () => {
    const boss = await app('boss');
    await plan(FIRST, () => ({ gaps: ['4', '99'] }));
    await plan(NEXT, (cfg) => priced(cfg, '10', 55500));
    const between = inDays(45);
    const ask = await boss.propose('edit_option_list', { list: 'Mattress gaps', add: [{ name: '21' }], starts_on: between });
    expect(ask.shown).toContain(`Change Mattress gaps from ${between}.`);
    expect(ask.shown).toContain(`the change that waits for ${NEXT}`);
    expect(ask.shown).not.toContain(FIRST);
    await ask.yes();
    expect([(await on(FIRST)).gaps, (await on(between)).gaps, (await on(NEXT)).gaps]).toEqual([['4', '99'], ['4', '99', '21'], ['4', '99', '21']]);
    expect((await on(TODAY)).gaps).not.toContain('21');
    expect([divan(await on(between), '10').sellingPriceSen, divan(await on(NEXT), '10').sellingPriceSen]).toEqual([12500, 55500]);
    expect(await boss.refused('edit_option_list', { list: 'Mattress gaps', add: [{ name: '22' }], starts_on: inDays(-1) })).toMatch(/That day has passed/);
  });

  it('gets what is switched off, on again, renamed or taken off, in every one that waits', async () => {
    const boss = await app('boss');
    const own = (await on(TODAY)).gaps as string[];
    await plan(FIRST, (cfg) => ({ gaps: [...cfg.gaps, '40'] }));
    await plan(NEXT, (cfg) => ({ gaps: [...cfg.gaps, '41'] }));
    const gaps = async () => [(await on(TODAY)).gaps, (await on(FIRST)).gaps, (await on(NEXT)).gaps];
    const each = (now: unknown[]) => [now, [...now, '40'], [...now, '40', '41']];
    const say = async (tool: string, args: object) => { const ask = await boss.propose(tool, { list: 'Mattress gaps', ...args }); expect(ask.shown).toContain(`the changes that wait for ${FIRST} and ${NEXT}, so it still counts from those days on.`); expect(await ask.yes()).toMatch(/^Done/); };
    await say('edit_option_list', { change: [{ name: own[0], on: false }] });
    expect(await gaps()).toEqual(each([{ value: own[0], active: false }, ...own.slice(1)]));
    await say('edit_option_list', { change: [{ name: own[0], on: true }] });
    expect(await gaps()).toEqual(each(own));
    await say('edit_option_list', { change: [{ name: own[1], new_name: '5.5' }] });
    expect(await gaps()).toEqual(each([own[0], '5.5', ...own.slice(2)]));
    await say('remove_from_option_list', { names: ['5.5'] });
    expect(await gaps()).toEqual(each([own[0], ...own.slice(2)]));
  });

  it('keeps its own size and words under a new name', async () => {
    const boss = await app('boss');
    await plan(TODAY, () => ({ sizeLabels: { K: { label: '6FT', dimensions: '183X190CM' } } }));
    await plan(FIRST, () => ({ sizeLabels: { K: { label: '6FT', dimensions: '183X200CM' } } }));
    await (await boss.propose('edit_option_list', { list: 'Bedframe sizes', change: [{ name: 'K', new_name: 'KING', size_name: '6FT WIDE' }] })).yes();
    expect((await on(TODAY)).sizeLabels.KING).toEqual({ label: '6FT WIDE', dimensions: '183X190CM' });
    expect([(await on(FIRST)).bedframeSizes, (await on(FIRST)).sizeLabels]).toEqual([['Q', 'KING', 'SK'], { K: { label: '6FT', dimensions: '183X200CM' }, KING: { label: '6FT WIDE', dimensions: '183X200CM' } }]);

    // Houzs renames a compartment itself, in every version, and its words go with it.
    await plan(TODAY, (cfg) => ({ sofaCompartments: [...cfg.sofaCompartments, '3A(LHF)'], sofaCompartmentMeta: { ...cfg.sofaCompartmentMeta, '3A(LHF)': { description: 'Three', defaultPriceCenti: 100 } } }));
    await plan(FIRST, (cfg) => ({ sofaCompartments: [...cfg.sofaCompartments, '3A(LHF)'], sofaCompartmentMeta: { ...cfg.sofaCompartmentMeta, '3A(LHF)': { description: 'Three, planned', defaultPriceCenti: 100 } } }));
    seen.length = 0;
    await (await boss.propose('edit_option_list', { list: 'Sofa compartments', change: [{ name: '3A(LHF)', new_name: '3B(LHF)' }] })).yes();
    expect(writes().map((w) => w.path)).toEqual(['/maintenance-config/sofa-compartments/rename']);
    const ask = await boss.propose('edit_option_list', { list: 'Sofa compartments', change: [{ name: '3B(LHF)', new_name: '3C(LHF)', description: 'Three seats', on: false }] });
    expect(ask.shown).toContain(`Sofa compartments from ${FIRST}: 3B(LHF), Three, planned → 3C(LHF), Three, planned, off.`);
    await ask.yes();
    const last = async (day: string) => { const cfg = await on(day); return [cfg.sofaCompartments.at(-1), cfg.sofaCompartmentMeta['3A(LHF)'], cfg.sofaCompartmentMeta['3B(LHF)'], cfg.sofaCompartmentMeta['3C(LHF)']]; };
    expect(await last(TODAY)).toEqual([{ value: '3C(LHF)', active: false }, undefined, undefined, { description: 'Three seats', defaultPriceCenti: 100 }]);
    expect(await last(FIRST)).toEqual([{ value: '3C(LHF)', active: false }, undefined, undefined, { description: 'Three, planned', defaultPriceCenti: 100 }]);
  });

  it('gets a compartment\'s new photo, and loses the one that is taken off', async () => {
    const boss = await app('boss');
    const photo = (cfg: any, imageKey?: string) => ({ sofaCompartmentMeta: { ...cfg.sofaCompartmentMeta, CNR: { description: 'Corner', ...(imageKey ? { imageKey } : {}) } } });
    await plan(TODAY, (cfg) => photo(cfg, 'sofa-compartments/CNR/old.jpg'));
    await plan(FIRST, (cfg) => ({ gaps: [...cfg.gaps, '40'] }));
    // Houzs puts it into the lists of today only, and deletes the file of the old one.
    instead['POST /maintenance-config/sofa-compartments/CNR/photo'] = async () => { await plan(TODAY, (cfg) => photo(cfg, 'sofa-compartments/CNR/new.jpg')); return { photoUrl: 'x', photoKey: 'sofa-compartments/CNR/new.jpg' }; };
    instead['DELETE /maintenance-config/sofa-compartments/CNR/photo'] = async () => { await plan(TODAY, (cfg) => photo(cfg)); return { ok: true }; };
    const put = await boss.propose('set_product_photo', { compartment: 'CNR', photo_file: await boss.file() });
    expect(put.shown).toContain(`It also goes into the change that waits for ${FIRST}`);
    await put.yes();
    expect([(await on(TODAY)).sofaCompartmentMeta.CNR, (await on(FIRST)).sofaCompartmentMeta.CNR]).toEqual(Array(2).fill({ description: 'Corner', imageKey: 'sofa-compartments/CNR/new.jpg' }));
    await (await boss.propose('delete_product_photo', { compartment: 'CNR' })).yes();
    expect([(await on(TODAY)).sofaCompartmentMeta.CNR, (await on(FIRST)).sofaCompartmentMeta.CNR]).toEqual(Array(2).fill({ description: 'Corner' }));
    expect((await on(FIRST)).gaps).toContain('40');
    // Without the name Houzs gave it, the later version is left alone, and the person hears of it.
    instead['POST /maintenance-config/sofa-compartments/CNR/photo'] = () => ({ photoUrl: 'x' });
    expect(await (await boss.propose('set_product_photo', { compartment: 'CNR', photo_file: await boss.file() })).yes()).toMatch(/^This much was done: the photo is there today\. Then it stopped\./);
  });

  it('is said to have the change when the save after it is refused, and is not saved twice', async () => {
    const boss = await app('boss');
    await plan(FIRST, (cfg) => ({ gaps: [...cfg.gaps, '40'] }));
    const args = { list: 'Divan heights', change: [{ name: '12', price_rm: 300 }] };
    instead['POST /maintenance-config/changes'] = (body) => (body.effectiveFrom === FIRST ? screen('POST', '/maintenance-config/changes', body) : Response.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, { status: 403 }));
    expect(await (await boss.propose('edit_option_list', args)).yes()).toMatch(new RegExp(`^This much was done: the change that waits for ${FIRST} has it\\. Then it stopped\\.`));
    delete instead['POST /maintenance-config/changes'];
    seen.length = 0;
    await (await boss.propose('edit_option_list', args)).yes();
    expect(days()).toEqual([TODAY]);
    expect([divan(await on(TODAY), '12').sellingPriceSen, divan(await on(FIRST), '12').sellingPriceSen]).toEqual([30000, 30000]);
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

  it('leaves the photo of a product to Marketing View once Houzs says it comes from there, and a compartment as it was', async () => {
    const boss = await app('boss');
    const photo_file = await boss.file('image/jpeg', 'sofa.jpg');
    const all = await screen('GET', '/product-models');
    instead['GET /product-models'] = () => ({ ...all, models: all.models.map((m: any) => ({ ...m, photo_url: 'x', photo_in_marketing: true })) });
    const there = 'The photo of BOOQIT is changed in Marketing View (the Venture Portal), under Product. It comes to the POS by itself, within two minutes.';
    expect(await boss.refused('set_product_photo', { product: 'BOOQIT', photo_file })).toBe(there);
    expect(await boss.refused('delete_product_photo', { product: 'BOOQIT' })).toBe(there);
    expect(writes()).toEqual([]);
    expect((await boss.propose('set_product_photo', { compartment: '1A(LHF)', photo_file })).shown).toContain('"sofa.jpg"');
  });
});
