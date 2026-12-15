// ----------------------------------------------------------------------------
// Security audit 2026-12-15 — S2990-04 (finance writes) and S2990-05 (cost to
// sellers). Each case here passed on origin/main for the wrong reason: the
// handler had no role gate at all, so any signed-in staff got through.
// ----------------------------------------------------------------------------
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env, Variables } from '../env';

const state = vi.hoisted(() => ({
  role: 'sales' as string | null,
  rows: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as Array<{ table: string; op: string }>,
}));

/* A permissive PostgREST double: `staff` answers the caller's role, every other
   table answers state.rows[table]; inserts/updates are recorded. */
const client = () => ({
  from: (table: string) => {
    const q: any = {};
    let single = false;
    for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'range', 'gte', 'lte', 'lt', 'gt', 'is', 'not', 'or', 'ilike', 'like', 'filter', 'match']) {
      q[m] = () => q;
    }
    for (const op of ['insert', 'update', 'upsert', 'delete']) {
      q[op] = () => { state.writes.push({ table, op }); return q; };
    }
    const answer = () => {
      if (table === 'staff') {
        const row = state.role ? { role: state.role, active: true } : null;
        return { data: single ? row : row ? [row] : [], error: null };
      }
      const rows = state.rows[table] ?? [];
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    q.maybeSingle = async () => { single = true; return answer(); };
    q.single = async () => { single = true; return answer(); };
    q.then = (res: any, rej: any) => Promise.resolve(answer()).then(res, rej);
    return q;
  },
  rpc: async () => ({ data: null, error: null }),
});

vi.mock('../middleware/auth', () => ({
  supabaseAuth: async (c: any, next: any) => {
    c.set('user', { id: '11111111-1111-1111-1111-111111111111' });
    c.set('supabase', client());
    await next();
  },
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => client() }));

import { accounting } from './accounting';
import { paymentVouchers } from './payment-vouchers';
import { inventory } from './inventory';
import { mfgProducts } from './mfg-products';
import { purchaseInvoices } from './purchase-invoices';
import { grns } from './grns';
import { salesInvoices } from './sales-invoices';
import { consignmentOrders } from './consignment-orders';
import { purchaseConsignmentOrders } from './purchase-consignment-orders';
import { specialAddons } from './special-addons';
import { redactCostForSellers, stripCostDeep, isBackOffice } from '../lib/staff-gate';
import { supabaseAuth } from '../middleware/auth';

const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
} as unknown as Env;

const app = () => {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.route('/accounting', accounting);
  a.route('/payment-vouchers', paymentVouchers);
  a.route('/inventory', inventory);
  a.route('/mfg-products', mfgProducts);
  a.route('/purchase-invoices', purchaseInvoices);
  a.route('/grns', grns);
  a.route('/sales-invoices', salesInvoices);
  a.route('/consignment-orders', consignmentOrders);
  a.route('/purchase-consignment-orders', purchaseConsignmentOrders);
  a.route('/special-addons', specialAddons);
  return a;
};
const send = (method: string, path: string, body: unknown = {}) =>
  app().request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, env);

const BALANCED_JE = {
  narration: 'x',
  lines: [
    { accountCode: '1000', debitSen: 100, creditSen: 0 },
    { accountCode: '4000', debitSen: 0, creditSen: 100 },
  ],
};

beforeEach(() => {
  state.role = 'sales';
  state.rows = {};
  state.writes = [];
});

