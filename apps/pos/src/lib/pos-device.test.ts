import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deviceRequiredCode,
  fetchPairedPos,
  formatPairingCode,
  forgetDevice,
  isPairingCode,
  isPosDeviceRequiredError,
  normalizePairingCode,
  pairDevice,
  posDeviceHeaders,
  readStoredDevice,
  reconnectDevice,
  storeDevice,
} from './pos-device';
import { isSessionExpiredError } from './session-recovery';

vi.mock('./supabase', () => ({ supabase: { auth: {} } }));

// Mocks only: a made-up ERP host and made-up device keys.
const ROOT = 'https://erp.example.test/api';
const TOKEN_A = 'a'.repeat(64);
const TOKEN_B = 'b'.repeat(64);

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sentHeaders = (i = 0) => new Headers(fetchMock.mock.calls[i]?.[1]?.headers);
const sentBody = (i = 0) => JSON.parse(String(fetchMock.mock.calls[i]?.[1]?.body ?? '{}')) as Record<string, unknown>;

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('pairing code', () => {
  it('normalizes to the ERP alphabet and shows it as XXXX-XXXX', () => {
    expect(normalizePairingCode('h7k2-9qpd ')).toBe('H7K29QPD');
    expect(formatPairingCode('h7k29qpd')).toBe('H7K2-9QPD');
    expect(isPairingCode('H7K2-9QPD')).toBe(true);
    expect(isPairingCode('H7K2')).toBe(false);
    // 0/O/1/I are not in the alphabet and are dropped.
    expect(normalizePairingCode('O0I1abcd')).toBe('ABCD');
  });
});

describe('device key storage', () => {
  it('sends X-POS-Device only to /api/pos routes on the origin that issued it', () => {
    expect(storeDevice(ROOT, TOKEN_A, 'T-01')).toBe(true);
    expect(posDeviceHeaders(`${ROOT}/pos/pin-login`)).toEqual({ 'X-POS-Device': TOKEN_A });
    expect(posDeviceHeaders(`${ROOT}/pos/sales-staff?x=1`)).toEqual({ 'X-POS-Device': TOKEN_A });
    expect(posDeviceHeaders(`${ROOT}/pos-device/reconnect/claim`)).toEqual({ 'X-POS-Device': TOKEN_A });
    // Not the SCM data API, not another host.
    expect(posDeviceHeaders(`${ROOT}/scm/staff`)).toEqual({});
    expect(posDeviceHeaders('https://api.other.test/api/pos/pin-login')).toEqual({});
  });

  it('refuses anything that is not a 64-hex device key, and survives a reload', () => {
    expect(storeDevice(ROOT, 'not-a-token', null)).toBe(false);
    expect(readStoredDevice()).toBeNull();
    storeDevice(ROOT, TOKEN_A, null);
    expect(readStoredDevice()).toMatchObject({ token: TOKEN_A, origin: 'https://erp.example.test' });
    forgetDevice();
    expect(posDeviceHeaders(`${ROOT}/pos/pin-login`)).toEqual({});
  });

  it('ignores a tampered store', () => {
    localStorage.setItem('houzs-pos-device', JSON.stringify({ token: 'x', origin: 'https://erp.example.test' }));
    expect(readStoredDevice()).toBeNull();
  });
});

describe('deviceRequiredCode', () => {
  it('recognises only the two #6549 401 codes', () => {
    expect(deviceRequiredCode(401, { error: 'device_token_required' })).toBe('device_token_required');
    expect(deviceRequiredCode(401, { error: 'device_not_registered' })).toBe('device_not_registered');
    expect(deviceRequiredCode(401, { error: 'bad_pin' })).toBeNull();
    expect(deviceRequiredCode(403, { error: 'device_token_required' })).toBeNull();
  });
});

