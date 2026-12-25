import { DEFAULT_VOUCHER_TERMS } from '@2990s/shared/pos/promotions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, db, instead, screen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

const CAMPAIGN = { id: '11111111-1111-4111-8111-111111111111', name: 'RM 50 Home Voucher', value_centi: 5000, stock_total: 10, stock_used: 2, min_purchase_qty: 1, max_per_order: 1, terms: 'One an order.', active: false, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
const USED = { id: '22222222-2222-4222-8222-222222222222', campaign_id: CAMPAIGN.id, status: 'APPLIED', applied_centi: 5000, so_doc_no: 'DEMO-SO-0000', customer_name: 'Demo Customer', customer_phone: '+60120000000', redeemed_by_name: 'Tan', release_reason: null, created_at: '2026-12-20T03:00:00Z' };
const HELD = { ...USED, id: '33333333-3333-4333-8333-333333333333', status: 'RESERVED', so_doc_no: null, customer_name: null };
beforeEach(async () => {
  const [{ TOOLS }, { PROMOTION_TOOLS }] = await Promise.all([import('../ai-tools'), import('./promotions')]);
  if (!TOOLS.includes(PROMOTION_TOOLS[0]!)) TOOLS.push(...PROMOTION_TOOLS);
  await start({ campaign_promos: [{ ...CAMPAIGN }], campaign_promo_redemptions: [{ ...USED }, { ...HELD }] });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** What the form of a rule saves, with nothing narrowed. */
const RULE = {
  triggerCategory: 'MATTRESS', triggerEligibleModelIds: ['demo-model-akka'], triggerComboIds: [], triggerSizeCodes: [], triggerCompartments: [],
  rewardCategory: 'BEDFRAME', eligibleRewardModelIds: ['demo-model-aria'], rewardComboIds: [], rewardSizeCodes: [], rewardCompartments: [], qtyPerTrigger: 1, type: 'pwp', active: true,
};
const last = () => { const { method, path, body } = writes().at(-1)!; return { method, path, body }; };

describe('what is running', () => {
  it('says it in plain words, with what is off only for those who keep the promotions', async () => {
    const boss = await app('boss');
    expect(await boss.look('promotions')).toMatchObject({
      pwp_and_promo: [{ promotion: 'PWP 1', when_a_customer_buys: 'mattress AKKA-FIRM', for_each_one_they_may_buy: '1 × bedframe ARIA at its PWP price', switched: 'On' }],
      free_item_campaigns: [{ name: 'Demo complimentary sleep accessory', most_free_of_one_item: 2, switched: 'On' }],
      free_gifts: [{ product: 'AKKA-FIRM', comes_with: '1 × King waterproof mattress protector, only with King (Sleep essentials); 1 × Queen waterproof mattress protector, only with Queen (Sleep essentials); 2 × Contour pillow (Sleep essentials)' }],
    });

    instead['GET /pwp-rules'] = () => ({ rules: [
      { ...RULE, id: 'a', active: false }, { ...RULE, id: 'b', type: 'promo', triggerCategory: 'SOFA', triggerEligibleModelIds: [], triggerComboIds: ['demo-combo-corner'], rewardCategory: 'MATTRESS', eligibleRewardModelIds: [] },
      { ...RULE, id: 'c', triggerCategory: 'SOFA', triggerEligibleModelIds: ['demo-model-booqit'], triggerCompartments: ['CNR'], qtyPerTrigger: 2, rewardSizeCodes: ['K', 'Q'] },
    ] });
    expect((await boss.look('promotions')).pwp_and_promo).toEqual([
      { promotion: 'PWP 1', when_a_customer_buys: 'mattress AKKA-FIRM', for_each_one_they_may_buy: '1 × bedframe ARIA at its PWP price', switched: 'Off' },
      { promotion: 'Promo 1', when_a_customer_buys: 'sofa combo BOOQIT 1B(LHF) + CNR + 2A(RHF)', for_each_one_they_may_buy: '1 × any mattress at its PWP price, or free where it has none', switched: 'On' },
      { promotion: 'PWP 2', when_a_customer_buys: 'sofa BOOQIT (only with CNR)', for_each_one_they_may_buy: '2 × bedframe ARIA (King or Queen only) at its PWP price', switched: 'On' },
    ]);
    const sales = await app('sales');
    expect((await sales.look('promotions')).pwp_and_promo.map((p: any) => [p.promotion, p.switched])).toEqual([['Promo 1', undefined], ['PWP 2', undefined]]);

    // A product that is not on the POS yet is not named to a salesperson, nor is what it earns.
    const { products } = await screen('GET', '/pos-pools/mfg-catalog');
    instead['GET /pos-pools/mfg-catalog'] = () => ({ products: products.filter((p: any) => p.model_id !== 'demo-model-aria' && p.model_id !== 'demo-model-akka') });
    const less = await sales.look('promotions');
    expect(less.pwp_and_promo.map((p: any) => p.promotion)).toEqual(['Promo 1']);
    expect(less.free_gifts).toEqual([]);
    expect(JSON.stringify(less)).not.toMatch(/ARIA|AKKA/);
  });

  it('is changed only by those who can open Maintain', async () => {
    const sales = await app('sales');
    for (const [tool, args] of [['create_promotion', { kind: 'PWP', buy: { category: 'Mattress' }, get: { category: 'Bedframe' } }], ['delete_promotion', { promotion: 'PWP 1' }], ['add_free_gift', { products: ['ARIA'], gifts: [{ accessory: 'Contour pillow' }] }], ['release_voucher', { voucher: 'DEMO-SO-0000' }]] as const) {
      expect((await sales.look(tool, args)).refused).toMatch(/cannot open that part of the POS/);
    }
    expect(writes()).toEqual([]);
  });
});

describe('PWP and promo rules', () => {
  it('saves a new rule as the form does', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('create_promotion', { kind: 'PWP', buy: { category: 'Mattress', products: ['akka-firm'], sizes: ['King'] }, get: { category: 'Bedframe', sizes: ['King', 'Queen'] }, how_many: 2 });
    expect(ask.shown).toContain('When a customer buys: empty → mattress AKKA-FIRM (King only).');
    expect(ask.shown).toContain('For each one they may buy: empty → 2 × any bedframe (King or Queen only).');
    expect(ask.shown).toContain('It counts for new orders only.');
    expect(writes()).toEqual([]);
    await ask.yes();
    expect(last()).toEqual({ method: 'POST', path: '/pwp-rules', body: { ...RULE, triggerSizeCodes: ['K'], eligibleRewardModelIds: [], rewardSizeCodes: ['K', 'Q'], qtyPerTrigger: 2 } });

    // A sofa earns one by combo, or by product and what it is built with.
    await (await boss.propose('create_promotion', { kind: 'Promo', buy: { category: 'Sofa', products: ['BOOQIT'], combos: ['all'] }, get: { category: 'Mattress', products: ['AKKA-FIRM'] }, on: false })).yes();
    expect(last().body).toEqual({ ...RULE, triggerCategory: 'SOFA', triggerEligibleModelIds: [], triggerComboIds: ['demo-combo-corner', 'demo-combo-straight'], rewardCategory: 'MATTRESS', eligibleRewardModelIds: ['demo-model-akka'], type: 'promo', active: false });
    await (await boss.propose('create_promotion', { kind: 'PWP', buy: { category: 'Sofa', products: ['BOOQIT', 'NORDA'], compartments: ['cnr'] }, get: { category: 'Sofa', combos: ['BOOQIT 1A(LHF) + 1NA + 1A(RHF)'] } })).yes();
    expect(last().body).toEqual({ ...RULE, triggerCategory: 'SOFA', triggerEligibleModelIds: ['demo-model-booqit', 'demo-model-norda'], triggerCompartments: ['CNR'], rewardCategory: 'SOFA', eligibleRewardModelIds: [], rewardComboIds: ['demo-combo-straight'] });
  });

  it('says when the reward has no PWP price, and refuses what could never work', async () => {
    const boss = await app('boss');
    const say = async (kind: string, get: object) => (await boss.propose('create_promotion', { kind, buy: { category: 'Bedframe' }, get })).shown;
    expect(await say('PWP', { category: 'Mattress', products: ['AKKA-FIRM'] })).toContain('AKKA-FIRM has no PWP price yet, so it cannot be bought this way until one is set in SKU Master.');
    expect(await say('Promo', { category: 'Mattress', products: ['AKKA-FIRM'] })).toContain('AKKA-FIRM has no PWP price, so it is given free.');
    expect(await say('PWP', { category: 'Sofa', combos: ['NORDA 1A + 2A'] })).toContain('NORDA 1A + 2A has no PWP price yet');
    expect(await say('PWP', { category: 'Sofa', products: ['BOOQIT'], combos: ['all'] })).not.toContain('no PWP price');
    const no = (buy: object, get: object = { category: 'Bedframe' }) => boss.refused('create_promotion', { kind: 'PWP', buy, get });
    expect(await no({ category: 'Mattress' }, { category: 'Sofa', products: ['BOOQIT'] })).toBe('A sofa is bought with a voucher as a combo only. Name the combos.');
    expect(await no({ category: 'Sofa' })).toMatch(/Pick at least one trigger Model/);
    expect(await no({ category: 'Sofa', products: ['BOOQIT'], sizes: ['King'] })).toMatch(/not chosen by size/);
    expect(await no({ category: 'Mattress', combos: ['x'] })).toMatch(/no combos or compartments/);
    expect(await no({ category: 'Mattress', products: ['AKKA-FIRM'], sizes: ['Single'] })).toBe('AKKA-FIRM does not come in Single.');
    expect(await no({ category: 'Sofa', products: ['LINEA'], compartments: ['CNR'] })).toMatch(/LINEA is not made with CNR/);
    expect(await no({ category: 'Mattress', products: ['ARIA'] })).toMatch(/No mattress matches "ARIA"/);
    expect(await no({ category: 'Mattress', products: ['AKKA-FIRM'] }, { category: 'Bedframe', products: ['ARIA'] })).toBe('PWP 1 says the same already.');
  });

  it('does not take a combo with sofa accessories to earn one, as the form does not', async () => {
    const boss = await app('boss');
    const { rules } = await screen('GET', '/pos-pools/sofa-combos');
    instead['GET /pos-pools/sofa-combos'] = () => ({ rules: rules.map((c: any) => (c.id === 'demo-combo-corner' ? { ...c, accessories: [{ modelId: 'demo-model-back-cushion', qty: 2 }] } : c)) });
    expect(await boss.refused('create_promotion', { kind: 'PWP', buy: { category: 'Sofa', combos: ['BOOQIT 1B(LHF) + CNR + 2A(RHF)'] }, get: { category: 'Bedframe' } })).toMatch(/Combos with sofa accessories are not available for this rule yet/);
    await (await boss.propose('create_promotion', { kind: 'PWP', buy: { category: 'Sofa', products: ['BOOQIT'], combos: ['all'] }, get: { category: 'Bedframe' } })).yes();
    expect((last().body as any).triggerComboIds).toEqual(['demo-combo-straight']);
  });

  it('changes only what was asked, and switches a rule off', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('edit_promotion', { promotion: 'pwp 1', how_many: 2, get: { category: 'Bedframe', products: ['ARIA'], sizes: ['King'] } });
    expect(ask.shown).toContain('For each one they may buy: 1 × bedframe ARIA → 2 × bedframe ARIA (King only).');
    expect(ask.shown).not.toContain('Kind');
    await ask.yes();
    expect(last()).toEqual({ method: 'PATCH', path: '/pwp-rules/demo-pwp-rule', body: { ...RULE, qtyPerTrigger: 2, rewardSizeCodes: ['K'] } });
    const off = await boss.propose('edit_promotion', { promotion: 'PWP 1', on: false });
    expect(off.shown).toContain('Switched: On → Off.');
    expect(off.shown).toContain('Vouchers customers already have can still be used.');
    await off.yes();
    expect(last().body).toEqual({ ...RULE, active: false });
    expect(await boss.refused('edit_promotion', { promotion: 'PWP 1', on: true })).toMatch(/Nothing to change/);
    expect(await boss.refused('edit_promotion', { promotion: 'PWP 7' })).toMatch(/No PWP or promo rule matches "PWP 7"/);
  });

  it('deletes a rule or a free item campaign', async () => {
    const boss = await app('boss');
    const rule = await boss.propose('delete_promotion', { promotion: 'PWP 1' });
    expect(rule.shown).toContain('When a customer buys mattress AKKA-FIRM, for each one they may buy 1 × bedframe ARIA → empty.');
    await rule.yes();
    expect(last()).toMatchObject({ method: 'DELETE', path: '/pwp-rules/demo-pwp-rule' });
    await (await boss.propose('delete_promotion', { promotion: 'complimentary sleep' })).yes();
    expect(last()).toMatchObject({ method: 'DELETE', path: '/free-item-campaigns/demo-free-pillow' });
  });
});

describe('free item campaigns', () => {
  it('sets one up switched off, and changes it whole', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('create_free_item_campaign', { name: 'Raya', covers: [{ product: 'Contour pillow' }, { product: 'BOOQIT', compartments: ['CNR'] }, { product: 'ARIA', sizes: ['Queen'] }], most_free: 3 });
    expect(ask.shown).toContain('May be given free: empty → Contour pillow; BOOQIT (with CNR); ARIA (Queen).');
    expect(ask.shown).toContain('It is saved switched off.');
    await ask.yes();
    expect(last()).toEqual({ method: 'POST', path: '/free-item-campaigns', body: { name: 'Raya', active: false, maxFreeQty: 3, eligible: [{ modelId: 'demo-model-pillow', scope: 'model' }, { modelId: 'demo-model-booqit', scope: 'compartment', compartments: ['CNR'] }, { modelId: 'demo-model-aria', scope: 'variant', sizeCodes: ['Q'] }] } });
    expect(await boss.refused('create_free_item_campaign', { name: 'demo complimentary sleep accessory', covers: [{ product: 'ARIA' }] })).toMatch(/There is already a free item campaign called/);

    const [was] = await screen('GET', '/free-item-campaigns');
    await (await boss.propose('edit_free_item_campaign', { campaign: 'complimentary', on: false })).yes();
    // Houzs takes a campaign whole, so what was not asked about goes back as it was.
    expect(last()).toEqual({ method: 'PATCH', path: '/free-item-campaigns/demo-free-pillow', body: { name: was.name, active: false, maxFreeQty: 2, eligible: was.eligible } });
    expect((await boss.propose('edit_free_item_campaign', { campaign: 'complimentary', new_name: 'Sleep well', most_free: 1 })).shown).toMatch(/Name: Demo complimentary sleep accessory → Sleep well\. Most free of one item: 2 → 1\./);
  });
});