describe('S2990-04 — GL, payment vouchers and stock adjustments are finance-gated', () => {
  it.each(['sales', 'sales_executive', 'outlet_manager', 'coordinator', 'sales_director', 'showroom_lead'])(
    'refuses a manual journal entry from %s, before anything is written', async (role) => {
      state.role = role;
      const res = await send('POST', '/accounting/journal-entries', BALANCED_JE);
      expect(res.status).toBe(403);
      expect(state.writes).toEqual([]);
    },
  );

  it('refuses posting a JE, an SI or a PI to the GL from a salesperson', async () => {
    for (const path of ['/accounting/journal-entries/je1/post', '/accounting/post/si/SI-1', '/accounting/post/pi/PI-1']) {
      const res = await send('POST', path);
      expect(res.status, path).toBe(403);
    }
    expect(state.writes).toEqual([]);
  });

  it('refuses an inactive / unknown caller even if the token is valid', async () => {
    state.role = null;
    const res = await send('POST', '/accounting/journal-entries', BALANCED_JE);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ reason: 'no_active_staff' });
  });

  it.each(['finance', 'admin', 'super_admin'])('lets %s through the gate', async (role) => {
    state.role = role;
    const res = await send('POST', '/accounting/journal-entries', BALANCED_JE);
    expect(res.status).not.toBe(403);
  });

  it('keeps the GL away from POS selling roles on read too', async () => {
    expect((await app().request('/accounting/journal-entries', {}, env)).status).toBe(403);
    state.role = 'coordinator';
    expect((await app().request('/accounting/journal-entries', {}, env)).status).toBe(200);
  });

  it.each([
    ['POST', '/payment-vouchers'],
    ['PATCH', '/payment-vouchers/pv1'],
    ['POST', '/payment-vouchers/pv1/post'],
    ['POST', '/payment-vouchers/pv1/cancel'],
  ])('refuses %s %s from a coordinator', async (method, path) => {
    state.role = 'coordinator';
    const res = await send(method, path, { lines: [] });
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it('refuses a manual stock adjustment from a salesperson', async () => {
    const res = await send('POST', '/inventory/adjustments', { warehouseId: 'w1', productCode: 'X', qtyDelta: 100 });
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it('refuses an SI write from a POS selling role (its GL posting runs as the system)', async () => {
    const res = await send('POST', '/sales-invoices', {});
    expect(res.status).toBe(403);
    expect(state.writes).toEqual([]);
  });
});

describe('S2990-05 — cost and margin never reach a POS selling role', () => {
  const PRODUCT = {
    id: 'p1', code: 'BF-1', name: 'Bedframe', status: 'ACTIVE',
    sell_price_sen: 299_000, cost_price_sen: 120_000, base_price_sen: 110_000, price1_sen: 115_000,
    seat_height_prices: { '18': 5_000 },
  };

  it('strips cost from GET /mfg-products/:id for a salesperson', async () => {
    state.rows.mfg_products = [PRODUCT];
    const res = await app().request('/mfg-products/p1', {}, env);
    expect(res.status).toBe(200);
    const { product } = (await res.json()) as { product: Record<string, unknown> };
    expect(product.sell_price_sen).toBe(299_000);
    for (const k of ['cost_price_sen', 'base_price_sen', 'price1_sen', 'seat_height_prices']) {
      expect(product, k).not.toHaveProperty(k);
    }
  });

  it('strips cost from the GET /mfg-products list for a salesperson', async () => {
    state.rows.mfg_products = [PRODUCT];
    const { products } = (await (await app().request('/mfg-products', {}, env)).json()) as { products: Record<string, unknown>[] };
    expect(products[0]).not.toHaveProperty('base_price_sen');
    expect(products[0]).not.toHaveProperty('price1_sen');
  });

  it('still shows cost to the back office', async () => {
    state.role = 'coordinator';
    state.rows.mfg_products = [PRODUCT];
    const { product } = (await (await app().request('/mfg-products/p1', {}, env)).json()) as { product: Record<string, unknown> };
    expect(product.cost_price_sen).toBe(120_000);
  });

  it('refuses supplier prices and cost history to a salesperson', async () => {
    state.rows.mfg_products = [PRODUCT];
    expect((await app().request('/mfg-products/p1/suppliers', {}, env)).status).toBe(403);
    expect((await app().request('/mfg-products/p1/price-history', {}, env)).status).toBe(403);
  });

  it.each(['/purchase-invoices', '/grns'])('refuses %s to a salesperson', async (path) => {
    expect((await app().request(path, {}, env)).status).toBe(403);
  });

  describe('redactCostForSellers (mounted on the SO / DO / SI / DR / report routers)', () => {
    const so = {
      salesOrder: { doc_no: 'SO-1', local_total_centi: 500_000, total_cost_centi: 300_000, total_margin_centi: 200_000, margin_pct_basis: 1, bedframe_cost_centi: 1 },
      items: [{ id: 'i1', unit_price_centi: 500_000, unit_cost_centi: 300_000, line_cost_centi: 300_000, line_margin_centi: 200_000 }],
    };
    const mini = () => {
      const a = new Hono<{ Bindings: Env; Variables: Variables }>();
      a.use('*', supabaseAuth);
      a.use('*', redactCostForSellers());
      a.get('/so', (c) => c.json(so, 200));
      return a;
    };

    it('removes every cost and margin key, at any depth, for a salesperson', async () => {
      const res = await mini().request('/so', {}, env);
      expect(res.status).toBe(200);
      const body = (await res.json()) as typeof so;
      expect(body.salesOrder).toEqual({ doc_no: 'SO-1', local_total_centi: 500_000 });
      expect(body.items[0]).toEqual({ id: 'i1', unit_price_centi: 500_000 });
    });

    it('leaves the response untouched for the back office', async () => {
      state.role = 'finance';
      expect(await (await mini().request('/so', {}, env)).json()).toEqual(so);
    });

    it('stripCostDeep keeps non-cost keys and arrays intact', () => {
      expect(stripCostDeep([{ a: 1, unitCostCenti: 2, nested: { marginCenti: 3, b: [4] } }]))
        .toEqual([{ a: 1, nested: { b: [4] } }]);
    });
  });
});

describe('Review of #890 — the gaps the independent review found', () => {
  it.each(['/inventory/value', '/inventory/cogs', '/inventory/lots/SKU-1', '/inventory/batches', '/inventory/movements', '/inventory/analytics'])(
    'S1: refuses the cost-bearing inventory view %s to a salesperson', async (path) => {
      const res = await app().request(path, {}, env);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ reason: 'cost_hidden' });
    },
  );

  it('S1: still lets a coordinator read stock value', async () => {
    state.role = 'coordinator';
    const res = await app().request('/inventory/value', {}, env);
    expect(res.status).not.toBe(403);
  });

  it('S1: strips costPriceSen from special add-ons for a salesperson, keeps it for back office', async () => {
    state.rows.special_addons = [{ id: 'a1', code: 'X', label: 'X', selling_price_sen: 100, cost_price_sen: 40, option_groups: [], active: true, sort_order: 0 }];
    const sales = await (await app().request('/special-addons', {}, env)).text();
    expect(sales).not.toMatch(/cost/i);
    expect(sales).toContain('sellingPriceSen');
    state.role = 'admin';
    const office = await (await app().request('/special-addons', {}, env)).text();
    expect(office).toContain('costPriceSen');
  });

  it('S1/M2: refuses purchase consignment (supplier cost) to a salesperson, read or write', async () => {
    expect((await app().request('/purchase-consignment-orders', {}, env)).status).toBe(403);
    expect((await send('POST', '/purchase-consignment-orders', {})).status).toBe(403);
    expect(state.writes).toEqual([]);
  });

  it('M2: refuses a consignment write from a POS selling role', async () => {
    for (const role of ['sales', 'outlet_manager']) {
      state.role = role;
      expect((await send('POST', '/consignment-orders', {})).status, role).toBe(403);
    }
    expect(state.writes).toEqual([]);
  });

  it('NIT: an unknown or future role is NOT back office (fails closed)', () => {
    expect(isBackOffice('warehouse_temp')).toBe(false);
    expect(isBackOffice('')).toBe(false);
    expect(isBackOffice(null)).toBe(false);
    expect(isBackOffice('coordinator')).toBe(true);
    expect(isBackOffice('sales')).toBe(false);
  });
});
