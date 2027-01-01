/**
 * The health report this system sends the Houzs IT Hub, every 5 minutes from the
 * Worker's cron (src/index.ts).
 *
 * The hub's System health page rates every system on four golden signals — speed,
 * load, errors, capacity — and until now 2990's only showed speed, measured by the
 * hub pinging api.2990shome.com from outside. Nothing was reported from in here, so
 * load, errors and capacity read "not watched".
 *
 * WHICH SIGNAL A CHECK FEEDS IS DECIDED BY ITS KEY. The hub has no hand-written
 * mapping for the code 2990, so it matches each check's key against words
 * (backend/src/services/health/signals.ts in Houzs-IT/houzs-hub):
 *
 *   capacity  db_size | storage | disk | capacity | quota   -> db_size
 *   load      traffic | requests                            -> requests_24h (sent off)
 *   errors    error | crash | problem | screens | fail       -> errors_24h
 *   speed     speed | latency | slow                         -> db_speed
 *   (none)    shown on the page and warned about             -> stock_check
 *
 * Rename a key and its signal silently goes back to "not watched" — the hub says
 * nothing, the card just empties. A check sent with status "off" watches nothing
 * either.
 *
 * Two rules this file exists to keep:
 *  - NOTHING PERSONAL EVER LEAVES. Counts, times and fixed sentences only — no
 *    name, key, address, customer or staff id. Every sentence in a problem is fixed
 *    text, never a database row or an error's message.
 *  - A FAILED REPORT MUST NEVER DISTURB THE POS. One try per tick, 10 s timeout,
 *    and every path returns rather than throws.
 */

import type { R2Bucket } from '@cloudflare/workers-types';
import { readErrors, type ErrorTotals } from './error-counts';
import { buildHealthDetails, rateStockCheck } from './health-details';
import { CALM_MS, readStockCheck, runStockCheck, stockCheckDue, type StockCheck } from './health-stock-check';

export type HealthStatus = 'ok' | 'warning' | 'critical' | 'off';

/** One stat card on the hub's page: `value` is the figure, `summary` the line under it. */
export interface HealthCheck {
  key: string;
  label: string;
  value: string;
  status: HealthStatus;
  summary: string;
}

export interface HealthProblem {
  at: string;
  what: string;
  where: string | null;
  error: string | null;
}

export interface HealthReport {
  ok: boolean;
  time: string;
  db: { ok: boolean; latency_ms: number };
  counts: Record<string, number>;
  checks: HealthCheck[];
  problems: HealthProblem[];
}

/**
 * What was measured this tick. `null` means "could not be measured", which is a
 * different fact from zero and is never reported as zero.
 */
export interface HealthFacts {
  time: string;
  db: { ok: boolean; latency_ms: number };
  /** Payment slip uploads that failed their content check (hash/size mismatch). */
  slipFailures24h: number | null;
  /** Payment slip uploads abandoned and cleared by the reaper — routine, not a fault. */
  slipsExpired24h: number | null;
  /** 5xx answers and screen errors in the last 24 h (lib/error-counts.ts). */
  appErrors: ErrorTotals | null;
  capacity: CapacityFacts | null;
  /** Last night's stock check (lib/health-stock-check.ts). */
  stockCheck: StockCheck | null;
  problems: HealthProblem[];
}

/** The hub's own rule for a slow answer, so a card here reads the same as the page. */
const SLOW_MS = 2000;

/** The hub drops anything past these; cut here so it is our own numbers that survive. */
const MAX_CHECKS = 40;
const MAX_PROBLEMS = 30;

const TIMEOUT_MS = 10_000;

const SCREEN_WARNING = 10;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * CAPACITY. PostgREST has no size function, so the figures come from one RPC,
 * public.hub_database_capacity() (packages/db/migrations/0240): database size, and
 * connections open against max_connections. Until that migration is applied, or when
 * the call fails, the check is sent switched off with the reason on it: the hub then
 * shows capacity as not watched, which is the true state.
 *
 * The value stays "N.NN GB": the hub reads that shape and warns by its own size rule.
 */