describe('pairDevice', () => {
  it('redeems the code and stores the key with the terminal code', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: TOKEN_A, bundle: { terminal: { code: 'T-07' }, company: { id: 2 } } }));
    const out = await pairDevice(ROOT, 'h7k2-9qpd', ' Counter tablet ', '2');
    expect(out).toEqual({ ok: true, terminalCode: 'T-07' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${ROOT}/pos-device/pair`);
    expect(sentBody()).toMatchObject({ code: 'H7K29QPD', device_name: 'Counter tablet', platform: 'pos-2990-pwa' });
    expect(readStoredDevice()).toMatchObject({ token: TOKEN_A, terminalCode: 'T-07' });
  });

  it('does not call the ERP for a malformed code', async () => {
    const out = await pairDevice(ROOT, '1234', '', '2');
    expect(out.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the ERP's reason for an expired or unknown code and keeps the old key", async () => {
    storeDevice(ROOT, TOKEN_A, 'T-01');
    fetchMock.mockResolvedValueOnce(json({ error: 'code_unknown', reason: 'This code is not valid any more.' }, 404));
    const out = await pairDevice(ROOT, 'H7K29QPD', '', '2');
    expect(out).toEqual({ ok: false, message: 'This code is not valid any more.' });
    expect(readStoredDevice()?.token).toBe(TOKEN_A);
  });

  it("refuses a terminal of another company (every PIN login would get 403)", async () => {
    fetchMock.mockResolvedValueOnce(json({ token: TOKEN_A, bundle: { terminal: { code: 'H-01' }, company: { id: 1 } } }));
    const out = await pairDevice(ROOT, 'H7K29QPD', '', '2');
    expect(out.ok).toBe(false);
    expect(readStoredDevice()).toBeNull();
  });

  it('reports a network failure plainly', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const out = await pairDevice(ROOT, 'H7K29QPD', '', '2');
    expect(out).toMatchObject({ ok: false, message: expect.stringMatching(/no connection/i) });
  });
});

describe('reconnectDevice', () => {
  it('asks with the OLD key, then claims a fresh one once POS Admin approves', async () => {
    storeDevice(ROOT, TOKEN_A, 'T-03');
    fetchMock.mockResolvedValueOnce(json({ status: 'waiting', terminal: 'T-03' }));
    expect(await reconnectDevice(ROOT, 'request', '2')).toEqual({ state: 'waiting', terminal: 'T-03' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${ROOT}/pos-device/reconnect/request`);
    expect(sentHeaders(0).get('X-POS-Device')).toBe(TOKEN_A);

    fetchMock.mockResolvedValueOnce(json({ status: 'approved', token: TOKEN_B, bundle: { terminal: { code: 'T-03' }, company: { id: 2 } } }));
    expect(await reconnectDevice(ROOT, 'claim', '2')).toEqual({ state: 'paired', terminalCode: 'T-03' });
    expect(sentHeaders(1).get('X-POS-Device')).toBe(TOKEN_A);
    expect(readStoredDevice()?.token).toBe(TOKEN_B);
  });

  it('a lapsed request (status none, or anything but waiting/approved) is expired, not waiting', async () => {
    storeDevice(ROOT, TOKEN_A, 'T-03');
    fetchMock.mockResolvedValueOnce(json({ status: 'none', terminal: 'T-03' }));
    expect(await reconnectDevice(ROOT, 'claim', '2')).toEqual({ state: 'expired', terminal: 'T-03' });
    fetchMock.mockResolvedValueOnce(json({ status: 'expired' }));
    expect(await reconnectDevice(ROOT, 'claim', '2')).toEqual({ state: 'expired', terminal: null });
    // approved without a token is not a pairing either
    fetchMock.mockResolvedValueOnce(json({ status: 'approved' }));
    expect((await reconnectDevice(ROOT, 'claim', '2')).state).toBe('expired');
    expect(readStoredDevice()?.token).toBe(TOKEN_A);
  });

  it('says to use a pairing code when the ERP does not know this tablet', async () => {
    storeDevice(ROOT, TOKEN_A, null);
    fetchMock.mockResolvedValueOnce(json({ error: 'not_eligible', reason: 'Ask for a pairing link.' }, 404));
    expect(await reconnectDevice(ROOT, 'request', '2')).toEqual({ state: 'not_eligible', message: 'Ask for a pairing link.' });
  });

  it('does not call the ERP when the tablet was never paired', async () => {
    expect((await reconnectDevice(ROOT, 'request', '2')).state).toBe('not_eligible');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchPairedPos (sign-in staff list)', () => {
  it('sends company + device headers once paired', async () => {
    storeDevice(ROOT, TOKEN_A, null);
    fetchMock.mockResolvedValueOnce(json({ staff: [] }));
    await fetchPairedPos(`${ROOT}/pos/sales-staff`, '2');
    expect(sentHeaders().get('X-Company-Id')).toBe('2');
    expect(sentHeaders().get('X-POS-Device')).toBe(TOKEN_A);
  });

  it('works unpaired against a backend that does not ask (production before #6549)', async () => {
    fetchMock.mockResolvedValueOnce(json({ staff: [{ id: 's1' }] }));
    const res = await fetchPairedPos(`${ROOT}/pos/sales-staff`, '2');
    expect(res.status).toBe(200);
    expect(sentHeaders().get('X-POS-Device')).toBeNull();
  });

  it('turns 401 device_token_required into PosDeviceRequiredError, which is NOT an expired sign-in', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'device_token_required' }, 401));
    const err = await fetchPairedPos(`${ROOT}/pos/sales-staff`, '2').catch((e: unknown) => e);
    expect(isPosDeviceRequiredError(err)).toBe(true);
    expect((err as { code: string }).code).toBe('device_token_required');
    // session-recovery would otherwise clear the session and bounce to /login.
    expect(isSessionExpiredError(err)).toBe(false);
  });

  it("turns 403 device_company_mismatch into a pairing error too", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'device_company_mismatch' }, 403));
    const err = await fetchPairedPos(`${ROOT}/pos/sales-staff`, '2').catch((e: unknown) => e);
    expect(isPosDeviceRequiredError(err)).toBe(true);
    expect((err as { code: string }).code).toBe('device_company_mismatch');
  });

  it('passes any other refusal back to the caller', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'nope' }, 401));
    expect((await fetchPairedPos(`${ROOT}/pos/sales-staff`, '2')).status).toBe(401);
  });
});
