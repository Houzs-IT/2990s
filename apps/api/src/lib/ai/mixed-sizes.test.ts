import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, screen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

// Modular › Mix seat sizes (owner 2026-12-31): one sofa with compartments of different seat sizes.
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

const options = async (): Promise<any> => (await screen('GET', '/product-models/demo-model-norda')).model.allowed_options;

describe('a sofa of several seat sizes', () => {
  it('is refused until its options allow it, then turned on', async () => {
    const boss = await app('boss');
    expect((await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_sizes: ['24', '28'] }] })).refused).toMatch(/BOOQIT is one seat size throughout/);
    const ask = await boss.propose('edit_product_options', { products: ['BOOQIT'], mix_seat_sizes: true });
    expect(ask.shown).toContain('Mix seat sizes: Off → On');
    await ask.yes();
    const saved = (await screen('GET', '/product-models/demo-model-booqit')).model.allowed_options;
    expect(saved).toMatchObject({ mixed_seat_sizes: true });
    expect(await boss.look('product_options', { product: 'BOOQIT' })).toMatchObject({ mix_seat_sizes: 'On' });

    const facts = await boss.look('product_details', { product: 'BOOQIT' });
    expect(facts.can_mix_seat_sizes).toMatch(/^Yes/);
    const one = await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_sizes: ['28', '24'], fabric: 'EZ' }] });
    expect(JSON.stringify(one.items)).toContain('1A(LHF) 28\\" + 1A(RHF) 24\\"');
    expect((await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_sizes: ['28', '24', '24'] }] })).refused).toMatch(/has 2 compartments/);
    expect((await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '1A(LHF) + 1A(RHF)', seat_size: '28', seat_sizes: ['28', '24'] }] })).refused).toMatch(/Not both/);
  });

  it('says it cannot be ticked on something that is no sofa', async () => {
    const boss = await app('boss');
    expect(await boss.refused('edit_product_options', { products: ['AKKA-FIRM'], mix_seat_sizes: true })).toMatch(/Only a sofa can mix seat sizes/);
    expect((await options()).mixed_seat_sizes).toBeUndefined();
  });

  it('has combos priced for the mix, which only that mix gets', async () => {
    const boss = await app('boss');
    const combo = { product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)' };
    expect(await boss.refused('create_combo', { ...combo, prices: [{ seat_size: '28 + 24', price_rm: 3000 }] })).toMatch(/one seat size throughout/);
    await (await boss.propose('edit_product_options', { products: ['BOOQIT'], mix_seat_sizes: true })).yes();
    const ask = await boss.propose('create_combo', { ...combo, prices: [{ seat_size: '28 + 24', price_rm: 3000 }] });
    // Kept sorted by compartment, and its sizes with them.
    expect(ask.shown).toContain('1A(RHF) 24" + 2A(LHF) 28" RM 3,000');
    await ask.yes();
    expect((writes().at(-1) as any).body.sellingPricesByHeight).toEqual({ '24_28': 300_000 });
    const priced = async (more: object) => (await boss.look('price_check', { items: [{ product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', fabric: 'CG', ...more }] })).products;
    expect(await priced({ seat_sizes: ['28', '24'] })).toBe('RM 3,000');
    expect(await priced({ seat_sizes: ['24', '28'] })).not.toBe('RM 3,000');
    expect(await priced({ seat_size: '28' })).not.toBe('RM 3,000');
  });

  // Owner 2027-01-01: 8213's Quick Pick is 1B 36" + L 32" for its combo price, and is sold as nothing else.
  it('sells a Quick Pick of several sizes only as it was saved', async () => {
    const boss = await app('boss');
    await (await boss.propose('edit_product_options', { products: ['BOOQIT'], mix_seat_sizes: true })).yes();
    await (await boss.propose('create_combo', { product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', prices: [{ seat_size: '28 + 24', price_rm: 3000 }] })).yes();
    await (await boss.propose('save_quick_pick', { product: 'BOOQIT', layout: '2A(LHF) + 1A(RHF)', seat_sizes: ['28', '24'], name: 'Two sizes' })).yes();
    const facts = await boss.look('product_details', { product: 'BOOQIT' });
    expect(facts.layouts.find((l: any) => l.name === 'Two sizes').price).toEqual({ 'seat 28″': 'RM 3,000' });
    const ask = (more: object) => boss.look('price_check', { items: [{ product: 'BOOQIT', layout: 'Two sizes', fabric: 'CG', ...more }] });
    expect((await ask({ seat_size: '28' })).products).toBe('RM 3,000');
    expect((await ask({ seat_size: '24' })).refused).toMatch(/sold only as it was saved, 28" \+ 24"\. For that, say seat_size 28/);
  });
});