const DB_SIZE_OFF = 'The database size could not be read this time.';
const GB = 1024 ** 3;
/** Three quarters of the 8 GB of disk in the Supabase plan, the same line the hub draws. */
const SIZE_WARNING_GB = 6;
/** Past this share of max_connections new requests are close to being refused. */
const CONNECTIONS_WARNING = 0.8;

export interface CapacityFacts {
  sizeBytes: number;
  connections: number;
  maxConnections: number;
}

function capacityCheck(c: CapacityFacts | null): HealthCheck {
  const base = { key: 'db_size', label: 'Database size' };
  if (!c) return { ...base, value: '—', status: 'off', summary: DB_SIZE_OFF };
  const full = c.sizeBytes / GB >= SIZE_WARNING_GB;
  const busy = c.connections >= c.maxConnections * CONNECTIONS_WARNING;
  const inUse = `${c.connections} of ${c.maxConnections} database connections open`;
  return {
    ...base,
    value: `${(c.sizeBytes / GB).toFixed(2)} GB`,
    status: full || busy ? 'warning' : 'ok',
    summary: busy
      ? `Nearly out of database connections: ${inUse}.`
      : full
        ? `The database is getting full. It warns from ${SIZE_WARNING_GB} GB. ${inUse}.`
        : `${inUse}.`,
  };
}

/** A recorded fault in plain words. Fixed sentences only — a row's own text is never sent. */
const PROBLEM: Record<string, string> = {
  'hash_mismatch (size differ)': 'A payment slip arrived different from what was uploaded',
};

const PROBLEM_FALLBACK = 'A payment slip upload failed its check';

export const HEALTH_CHECK_KEYS = ['db_speed', 'requests_24h', 'errors_24h', 'db_size', 'stock_check'] as const;

/**
 * The report, from the measurements. Pure: no clock, no network, no database — so the
 * keys, the wording and the one place `critical` is allowed are all unit-testable.
 *
 * `critical` pages IT and sends an email, so it is used for one thing only: the
 * database itself not answering. Everything else is `warning` at worst.
 */
export function buildHealthReport(facts: HealthFacts): HealthReport {
  const { db } = facts;

  const speed: HealthCheck = db.ok
    ? {
        key: 'db_speed',
        label: 'Database answer time',
        value: `${db.latency_ms} ms`,
        status: db.latency_ms >= SLOW_MS ? 'warning' : 'ok',
        summary:
          db.latency_ms >= SLOW_MS
            ? 'The database is answering slowly. Screens will feel heavy.'
            : 'How long the database took to answer one small read just now',
      }
    : {
        key: 'db_speed',
        label: 'Database answer time',
        value: '—',
        status: 'critical',
        summary: 'The database did not answer. Nothing can be read or saved.',
      };

  // Since 21 Jul 2026 the POS saves its orders in Houzs ERP, not in this database, and
  // this Worker holds no key to read them there (a Houzs call needs a signed-in person's
  // session). Counting the order tables here read 0 on a day with real sales, so the
  // check is sent switched off and the hub shows load as not watched, the true state.
  const load: HealthCheck = {
    key: 'requests_24h',
    label: 'Orders in 24 h',
    value: 'Not measured',
    status: 'off',
    summary: '2990 orders are saved in Houzs ERP. This report cannot count them there yet.',
  };

  // Server errors, screen errors and payment slips that failed their content check. An
  // abandoned upload the reaper cleared is the reaper working, so it is named in the line
  // under the figure and not counted in it. A few screen errors in a day can be a tablet
  // that lost its signal, so those alone warn from SCREEN_WARNING.
  const server = facts.appErrors?.server ?? null;
  const screens = facts.appErrors?.screens ?? null;
  const total = (facts.slipFailures24h ?? 0) + (server ?? 0) + (screens ?? 0);
  const unread = [
    ...(server === null ? ['server and screen errors'] : []),
    ...(facts.slipFailures24h === null ? ['payment slips'] : []),
  ];
  const parts = [
    ...(server === null ? [] : [`Server errors ${server}, screen errors ${screens}`]),
    ...(facts.slipFailures24h === null ? [] : [`payment slips that failed their check ${facts.slipFailures24h}`]),
    ...(facts.slipsExpired24h ? [`${plural(facts.slipsExpired24h, 'abandoned upload')} cleared`] : []),
    ...(unread.length ? [`${unread.join(' and ')} could not be counted`] : []),
  ];
  // With a part unread, nothing found is not the same as nothing wrong.
  const errors: HealthCheck =
    unread.length && total === 0
      ? {
          key: 'errors_24h',
          label: 'Errors in 24 h',
          value: '—',
          status: 'off',
          summary: 'Could not be counted this time. Counted again in 5 minutes.',
        }
      : {
          key: 'errors_24h',
          label: 'Errors in 24 h',
          value: String(total),
          status:
            (facts.slipFailures24h ?? 0) > 0 || (server ?? 0) > 0 || (screens ?? 0) >= SCREEN_WARNING ? 'warning' : 'ok',
          summary: parts.join(' · '),
        };

  const capacity = capacityCheck(facts.capacity);
  const stock: HealthCheck = { key: 'stock_check', label: 'Posted documents that moved no stock', ...rateStockCheck(facts.stockCheck, facts.time) };

  const counts: Record<string, number> = {};
  if (facts.slipFailures24h !== null) counts.slip_failures_24h = facts.slipFailures24h;
  if (facts.slipsExpired24h !== null) counts.slip_uploads_cleared_24h = facts.slipsExpired24h;
  if (server !== null) counts.server_errors_24h = server;
  if (screens !== null) counts.screen_errors_24h = screens;

  const checks = [speed, load, errors, capacity, stock].slice(0, MAX_CHECKS);

  return {
    ok: db.ok && !checks.some((c) => c.status === 'critical'),
    time: facts.time,
    db,
    counts,
    checks,
    problems: facts.problems.slice(0, MAX_PROBLEMS),
  };
}

