import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinRateLimiter, createDbPinRateLimiter, DAILY_MAX, type RateLimitClient } from './pin-rate-limit';

const STAFF_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const STAFF_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

// The in-memory limiter ignores the client arg (the DB limiter is the one that
// uses it). A no-op stub satisfies the signature for these unit tests.
const C: RateLimitClient = { rpc: async () => ({ data: null, error: null }) };

describe('createPinRateLimiter (in-memory test double)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-05-19T00:00:00Z')); });

  it('starts with 5 attempts remaining', async () => {
    const rl = createPinRateLimiter();
    expect(await rl.check(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 5 });
  });

  it('decrements remainingAttempts on each recordFailure', async () => {
    const rl = createPinRateLimiter();
    await rl.recordFailure(C, STAFF_A);
    expect(await rl.check(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 4 });
    await rl.recordFailure(C, STAFF_A);
    expect(await rl.check(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 3 });
  });

  it('blocks after 5 failures and reports retryAfter seconds', async () => {
    const rl = createPinRateLimiter();
    for (let i = 0; i < 5; i++) await rl.recordFailure(C, STAFF_A);
    const result = await rl.check(C, STAFF_A);
    expect(result.allowed).toBe(false);
    if (result.allowed) throw new Error('expected blocked');
    expect(result.retryAfter).toBeGreaterThan(0);
    expect(result.retryAfter).toBeLessThanOrEqual(60);
  });

  it('resets after 60s window', async () => {
    const rl = createPinRateLimiter();
    for (let i = 0; i < 5; i++) await rl.recordFailure(C, STAFF_A);
    expect((await rl.check(C, STAFF_A)).allowed).toBe(false);
    vi.advanceTimersByTime(60_001);
    expect(await rl.check(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 5 });
  });

  it('tracks failures per staffId independently', async () => {
    const rl = createPinRateLimiter();
    for (let i = 0; i < 5; i++) await rl.recordFailure(C, STAFF_A);
    expect((await rl.check(C, STAFF_A)).allowed).toBe(false);
    expect((await rl.check(C, STAFF_B)).allowed).toBe(true);
  });

  it('reset(staffId) clears failures for that staff', async () => {
    const rl = createPinRateLimiter();
    await rl.recordFailure(C, STAFF_A);
    await rl.recordFailure(C, STAFF_A);
    await rl.reset(C, STAFF_A);
    expect(await rl.check(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 5 });
  });
});

/* S2990-02 (security audit 2026-12-15). The production limiter used to fail
   OPEN on any RPC error and decided with check → verify → recordFailure, which
   parallel guesses could race. */
