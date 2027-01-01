import { describe, it, expect, vi } from 'vitest';
import {
  buildHealthReport,
  measureHealth,
  sendHealthReport,
  HEALTH_CHECK_KEYS,
  type HealthCheck,
  type HealthFacts,
  type HealthReport,
} from './health-hub';

const facts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  time: '2026-12-27T12:00:00.000Z',
  db: { ok: true, latency_ms: 19 },
  slipFailures24h: 0,
  slipsExpired24h: 2,
  appErrors: { server: 0, screens: 0, latest: [] },
  capacity: { sizeBytes: 0.5 * 1024 ** 3, connections: 12, maxConnections: 60 },
  stockCheck: { triedAt: '2026-12-26T18:00:00.000Z', readAt: '2026-12-26T18:00:00.000Z', count: 0, issues: [] },
  problems: [],
  ...over,
});

const byKey = (report: HealthReport, key: string): HealthCheck =>
  report.checks.find((c) => c.key === key)!;

describe('buildHealthReport — the keys the hub reads the signals from', () => {
  it('sends the four keys the hub matches, and the stock check, every tick', () => {
    const report = buildHealthReport(facts());
    expect(report.checks.map((c) => c.key)).toEqual(['db_speed', 'requests_24h', 'errors_24h', 'db_size', 'stock_check']);
    expect([...HEALTH_CHECK_KEYS].sort()).toEqual(report.checks.map((c) => c.key).sort());
  });

  // If a key stops containing the hub's word, that signal silently reads "not watched"
  // again and nobody is told. These are the words, from the hub's signals.ts.
  it('each key still contains the word its signal is matched on', () => {
    const keys = buildHealthReport(facts()).checks.map((c) => c.key);
    expect(keys.some((k) => /db_size|storage|disk|capacity|quota/.test(k))).toBe(true); // capacity
    expect(keys.some((k) => /traffic|requests/.test(k))).toBe(true); // load
    expect(keys.some((k) => /error|crash|problem|screens|fail/.test(k))).toBe(true); // errors
    expect(keys.some((k) => /speed|latency|slow/.test(k))).toBe(true); // speed
  });

  it('states the database size and the connections against the limit', () => {
    const size = byKey(buildHealthReport(facts()), 'db_size');
    expect(size).toMatchObject({ value: '0.50 GB', status: 'ok', summary: '12 of 60 database connections open.' });
  });

  it('warns when the database is large or the connections are nearly all taken', () => {
    const large = facts({ capacity: { sizeBytes: 6 * 1024 ** 3, connections: 12, maxConnections: 60 } });
    expect(byKey(buildHealthReport(large), 'db_size').status).toBe('warning');
    const busy = facts({ capacity: { sizeBytes: 1024 ** 3, connections: 48, maxConnections: 60 } });
    expect(byKey(buildHealthReport(busy), 'db_size')).toMatchObject({
      status: 'warning',
      summary: 'Nearly out of database connections: 48 of 60 database connections open.',
    });
  });

  it('sends capacity switched off, with the reason, when the size cannot be read', () => {
    const size = byKey(buildHealthReport(facts({ capacity: null })), 'db_size');
    expect(size.status).toBe('off');
    expect(size.summary).toMatch(/could not be read/i);
  });

  it('a check that could not be measured is sent off, not as zero', () => {
    const report = buildHealthReport(
      facts({ slipFailures24h: null, slipsExpired24h: null, appErrors: null }),
    );
    expect(byKey(report, 'requests_24h').status).toBe('off');
    expect(byKey(report, 'errors_24h').status).toBe('off');
    expect(report.counts).toEqual({});
  });

  // 2990 orders are saved in Houzs ERP since 21 Jul 2026. The order tables here are empty
  // on a day with real sales, so no figure from them may leave, least of all a 0.
  it('says orders are not measured, never 0 and never fine', () => {
    const report = buildHealthReport(facts());
    expect(byKey(report, 'requests_24h')).toMatchObject({ value: 'Not measured', status: 'off' });
    expect(byKey(report, 'requests_24h').summary).toContain('Houzs ERP');
    expect(report.counts).toEqual({
      slip_failures_24h: 0,
      slip_uploads_cleared_24h: 2,
      server_errors_24h: 0,
      screen_errors_24h: 0,
    });
  });
});

describe('buildHealthReport — critical pages IT, so only a broken database may use it', () => {
  it('marks nothing critical while the database answers', () => {
    const cases: HealthFacts[] = [
      facts({ slipFailures24h: 7 }),
      facts({ db: { ok: true, latency_ms: 9000 } }),
      facts({ slipFailures24h: null }),
      facts({ slipFailures24h: 99, db: { ok: true, latency_ms: 4000 } }),
    ];
    for (const f of cases) {
      const report = buildHealthReport(f);
      expect(report.checks.filter((c) => c.status === 'critical')).toEqual([]);
      expect(report.ok).toBe(true);
    }
  });

  it('a slow database is a warning, not a page in the night', () => {
    const report = buildHealthReport(facts({ db: { ok: true, latency_ms: 2500 } }));
    expect(byKey(report, 'db_speed').status).toBe('warning');
  });

  it('recorded faults are a warning however many there are', () => {
    expect(byKey(buildHealthReport(facts({ slipFailures24h: 1 })), 'errors_24h').status).toBe('warning');
    expect(byKey(buildHealthReport(facts({ slipFailures24h: 400 })), 'errors_24h').status).toBe('warning');
  });

  it('the database not answering is the one critical, and the report is not ok', () => {
    const report = buildHealthReport(facts({ db: { ok: false, latency_ms: 10_000 } }));
    expect(report.checks.filter((c) => c.status === 'critical').map((c) => c.key)).toEqual(['db_speed']);
    expect(report.ok).toBe(false);
  });
});

