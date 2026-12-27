import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import { productPhotos, widthFor } from './product-photos';

const app = new Hono<{ Bindings: Env }>().route('/product-photos', productPhotos);
const MODEL = '0f7c1f0e-3f2b-4c55-9a57-0d8c1b2a3d4e';
const FILE = '7b1d9c52-1f0a-4a86-8f8b-2f7f0a9b6c11.jpg';
const ORIGINAL = `https://houzs.test/api/scm/product-models/${MODEL}/photo/product-models%2F${MODEL}%2F${FILE}`;

let store: Map<string, ArrayBuffer>;
let houzs: ReturnType<typeof vi.fn>;
let transform: ReturnType<typeof vi.fn<(t: unknown) => void>>;
let waiting: Promise<unknown>[];
let size: { width: number; height: number };

const env = (patch: Partial<Record<keyof Env, unknown>> = {}) => ({
  HOUZS_API_ROOT: 'https://houzs.test/api',
  SO_ITEM_PHOTOS: {
    get: async (k: string) => (store.has(k) ? { body: new Blob([store.get(k)!]).stream() } : null),
    put: async (k: string, v: ArrayBuffer) => { store.set(k, v); },
  },
  IMAGES: {
    info: async () => ({ format: 'image/jpeg', fileSize: 3, ...size }),
    input: () => ({ transform: (t: unknown) => { transform(t); return { output: async () => ({ response: () => new Response('small') }) }; } }),
  },
  ...patch,
}) as unknown as Env;
const ctx = { waitUntil: (p: Promise<unknown>) => { waiting.push(p); }, passThroughOnException: () => {} } as unknown as ExecutionContext;
const get = (path: string, e = env()) => app.request(`/product-photos/${path}`, {}, e, ctx);

beforeEach(() => {
  store = new Map(); waiting = []; transform = vi.fn<(t: unknown) => void>(); size = { width: 1254, height: 1254 };
  houzs = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }));
  vi.stubGlobal('fetch', houzs);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a small product photo', () => {
  it('is made once, and then given from what was kept', async () => {
    const first = await get(`640/${MODEL}/${FILE}`);
    expect([first.status, first.headers.get('content-type'), await first.text()]).toEqual([200, 'image/webp', 'small']);
    expect(first.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(houzs.mock.calls.map(([u]) => u)).toEqual([ORIGINAL]);
    expect(transform).toHaveBeenCalledWith({ width: 640, fit: 'scale-down' });
    await Promise.all(waiting);

    const again = await get(`640/${MODEL}/${FILE}`);
    expect([again.status, await again.text()]).toEqual([200, 'small']);
    expect(houzs).toHaveBeenCalledTimes(1);
    // The larger one is another.
    await get(`1080/${MODEL}/${FILE}`);
    expect(transform).toHaveBeenLastCalledWith({ width: 1080, fit: 'scale-down' });
  });

  it('comes from the cache of the city it is asked for in, whatever is added to its address', async () => {
    const near = new Map<string, Response>();
    vi.stubGlobal('caches', { default: { match: async (u: string) => near.get(u)?.clone(), put: async (u: string, r: Response) => { near.set(u, r); } } });
    const r2 = vi.fn(env().SO_ITEM_PHOTOS.get);
    const e = env({ SO_ITEM_PHOTOS: { ...env().SO_ITEM_PHOTOS, get: r2 } });
    store.set(`product-photos/640/${FILE}.webp`, new TextEncoder().encode('kept').buffer as ArrayBuffer);
    expect(await (await get(`640/${MODEL}/${FILE}`, e)).text()).toBe('kept');
    await Promise.all(waiting);
    const again = await get(`640/${MODEL}/${FILE}?x=1`, e);
    expect([again.status, again.headers.get('content-type'), await again.text()]).toEqual([200, 'image/webp', 'kept']);
    expect(r2).toHaveBeenCalledTimes(1);
    expect(houzs).not.toHaveBeenCalled();
  });

  it('is only of a Model’s photo on Houzs, in the two sizes', async () => {
    for (const path of [`641/${MODEL}/${FILE}`, `640/${MODEL}/x.jpg`, `640/12/${FILE}`, `640/${MODEL}/${FILE}.exe`, `640/${MODEL}/..%2F..%2F${FILE}`, `640/${encodeURIComponent('https://elsewhere.test')}/${FILE}`]) {
      expect((await get(path)).status, path).toBe(404);
    }
    expect(houzs).not.toHaveBeenCalled();
  });

  it('that is not on Houzs is not found', async () => {
    houzs.mockResolvedValue(new Response('no', { status: 404 }));
    expect((await get(`640/${MODEL}/${FILE}`)).status).toBe(404);
  });

  it.each([
    ['Cloudflare Images refuses it', () => env({ IMAGES: { info: async () => { throw Object.assign(new Error('limit reached'), { code: 9422 }); } } })],
    ['there is no Cloudflare Images', () => env({ IMAGES: undefined })],
    ['R2 does not answer', () => env({ SO_ITEM_PHOTOS: { get: async () => { throw new Error('R2'); } } })],
    ['Houzs is away for a moment', () => { houzs.mockRejectedValue(new Error('network')); return env(); }],
  ])('is the original when %s, and only for now', async (_, make) => {
    const res = await get(`640/${MODEL}/${FILE}`, make());
    expect([res.status, res.headers.get('location'), res.headers.get('cache-control')]).toEqual([302, ORIGINAL, 'no-store']);
    expect(store.size).toBe(0);
  });
});

it('a long, low photo is as high as the card it fills', () => {
  expect(widthFor(640, { width: 1254, height: 1254 })).toBe(640);
  expect(widthFor(640, { width: 1448, height: 1086 })).toBe(640);
  expect(widthFor(640, { width: 1600, height: 900 })).toBe(854);
  expect(widthFor(640, { width: 1600, height: 533 })).toBe(1441);
  // Never larger than it is.
  expect(widthFor(1080, { width: 1600, height: 533 })).toBe(1600);
  expect(widthFor(1080, { width: 800, height: 800 })).toBe(800);
});