/** A Supabase client, named loosely on purpose: the Worker builds it, the tests mock it. */
type Db = {
  from: (table: string) => any;
  rpc: (fn: string) => any;
};

async function tryCapacity(db: Db): Promise<CapacityFacts | null> {
  try {
    const { data, error } = await db.rpc('hub_database_capacity');
    const facts = {
      sizeBytes: Number(data?.size_bytes),
      connections: Number(data?.connections),
      maxConnections: Number(data?.max_connections),
    };
    // An answer that is missing a figure is no answer, never a zero.
    return !error && facts.sizeBytes > 0 && facts.connections > 0 && facts.maxConnections > 0 ? facts : null;
  } catch {
    return null;
  }
}

/**
 * Measure this system now. Never throws: each measurement is taken on its own and answers
 * null when it cannot be taken. Only the stock check is read from last night.
 */
async function readFacts(db: Db, bucket: R2Bucket | undefined, now: Date): Promise<HealthFacts> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const started = Date.now();
  const dbState = await (async () => {
    try {
      // One indexed row from a tiny table: the cheapest honest round trip to Postgres.
      const { error } = await db.from('showrooms').select('id').limit(1);
      return { ok: !error, latency_ms: Date.now() - started };
    } catch {
      return { ok: false, latency_ms: Date.now() - started };
    }
  })();

  const [capacity, appErrors, stockCheck] = await Promise.all([
    tryCapacity(db),
    readErrors(bucket, now),
    readStockCheck(bucket),
  ]);

  // `pending_slip_uploads` is the only table in this database that records a fault.
  // There is no failed_at column, so the window is created_at: the upload TTL is one
  // hour, so a row is marked failed within an hour of being made and the count is a
  // true 24 h picture give or take that hour.
  const slips = await (async () => {
    try {
      const { data, error } = await db
        .from('pending_slip_uploads')
        .select('error_msg, created_at')
        .eq('status', 'failed')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return null;
      return (data ?? []) as { error_msg: string | null; created_at: string }[];
    } catch {
      return null;
    }
  })();

  // 'reaper: expired' is an abandoned upload, not a fault (lib/reaper.ts writes it).
  const faults = slips?.filter((r) => !(r.error_msg ?? '').startsWith('reaper: expired')) ?? null;

  return {
    time: now.toISOString(),
    db: dbState,
    slipFailures24h: faults ? faults.length : null,
    slipsExpired24h: slips ? slips.length - (faults?.length ?? 0) : null,
    appErrors,
    capacity,
    stockCheck,
    problems: (faults ?? []).slice(0, MAX_PROBLEMS).map((r) => ({
      at: r.created_at,
      // Fixed sentences, and a place that names no staff member, showroom or order.
      what: PROBLEM[r.error_msg ?? ''] ?? PROBLEM_FALLBACK,
      where: 'Payment slip upload',
      error: r.error_msg && PROBLEM[r.error_msg] ? r.error_msg : null,
    })).concat(
      // Fixed sentences again; the place is an address reduced to plain words.
      (appErrors?.latest ?? []).map((e) => ({
        at: e.at,
        what: e.source === 'api' ? 'A request failed on the server' : `A screen failed in the ${e.source === 'pos' ? 'POS' : 'office app'}`,
        where: e.path,
        error: [e.name, e.status, e.version && `version ${e.version}`, `${e.count} in one hour`].filter(Boolean).join(', '),
      })),
    ),
  };
}

