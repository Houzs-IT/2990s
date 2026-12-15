import { afterEach, describe, expect, it, vi } from 'vitest';

const authedFetchRaw = vi.fn<(path: string, init?: RequestInit, base?: string) => Promise<Response>>();
vi.mock('./apiClient', () => ({
  IS_HOUZS: true,
  HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://erp.houzscentury.test/api',
  posApiBase: () => 'https://erp.houzscentury.test/api',
  authedFetchRaw: (path: string, init?: RequestInit, base?: string) => authedFetchRaw(path, init, base),
}));

import { HouzsSsoRefusedError, launchHouzsSso, SSO_EMAIL_LOGIN_MESSAGE } from './houzs-sso';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.restoreAllMocks();
  authedFetchRaw.mockReset();
});

describe('launchHouzsSso', () => {
  it('seeds the 2990 company in the query, ahead of the SSO fragment', async () => {
    authedFetchRaw.mockResolvedValueOnce(json({ token: 'tok/123', userId: 7 }));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    await launchHouzsSso('/scm/sales-orders/2990-SO-2609-045?edit=1');

    expect(authedFetchRaw).toHaveBeenCalledWith('/pos/exchange-web-session', { method: 'POST' }, 'https://erp.houzscentury.test/api');
    expect(open).toHaveBeenCalledWith(expect.any(String), '_blank', 'noopener,noreferrer');
    const url = new URL(open.mock.calls[0]![0] as string);
    expect(url.origin).toBe('https://erp.houzscentury.test');
    expect(url.pathname).toBe('/');
    // Houzs's consumeCompanyUrlSeed reads ?company from location.search, before
    // its SSO block runs. Inside the fragment or inside <next> it is never seen,
    // and a login holding both companies lands on Houzs Century instead.
    expect(url.searchParams.get('company')).toBe('2');
    const fragment = new URLSearchParams(url.hash.slice(1));
    expect(fragment.get('sso')).toBe('tok/123');
    expect(fragment.get('next')).toBe('/scm/sales-orders/2990-SO-2609-045?edit=1');
  });

  it('on 403 (a PIN session under Houzs ERP #6549) says to sign in to the ERP with email, and opens nothing', async () => {
    authedFetchRaw.mockResolvedValueOnce(json({ error: 'pos_session_not_exchangeable', message: 'Sign in to Houzs ERP with your email and password to open it.' }, 403));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    const err = await launchHouzsSso('/assr').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(HouzsSsoRefusedError);
    expect((err as Error).message).toBe('Please sign in to the ERP with your email');
    expect((err as Error).message).toBe(SSO_EMAIL_LOGIN_MESSAGE);
    expect((err as HouzsSsoRefusedError).code).toBe('pos_session_not_exchangeable');
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps other failures generic', async () => {
    authedFetchRaw.mockResolvedValueOnce(json({ error: 'boom' }, 500));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await expect(launchHouzsSso('/scm/sales-orders/new')).rejects.toThrow('Could not open the ERP (500)');
    expect(open).not.toHaveBeenCalled();
  });
});
