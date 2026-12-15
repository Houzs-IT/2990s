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
  writes: [] as Array<{ table: string; op: string; filters: Array<[string, unknown]> }>,
}));

/* A permissive PostgREST double: `staff` answers the caller's role, every other
   table answers state.rows[table]; inserts/updates are recorded. */
const client = () => ({
  from: (table: string) => {
    const q: any = {};
    let single = false;
    // eq / neq filter the canned rows, but only on columns the row actually
    // carries — so a test can model "this line belongs to another SO".
    const filters: Array<[string, unknown]> = [];
    const neqs: Array<[string, unknown]> = [];
    for (const m of ['select', 'in', 'order', 'limit', 'range', 'gte', 'lte', 'lt', 'gt', 'is', 'not', 'or', 'ilike', 'like', 'filter', 'match']) {
      q[m] = () => q;
    }
    q.eq = (col: string, val: unknown) => { filters.push([col, val]); return q; };
    q.neq = (col: string, val: unknown) => { neqs.push([col, val]); return q; };
    for (const op of ['insert', 'update', 'upsert', 'delete']) {
      q[op] = () => { state.writes.push({ table, op, filters }); return q; };
    }
    const answer = () => {
      if (table === 'staff') {
        const row = state.role ? { role: state.role, active: true } : null;
        return { data: single ? row : row ? [row] : [], error: null };
      }
      const rows = (state.rows[table] ?? []).filter((r) =>
        filters.every(([k, v]) => !(k in r) || r[k] === v) && neqs.every(([k, v]) => !(k in r) || r[k] !== v));
      return { data: single ? rows[0] ?? null : rows, error: null, count: rows.length };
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
import { mfgSalesOrders } from './mfg-sales-orders';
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
  a.route('/mfg-sales-orders', mfgSalesOrders);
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

describe('Re-review of #890 — DELETE /mfg-sales-orders/:docNo/items/:itemId', () => {
  const OTHER_LINE = { id: 'line-b', doc_no: 'SO-B', item_code: 'SOFA-1', qty: 1, unit_price_centi: 99_000, total_centi: 99_000, photo_urls: [], cancelled: false };
  const soRows = () => {
    state.rows.mfg_sales_orders = [
      { doc_no: 'SO-A', salesperson_id: '11111111-1111-1111-1111-111111111111', internal_expected_dd: null, processing_date: null },
      { doc_no: 'SO-B', salesperson_id: 'someone-else', internal_expected_dd: null, processing_date: null },
    ];
    state.rows.mfg_sales_order_items = [OTHER_LINE];
  };
  const lineDeletes = () => state.writes.filter((w) => w.table === 'mfg_sales_order_items' && w.op === 'delete');

  it('refuses a deactivated (or unknown) caller with 403 before anything is deleted', async () => {
    soRows();
    state.role = null;
    const res = await app().request('/mfg-sales-orders/SO-B/items/line-b', { method: 'DELETE' }, env);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ reason: 'no_active_staff' });
    expect(lineDeletes()).toEqual([]);
  });

  it.each(['sales', 'master_account', 'admin'])(
    'answers 404 when %s sends their own docNo with a line id from another SO', async (role) => {
      soRows();
      state.role = role;
      const res = await app().request('/mfg-sales-orders/SO-A/items/line-b', { method: 'DELETE' }, env);
      expect(res.status).toBe(404);
      expect(lineDeletes()).toEqual([]);
    },
  );

  it('keeps the DO/SI lock: a line on an SO with a live DO cannot be deleted', async () => {
    soRows();
    state.role = 'master_account';
    state.rows.delivery_orders = [{ id: 'do1', so_doc_no: 'SO-B', status: 'DRAFT' }];
    const res = await app().request('/mfg-sales-orders/SO-B/items/line-b', { method: 'DELETE' }, env);
    expect(res.status).toBe(409);
    expect(lineDeletes()).toEqual([]);
    // …and borrowing an unlocked docNo does not get round it.
    const res2 = await app().request('/mfg-sales-orders/SO-A/items/line-b', { method: 'DELETE' }, env);
    expect(res2.status).toBe(404);
    expect(lineDeletes()).toEqual([]);
  });

  it('scopes the service-role delete to the URL docNo as well as the line id', async () => {
    soRows();
    state.role = 'admin';
    state.rows.mfg_sales_order_items = [{ ...OTHER_LINE, doc_no: 'SO-A', id: 'line-a', total_centi: 0 }];
    await app().request('/mfg-sales-orders/SO-A/items/line-a', { method: 'DELETE' }, env);
    const del = lineDeletes()[0];
    expect(del).toBeDefined();
    expect(del!.filters).toEqual(expect.arrayContaining([['id', 'line-a'], ['doc_no', 'SO-A']]));
  });

  it('refuses a deactivated caller on every other SO write too (router gate)', async () => {
    state.role = null;
    for (const [method, path] of [['POST', '/mfg-sales-orders'], ['PATCH', '/mfg-sales-orders/SO-A'], ['DELETE', '/mfg-sales-orders/SO-A/payments/p1']] as const) {
      const res = await send(method, path, {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    expect(state.writes).toEqual([]);
  });
});

describe('Re-review #3 of #890 — every SO line route is pinned to the URL docNo', () => {
  // A line on SO-B, addressed through SO-A (which the caller owns / which is unlocked).
  const seed = () => {
    state.rows.mfg_sales_orders = [
      { doc_no: 'SO-A', salesperson_id: '11111111-1111-1111-1111-111111111111', internal_expected_dd: null, processing_date: null },
      { doc_no: 'SO-B', salesperson_id: 'someone-else', internal_expected_dd: null, processing_date: null },
    ];
    state.rows.mfg_sales_order_items = [{
      id: 'line-b', doc_no: 'SO-B', item_code: 'SOFA-1', item_group: 'sofa', qty: 1, unit_price_centi: 99_000,
      discount_centi: 0, unit_cost_centi: 0, line_cost_centi: 0, total_centi: 99_000, photo_urls: ['so-items/SO-B/line-b/p.jpg'],
      cancelled: false, variants: {}, description: null, description2: null, uom: 'UNIT', remark: null,
    }];
  };
  const itemWrites = () => state.writes.filter((w) => w.table === 'mfg_sales_order_items' || w.table === 'mfg_so_price_overrides');
  const bucket = { put: async () => undefined, delete: async () => undefined, get: async () => null };
  const envWithPhotos = { ...env, SO_ITEM_PHOTOS: bucket } as unknown as Env;

  it.each(['sales', 'admin'])('PATCH a line of another SO through %s\'s own docNo → 404, nothing written', async (role) => {
    seed(); state.role = role;
    const res = await send('PATCH', '/mfg-sales-orders/SO-A/items/line-b', { qty: 2, remark: 'x' });
    expect(res.status).toBe(404);
    expect(itemWrites()).toEqual([]);
  });

  it('admin price override of a line on another SO → 404, no audit row or update', async () => {
    seed(); state.role = 'admin';
    const res = await send('POST', '/mfg-sales-orders/SO-A/items/line-b/override', { overridePriceSen: 1, reason: 'x' });
    expect(res.status).toBe(404);
    expect(itemWrites()).toEqual([]);
  });

  it('photo upload onto a line of another SO → 404', async () => {
    seed(); state.role = 'sales';
    const fd = new FormData();
    fd.append('file', new File([new Uint8Array([1])], 'p.jpg', { type: 'image/jpeg' }));
    const res = await app().request('/mfg-sales-orders/SO-A/items/line-b/photos', { method: 'POST', body: fd }, envWithPhotos);
    expect(res.status).toBe(404);
    expect(itemWrites()).toEqual([]);
  });

  it('photo delete on a line of another SO → 404', async () => {
    seed(); state.role = 'sales';
    const key = encodeURIComponent('so-items/SO-B/line-b/p.jpg');
    const res = await app().request(`/mfg-sales-orders/SO-A/items/line-b/photos/${key}`, { method: 'DELETE' }, envWithPhotos);
    expect(res.status).toBe(404);
    expect(itemWrites()).toEqual([]);
  });

  it('a PATCH on the right SO still writes, filtered by id AND doc_no', async () => {
    seed(); state.role = 'admin';
    state.rows.mfg_sales_order_items = state.rows.mfg_sales_order_items!.map((r) => ({ ...r, doc_no: 'SO-A', id: 'line-a' }));
    await send('PATCH', '/mfg-sales-orders/SO-A/items/line-a', { remark: 'x' });
    const upd = state.writes.find((w) => w.table === 'mfg_sales_order_items' && w.op === 'update');
    expect(upd).toBeDefined();
    expect(upd!.filters).toEqual(expect.arrayContaining([['id', 'line-a'], ['doc_no', 'SO-A']]));
  });
});
