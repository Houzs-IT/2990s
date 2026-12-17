import { afterEach, describe, expect, it, vi } from 'vitest';

const authedFetchRaw = vi.fn<(path: string, init?: RequestInit, base?: string) => Promise<Response>>();
vi.mock('./apiClient', () => ({
  authedFetchRaw: (path: string, init?: RequestInit, base?: string) => authedFetchRaw(path, init, base),
  posApiBase: () => 'https://erp.example.test/api',
}));

import { interpretSetPin, setPinBody, submitPinChange, type PinProof } from './pos-pin-change';

const PIN_PROOF: PinProof = { mode: 'current_pin', currentPin: '111111' };
const PW_PROOF: PinProof = { mode: 'password', password: 'pw', code: ' 123456 ' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => authedFetchRaw.mockReset());

describe('set-pin body', () => {
  it('sends current_pin, or confirm_password + confirm_code', () => {
    expect(setPinBody('222222', PIN_PROOF)).toEqual({ pin: '222222', current_pin: '111111' });
    expect(setPinBody('222222', PW_PROOF)).toEqual({ pin: '222222', confirm_password: 'pw', confirm_code: '123456' });
    expect(setPinBody('222222', { mode: 'password', password: 'pw' })).toEqual({ pin: '222222', confirm_password: 'pw' });
  });
});

describe('set-pin answers', () => {
  it('428 step_up_required asks for the password, and the 2FA code when needs_code', () => {
    expect(interpretSetPin(428, { error: 'step_up_required', needs_code: false }, PIN_PROOF)).toMatchObject({
      ok: false, kind: 'step_up', needsCode: false, message: expect.stringMatching(/no PIN yet.*password/i),
    });
    expect(interpretSetPin(428, { error: 'step_up_required', needs_code: true }, PIN_PROOF)).toMatchObject({
      kind: 'step_up', needsCode: true, message: expect.stringMatching(/2FA code/),
    });
  });

  it('names a wrong current PIN, a wrong password, a lock and an outage', () => {
    expect(interpretSetPin(401, { error: 'bad_pin' }, PIN_PROOF)).toMatchObject({ kind: 'refused', message: 'Your current PIN is wrong.' });
    expect(interpretSetPin(422, { error: 'step_up_failed' }, PW_PROOF)).toMatchObject({ message: expect.stringMatching(/password or 2FA code is not correct/) });
    const locked = interpretSetPin(429, { error: 'too_many_attempts', retryAfter: 900 }, PIN_PROOF);
    expect(locked).toMatchObject({ message: expect.stringMatching(/wait for the countdown \(15 min\).*if only your own account is locked, an admin can unlock/i) });
    // step-up 429 has no retryAfter: no invented time.
    expect(interpretSetPin(429, { error: 'too_many_attempts' }, PW_PROOF)).toMatchObject({ message: expect.stringMatching(/^Too many tries\. Wait for the countdown\. /) });
    expect(interpretSetPin(503, { error: 'pin_check_unavailable' }, PIN_PROOF)).toMatchObject({ message: expect.stringMatching(/try again in a minute/i) });
    expect(interpretSetPin(403, { error: 'impersonation_not_allowed' }, PIN_PROOF)).toMatchObject({ message: expect.stringMatching(/as yourself/) });
  });

  it('200 is done', () => {
    expect(interpretSetPin(200, {}, PIN_PROOF)).toEqual({ ok: true });
  });
});

describe('submitPinChange', () => {
  it('POSTs to /pos/set-pin on the /api root', async () => {
    authedFetchRaw.mockResolvedValueOnce(json({ ok: true }));
    expect(await submitPinChange('222222', PIN_PROOF)).toEqual({ ok: true });
    const [path, init, base] = authedFetchRaw.mock.calls[0]!;
    expect(path).toBe('/pos/set-pin');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ pin: '222222', current_pin: '111111' });
    expect(base).toBe('https://erp.example.test/api');
  });
});
