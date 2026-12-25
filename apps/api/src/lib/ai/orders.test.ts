import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, orders, screen, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

describe('probe', () => {
  it('sees the simulation', async () => {
    const cat = await screen('GET', '/pos-pools/mfg-catalog');
    console.log(cat.products.map((p: any) => [p.id, p.code, p.name, p.category, p.size_code, p.sell_price_sen, p.product_models?.name].join(' | ')).join('\n'));
    const boss = await app('boss');
    console.log(JSON.stringify(await boss.look('find_orders'), null, 1).slice(0, 3000));
    console.log(seen.map((s) => `${s.method} ${s.path}`).join('\n'), orders().length, writes().length);
  });
});
