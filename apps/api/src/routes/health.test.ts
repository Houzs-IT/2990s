import { describe, it, expect, afterEach, vi } from 'vitest';
import type { Env } from '../env';

const state = vi.hoisted(() => ({
  answer: (): Promise<{ data?: unknown; error: unknown }> => Promise.resolve({ error: null }),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ limit: () => ({ abortSignal: () => state.answer() }) }) }),
  }),
}));

import { health } from './health';

const env = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service' } as unknown as Env;
const ask = () => health.request('/db', {}, env);

describe('GET /health/db', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers 200 without a sign-in, and never passes the row on', async () => {
    state.answer = () => Promise.resolve({ data: [{ id: 'row-1' }], error: null });
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, db_ms: expect.any(Number) });
  });

  it('answers 503 without details when the read fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.answer = () => Promise.resolve({ error: { message: 'secret-host refused' } });
    const res = await ask();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, db_ms: expect.any(Number) });
  });

  it('answers 503 after 8 seconds when the database hangs', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    state.answer = () => new Promise(() => {});
    const pending = ask();
    await vi.advanceTimersByTimeAsync(8_000);
    const res = await pending;
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, db_ms: 8_000 });
  });
});