/** A fetch nobody should reach, and a database nobody should touch. */
const watched = () => {
  const sent = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', sent);
  return { sent, db: { from: vi.fn(), rpc: vi.fn() } };
};

describe('sendHealthReport — nothing is sent, and nothing measured, without the key', () => {
  it('sends nothing when neither the address nor the key is set', async () => {
    const { sent, db } = watched();
    expect(await sendHealthReport({}, db)).toEqual({ sent: false, reason: 'not_configured' });
    expect(sent).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('sends nothing when the key is missing, even with an address', async () => {
    const { sent, db } = watched();
    expect(await sendHealthReport({ IT_HUB_URL: 'https://hub.example' }, db)).toEqual({
      sent: false,
      reason: 'not_configured',
    });
    expect(sent).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('sends nothing when the address is missing, even with a key', async () => {
    const { sent, db } = watched();
    expect(await sendHealthReport({ IT_HUB_API_KEY: 'k' }, db)).toEqual({
      sent: false,
      reason: 'not_configured',
    });
    expect(sent).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a blank setting counts as not set', async () => {
    const { sent, db } = watched();
    expect(await sendHealthReport({ IT_HUB_URL: '  ', IT_HUB_API_KEY: '  ' }, db)).toEqual({
      sent: false,
      reason: 'not_configured',
    });
    expect(sent).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });
});

/** A Supabase client that answers every measurement, as PostgREST would. */
function fakeDb(rows: { error_msg: string | null; created_at: string }[] = []) {
  return {
    rpc: () =>
      Promise.resolve({ data: { size_bytes: 1024 ** 3, connections: 9, max_connections: 60 }, error: null }),
    from: (table: string) => {
      if (table === 'showrooms') {
        return { select: () => ({ limit: () => Promise.resolve({ data: [{ id: 'x' }], error: null }) }) };
      }
      if (table === 'pending_slip_uploads') {
        const chain: any = {
          eq: () => chain,
          gte: () => chain,
          order: () => chain,
          limit: () => Promise.resolve({ data: rows, error: null }),
        };
        return { select: () => chain };
      }
      throw new Error(`the report must not read ${table}`);
    },
  };
}

describe('sendHealthReport — what goes over the wire', () => {
  it('posts the report to the hub with the bearer key, and says it was sent', async () => {
    const sent = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', sent);

    const result = await sendHealthReport(
      { IT_HUB_URL: 'https://hub.example/', IT_HUB_API_KEY: 'secret' },
      fakeDb(),
    );

    expect(result).toEqual({ sent: true, ok: true });
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://hub.example/api/v1/sys/health');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    const body = JSON.parse(init.body as string);
    expect(body.checks.map((c: { key: string }) => c.key)).toEqual([
      'db_speed',
      'requests_24h',
      'errors_24h',
      'db_size',
      'stock_check',
    ]);
    expect(body.checks[1]).toMatchObject({ value: 'Not measured', status: 'off' });
    expect(Object.keys(body.counts).filter((k) => k.includes('order'))).toEqual([]);
  });

  it('a refusal or an outage is answered, never thrown — the POS must not feel it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 401 })));
    await expect(
      sendHealthReport({ IT_HUB_URL: 'https://hub.example', IT_HUB_API_KEY: 'k' }, fakeDb()),
    ).resolves.toEqual({ sent: false, reason: 'refused', status: 401 });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('timed out'); }));
    await expect(
      sendHealthReport({ IT_HUB_URL: 'https://hub.example', IT_HUB_API_KEY: 'k' }, fakeDb()),
    ).resolves.toEqual({ sent: false, reason: 'unreachable' });
  });

  it('a problem carries a fixed sentence and no row text of its own', async () => {
    const report = await measureHealth(
      fakeDb([
        { error_msg: 'hash_mismatch (size differ)', created_at: '2026-12-27T11:00:00.000Z' },
        { error_msg: 'reaper: expired', created_at: '2026-12-27T10:00:00.000Z' },
      ]),
      undefined,
    );
    expect(report.problems).toEqual([
      {
        at: '2026-12-27T11:00:00.000Z',
        what: 'A payment slip arrived different from what was uploaded',
        where: 'Payment slip upload',
        error: 'hash_mismatch (size differ)',
      },
    ]);
    // The abandoned upload is named under the figure, not counted as a fault.
    const errors = report.checks.find((c) => c.key === 'errors_24h')!;
    expect(errors.value).toBe('1');
    expect(errors.summary).toBe(
      'payment slips that failed their check 1 · 1 abandoned upload cleared · server and screen errors could not be counted',
    );
  });

  it('an unreadable measurement does not hide the rest', async () => {
    const db = {
      // What PostgREST answers before migration 0240 is applied.
      rpc: () => Promise.resolve({ data: null, error: { code: 'PGRST202' } }),
      from: (table: string) => {
        if (table === 'showrooms') {
          return { select: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) };
        }
        if (table === 'pending_slip_uploads') {
          const chain: any = {
            eq: () => chain,
            gte: () => chain,
            order: () => chain,
            limit: () => Promise.reject(new Error('stalled')),
          };
          return { select: () => chain };
        }
        throw new Error(`the report must not read ${table}`);
      },
    };
    const report = await measureHealth(db, undefined);
    expect(report.db.ok).toBe(true);
    expect(byKey(report, 'errors_24h').status).toBe('off');
    expect(byKey(report, 'db_size').status).toBe('off');
  });

  it('reads the size through the database function', async () => {
    const report = await measureHealth(fakeDb(), undefined);
    expect(byKey(report, 'db_size')).toMatchObject({ value: '1.00 GB', status: 'ok' });
  });
});
