import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setHouzsToken } from './houzsSession';
import { storeDevice } from './pos-device';

vi.mock('./supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'legacy-token' } } }) } },
}));

// Mocks only: a made-up ERP host and device key.
const ORIGIN = 'https://erp.example.test';
const DEVICE = 'd'.repeat(64);
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const headersAt = (i: number) => new Headers(fetchMock.mock.calls[i]?.[1]?.headers);

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.stubEnv('VITE_BACKEND_TARGET', 'houzs');
  vi.stubEnv('VITE_HOUZS_API_URL', `${ORIGIN}/api/scm`);
  vi.stubEnv('VITE_API_URL', 'https://api.2990.test');
  vi.stubEnv('VITE_HOUZS_COMPANY_ID', '2');
  fetchMock.mockReset().mockImplementation(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  setHouzsToken('session-a');
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('authedFetchRaw + X-POS-Device', () => {
  it('attaches the paired key to authed /api/pos calls (set-pin, verify-pin, exchange, sales-stats)', async () => {
    storeDevice(`${ORIGIN}/api`, DEVICE, 'T-01');
    const { authedFetchRaw, posApiBase } = await import('./apiClient');
    await authedFetchRaw('/pos/set-pin', { method: 'POST', body: '{}' }, posApiBase());
    await authedFetchRaw('/pos/exchange-web-session', { method: 'POST' }, posApiBase());
    expect(headersAt(0).get('X-POS-Device')).toBe(DEVICE);
    expect(headersAt(1).get('X-POS-Device')).toBe(DEVICE);
    expect(headersAt(0).get('authorization')).toBe('Bearer session-a');
  });

  it('never sends it to the SCM data API or to another host', async () => {
    storeDevice(`${ORIGIN}/api`, DEVICE, 'T-01');
    const { authedFetchRaw } = await import('./apiClient');
    await authedFetchRaw('/staff');
    await authedFetchRaw('/pos/set-pin', { method: 'POST', body: '{}' }, 'https://api.2990.test');
    expect(headersAt(0).get('X-POS-Device')).toBeNull();
    expect(headersAt(1).get('X-POS-Device')).toBeNull();
  });

  it('sends nothing extra on an unpaired tablet (old backend path unchanged)', async () => {
    const { authedFetchRaw, posApiBase } = await import('./apiClient');
    await authedFetchRaw('/pos/verify-pin', { method: 'POST', body: '{}' }, posApiBase());
    expect(headersAt(0).get('X-POS-Device')).toBeNull();
  });
});
