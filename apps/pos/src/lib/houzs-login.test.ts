import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyFailure,
  formatWait,
  loginFailureMessage,
  requestPasswordLogin,
  requestPinLogin,
  requestTotpLogin,
} from './houzs-login';
import { storeDevice } from './pos-device';

// Mocks only: a made-up ERP host, staff id, PIN and keys.
const ROOT = 'https://erp.example.test/api';
const STAFF = '00000000-0000-4000-8000-000000000001';
const DEVICE = 'c'.repeat(64);

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const sent = (i = 0) => ({
  url: fetchMock.mock.calls[i]?.[0],
  headers: new Headers(fetchMock.mock.calls[i]?.[1]?.headers),
  body: JSON.parse(String(fetchMock.mock.calls[i]?.[1]?.body ?? '{}')) as Record<string, unknown>,
});

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('requestPinLogin', () => {
  it('sends the device key and the company on a paired tablet', async () => {
    storeDevice(ROOT, DEVICE, 'T-01');
    fetchMock.mockResolvedValueOnce(json({ token: 'sess-1', userId: 7, staffId: STAFF }));
    const out = await requestPinLogin(ROOT, '2', STAFF, '123456');
    expect(out).toEqual({ ok: true, token: 'sess-1', staffId: STAFF });
    expect(sent().url).toBe(`${ROOT}/pos/pin-login`);
    expect(sent().headers.get('X-POS-Device')).toBe(DEVICE);
    expect(sent().headers.get('X-Company-Id')).toBe('2');
    expect(sent().body).toEqual({ staffId: STAFF, pin: '123456' });
  });

  it('still signs in unpaired against the current production backend (no header, same 200 shape)', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: 'sess-1', userId: 7, staffId: STAFF }));
    const out = await requestPinLogin(ROOT, '2', STAFF, '123456');
    expect(out.ok).toBe(true);
    expect(sent().headers.get('X-POS-Device')).toBeNull();
  });

  it('returns the 2FA challenge when the member uses 2FA', async () => {
    fetchMock.mockResolvedValueOnce(json({ totp_required: true, challenge: 'ch-1', staffId: STAFF }));
    expect(await requestPinLogin(ROOT, '2', STAFF, '123456')).toEqual({ ok: 'totp', challenge: 'ch-1', staffId: STAFF });
  });

  it('asks for pairing on 401 device_token_required / device_not_registered', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'device_not_registered', message: 'Pair this tablet' }, 401));
    expect(await requestPinLogin(ROOT, '2', STAFF, '123456')).toEqual({
      ok: false, failure: { kind: 'device_required', code: 'device_not_registered' },
    });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await requestPinLogin(ROOT, '2', STAFF, '123456')).toEqual({ ok: false, failure: { kind: 'network' } });
  });
});

describe('refusals and their messages', () => {
  it('429 is a timed lock that tells the person an admin can unlock it', () => {
    const f = classifyFailure(429, { error: 'too_many_attempts', retryAfter: 900 }, 'pin');
    expect(f).toEqual({ kind: 'too_many', retryAfter: 900 });
    const msg = loginFailureMessage(f);
    expect(msg).toMatch(/locked/i);
    expect(msg).toContain('15 min');
    expect(msg).toMatch(/ask an admin to unlock/i);
  });

  it('423 says locked and to ask an admin', () => {
    const msg = loginFailureMessage(classifyFailure(423, {}, 'pin'));
    expect(msg).toMatch(/locked/i);
    expect(msg).toMatch(/ask an admin to unlock/i);
    expect(msg).toContain('Unlock PIN sign-in');
  });

  it('503 (fail-closed guard) says to try later', () => {
    expect(loginFailureMessage(classifyFailure(503, { error: 'pin_login_unavailable' }, 'pin'))).toMatch(/try again in a minute/i);
  });

  it('401 bad_pin is a wrong PIN; the 2990 backend remainingAttempts still shows', () => {
    expect(loginFailureMessage(classifyFailure(401, { error: 'bad_pin' }, 'pin'))).toBe('Wrong PIN');
    expect(loginFailureMessage(classifyFailure(401, { error: 'invalid_pin', remainingAttempts: 2 }, 'pin'))).toBe('Wrong PIN — 2 left');
  });

  it('403s name the reason', () => {
    expect(classifyFailure(403, { error: 'device_company_mismatch' }, 'pin').kind).toBe('company_mismatch');
    expect(classifyFailure(403, { error: 'account_disabled' }, 'pin').kind).toBe('disabled');
    expect(classifyFailure(403, { error: 'not_pos_role' }, 'pin').kind).toBe('not_pos_role');
  });

  it('formats waits for people', () => {
    expect(formatWait(45)).toBe('45 s');
    expect(formatWait(60)).toBe('1 min');
    expect(formatWait(3600)).toBe('1 h');
    expect(formatWait(86_400)).toBe('24 h');
    expect(formatWait(3900)).toBe('1 h 5 min');
  });
});

describe('requestTotpLogin', () => {
  it('finishes the challenge at /api/auth/totp/login and returns the POS session', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: 'sess-2', user_id: 7, staffId: STAFF }));
    expect(await requestTotpLogin(ROOT, 'ch-1', ' 123456 ')).toEqual({ ok: true, token: 'sess-2', staffId: STAFF });
    expect(sent().url).toBe(`${ROOT}/auth/totp/login`);
    expect(sent().body).toEqual({ challenge: 'ch-1', code: '123456' });
  });

  it('tells an expired challenge from a wrong code', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'This sign-in attempt expired — start again.' }, 401));
    expect(await requestTotpLogin(ROOT, 'ch-1', '000000')).toEqual({ ok: false, failure: { kind: 'challenge_expired' } });
    fetchMock.mockResolvedValueOnce(json({ error: "That code didn't match — try the current code" }, 401));
    expect(await requestTotpLogin(ROOT, 'ch-1', '000000')).toEqual({ ok: false, failure: { kind: 'wrong_code' } });
  });

  it('reads both 429 shapes (POS guard retryAfter, KV limiter retryAfterSec)', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'too_many_attempts', retryAfter: 120 }, 429));
    expect(await requestTotpLogin(ROOT, 'ch-1', '000000')).toEqual({ ok: false, failure: { kind: 'too_many', retryAfter: 120 } });
    fetchMock.mockResolvedValueOnce(json({ error: 'Too many attempts.', retryAfterSec: 300 }, 429));
    expect(await requestTotpLogin(ROOT, 'ch-1', '000000')).toEqual({ ok: false, failure: { kind: 'too_many', retryAfter: 300 } });
  });
});

describe('requestPasswordLogin', () => {
  it('returns a 2FA challenge for an account with 2FA', async () => {
    fetchMock.mockResolvedValueOnce(json({ totp_required: true, challenge: 'ch-9' }));
    expect(await requestPasswordLogin(ROOT, '2', 'staff@example.test', 'pw')).toEqual({ ok: 'totp', challenge: 'ch-9', staffId: null });
    expect(sent().headers.get('X-POS-Device')).toBeNull();
  });

  it("shows the ERP's own sentence for a wrong password", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'Email or password is incorrect.' }, 401));
    const out = await requestPasswordLogin(ROOT, '2', 'staff@example.test', 'pw');
    expect(out.ok).toBe(false);
    if (out.ok === false) expect(loginFailureMessage(out.failure)).toBe('Email or password is incorrect.');
  });
});
