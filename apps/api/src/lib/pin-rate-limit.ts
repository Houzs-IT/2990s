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
// And the limiter now FAILS CLOSED. If the database cannot say whether this
// staff member is locked out, a guess is refused (429) rather than allowed — a
// gate that opens whenever its backing store blips is not a gate. PIN login
// needs the same database anyway, so failing closed costs no availability.
// ----------------------------------------------------------------------------

const MAX_FAILURES = 5;
const WINDOW_MS = 60_000;

/** Minimal shape of the Supabase client the DB limiter needs (rpc only).
 *  Supabase's .rpc() returns a thenable query builder rather than a real
 *  Promise, so the return is typed PromiseLike — `await` is all we need. */
export interface RateLimitClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export type CheckResult =
  | { allowed: true; remainingAttempts: number }
  | { allowed: false; retryAfter: number };

export interface PinRateLimiter {
  /** Spend one attempt atomically and say whether it may proceed. A correct PIN
   *  must then call reset(); a wrong one needs no further call. */
  consume(client: RateLimitClient, staffId: string): Promise<CheckResult>;
  check(client: RateLimitClient, staffId: string): Promise<CheckResult>;
  recordFailure(client: RateLimitClient, staffId: string): Promise<void>;
  reset(client: RateLimitClient, staffId: string): Promise<void>;
}

// ── In-memory (TEST DOUBLE ONLY — not durable across isolates) ──────────────
export const createPinRateLimiter = (): PinRateLimiter => {
  const states = new Map<string, { count: number; resetAt: number }>();
  const purge = (now: number, id: string) => {
    const s = states.get(id);
    if (s && s.resetAt <= now) states.delete(id);
  };
  return {
    async consume(_client, staffId) {
      const now = Date.now();
      purge(now, staffId);
      const s = states.get(staffId) ?? { count: 0, resetAt: now + WINDOW_MS };
      s.count += 1; // Window starts at the first attempt; later ones don't extend it.
      states.set(staffId, s);
      if (s.count > MAX_FAILURES) return { allowed: false, retryAfter: Math.ceil((s.resetAt - now) / 1000) };
      return { allowed: true, remainingAttempts: MAX_FAILURES - s.count };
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
      states.delete(staffId);
    },
  };
};

// ── Durable, globally-consistent (Postgres) — PRODUCTION ────────────────────
/** How long a refused-because-unknown attempt tells the caller to wait. */
const FAIL_CLOSED_RETRY_S = 30;

/** PostgREST's answer when the function does not exist yet — i.e. this Worker
 *  was deployed before migration 0229 was applied. Only this exact condition
 *  falls back to the legacy pair; every other error fails closed. */
const isMissingFunction = (error: unknown): boolean => {
  const e = error as { code?: unknown; message?: unknown } | null;
  return !!e && (e.code === 'PGRST202' || /could not find the function/i.test(String(e.message ?? '')));
};

type Row = { allowed: boolean; retry_after: number; remaining: number } | undefined;
const rowOf = (data: unknown): Row => (Array.isArray(data) ? data[0] : data) as Row;

export const createDbPinRateLimiter = (): PinRateLimiter => {
  const limiter: PinRateLimiter = {
    async consume(client, staffId) {
      const { data, error } = await client.rpc('pin_attempt_consume', {
        p_staff_id: staffId, p_max: MAX_FAILURES, p_window_seconds: WINDOW_MS / 1000,
      });
      if (error) {
        if (isMissingFunction(error)) {
          // Rollout window only (API deployed, 0229 not yet applied): emulate
          // consume with the old pair. Not atomic, but no worse than before,
          // and it still fails closed.
          const pre = await limiter.check(client, staffId);
          if (!pre.allowed) return pre;
          await limiter.recordFailure(client, staffId);
          return { allowed: true, remainingAttempts: Math.max(0, pre.remainingAttempts - 1) };
        }
        console.warn('[pin-rate-limit] consume rpc failed, refusing');
        return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_S };
      }
      const row = rowOf(data);
      if (!row) return { allowed: false, retryAfter: FAIL_CLOSED_RETRY_S };
      if (row.allowed === false) return { allowed: false, retryAfter: Number(row.retry_after) || 60 };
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
  };
  return limiter;
};

// Production singleton — durable Postgres-backed. Tests swap to the in-memory
// limiter via __resetRateLimiter() (pos.ts).
export const pinRateLimiter = createDbPinRateLimiter();
