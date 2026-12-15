// ----------------------------------------------------------------------------
// PIN brute-force rate limiter.
//
// /pos/pin-login is UNAUTHENTICATED, takes a public staffId (enumerable via GET
// /pos/sales-staff) and a 6-digit PIN, and on success mints a full session. So
// the lockout is a real security control, not a nicety.
//
// The limiter MUST be globally consistent: a Cloudflare Worker runs as many
// short-lived V8 isolates spread across edge POPs, so a per-isolate in-memory
// Map does NOT bound global attempts (an attacker just rides isolate churn /
// fans across POPs to get a fresh bucket). The production limiter is therefore
// backed by a single Postgres table (pos_pin_attempts) via atomic SECURITY
// DEFINER functions — see migration 0119. The in-memory limiter is kept ONLY as
// the unit-test double (swapped in via __resetRateLimiter in pos.ts).
//
// ── 2026-12-15 security audit (S2990-02) ────────────────────────────────────
// Two holes, both closed here and in migration 0229:
//   1. pin_attempt_* were EXECUTE-able by `anon` (Supabase's default grant on
//      public functions) and the anon key is public, so anyone could call
//      pin_attempt_reset between guesses and brute-force the PIN without ever
//      locking out. 0229 revokes them from PUBLIC/anon/authenticated; only the
//      service-role client in this Worker can call them.
//   2. check → verify → recordFailure is check-then-act: N concurrent guesses
//      all pass the check before any failure is counted. `consume()` now spends
//      the attempt FIRST, in one atomic statement (pin_attempt_consume), and a
//      correct PIN refunds it via reset(). The lockout cannot be raced.
// Review of #890 (M3, S3): pin_attempt_consume also keeps a 24-hour budget
// (DAILY_MAX) that a correct PIN does not wipe, escalates each short lockout,
// and HARD-LOCKS the staff member once the budget is spent, until an admin
// unlocks them (pin_attempt_unlock — POST /admin/staff/:id/pin-unlock or a PIN
// reset). There is no longer a fallback to the 0119 pair: 0229 is applied
// before this Worker ships, and a missing function fails closed like any
// other error.
// And the limiter now FAILS CLOSED. If the database cannot say whether this
// staff member is locked out, a guess is refused (429) rather than allowed — a
// gate that opens whenever its backing store blips is not a gate. PIN login
// needs the same database anyway, so failing closed costs no availability.
// ----------------------------------------------------------------------------

const MAX_FAILURES = 5;
const WINDOW_MS = 60_000;
/** Attempts per staff member per 24 h before a hard lock (0229). */
export const DAILY_MAX = 15;

/** Minimal shape of the Supabase client the DB limiter needs (rpc only).
 *  Supabase's .rpc() returns a thenable query builder rather than a real
 *  Promise, so the return is typed PromiseLike — `await` is all we need. */
export interface RateLimitClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export type CheckResult =
  | { allowed: true; remainingAttempts: number }
  | { allowed: false; retryAfter: number; locked?: boolean };

export interface PinRateLimiter {
  /** Spend one attempt atomically and say whether it may proceed. A correct PIN
   *  must then call reset(); a wrong one needs no further call. */
  consume(client: RateLimitClient, staffId: string): Promise<CheckResult>;
  check(client: RateLimitClient, staffId: string): Promise<CheckResult>;
  recordFailure(client: RateLimitClient, staffId: string): Promise<void>;
  reset(client: RateLimitClient, staffId: string): Promise<void>;
  /** Admin unlock: forget the lockout, the 24 h budget and any hard lock. */
  unlock(client: RateLimitClient, staffId: string): Promise<boolean>;
}