export async function measureHealth(db: Db, bucket: R2Bucket | undefined, now = new Date()): Promise<HealthReport> {
  return buildHealthReport(await readFacts(db, bucket, now));
}

export type SendResult =
  | { sent: false; reason: 'not_configured' }
  | { sent: false; reason: 'refused'; status: number }
  | { sent: false; reason: 'unreachable' }
  | { sent: true; ok: boolean };

export interface HealthHubEnv {
  IT_HUB_URL?: string;
  IT_HUB_API_KEY?: string;
  SO_ITEM_PHOTOS?: R2Bucket;
}

/** Never throws. An older hub answers 404, which costs a log line. */
async function sendDetails(post: (path: string, body: unknown) => Promise<Response>, facts: HealthFacts, report: HealthReport): Promise<void> {
  try {
    const res = await post('/details', buildHealthDetails(facts, report));
    if (!res.ok) console.error(JSON.stringify({ ts: facts.time, event: 'hub_details_refused', status: res.status }));
  } catch (err) {
    console.error(JSON.stringify({ ts: facts.time, event: 'hub_details_error', message: err instanceof Error ? err.message : String(err) }));
  }
}

/**
 * Measure and send. Called from the cron; answers what happened and never throws, so a
 * hub outage or a wrong key costs this system nothing but a log line.
 *
 * With no address or no key nothing is measured and nothing is sent — the owner sets
 * both as Worker secrets himself, and until he does this is simply off.
 */
export async function sendHealthReport(env: HealthHubEnv, db: Db): Promise<SendResult> {
  const base = (env.IT_HUB_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.IT_HUB_API_KEY ?? '').trim();
  if (!base || !key) {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: 'hub_health_skipped',
        reason: 'IT_HUB_URL or IT_HUB_API_KEY not set',
      }),
    );
    return { sent: false, reason: 'not_configured' };
  }

  const post = (path: string, body: unknown) =>
    fetch(`${base}/api/v1/sys/health${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  try {
    const now = new Date();
    const facts = await readFacts(db, env.SO_ITEM_PHOTOS, now);
    const report = buildHealthReport(facts);
    const res = await post('', report);
    if (!res.ok) {
      console.error(
        JSON.stringify({ ts: new Date().toISOString(), event: 'hub_health_refused', status: res.status }),
      );
      return { sent: false, reason: 'refused', status: res.status };
    }
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: 'hub_health_sent',
        ok: report.ok,
        db_ms: report.db.latency_ms,
        checks: report.checks.map((c) => `${c.key}:${c.status}`).join(','),
      }),
    );
    // The report is out. Nothing after this line may change what it answers.
    await sendDetails(post, facts, report);
    if (env.SO_ITEM_PHOTOS && facts.db.ok && facts.db.latency_ms < CALM_MS && stockCheckDue(facts.stockCheck, now)) {
      await runStockCheck(db, env.SO_ITEM_PHOTOS, facts.stockCheck, now);
    }
    return { sent: true, ok: report.ok };
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: 'hub_health_error',
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return { sent: false, reason: 'unreachable' };
  }
}