describe('free gifts', () => {
  it('adds one to several products, beside the gifts they have', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('add_free_gift', { products: ['AKKA-FIRM'], every: ['Bedframe'], gifts: [{ accessory: 'Contour pillow', quantity: 3, campaign_name: 'Sleep essentials' }] });
    expect(ask.shown).toContain('2 × Contour pillow (Sleep essentials)');
    await ask.yes();
    const [akka, aria] = writes().map((w) => w.body as any);
    // The same gift again: its new quantity counts. The rest of the list stays.
    expect(akka.gifts).toHaveLength(3);
    expect(akka.gifts.find((g: any) => g.giftProductId === 'mfg-demo-pillow')).toEqual({ giftProductId: 'mfg-demo-pillow', qty: 3, campaignName: 'Sleep essentials' });
    expect(akka.gifts[0]).toMatchObject({ giftProductId: 'mfg-demo-protector-k', condition: { scope: 'variant', sizeCodes: ['K'] } });
    expect(aria).toEqual({ modelId: 'demo-model-aria', gifts: [{ giftProductId: 'mfg-demo-pillow', qty: 3, campaignName: 'Sleep essentials' }] });

    await (await boss.propose('add_free_gift', { products: ['ARIA'], gifts: [{ accessory: 'PROTECTOR-Q' }], sizes: ['Queen'] })).yes();
    expect(last()).toEqual({ method: 'PUT', path: '/model-free-gifts', body: { modelId: 'demo-model-aria', gifts: [{ giftProductId: 'mfg-demo-protector-q', qty: 1, campaignName: null, condition: { scope: 'variant', sizeCodes: ['Q'] } }] } });
    expect(await boss.refused('add_free_gift', { products: ['BOOQIT'], gifts: [{ accessory: 'Contour pillow' }], sizes: ['King'] })).toMatch(/BOOQIT is a sofa/);
    expect(await boss.refused('add_free_gift', { products: ['Contour pillow'], gifts: [{ accessory: 'Contour pillow' }] })).toMatch(/No product matches/);
    expect(await boss.refused('add_free_gift', { products: ['ARIA'], gifts: [{ accessory: 'AKKA-FIRM' }] })).toMatch(/No accessory matches/);
    expect(await boss.refused('add_free_gift', { products: ['AKKA-FIRM'], gifts: [{ accessory: 'Contour pillow', quantity: 2, campaign_name: 'Sleep essentials' }] })).toMatch(/Nothing to change/);
  });

  it('sets the whole list of one product, or takes it off', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('set_free_gifts', { product: 'BOOQIT', gifts: [{ accessory: 'Contour pillow', quantity: 2, only_with: { compartments: ['CNR'] } }, { accessory: 'PROTECTOR-K', campaign_name: 'Opening' }] });
    expect(ask.shown).toContain('Free gifts of BOOQIT: empty → 2 × Contour pillow, only with CNR; 1 × King waterproof mattress protector (Opening).');
    await ask.yes();
    expect(last()).toEqual({ method: 'PUT', path: '/model-free-gifts', body: { modelId: 'demo-model-booqit', gifts: [
      { giftProductId: 'mfg-demo-pillow', qty: 2, campaignName: null, condition: { scope: 'compartment', compartments: ['CNR'] } }, { giftProductId: 'mfg-demo-protector-k', qty: 1, campaignName: 'Opening' },
    ] } });
    const off = await boss.propose('set_free_gifts', { product: 'AKKA-FIRM', gifts: [] });
    expect(off.shown).toContain('Take off the free gifts of AKKA-FIRM.');
    await off.yes();
    expect(last()).toMatchObject({ method: 'DELETE', path: '/model-free-gifts/demo-model-akka' });
    expect(await boss.refused('set_free_gifts', { product: 'ARIA', gifts: [] })).toMatch(/Nothing to change/);
    expect(await boss.refused('set_free_gifts', { product: 'AKKA-FIRM', gifts: [{ accessory: 'Contour pillow', only_with: { sizes: ['Single'] } }] })).toMatch(/does not come in Single/);
  });
});

