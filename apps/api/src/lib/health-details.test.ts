import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHealthDetails, rateStockCheck } from './health-details';
import { buildHealthReport, sendHealthReport, type HealthFacts } from './health-hub';
import { runStockCheck, stockCheckDue, type StockCheck } from './health-stock-check';
import { reconcileLedger } from './reconcile-ledger';

const TIME = '2027-01-01T04:00:00.000Z';
const NIGHT = '2026-12-31T18:00:00.000Z';
const found = (count: number): StockCheck => ({
  triedAt: NIGHT,
  readAt: NIGHT,
  count,
  issues: Array.from({ length: Math.min(count, 50) }, (_, i) => ({ docType: 'GRN', docNo: `TEST-${i + 1}`, status: 'POSTED' })),
});
const facts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  time: TIME,
  db: { ok: true, latency_ms: 20 },
  slipFailures24h: 0,
  slipsExpired24h: 0,
  appErrors: { server: 0, screens: 0, latest: [] },
  capacity: { sizeBytes: 1024 ** 3, connections: 9, maxConnections: 60 },
  stockCheck: found(0),
  problems: [],
  ...over,
});
const details = (f: HealthFacts) => buildHealthDetails(f, buildHealthReport(f)).sections;

/** PostgREST as it is: never more than 1000 rows in one answer. */
const stockDb = (tables: Record<string, Record<string, string>[]>, broken = '') => ({
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, order: () => q,
      range: (from: number, to: number) => {
        q.page = (tables[table] ?? []).slice(from, Math.min(to + 1, from + 1000));
        return q;
      },
      abortSignal: async () => (table === broken ? { data: null, error: { message: 'timed out' } } : { data: q.page, error: null }),
    };
    return q;
  },
});

const fakeBucket = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    r2: {
      get: async (key: string) => (kept.has(key) ? { json: async () => JSON.parse(kept.get(key)!) } : null),
      put: async (key: string, body: string) => void kept.set(key, body),
      list: async () => ({ objects: [] }),
    } as any,
  };
};

afterEach(() => vi.unstubAllGlobals());

describe('the lists behind the report', () => {
  it('what is not measured says so and is never shown as fine', () => {
    const all = details(facts({ appErrors: null, capacity: null, stockCheck: null }));
    for (const key of ['errors', 'jobs', 'transfers', 'sign_ins', 'services', 'backups', 'database']) {
      expect([key, all[key]?.status]).toEqual([key, 'not_measured']);
      expect(all[key]?.summary).not.toBe('');
    }
    expect(all.backups?.rows[0]).toMatchObject({ status: 'not_measured', last_at: null });
  });

  it('with the payment slips unread it does not say there was no error', () => {
    expect(details(facts({ slipFailures24h: null, slipsExpired24h: null })).errors).toMatchObject({ status: 'not_measured', summary: 'The payment slips could not be read this time' });
  });

  it('lists each document that moved no stock, with the true total', () => {
    const { backups } = details(facts({ stockCheck: found(70) }));
    expect(backups).toMatchObject({ status: 'warning', total: 72 });
    expect(backups?.rows).toHaveLength(52);
    expect(backups?.rows[1]).toEqual({ name: 'GRN TEST-1', status: 'warning', note: 'Status POSTED. Posted, but no stock moved.', last_at: NIGHT });
  });

  it('an error line has a place, a count and no staff figure it does not have', () => {
    const { errors } = details(facts({
      appErrors: { server: 2, screens: 0, latest: [{ source: 'api', path: '/orders/:id', name: 'Error', version: 'abc', status: '500', at: TIME, count: 2 }] },
    }));
    expect(errors).toMatchObject({ status: 'warning', total: 1 });
    expect(errors?.rows[0]).toEqual({ kind: 'Request failed', place: 'Server: /orders/:id', message: 'Error, answer 500, version abc', count: 2, people: null, last_at: TIME });
  });
});

describe('the stock check', () => {
  it('names the first documents, so the alert email says what is wrong', () => {
    expect(rateStockCheck(found(5), TIME)).toEqual({
      value: '5', status: 'warning',
      summary: 'Posted, but no stock moved: GRN TEST-1, GRN TEST-2, GRN TEST-3 and 2 more. Check the stock of each in the office app.',
    });
  });

  it('never run, or two nights old, could not be checked', () => {
    expect(rateStockCheck(null, TIME).summary).toMatch(/^Could not be checked/);
    expect(rateStockCheck({ ...found(0), readAt: '2026-12-29T18:00:00.000Z' }, TIME)).toMatchObject({ value: 'Not measured', status: 'warning' });
  });

  it('runs at night, once, and waits an hour after a failed try', () => {
    const at = (iso: string) => new Date(iso);
    expect(stockCheckDue(null, at(TIME))).toBe(false);
    expect(stockCheckDue(null, at(NIGHT))).toBe(true);
    expect(stockCheckDue(found(0), at('2026-12-31T19:30:00Z'))).toBe(false);
    expect(stockCheckDue(found(0), at('2027-01-01T18:00:00Z'))).toBe(true);
    const failed = { ...found(0), readAt: null };
    expect(stockCheckDue(failed, at('2026-12-31T18:05:00Z'))).toBe(false);
    expect(stockCheckDue(failed, at('2026-12-31T19:00:00Z'))).toBe(true);
  });

  it('a movement past the first 1000 rows still counts', async () => {
    const inventory_movements = Array.from({ length: 1500 }, (_, i) => ({ source_doc_type: 'GRN', source_doc_id: `g${i}` }));
    const db = stockDb({ inventory_movements, grns: [{ id: 'g1400', grn_number: 'TEST-1', status: 'POSTED' }, { id: 'none', grn_number: 'TEST-2', status: 'POSTED' }] });
    expect((await reconcileLedger(db)).issues.map((i) => i.docNo)).toEqual(['TEST-2']);
  });

  it('half a read is never "all fine", and the last good answer stays', async () => {
    await expect(reconcileLedger(stockDb({}, 'grns'))).rejects.toThrow('timed out');
    const { kept, r2 } = fakeBucket();
    await runStockCheck(stockDb({}, 'grns'), r2, found(2), new Date('2027-01-01T18:00:00Z'));
    expect(JSON.parse([...kept.values()][0]!)).toMatchObject({ triedAt: '2027-01-01T18:00:00.000Z', readAt: NIGHT, count: 2 });
  });
});

describe('sending the lists', () => {
  const db = {
    rpc: async () => ({ data: null, error: {} }),
    from: () => {
      const q: any = { select: () => q, eq: () => q, gte: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
      return q;
    },
  };
  const env = { IT_HUB_URL: 'https://hub.example', IT_HUB_API_KEY: 'k' };

  it('follows the report with the same key', async () => {
    const sent = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', sent);
    expect(await sendHealthReport(env, db)).toEqual({ sent: true, ok: true });
    expect(sent.mock.calls.map(([url]) => url)).toEqual(['https://hub.example/api/v1/sys/health', 'https://hub.example/api/v1/sys/health/details']);
    expect(sent.mock.calls[1]?.[1].headers).toMatchObject({ Authorization: 'Bearer k' });
  });

  it('a refused or broken details message never changes the answer of the report', async () => {
    for (const answer of [async () => new Response('no', { status: 404 }), async () => { throw new Error('down'); }]) {
      vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/details') ? answer() : new Response('{}', { status: 201 }))));
      expect(await sendHealthReport(env, db)).toEqual({ sent: true, ok: true });
    }
  });
});
