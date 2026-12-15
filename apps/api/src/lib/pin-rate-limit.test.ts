import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinRateLimiter, createDbPinRateLimiter, type RateLimitClient } from './pin-rate-limit';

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
    const c: RateLimitClient = {
      rpc: async (fn: string) => {
        calls.push(fn);
        return answers[fn] ?? { data: null, error: { message: 'unexpected' } };
      },
    };
    return { c, calls };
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

  it('falls back to check + fail only while migration 0229 is not yet applied', async () => {
    const { c, calls } = client({
      pin_attempt_consume: { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.pin_attempt_consume' } },
      pin_attempt_check: { data: [{ allowed: true, retry_after: 0, remaining: 5 }], error: null },
      pin_attempt_fail: { data: null, error: null },
    });
    expect(await createDbPinRateLimiter().consume(c, STAFF_A)).toEqual({ allowed: true, remainingAttempts: 4 });
    expect(calls).toEqual(['pin_attempt_consume', 'pin_attempt_check', 'pin_attempt_fail']);
  });
});

describe('createPinRateLimiter.consume (in-memory double)', () => {
  it('counts the attempt before the PIN is checked, so the 6th is refused', async () => {
    const rl = createPinRateLimiter();
    for (let i = 4; i >= 0; i--) expect(await rl.consume(C, STAFF_A)).toEqual({ allowed: true, remainingAttempts: i });
    expect((await rl.consume(C, STAFF_A)).allowed).toBe(false);
  });
});
