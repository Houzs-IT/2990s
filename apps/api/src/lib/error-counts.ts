/**
 * Server errors (5xx answers) and screen errors, counted for the health report to the
 * Houzs IT Hub (lib/health-hub.ts).
 *
 * Kept in the R2 bucket the API already has, because it needs no migration: one empty
 * object per hour and source, whose metadata holds the count and the latest example.
 * So there are never more than three new objects an hour, and the report clears those
 * older than a day. Two errors in the same instant can count as one.
 *
 * NOTHING PERSONAL IS KEPT: an address reduced to its plain words, the error's type,
 * the app's version and the status. Never a message, an id, a query or a person.
 */
import type { R2Bucket } from '@cloudflare/workers-types';

export type ErrorSource = 'api' | 'pos' | 'office';
const SOURCES: readonly string[] = ['api', 'pos', 'office'] satisfies ErrorSource[];

export interface ErrorSeen {
  source: ErrorSource;
  path: string;
  name: string;
  version: string;
  /** The HTTP status for a server error, '' for a screen. */
  status: string;
}

export interface ErrorTotals {
  server: number;
  screens: number;
  /** The latest of each hour and source, newest first. */
  latest: (ErrorSeen & { at: string; count: number })[];
}

const AT = 'health-errors/';
const MAX_COUNT = 999;

const hourKey = (ms: number) => AT + new Date(ms).toISOString().slice(0, 13);

/** Only plain words stay; anything else may be an id, a document number or a token. */
export function addressPattern(path: string): string {
  const parts = (path.split(/[?#]/)[0] ?? '')
    .split('/')
    .filter(Boolean)
    .slice(0, 6)
    .map((p) => (p.length <= 30 && /^(?:[a-z]+(?:-[a-z]+)*|v\d)$/.test(p) ? p : ':id'));
  return `/${parts.join('/')}`;
}

export const errorType = (name: unknown): string =>
  typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name) ? name : 'Error';

/** Never throws: counting an error must not make another one. */
export async function recordError(bucket: R2Bucket | undefined, seen: ErrorSeen, now = new Date()): Promise<void> {
  if (!bucket) return;
  try {
    const key = `${hourKey(now.getTime())}/${seen.source}`;
    const had = await bucket.head(key);
    const count = Math.min(MAX_COUNT, Number(had?.customMetadata?.count ?? 0) + 1);
    await bucket.put(key, '', {
      customMetadata: {
        count: String(count),
        at: now.toISOString(),
        path: seen.path,
        name: seen.name,
        version: seen.version,
        status: seen.status,
      },
    });
  } catch (err) {
    console.error('[error-counts] not recorded', err instanceof Error ? err.name : 'Error');
  }
}

/** The last 24 hours (by whole hours), or null when they could not be read. */
export async function readErrors(bucket: R2Bucket | undefined, now: Date): Promise<ErrorTotals | null> {
  if (!bucket) return null;
  try {
    const from = hourKey(now.getTime() - 24 * 60 * 60 * 1000);
    // `include` is missing from the installed Workers types.
    const page = await bucket.list({ prefix: AT, include: ['customMetadata'] } as Parameters<R2Bucket['list']>[0]);
    const old = page.objects.filter((o) => o.key < from).map((o) => o.key);
    if (old.length) await bucket.delete(old).catch(() => {});
    const totals: ErrorTotals = { server: 0, screens: 0, latest: [] };
    for (const o of page.objects) {
      const source = o.key.split('/')[2] ?? '';
      const m = o.customMetadata;
      if (o.key < from || !m || !SOURCES.includes(source)) continue;
      const count = Number(m.count) || 0;
      if (source === 'api') totals.server += count;
      else totals.screens += count;
      totals.latest.push({
        source: source as ErrorSource,
        at: m.at ?? now.toISOString(),
        count,
        path: m.path ?? '/',
        name: m.name ?? 'Error',
        version: m.version ?? '',
        status: m.status ?? '',
      });
    }
    totals.latest.sort((a, b) => b.at.localeCompare(a.at));
    return totals;
  } catch {
    return null;
  }
}