describe('home vouchers', () => {
  it('sets one up switched off with the usual terms, then changes its value and switches it on', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('create_voucher', { name: 'New Year', value_rm: 88.8, stock: 30 });
    expect(ask.shown).toContain('It is saved switched off.');
    await ask.yes();
    expect(db.tables.campaign_promos!.at(-1)).toMatchObject({ name: 'New Year', value_centi: 8880, stock_total: 30, max_per_order: 1, active: false, terms: DEFAULT_VOUCHER_TERMS });
    const edit = await boss.propose('edit_voucher', { campaign: 'home voucher', value_rm: 80, on: true });
    expect(edit.shown).toMatch(/Value: RM 50 → RM 80\. Campaign: Off → On\. Salespeople can use it at once\. Vouchers used already keep the value and terms they were used at\./);
    await edit.yes();
    expect(db.tables.campaign_promos![0]).toMatchObject({ value_centi: 8000, active: true, stock_total: 10, terms: 'One an order.' });
    await (await boss.propose('edit_voucher', { campaign: 'home voucher', on: false })).yes();
    expect(db.tables.campaign_promos![0]!.active).toBe(false);
    expect(await boss.refused('edit_voucher', { campaign: 'home voucher', stock: 1 })).toBe('2 have been used already, so the stock cannot be below that.');
  });

  it('gives one back to stock, and warns while its order still stands', async () => {
    const boss = await app('boss');
    const list = await boss.look('vouchers_used');
    expect(list).toMatchObject({ used: 1, value_used: 'RM 50', vouchers: [{ order: 'DEMO-SO-0000', state: 'Used', date: '2026-12-20' }, { voucher_id: HELD.id, state: 'Held' }] });
    expect(list.vouchers[0].voucher_id).toBeUndefined();

    const used = await boss.propose('release_voucher', { voucher: 'so-0000', reason: 'the customer cancelled' });
    expect(used.shown).toMatch(/RM 50 Home Voucher: RM 50 used on DEMO-SO-0000, .*, on 2026-12-20, by Tan → Given back\. Why: empty → the customer cancelled\./);
    expect(used.shown).toContain('DEMO-SO-0000 is not cancelled.');
    await used.yes();
    expect(db.tables.campaign_promo_redemptions![0]).toMatchObject({ status: 'RELEASED', release_reason: 'the customer cancelled (was APPLIED)' });
    expect(db.tables.campaign_promos![0]!.stock_used).toBe(1);
    expect(await boss.refused('release_voucher', { voucher: 'DEMO-SO-0000' })).toBe('That voucher was given back already.');

    const held = await boss.propose('release_voucher', { voucher: HELD.id });
    expect(held.shown).toContain('a voucher held for an order that never arrived');
    expect(held.shown).not.toContain('not cancelled');
    await held.yes();
    expect(db.tables.campaign_promos![0]!.stock_used).toBe(0);
    expect((await boss.look('vouchers_used')).vouchers.map((v: any) => [v.state, v.why_given_back])).toEqual([['Given back', 'the customer cancelled (was APPLIED)'], ['Given back', 'released through the AI Connector (was RESERVED)']]);
  });
});
