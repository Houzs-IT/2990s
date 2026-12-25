import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env, Variables } from '../env';

const db = vi.hoisted(() => ({
  /** What reading one row, or a list, of a table answers. */
  rows: {} as Record<string, unknown>, lists: {} as Record<string, unknown[]>,
  /** The last write, and every one with the filters it was held to. */
  written: null as Record<string, unknown> | null, writes: [] as Array<{ table: string; values: Record<string, unknown>; held: Record<string, unknown> }>,
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const obj: Record<string, unknown> = {};
      const held: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'is']) obj[m] = () => obj;
      obj.eq = (k: string, v: unknown) => { held[k] = v; return obj; };
      const write = (p: Record<string, unknown>) => { db.written = p; db.writes.push({ table, values: p, held }); return obj; };
      obj.insert = write; obj.update = write; obj.upsert = write;
      obj.maybeSingle = async () => ({ data: db.rows[table] ?? null, error: null });
      obj.then = (resolve: (v: unknown) => unknown) => resolve({ data: db.lists[table] ?? [], error: null });
      return obj;
    },
  }),
}));

import { contentSchema, productStories, publicStory, stampConsent } from './product-stories';

const KEY = 'product-stories/11111111-1111-1111-1111-111111111111.jpg';
const ID = '22222222-2222-2222-2222-222222222222';
const TOKEN = 'a'.repeat(32);
const photo = { key: KEY, kind: 'image' as const };
const home = (id: string, ok: boolean) => ({ id, no: 1, photo, area: 'Petaling Jaya', lay: 'L shape', say: '', ok, okBy: ok ? 'Mei' : null, okAt: ok ? '2026-12-21' : null });
const content = (over: object = {}) => contentSchema.parse({
  hero: photo,
  items: [{ id: 'a', name: 'Material', t: 'Leather' }, { id: 'b', name: 'Empty', t: '' }],
  homes: [home('h1', true), home('h2', false)], ...over,
});
const row = (over: object = {}) => ({
  id: ID, model_id: 'm1', model_name: 'Hoolu <b>', category: 'Sofa', content: content(over),
  updated_at: '2026-12-21', updated_by_name: 'Mei',
});
const ATELIER = { series: 3, name: "2990's Atelier" };
/** The product's own row: which series it is in, and that series's name. */
const inSeries = (series: number, name: string) => ({ series, product_series: { name } });

const env = { SUPABASE_URL: 'https://t.co', SUPABASE_SERVICE_ROLE_KEY: 'k', HOUZS_API_ROOT: 'https://h.test/api', HOUZS_COMPANY_ID: '2', POS_PORTAL_URL: 'https://pos.test' } as unknown as Env;
const app = new Hono<{ Bindings: Env; Variables: Variables }>().route('/product-stories', productStories);
const as = (title: string | null) => vi.stubGlobal('fetch', vi.fn(async () => new Response(
  JSON.stringify(title ? { user: { id: 7, name: 'Bernard', permissions: [], capabilities: {}, position_name: title } } : {}), { status: title ? 200 : 401 })));
