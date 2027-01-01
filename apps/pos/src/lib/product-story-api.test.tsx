import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('./apiClient', () => ({ bearerToken: async () => 'token' }));
vi.stubEnv('VITE_API_URL', 'https://api.test');

const { homePhotoUrl, usePublicStory, useStories, useStoriesKeptFresh } = await import('./product-story-api');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const around = (qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('an open screen', () => {
  const HOME = (key: string) => ({ id: key, no: 1, photo: { key: `product-stories/${key}.jpg`, kind: 'image', small: `product-stories/${key}-s.jpg` }, ok: true });
  let server: { stamp: string; homes: string[]; down: boolean };
  const asked: string[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    asked.length = 0; server = { stamp: '1 a', homes: ['one', 'two'], down: false };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url.replace('https://api.test/product-stories', '') || '/');
      if (server.down) throw new TypeError('Failed to fetch');
      const content = { items: [], homesOn: true, homes: server.homes.map(HOME) };
      if (url.endsWith('/stamp')) return Response.json({ stamp: server.stamp });
      if (url.includes('/public/')) return server.homes.length ? Response.json({ story: { modelName: 'NORDA', series: 0, seriesName: '', content } }) : Response.json({ reason: 'closed' }, { status: 404 });
      return Response.json({ stamp: server.stamp, stories: [{ id: 's1', modelId: 'm1', content }], lists: {}, series: [], seriesOf: {} });
    }));
  });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  it('reads the stories again within twenty seconds of a change, and not otherwise', async () => {
    const { result, unmount } = renderHook(() => { useStoriesKeptFresh(); return useStories(); }, { wrapper: around() });
    await tick(0);
    const homes = () => result.current.data?.stories[0]?.content.homes.map((h) => h.id);
    expect(homes()).toEqual(['one', 'two']);
    await tick(40_000);
    expect(asked).toEqual(['/', '/stamp', '/stamp']);
    // One is taken down. Until then, and while there is no network, the screen stays as it is.
    server.down = true;
    await tick(20_000);
    expect(homes()).toEqual(['one', 'two']);
    Object.assign(server, { down: false, stamp: '1 b', homes: ['two'] });
    await tick(20_000);
    await tick(10);
    expect(homes()).toEqual(['two']);
    unmount();
    asked.length = 0;
    await tick(120_000);
    expect(asked).toEqual([]);
  });

  it('looks at once when the network, or the person, is back', async () => {
    const { result } = renderHook(() => { useStoriesKeptFresh(); return useStories(); }, { wrapper: around() });
    await tick(0);
    Object.assign(server, { stamp: '1 b', homes: ['two'] });
    window.dispatchEvent(new Event('online'));
    await tick(10);
    expect(result.current.data?.stories[0]?.content.homes).toHaveLength(1);
  });

  it('closes a customer’s page as soon, and keeps it while there is no network', async () => {
    const { result } = renderHook(() => usePublicStory('t'), { wrapper: around() });
    await tick(0);
    expect(result.current.data).toMatchObject({ modelName: 'NORDA', spec: [] });
    server.down = true;
    await tick(25_000);
    expect(result.current.data).toMatchObject({ modelName: 'NORDA' });
    Object.assign(server, { down: false, homes: [] });
    await tick(25_000);
    expect(result.current.data).toBeNull();
  });

  it('keeps homes on a signed-in device alone, and clears out those no story shows', async () => {
    expect(homePhotoUrl('product-stories/one.jpg')).toBe('https://api.test/product-stories/media/one.jpg');
    (await import('./houzsSession')).setHouzsStaffId('mei');
    expect(homePhotoUrl('product-stories/one.jpg')).toBe('https://api.test/product-stories/media/one.jpg?keep');
    const kept = new Set(['one.jpg', 'two-s.jpg', 'gone.jpg', 'gone-s.jpg'].map((f) => `https://api.test/product-stories/media/${f}?keep`));
    vi.stubGlobal('caches', { has: async (n: string) => n === 'story-homes', open: async () => ({ keys: async () => [...kept].map((url) => ({ url })), delete: async (url: string, how?: CacheQueryOptions) => how?.ignoreVary === true && kept.delete(url), put: async () => {} }), match: async () => undefined });
    renderHook(() => useStories(), { wrapper: around() });
    await tick(0);
    expect([...kept].map((u) => u.split('/').at(-1))).toEqual(['one.jpg?keep', 'two-s.jpg?keep']);
  });
});