describe('createDbPinRateLimiter (production)', () => {
  const client = (answers: Record<string, { data: unknown; error: unknown }>) => {
    const calls: string[] = [];
    const args: Record<string, Record<string, unknown>> = {};
    const c: RateLimitClient = {
      rpc: async (fn: string, a: Record<string, unknown>) => {
        calls.push(fn);
        args[fn] = a;
        return answers[fn] ?? { data: null, error: { message: 'unexpected' } };
      },
    };
    return { c, calls, args };
  };

  it('spends the attempt atomically through pin_attempt_consume', async () => {
    const { c, calls } = client({ pin_attempt_consume: { data: [{ allowed: true, retry_after: 0, remaining: 4 }], error: null } });
    expect(await createDbPinRateLimiter().consume(c, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 4 });
    expect(calls).toEqual(['pin_attempt_consume']);
  });

  it('refuses when the database says the attempts are spent', async () => {
    const { c } = client({ pin_attempt_consume: { data: [{ allowed: false, retry_after: 42, remaining: 0 }], error: null } });
    expect(await createDbPinRateLimiter().consume(c, STAFF_A)).toEqual({ allowed: false, retryAfter: 42 });
  });

  it('fails CLOSED when the lockout cannot be read', async () => {
    const { c } = client({ pin_attempt_consume: { data: null, error: { code: '57014', message: 'canceling statement' } } });
    const r = await createDbPinRateLimiter().consume(c, STAFF_A);
    expect(r.allowed).toBe(false);
  });

  it('check() fails CLOSED too (it used to allow on any RPC error)', async () => {
    const { c } = client({ pin_attempt_check: { data: null, error: { message: 'permission denied' } } });
    expect((await createDbPinRateLimiter().check(c, STAFF_A)).allowed).toBe(false);
  });

  it('fails CLOSED when pin_attempt_consume is missing — there is no fallback any more (review of #890, S3)', async () => {
    const { c, calls } = client({
      pin_attempt_consume: { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.pin_attempt_consume' } },
      pin_attempt_check: { data: [{ allowed: true, retry_after: 0, remaining: 5 }], error: null },
      pin_attempt_fail: { data: null, error: null },
    });
    const r = await createDbPinRateLimiter().consume(c, STAFF_A);
    expect(r.allowed).toBe(false);
    expect(calls).toEqual(['pin_attempt_consume']);
  });

  it('passes the 24-hour budget to the database', async () => {
    const { c, args } = client({ pin_attempt_consume: { data: [{ allowed: true, retry_after: 0, remaining: 4, locked: false }], error: null } });
    await createDbPinRateLimiter().consume(c, STAFF_A);
    expect(args.pin_attempt_consume).toMatchObject({ p_staff_id: STAFF_A, p_max: 5, p_window_seconds: 60, p_daily_max: DAILY_MAX });
  });

  it('reports a hard lock (24-hour budget spent) as locked, not as a short wait', async () => {
    const { c } = client({ pin_attempt_consume: { data: [{ allowed: false, retry_after: 86400, remaining: 0, locked: true }], error: null } });
    expect(await createDbPinRateLimiter().consume(c, STAFF_A)).toEqual({ allowed: false, retryAfter: 86400, locked: true });
  });

  it('unlock() calls pin_attempt_unlock', async () => {
    const { c, calls } = client({ pin_attempt_unlock: { data: null, error: null } });
    expect(await createDbPinRateLimiter().unlock(c, STAFF_A)).toBe(true);
    expect(calls).toEqual(['pin_attempt_unlock']);
  });
});

describe('createPinRateLimiter.consume (in-memory double)', () => {
  it('counts the attempt before the PIN is checked, so the 6th is refused', async () => {
    const rl = createPinRateLimiter();
    for (let i = 4; i >= 0; i--) expect(await rl.consume(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: i });
    expect((await rl.consume(C, STAFF_A)).allowed).toBe(false);
  });
});

describe('escalating lockout (in-memory double mirrors 0229)', () => {
  it('does not wipe the 24-hour budget when the short window expires, and hard-locks after DAILY_MAX', async () => {
    const rl = createPinRateLimiter();
    vi.useFakeTimers();
    const t0 = new Date('2026-12-15T00:00:00Z').getTime();
    const spy = { mockReturnValue: (t: number) => vi.setSystemTime(t), mockRestore: () => vi.useRealTimers() };
    let allowed = 0;
    let last: Awaited<ReturnType<typeof rl.consume>> | undefined;
    for (let w = 0; w < 10; w++) {
      spy.mockReturnValue(t0 + w * 61_000); // a fresh short window each time
      for (let i = 0; i < 6; i++) {
        last = await rl.consume(C, STAFF_A);
        if (last.allowed) allowed += 1;
      }
    }
    spy.mockRestore();
    expect(allowed).toBe(DAILY_MAX);
    expect(last).toMatchObject({ allowed: false, locked: true });
  });

  it('a correct PIN refunds only its own attempt; only unlock() clears a hard lock', async () => {
    const rl = createPinRateLimiter();
    vi.useFakeTimers();
    const t0 = new Date('2026-12-15T00:00:00Z').getTime();
    const spy = { mockReturnValue: (t: number) => vi.setSystemTime(t), mockRestore: () => vi.useRealTimers() };
    for (let w = 0; w < 4; w++) {
      spy.mockReturnValue(t0 + w * 61_000);
      for (let i = 0; i < 5; i++) await rl.consume(C, STAFF_A);
      await rl.reset(C, STAFF_A); // a correct PIN at the end of each window
    }
    spy.mockReturnValue(t0 + 10 * 61_000);
    // 4 windows x 5 = 20 spent, 4 refunded → 16 ≥ 15: locked.
    expect(await rl.consume(C, STAFF_A)).toMatchObject({ allowed: false, locked: true });
    await rl.unlock(C, STAFF_A);
    expect((await rl.consume(C, STAFF_A)).allowed).toBe(true);
    spy.mockRestore();
  });
});