const send = (method: string, body: unknown) => ({ method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const save = { modelId: 'm1', modelName: 'Hoolu', category: 'Sofa', series: 3, content: content() };

beforeEach(() => { db.rows = {}; db.lists = {}; db.written = null; db.writes = []; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('publicStory', () => {
  it('leaves the price out of the data when the link hides it', () => {
    expect(publicStory(row(), ATELIER, false).price).toBeNull();
    expect(JSON.stringify(publicStory(row(), ATELIER, false))).not.toContain('4990');
    expect(publicStory(row(), ATELIER, true).price).toBe(4990);
  });
  it('has each Atelier design’s own price, and "from" until it has one', () => {
    expect(publicStory(row(), ATELIER, true)).toMatchObject({ price: 4990, priceFrom: true });
    expect(publicStory(row({ price: 6990 }), ATELIER, true)).toMatchObject({ price: 6990, priceFrom: false });
    const hidden = publicStory(row({ price: 6990 }), ATELIER, false);
    expect(hidden).toMatchObject({ price: null, priceFrom: false });
    expect(JSON.stringify(hidden)).not.toContain('6990');
    // A price kept from before does not follow a product out of Atelier.
    expect(publicStory(row({ price: 6990 }), { series: 2, name: "2990's Beyond" }, true)).toMatchObject({ price: 3990, priceFrom: false });
  });
  it('names the series, and has no price for a product in none', () => {
    expect(publicStory(row(), ATELIER, true)).toMatchObject({ series: 3, seriesName: "2990's Atelier" });
    expect(publicStory(row(), { series: 0, name: 'Non-series' }, true)).toMatchObject({ series: 0, seriesName: '', price: null });
  });
  it('sends only homes with consent, and never who recorded it', () => {
    const s = publicStory(row(), ATELIER, true);
    expect(s.content.homes.map((h) => h.id)).toEqual(['h1']);
    expect(JSON.stringify(s)).not.toContain('Mei');
  });
  it('keeps the photos an item has but does not show to Marketing', () => {
    const items = [{ id: 'a', name: 'Material', t: 'Leather', m: photo, pics: [photo] }];
    expect(content({ items }).items[0]?.pics).toEqual([photo]);
    expect(publicStory(row({ items }), ATELIER, true).content.items[0]).not.toHaveProperty('pics');
  });
  it('sends no homes at all when the part is off', () => {
    expect(publicStory(row({ homesOn: false }), ATELIER, true).content.homes).toEqual([]);
  });
  it('drops items with no text and hidden sections', () => {
    const s = publicStory(row({ sections: [{ id: 'a', lay: 'left', hide: true }, { id: 'b', lay: 'text' }, { id: 'x', own: 'text', t: 'Hi', lay: 'text' }] }), ATELIER, true);
    expect(s.content.items.map((x) => x.id)).toEqual(['a']);
    expect(s.content.sections?.map((x) => x.id)).toEqual(['x']);
  });
});

describe('stampConsent', () => {
  it('stamps a new tick, keeps an old one, clears a removed one', () => {
    const prev = content();
    const next = { ...prev, homes: [home('h1', true), { ...home('h2', true), okBy: 'forged' }] };
    const out = stampConsent(next, prev, 'Bernard', 'now').homes;
    expect([out[0]?.okBy, out[1]?.okBy, out[1]?.okAt]).toEqual(['Mei', 'Bernard', 'now']);
    expect(stampConsent({ ...prev, homes: [home('h1', true)].map((h) => ({ ...h, ok: false })) }, prev, 'x', 'y').homes[0]?.okBy).toBeNull();
  });
  it('asks again when the photo behind a tick is changed', () => {
    const other = { key: KEY.replace(/1/g, '3'), kind: 'image' as const };
    expect(stampConsent({ ...content(), homes: [{ ...home('h1', true), photo: other }] }, content(), 'Bernard', 'now').homes[0]?.okBy).toBe('Bernard');
  });
});

describe('who may do what', () => {
  it('refuses a stranger and a sales person who tries to save', async () => {
    as(null);
    expect((await app.request('/product-stories', send('POST', save), env)).status).toBe(401);
    as('Sales Executive');
    expect((await app.request('/product-stories', send('POST', save), env)).status).toBe(403);
    expect((await app.request('/product-stories/media', send('POST', { contentType: 'image/png' }), env)).status).toBe(403);
    expect(db.written).toBeNull();
  });
  it('lets Marketing save', async () => {
    as('Sales Marketing'); db.rows.product_stories = row();
    expect((await app.request('/product-stories', send('POST', save), env)).status).toBe(200);
    expect(db.written).toMatchObject({ model_id: 'm1', updated_by_name: 'Bernard' });
  });
  it('keeps an Atelier price, never one below where it starts', async () => {
    as('Sales Marketing'); db.rows.product_stories = row();
    const at = (price: number) => app.request('/product-stories', send('POST', { ...save, content: { ...save.content, price } }), env);
    const low = await at(499);
    expect(low.status).toBe(400);
    expect(await low.json()).toMatchObject({ reason: 'The price starts from RM 4,990.' });
    expect(db.writes).toEqual([]);
    expect((await at(4990)).status).toBe(200);
    expect(db.written).toMatchObject({ content: { price: 4990 } });
  });
  it('lets every sales person make a link', async () => {
    as('Sales Executive'); db.rows.product_stories = row();
    const res = await app.request(`/product-stories/${ID}/shares`, send('POST', { showPrice: false }), env);
    expect(res.status).toBe(200);
    expect(db.written).toMatchObject({ story_id: ID, show_price: false });
  });
});

describe('series', () => {
  const info = { name: " 2990's Beyond ", description: 'One idea further', tone: 'Calm', features: 'A distinct feature', baseUpdatedAt: 'v1' };
  const stored = { series: 2, name: "2990's Beyond", description: '', tone: '', features: '', updated_at: 'v2', updated_by_name: 'Bernard' };

  it('are Marketing’s to change, both what is written and which product is in one', async () => {
    as('Sales Executive');
    expect((await app.request('/product-stories/series/2', send('PUT', info), env)).status).toBe(403);
    expect((await app.request('/product-stories/models/m1/series', send('PUT', { modelName: 'Hoolu', series: 2 }), env)).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
  it('takes any product, with a story or without, and only one of the four', async () => {
    as('Sales Marketing');
    const put = (series: number) => app.request('/product-stories/models/m1/series', send('PUT', { modelName: 'Hoolu', series }), env);
    expect((await put(0)).status).toBe(200);
    expect((await put(4)).status).toBe(400);
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]).toMatchObject({ table: 'product_series_models', values: { model_id: 'm1', model_name: 'Hoolu', series: 0, updated_by_name: 'Bernard' } });
  });
  it('keeps what is written, over the version it was opened from', async () => {
    as('Sales Marketing'); db.rows.product_series = stored;
    const put = (body: object) => app.request('/product-stories/series/2', send('PUT', body), env);
    const res = await put(info);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ series: { series: 2, updatedAt: 'v2' } });
    expect(db.writes[0]).toMatchObject({ table: 'product_series', values: { name: "2990's Beyond", tone: 'Calm', features: 'A distinct feature' }, held: { series: 2, updated_at: 'v1' } });
    expect((await put({ ...info, name: ' ' })).status).toBe(400);
    db.rows = {};
    expect((await put(info)).status).toBe(409);
    expect((await app.request('/product-stories/series/4', send('PUT', info), env)).status).toBe(404);
  });
  it('are read with the stories, each story in its product’s', async () => {
    as('Sales Executive');
    db.lists = { product_stories: [row(), { ...row(), model_id: 'm2' }], product_series: [stored], product_series_models: [{ model_id: 'm1', series: 2 }, { model_id: 'm9', series: 3 }] };
    const body = await (await app.request('/product-stories', { headers: { authorization: 'Bearer t' } }, env)).json() as { stories: Array<{ series: number }>; seriesOf: object; series: object[] };
    expect(body.stories.map((s) => s.series)).toEqual([2, 0]);
    expect(body.seriesOf).toEqual({ m1: 2, m9: 3 });
    expect(body.series).toEqual([expect.objectContaining({ series: 2, name: "2990's Beyond" })]);
  });
  it('is changed by a story only when its writer chose another', async () => {
    as('Sales Marketing'); db.rows = { product_stories: row(), product_series_models: inSeries(2, "2990's Beyond") };
    const { series: _, ...words } = save;
    const kept = await app.request(`/product-stories/${ID}`, send('PUT', { ...words, baseUpdatedAt: '2026-12-21' }), env);
    expect(await kept.json()).toMatchObject({ story: { series: 2 } });
    expect(db.writes.map((w) => w.table)).toEqual(['product_stories']);
    const chosen = await app.request(`/product-stories/${ID}`, send('PUT', { ...save, series: 0, baseUpdatedAt: '2026-12-21' }), env);
    expect(await chosen.json()).toMatchObject({ story: { series: 0 } });
    expect(db.writes[1]).toMatchObject({ table: 'product_series_models', values: { model_id: 'm1', series: 0 } });
    // The old column takes 1 to 3 only.
    expect(db.writes[2]).toMatchObject({ table: 'product_stories', values: { series: 1 } });
  });
});

describe('a customer opening a link', () => {
  it('gets the story without signing in, and a closed link does not open', async () => {
    db.rows = { product_story_shares: { story_id: ID, show_price: false }, product_stories: row() };
    const ok = await app.request(`/product-stories/public/${TOKEN}`, {}, env);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ story: { series: 0, seriesName: '', price: null } });
    db.rows.product_series_models = inSeries(2, "2990's Beyond");
    expect(await (await app.request(`/product-stories/public/${TOKEN}`, {}, env)).json()).toMatchObject({ story: { series: 2, seriesName: "2990's Beyond" } });
    db.rows = { product_stories: row() };
    expect((await app.request(`/product-stories/public/${TOKEN}`, {}, env)).status).toBe(404);
  });
  it('does not open a draft, on the page or as a preview', async () => {
    db.rows = { product_story_shares: { story_id: ID, show_price: false }, product_stories: row({ draft: true }) };
    expect((await app.request(`/product-stories/public/${TOKEN}`, {}, env)).status).toBe(404);
    const open = await app.request(`/product-stories/open/${TOKEN}`, {}, env);
    expect(open.status).toBe(404);
    expect(await open.text()).not.toContain('Hoolu');
  });
  it('previews with the photo and an escaped name, and no price', async () => {
    db.rows = { product_story_shares: { story_id: ID, show_price: true }, product_stories: row() };
    const html = await (await app.request(`/product-stories/open/${TOKEN}`, {}, env)).text();
    expect(html).toContain('og:image');
    expect(html).toContain('Hoolu &lt;b&gt;');
    expect(html).toContain(`https://pos.test/story/${TOKEN}`);
    expect(html).not.toMatch(/4,?990/);
  });
});

describe('the photo a product already has', () => {
  const store = new Map<string, unknown>();
  const r2 = { ...env, SO_ITEM_PHOTOS: { head: async (k: string) => (store.has(k) ? { key: k } : null), put: async (k: string, v: unknown) => { store.set(k, v); } } } as unknown as Env;
  const PHOTO = '/product-models/12/photo/product-models%2F12%2Fabc.png';
  const ask = (photo: string) => app.request('/product-stories/media/model', send('POST', { photo }), r2);
  const houzs = (title: string) => {
    const f = vi.fn(async (url: string | URL | Request) => (String(url).includes('/product-models/')
      ? new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'content-type': 'image/png' } })
      : new Response(JSON.stringify({ user: { id: 7, name: 'Bernard', permissions: [], capabilities: {}, position_name: title } }), { status: 200 })));
    vi.stubGlobal('fetch', f);
    return () => f.mock.calls.map((x) => String(x[0])).filter((u) => u.includes('/product-models/'));
  };
  beforeEach(() => store.clear());

  it('is copied once, under a key a story may use', async () => {
    const fetched = houzs('Sales Marketing');
    const first = await (await ask(PHOTO)).json() as { key: string };
    expect(contentSchema.parse({ hero: { key: first.key, kind: 'image' } }).hero?.key).toBe(first.key);
    expect(await (await ask(`https://h.test/api/scm${PHOTO}`)).json()).toEqual({ key: first.key, kind: 'image' });
    expect(fetched()).toEqual([`https://h.test/api/scm${PHOTO}`]);
    expect(store.size).toBe(1);
  });
  it('fetches nothing but a Model photo on Houzs, and only for Marketing', async () => {
    const fetched = houzs('Sales Marketing');
    for (const bad of ['https://evil.test/a.png', '//evil.test/product-models/1/photo/a.png', '/product-models/1/photo/..%2F..', '/auth/me']) expect((await ask(bad)).status).toBe(400);
    houzs('Sales Executive');
    expect((await ask(PHOTO)).status).toBe(403);
    expect(fetched()).toEqual([]);
    expect(store.size).toBe(0);
  });
});
