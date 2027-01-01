import { describe, it, expect, vi } from 'vitest';
import { screenErrorReporter } from './report-screen-error';

function page(pathname: string) {
  const on: Record<string, (e: any) => void> = {};
  return {
    on,
    location: { pathname },
    document: { querySelector: () => ({ getAttribute: () => '/assets/index-Ab1.js' }) },
    addEventListener: (type: string, fn: (e: any) => void) => void (on[type] = fn),
  };
}

describe('screenErrorReporter', () => {
  it('sends the address, the type and the version, once each, a few at most, and never the message', () => {
    const sent = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', sent);
    const p = page('/cart');
    screenErrorReporter('pos', 'https://api.example', p).watch();
    p.on.error!({ error: null });
    p.on.unhandledrejection!({ reason: Object.assign(new Error('private'), { name: 'AbortError' }) });
    expect(sent).not.toHaveBeenCalled();
    p.on.error!({ error: new TypeError('private words') });
    p.on.error!({ error: new TypeError('private words') });
    expect(sent).toHaveBeenCalledTimes(1);
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example/client-errors');
    expect(JSON.parse(init.body as string)).toEqual({ app: 'pos', path: '/cart', name: 'TypeError', version: 'index-Ab1.js' });
    for (let i = 0; i < 20; i++) p.on.error!({ error: Object.assign(new Error(), { name: `E${'x'.repeat(i)}` }) });
    expect(sent).toHaveBeenCalledTimes(5);
    vi.unstubAllGlobals();
  });
});