// ── In-memory (TEST DOUBLE ONLY — not durable across isolates) ──────────────
export const createPinRateLimiter = (): PinRateLimiter => {
  const states = new Map<string, { count: number; resetAt: number }>();
  const daily = new Map<string, number>();
  const hardLocked = new Set<string>();
  const purge = (now: number, id: string) => {
    const s = states.get(id);
    if (s && s.resetAt <= now) states.delete(id);
  };
  return {
    async consume(_client, staffId) {
      const now = Date.now();
      if (hardLocked.has(staffId)) return { allowed: false, retryAfter: 86_400, locked: true };
      purge(now, staffId);
      const s = states.get(staffId) ?? { count: 0, resetAt: now + WINDOW_MS };
      if (s.count >= MAX_FAILURES) return { allowed: false, retryAfter: Math.ceil((s.resetAt - now) / 1000) };
      const day = daily.get(staffId) ?? 0;
      if (day >= DAILY_MAX) {
        hardLocked.add(staffId);
        return { allowed: false, retryAfter: 86_400, locked: true };
      }
      s.count += 1; // Window starts at the first attempt; later ones don't extend it.
      states.set(staffId, s);
      daily.set(staffId, day + 1);
      return { allowed: true, remainingAttempts: Math.min(MAX_FAILURES - s.count, DAILY_MAX - day - 1) };
    },
    async check(_client, staffId) {
      const now = Date.now();
      purge(now, staffId);
      const s = states.get(staffId);
      if (!s) return { allowed: true, remainingAttempts: MAX_FAILURES };
      if (s.count >= MAX_FAILURES) return { allowed: false, retryAfter: Math.ceil((s.resetAt - now) / 1000) };
      return { allowed: true, remainingAttempts: MAX_FAILURES - s.count };
    },
    async recordFailure(_client, staffId) {
      const now = Date.now();
      purge(now, staffId);
      const s = states.get(staffId) ?? { count: 0, resetAt: now + WINDOW_MS };
      s.count += 1; // Window starts at first failure; later failures don't extend it.
      states.set(staffId, s);
    },
    async reset(_client, staffId) {
      // A correct PIN refunds its own attempt; the daily budget is not wiped.
      states.delete(staffId);
      daily.set(staffId, Math.max(0, (daily.get(staffId) ?? 0) - 1));
    },
    async unlock(_client, staffId) {
      states.delete(staffId); daily.delete(staffId); hardLocked.delete(staffId);
      return true;
    },
  };
};

// ── Durable, globally-consistent (Postgres) — PRODUCTION ────────────────────
/** How long a refused-because-unknown attempt tells the caller to wait. */
const FAIL_CLOSED_RETRY_S = 30;

type Row = { allowed: boolean; retry_after: number; remaining: number; locked?: boolean } | undefined;
const rowOf = (data: unknown): Row => (Array.isArray(data) ? data[0] : data) as Row;

export const createDbPinRateLimiter = (): PinRateLimiter => {
  const limiter: PinRateLimiter = {
    async consume(client, staffId) {
      const { data, error } = await client.rpc('pin_attempt_consume', {
        p_staff_id: staffId, p_max: MAX_FAILURES, p_window_seconds: WINDOW_MS / 1000, p_daily_max: DAILY_MAX,
      });
      if (error) {
        // Any error — including "function not found" — fails CLOSED (review
        // of #890, S3): 0229 is applied before this Worker is deployed.
        console.warn('[pin-rate-limit] consume rpc failed, refusing');
        return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_S };
      }
      const row = rowOf(data);
      if (!row) return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_S };
      if (row.allowed === false) {
        return row.locked === true
          ? { allowed: false, retryAfter: Number(row.retry_after) || 86_400, locked: true }
          : { allowed: false, retryAfter: Number(row.retry_after) || 60 };
      }
      return { allowed: true, remainingAttempts: Math.max(0, Number(row.remaining) || 0) };
    },
    async check(client, staffId) {
      const { data, error } = await client.rpc('pin_attempt_check', {
        p_staff_id: staffId, p_max: MAX_FAILURES,
      });
      if (error) {
        // Fail CLOSED (S2990-02). Never log the error object itself: it can
        // carry request details.
        console.warn('[pin-rate-limit] check rpc failed, refusing');
        return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_S };
      }
      const row = rowOf(data);
      if (row && row.allowed === false) return { allowed: false, retryAfter: Number(row.retry_after) || 60 };
      return { allowed: true, remainingAttempts: row ? Number(row.remaining) : MAX_FAILURES };
    },
    async recordFailure(client, staffId) {
      const { error } = await client.rpc('pin_attempt_fail', {
        p_staff_id: staffId, p_window_seconds: WINDOW_MS / 1000,
      });
      if (error) console.warn('[pin-rate-limit] fail rpc error');
    },
    async reset(client, staffId) {
      const { error } = await client.rpc('pin_attempt_reset', { p_staff_id: staffId });
      if (error) console.warn('[pin-rate-limit] reset rpc error');
    },
    async unlock(client, staffId) {
      const { error } = await client.rpc('pin_attempt_unlock', { p_staff_id: staffId });
      if (error) console.warn('[pin-rate-limit] unlock rpc error');
      return !error;
    },
  };
  return limiter;
};

// Production singleton — durable Postgres-backed. Tests swap to the in-memory
// limiter via __resetRateLimiter() (pos.ts).
export const pinRateLimiter = createDbPinRateLimiter();
