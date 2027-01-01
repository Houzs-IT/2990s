import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import { addressPattern, readErrors, recordError } from './error-counts';
import { buildHealthReport, measureHealth } from './health-hub';
import { countServerErrors } from '../middleware/count-errors';
import { clientErrors, MAX_A_MINUTE } from '../routes/client-errors';
import { health, DB_LIMIT_MS } from '../routes/health';

const db = vi.hoisted(() => ({ answer: (): PromiseLike<{ error: unknown }> => Promise.resolve({ error: null }) }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: () => ({ select: () => ({ limit: () => db.answer() }) }) }),
}));
afterEach(() => vi.useRealTimers());

/** The parts of an R2 bucket that are used. */
function bucket() {
  const kept = new Map<string, Record<string, string>>();
  const b = {
    head: async (k: string) => (kept.has(k) ? { customMetadata: kept.get(k) } : null),
    put: async (k: string, _v: string, o: { customMetadata: Record<string, string> }) => void kept.set(k, o.customMetadata),
    list: async () => ({ objects: [...kept].map(([key, customMetadata]) => ({ key, customMetadata })) }),
    delete: async (keys: string[]) => keys.forEach((k) => kept.delete(k)),
  };
  return { kept, r2: b as any };
}

const ORIGIN = 'https://pos.example';
const now = new Date('2026-12-27T12:30:00.000Z');

describe('the address that is kept', () => {
  it('keeps plain words only: no id, document number, token or query', () => {
    expect(addressPattern('/mfg-sales-orders/SO-2607-019/items?phone=0123')).toBe('/mfg-sales-orders/:id/items');
    expect(addressPattern('/story/9f3a1c')).toBe('/story/:id');
  });
});

describe('5xx answers', () => {
  it('counts a thrown one and a returned one, and not a 404 or the database probe', async () => {
    const { kept, r2 } = bucket();
    const app = new Hono<any>();
    app.use('*', countServerErrors);
    app.get('/boom/:id', () => {
      throw new TypeError('private words');
    });
    app.get('/busy', (c) => c.json({}, 503));
    app.get('/gone', (c) => c.json({}, 404));
    app.get('/health/db', (c) => c.json({}, 503));
    app.onError((_e, c) => c.json({}, 500));
    const env = { SO_ITEM_PHOTOS: r2 };
    await app.request('/boom/SO-1', {}, env);
    expect([...kept.values()]).toEqual([expect.objectContaining({ count: '1', path: '/boom/:id', name: 'TypeError', status: '500' })]);
    await app.request('/busy', {}, env);
    await app.request('/gone', {}, env);
    await app.request('/health/db', {}, env);
    expect([...kept.values()]).toEqual([expect.objectContaining({ count: '2', path: '/busy', status: '503' })]);
    expect(JSON.stringify([...kept])).not.toContain('private');
  });
});

describe('screen errors', () => {
  const send = (r2: unknown, body: unknown, origin: string | null = ORIGIN) =>
    clientErrors.request(
      '/',
      { method: 'POST', body: JSON.stringify(body), headers: origin ? { origin } : {} },
      { ALLOWED_ORIGINS: ORIGIN, SO_ITEM_PHOTOS: r2 },
    );

  it('takes a report from our own screens only, keeps no message, and stops counting in a flood', async () => {
    const { kept, r2 } = bucket();
    const report = { app: 'pos', path: '/handover-confirmed/SO-1', name: 'TypeError', version: 'index-Ab1.js', message: 'private' };
    expect((await send(r2, report, null)).status).toBe(403);
    expect((await send(r2, report, 'https://else.example')).status).toBe(403);
    expect((await send(r2, { ...report, app: 'other' })).status).toBe(400);
    expect((await send(r2, { ...report, name: 'x'.repeat(2000) })).status).toBe(400);
    expect(kept.size).toBe(0);
    for (let i = 0; i < MAX_A_MINUTE + 5; i++) expect((await send(r2, report)).status).toBe(204);
    expect([...kept.values()]).toEqual([
      expect.objectContaining({ count: String(MAX_A_MINUTE), path: '/handover-confirmed/:id', version: 'index-Ab1.js' }),
    ]);
    expect(JSON.stringify([...kept])).not.toContain('private');
  });
});

describe('the last 24 hours in the health report', () => {
  const seen = { path: '/a', name: 'Error', version: '', status: '500' };

  it('adds the hours up and clears what is older', async () => {
    const { kept, r2 } = bucket();
    await recordError(r2, { ...seen, source: 'api' }, new Date(now.getTime() - 30 * 3_600_000));
    await recordError(r2, { ...seen, source: 'api' }, new Date(now.getTime() - 2 * 3_600_000));
    await recordError(r2, { ...seen, source: 'api' }, now);
    await recordError(r2, { ...seen, source: 'office', status: '' }, now);
    const totals = await readErrors(r2, now);
    expect(totals).toMatchObject({ server: 2, screens: 1 });
    expect(kept.size).toBe(3);
  });

  it('reports them in errors_24h with a plain problem each', async () => {
    const { r2 } = bucket();
    await recordError(r2, { ...seen, source: 'api' }, now);
    const chain: any = { eq: () => chain, gte: () => chain, order: () => chain, limit: async () => ({ data: [], error: null }) };
    const report = await measureHealth(
      {
        rpc: async () => ({ data: null, error: {} }),
        from: (t: string) =>
          t === 'pending_slip_uploads'
            ? { select: () => chain }
            : { select: () => ({ limit: async () => ({ error: null }), gte: async () => ({ count: 0, error: null }) }) },
      },
      r2,
      now,
    );
    expect(report.checks.find((c) => c.key === 'errors_24h')).toMatchObject({ value: '1', status: 'warning' });
    expect(report.counts).toMatchObject({ server_errors_24h: 1, screen_errors_24h: 0 });
    expect(report.problems).toEqual([
      { at: now.toISOString(), what: 'A request failed on the server', where: '/a', error: 'Error, 500, 1 in one hour' },
    ]);
  });

  it('screen errors alone warn from ten', () => {
    const at = (screens: number) =>
      buildHealthReport({
        time: now.toISOString(),
        db: { ok: true, latency_ms: 1 },
        orders24h: 0,
        salesOrders24h: 0,
        slipFailures24h: 0,
        slipsExpired24h: 0,
        appErrors: { server: 0, screens, latest: [] },
        capacity: null,
        problems: [],
      }).checks.find((c) => c.key === 'errors_24h')!.status;
    expect([at(9), at(10)]).toEqual(['ok', 'warning']);
  });
});

describe('GET /health/db', () => {
  const ask = () => health.request('/db', {}, { SUPABASE_URL: 'https://x.example', SUPABASE_SERVICE_ROLE_KEY: 'k' });

  it('is 200 when the read answers and 503 when it fails, with no detail', async () => {
    db.answer = () => Promise.resolve({ error: null });
    const good = await ask();
    expect([good.status, await good.json()]).toEqual([200, { ok: true }]);
    db.answer = () => Promise.resolve({ error: { message: 'private words' } });
    const bad = await ask();
    expect([bad.status, await bad.json()]).toEqual([503, { ok: false }]);
    db.answer = () => Promise.reject(new Error('private words'));
    expect((await ask()).status).toBe(503);
  });

  it('gives up after 8 seconds', async () => {
    vi.useFakeTimers();
    db.answer = () => new Promise(() => {});
    const asked = ask();
    await vi.advanceTimersByTimeAsync(DB_LIMIT_MS);
    expect((await asked).status).toBe(503);
    expect(DB_LIMIT_MS).toBe(8_000);
  });
});
