// Over 1,000 orders read whole are also over 1,000 order numbers to look up, and an address longer than 16 KB is refused.
// Each lookup goes in batches, and a lookup that fails stops the run. Invented rows only.
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
const { recomputeSoStockAllocation } = await import('./so-stock-allocation');
const { salesAnalysis } = await import('../routes/sales-analysis');
const { reports } = await import('../routes/reports');

type Row = Record<string, unknown>;
const N = 1500;
const doc = (i: number) => `SO-2611-${String(i).padStart(4, '0')}`;
const uuid = (kind: string, i: number) => `${kind}-0000-4000-8000-${String(i).padStart(12, '0')}`;
const each = (row: (i: number) => Row, n = N): Row[] => Array.from({ length: n }, (_, i) => row(i));
// Every order but the last has been delivered; one piece is in stock.
const tables = (item_code: string): Record<string, Row[]> => ({
  staff: [{ id: 'me', role: 'super_admin', active: true }],
  mfg_sales_orders: each((i) => ({
    doc_no: doc(i), status: 'CONFIRMED', created_at: '2026-11-01', so_date: '2026-11-01', customer_delivery_date: '2026-12-01',
    total_revenue_centi: 100, total_margin_centi: 10, service_centi: 5, customer_id: null, is_test: false,
  })),
  mfg_sales_order_items: each((i) => ({
    id: uuid('00000001', i), doc_no: doc(i), item_code, item_group: 'mattress', qty: 1, warehouse_id: 'wh', variants: null,
    stock_status: 'PENDING', stock_qty_ready: 0, cancelled: false, total_centi: 5,
  })),
  mfg_sales_order_payments: each((i) => ({ id: uuid('00000002', i), so_doc_no: doc(i), amount_centi: 7, paid_at: '2026-11-02' })),
  delivery_orders: each((i) => ({ id: uuid('00000003', i), status: 'DELIVERED' }), N - 1),
  delivery_order_items: each((i) => ({ id: uuid('00000004', i), so_item_id: uuid('00000001', i), qty: 1, delivery_order_id: uuid('00000003', i) }), N - 1),
  inventory_balances: [{ warehouse_id: 'wh', product_code: 'BED', variant_key: '', qty: 1 }],
});

/** Every row of a whole list, as the complete reader gives it, and no address over 16 KB. */
function edge(data: Record<string, Row[]>, broken?: string) {
  const written: Array<{ table: string; values: Row; rows: unknown[] }> = [];
  const from = (table: string) => {
    let rows = data[table] ?? [];
    let address = 200, one = false, values: Row | null = null, ids: unknown[] = [];
    const q: Record<string, unknown> = {
      in: (k: string, vs: unknown[]) => { ids = vs; address += vs.join('%2C').length; rows = rows.filter((r) => vs.includes(r[k])); return self; },
      eq: (k: string, v: unknown) => { if (values) ids = [v]; rows = rows.filter((r) => r[k] === v); return self; },
      range: (a: number, b: number) => { rows = rows.slice(a, Math.min(b, a + 999) + 1); return self; },
      maybeSingle: () => { one = true; return self; },
      update: (v: Row) => { values = v; return self; },
      insert: () => self,
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => {
        if (values) { written.push({ table, values, rows: ids }); return Promise.resolve({ data: null, error: null }).then(ok, no); }
        const message = table === broken ? 'statement timeout' : address > 16_000 ? 'URI too long' : null;
        return Promise.resolve(message ? { data: null, error: { message } } : { data: one ? rows[0] ?? null : rows, error: null }).then(ok, no);
      },
    };
    const self: object = new Proxy(q, { get: (o, k: string) => o[k] ?? (() => self) });
    return self;
  };
  return { written, from, rpc: async () => ({ data: true, error: null }) };
}

describe('which order lines have their stock', () => {
  it('knows what was delivered on every open order, so the piece in stock goes to the one still waiting', async () => {
    const sb = edge(tables('BED'));
    expect(await recomputeSoStockAllocation(sb)).toMatchObject({ ok: true, linesFlipped: 1 });
    expect(sb.written.filter((w) => w.table === 'mfg_sales_order_items').map((w) => [w.values.stock_status, w.rows])).toEqual([['READY', [uuid('00000001', N - 1)]]]);
  });
  it.each(['mfg_sales_order_items', 'delivery_order_items', 'delivery_orders', 'inventory_balances'])('changes nothing when %s cannot be read', async (table) => {
    const sb = edge(tables('BED'), table);
    expect(await recomputeSoStockAllocation(sb)).toMatchObject({ ok: false, linesFlipped: 0 });
    expect(sb.written).toEqual([]);
  });
});

describe('screens over every order', () => {
  const open = async (route: Hono<never>, path: string) => {
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('supabase' as never, edge(tables('SVC-DELIVERY')) as never); c.set('user' as never, { id: 'me' } as never); await next(); });
    app.route('/', route as never);
    return app.request(path);
  };
  it('the sales analysis counts the delivery charged on every order', async () => {
    const res = await open(salesAnalysis as never, '/');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ overview: { deliveryCenti: { chargedCount: N } } });
  });
  it('the order report opens with what was paid on every order', async () => {
    const res = await open(reports as never, '/sales-order-detail-listing');
    expect(res.status).toBe(200);
    const { rows } = (await res.json()) as { rows: Array<{ paid_total_centi: number }> };
    expect(rows.filter((r) => r.paid_total_centi === 7)).toHaveLength(N);
  });
});
