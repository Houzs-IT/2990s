/**
 * The stock check behind the health report: documents that were posted while no stock
 * moved (lib/reconcile-ledger.ts). It reads whole tables, so the cron runs it once a
 * night and keeps the answer in the R2 bucket; every report of the day repeats that
 * answer with the time it was read.
 */
import type { R2Bucket } from '@cloudflare/workers-types';
import { reconcileLedger, type LedgerIssue } from './reconcile-ledger';

const KEPT_AT = 'health-stock-check/latest.json';
/** 2 to 5 in the morning in Malaysia. */
const NIGHT_HOURS_UTC = [18, 19, 20];
const AGAIN_MS = 12 * 3_600_000;
/** After a failed try the next one waits, so a night has three tries at most. */
const RETRY_MS = 55 * 60_000;
/** A database that answers a small read slower than this is left alone. */
export const CALM_MS = 1_000;
export const ISSUES_KEPT = 50;

export interface StockCheck {
  triedAt: string;
  /** Null until it worked once. */
  readAt: string | null;
  count: number;
  issues: Omit<LedgerIssue, 'id'>[];
}

/** Null when it was never run or cannot be read. */
export async function readStockCheck(bucket: R2Bucket | undefined): Promise<StockCheck | null> {
  try {
    return (await (await bucket?.get(KEPT_AT))?.json<StockCheck>()) ?? null;
  } catch {
    return null;
  }
}

export function stockCheckDue(kept: StockCheck | null, now: Date): boolean {
  if (!NIGHT_HOURS_UTC.includes(now.getUTCHours())) return false;
  if (!kept) return true;
  const since = (at: string) => now.getTime() - Date.parse(at);
  return since(kept.triedAt) > RETRY_MS && (!kept.readAt || since(kept.readAt) > AGAIN_MS);
}

/** Never throws. A failed try keeps the last good answer and its time. */
export async function runStockCheck(db: unknown, bucket: R2Bucket, kept: StockCheck | null, now: Date): Promise<void> {
  const triedAt = now.toISOString();
  // Written first: a run that dies halfway must not be tried again five minutes later.
  const save = (next: StockCheck) => bucket.put(KEPT_AT, JSON.stringify(next));
  try {
    await save({ count: 0, issues: [], readAt: null, ...kept, triedAt });
    const found = await reconcileLedger(db);
    const issues = found.issues.slice(0, ISSUES_KEPT).map(({ docType, docNo, status }) => ({ docType, docNo, status }));
    await save({ triedAt, readAt: triedAt, count: found.issueCount, issues });
    console.log(JSON.stringify({ ts: triedAt, event: 'stock_check_done', count: found.issueCount, ms: Date.now() - now.getTime() }));
  } catch (err) {
    console.error(JSON.stringify({ ts: triedAt, event: 'stock_check_failed', message: err instanceof Error ? err.message : String(err) }));
  }
}
