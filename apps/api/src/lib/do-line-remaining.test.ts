// How much of a delivery may still be invoiced or returned. The database gives 1,000 rows at most in one answer, so an
// invoice line past that used to be missed, and its goods could be invoiced again. Invented rows only.
import { describe, expect, it } from 'vitest';
import { doLineRemaining, resolveCandidateDoIds } from './do-line-remaining';
import { paginateAll } from './paginate-all';

type Row = Record<string, unknown>;
const N = 1200;
const id = (kind: string, i: number) => `${kind}-${String(i).padStart(4, '0')}`;
const tables: Record<string, Row[]> = {
  delivery_orders: Array.from({ length: N }, (_, i) => ({ id: id('do', i), do_number: id('DO', i), status: i === 0 ? 'DRAFT' : 'DELIVERED', do_date: '2026-11-01' })),
  delivery_order_items: Array.from({ length: N }, (_, i) => ({ id: id('line', i), delivery_order_id: id('do', i), item_code: 'ITEM', qty: 2 })),
  sales_invoices: [{ id: 'inv', status: 'SENT' }],
  sales_invoice_items: Array.from({ length: N }, (_, i) => ({ id: id('sil', i), do_item_id: id('line', i), qty: 2, sales_invoice_id: 'inv' })),
  delivery_return_items: [],
};

/** The database's web interface: one answer holds 1,000 rows at most, and nothing says so. */
function edge(broken?: string) {
  return { from: (table: string) => {
    let rows = tables[table] ?? [];
    let window: [number, number] = [0, 999];
    const q: Record<string, unknown> = {
      select: () => q, order: () => q,
      in: (k: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[k])); return q; },
      not: () => { rows = rows.filter((r) => r.status !== 'DRAFT'); return q; },
      limit: (n: number) => { window = [0, Math.min(n, 1000) - 1]; return q; },
      range: (a: number, b: number) => { window = [a, Math.min(b, a + 999)]; return q; },
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(table === broken
        ? { data: null, error: { message: 'statement timeout' } }
        : { data: rows.slice(window[0], window[1] + 1), error: null }).then(ok, no),
    };
    return q;
  } };
}

describe('what is left to invoice or return', () => {
  it('offers every delivery, past 1,000', async () => {
    expect(await resolveCandidateDoIds(edge(), undefined)).toHaveLength(N - 1);
  });
  it('counts every line already invoiced, past 1,000: nothing is left to invoice twice', async () => {
    const left = await doLineRemaining(edge(), tables.delivery_orders!.map((d) => d.id as string));
    expect(left.size).toBe(N - 1);
    expect([...left.values()].filter((l) => l.remaining !== 0)).toEqual([]);
  });
  it('stops when the invoices cannot be read, instead of saying none were made', async () => {
    await expect(doLineRemaining(edge('sales_invoice_items'), ['do-0001'])).rejects.toThrow('statement timeout');
  });
});

it('a list too long to finish is an error, not the part that was read', async () => {
  const page = Array.from({ length: 1000 }, () => ({}));
  const r = await paginateAll(async () => ({ data: page, error: null }));
  expect([r.data, r.error?.message]).toEqual([null, 'more than 200000 rows to read at once']);
});
