// ----------------------------------------------------------------------------
// The other-salesperson grant, through the real SO routes.
//
// A self-scoped salesperson (role `sales`) without `can_view_other_sales` must
// not reach another salesperson's order by any route: the detail read, the
// board list, or a status change. With the grant, the same requests pass. The
// predicates are unit-tested in lib/roles.test.ts; this file proves the routes
// call them. Supabase is an in-memory fake, so the test is about which rows the
// route asks for, not about Postgres.
// ----------------------------------------------------------------------------

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { mfgSalesOrders } from './mfg-sales-orders';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  /** Every eq(col, value) the routes asked for, in order. */
  eqs: [] as Array<{ table: string; col: string; val: unknown }>,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      let rows: Row[] = [...(db.tables[table] ?? [])];
      const b: any = {};
      for (const m of ['select', 'neq', 'not', 'or', 'gte', 'lt', 'ilike', 'in', 'is', 'order', 'limit', 'update']) {
        b[m] = () => b;
      }
      b.eq = (col: string, val: unknown) => {
        db.eqs.push({ table, col, val });
        rows = rows.filter((r) => r[col] === val);
        return b;
      };
      b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null, count: rows.length }).then(res, rej);
      return b;
    },
  }),
}));

// The router applies supabaseAuth itself (a Supabase JWT check). The test
// replaces only that check: the caller is the x-test-user header, and the
// Supabase client is the fake above. Everything else is the real route.
vi.mock('../middleware/auth', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    supabaseAuth: async (c: any, next: () => Promise<void>) => {
      c.set('user', { id: c.req.header('x-test-user') });
      c.set('supabase', (createClient as unknown as () => unknown)());
      await next();
    },
  };
});

const ENV = { SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test' };

const app = new Hono<any>();
app.route('/mfg-sales-orders', mfgSalesOrders);

/** One request as the given salesperson. */
const call = (userId: string, path: string, init: RequestInit = {}) =>
  app.request(`http://api.test/mfg-sales-orders${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), 'x-test-user': userId },
  }, ENV);

const ALICE = 'alice'; // role sales, no grant  — the caller under test
const BOB = 'bob';     // role sales, grant on   — the granted salesperson
const CAROL = 'carol'; // role sales, no grant  — owns SO-1

beforeEach(() => {
  db.eqs.length = 0;
  db.tables = {
    staff: [
      { id: ALICE, role: 'sales', can_view_other_sales: false },
      { id: BOB, role: 'sales', can_view_other_sales: true },
      { id: CAROL, role: 'sales', can_view_other_sales: false },
    ],
    mfg_sales_orders: [
      { doc_no: 'SO-1', salesperson_id: CAROL, status: 'CONFIRMED', debtor_name: 'carol-cust' },
      { doc_no: 'SO-2', salesperson_id: ALICE, status: 'CONFIRMED', debtor_name: 'alice-cust' },
    ],
    mfg_sales_order_items: [],
  };
});

describe('another salesperson\'s order, without the grant', () => {
  it('the detail read answers 404, as for a nonexistent order', async () => {
    const res = await call(ALICE, '/SO-1');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('the board ignores ?salesperson= and filters to the caller', async () => {
    const res = await call(ALICE, `/mine?salesperson=${CAROL}`);
    expect(res.status).toBe(200);
    const eqs = db.eqs.filter((e) => e.table === 'mfg_sales_orders' && e.col === 'salesperson_id');
    expect(eqs.map((e) => e.val)).toEqual([ALICE]);
    const { salesOrders } = (await res.json()) as { salesOrders: Row[] };
    expect(salesOrders.map((o) => o.doc_no)).toEqual(['SO-2']);
  });

  it('a status change (process) answers 404 before any write', async () => {
    const res = await call(ALICE, '/SO-1/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    expect(res.status).toBe(404);
  });

  it('the picker gate answers false', async () => {
    const res = await call(ALICE, '/view-access');
    expect(await res.json()).toEqual({ viewAllSales: false });
  });
});

describe('the same requests, with the grant', () => {
  it('the detail read opens another salesperson\'s order (the SO PDF reads it too)', async () => {
    const res = await call(BOB, '/SO-1');
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain('carol-cust');
  });

  it('the board honours ?salesperson= for the granted caller', async () => {
    const res = await call(BOB, `/mine?salesperson=${CAROL}`);
    expect(res.status).toBe(200);
    const eqs = db.eqs.filter((e) => e.table === 'mfg_sales_orders' && e.col === 'salesperson_id');
    expect(eqs.map((e) => e.val)).toEqual([CAROL]);
  });

  it('the status change is no longer refused by the self-scope guard', async () => {
    const res = await call(BOB, '/SO-1/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'CONFIRMED' }),
    });
    expect(res.status).not.toBe(404);
  });

  it('the picker gate answers true', async () => {
    const res = await call(BOB, '/view-access');
    expect(await res.json()).toEqual({ viewAllSales: true });
  });

  it('cannot move another salesperson\'s order to itself (commission stays with CAROL)', async () => {
    const res = await call(BOB, '/SO-1', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ salespersonId: BOB }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'salesperson_change_forbidden' });
  });
});
