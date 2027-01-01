import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env, Variables } from '../env';

const db = vi.hoisted(() => ({
  /** What reading one row, or a list, of a table answers. */
  rows: {} as Record<string, unknown>, lists: {} as Record<string, unknown[]>,
  /** The last write, and every one with the filters it was held to. */
  /** Tables that have not been made. */
  missing: [] as string[],
  written: null as Record<string, unknown> | null, writes: [] as Array<{ table: string; values: Record<string, unknown>; held: Record<string, unknown> }>,
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const obj: Record<string, unknown> = {};
      const held: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'is', 'limit']) obj[m] = () => obj;
      obj.eq = (k: string, v: unknown) => { held[k] = v; return obj; };
      const write = (p: Record<string, unknown>) => { db.written = p; db.writes.push({ table, values: p, held }); return obj; };
      obj.insert = write; obj.update = write; obj.upsert = write; obj.delete = () => write({ deleted: true });
      const not = db.missing.includes(table) ? { data: null, error: { code: 'PGRST205', message: `no ${table}` } } : null;
      obj.maybeSingle = async () => not ?? ({ data: db.rows[table] ?? null, error: null });
      obj.then = (resolve: (v: unknown) => unknown) => resolve(not ?? { data: db.lists[table] ?? [], count: db.lists[table]?.length ?? 0, error: null });
      return obj;
    },
  }),
}));

import { WRITTEN_ELSEWHERE, pageSections, type StoryContent } from '@2990s/shared/pos/story-model';
import { contentSchema, productStories, publicStory, stampUse } from './product-stories';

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

beforeEach(() => { db.rows = {}; db.lists = {}; db.missing = []; db.written = null; db.writes = []; });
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
  it('sends only the homes that are used, and never who chose them, which town they are in or when', () => {
    const facts = { layout: '2A + L', seatSize: '28', colour: 'EM-05 Rosewood', homeType: 'Condo', town: 'Petaling Jaya', deliveredMonth: '2026-11', parts: ['2A(LHF)', 'L(RHF)'] };
    const s = publicStory(row({ homes: [{ ...home('h1', true), facts }, home('h2', false)] }), ATELIER, true);
    expect(s.content.homes).toEqual([{ id: 'h1', no: 1, photo, area: '', lay: 'L shape', say: '', ok: true, okBy: null, okAt: null, facts: { layout: '2A + L', seatSize: '28', colour: 'EM-05 Rosewood', homeType: 'Condo' } }]);
    expect(JSON.stringify(s)).not.toMatch(/Mei|Petaling|2026-11|LHF/);
  });
  it('keeps the photos an item has but does not show to Marketing', () => {
    const items = [{ id: 'a', name: 'Material', t: 'Leather', m: photo, pics: [photo] }];
    expect(content({ items }).items[0]?.pics).toEqual([photo]);
    expect(publicStory(row({ items }), ATELIER, true).content.items[0]).not.toHaveProperty('pics');
  });
  it('sends no homes at all when the part is off', () => {
    expect(publicStory(row({ homesOn: false }), ATELIER, true).content.homes).toEqual([]);
  });
  it('drops items with no text and the hidden sections of its own, and says which item is hidden', () => {
    const s = publicStory(row({ sections: [{ id: 'a', lay: 'left', hide: true }, { id: 'b', lay: 'text' }, { id: 'x', own: 'text', t: 'Hi', lay: 'text' }] }), ATELIER, true);
    expect(s.content.items.map((x) => x.id)).toEqual(['a']);
    // Left out, the page would put the item in by itself: what Marketing hid would be shown.
    expect(s.content.sections?.map((x) => [x.id, x.hide])).toEqual([['a', true], ['x', false]]);
    expect(pageSections(s.content as unknown as StoryContent, 'Hoolu').map((x) => x.id)).toEqual(['x']);
  });
});

describe('what is said of a home’s sofa', () => {
  const read = (over: object) => contentSchema.parse({ homes: [{ ...home('h1', true), ...over }] }).homes[0]!;
  const facts = { parts: ['2A(LHF)', 'L(RHF)'], layout: '2A + L', shape: 'L-shape', seatSize: '28', fabricCode: 'EM-05', colour: 'EM-05 Rosewood', leg: '6"', homeType: 'Condo', town: 'Ipoh', deliveredMonth: '2026-11' };
  it('is kept as it came, and may be missing, all or any of it', () => {
    expect(read({ facts }).facts).toEqual(facts);
    expect(read({ facts: { shape: 'Corner' } }).facts).toEqual({ shape: 'Corner' });
    expect(read({}).facts).toBeUndefined();
    const small = KEY.replace(/1/g, '4');
    expect(read({ photo: { ...photo, small } }).photo).toEqual({ ...photo, small });
  });
  it('loses only the one that cannot be read, never the photo or the story', () => {
    expect(read({ facts: { ...facts, seatSize: 28, shape: null, parts: 'L', town: ' ', colour: { name: 'x' }, unheardOf: 1 } }).facts)
      .toEqual({ layout: '2A + L', fabricCode: 'EM-05', leg: '6"', homeType: 'Condo', deliveredMonth: '2026-11' });
    for (const facts of ['L-shape', null, 7, []]) expect(read({ facts })).toEqual({ ...home('h1', true), facts: undefined });
    expect(read({ photo: { ...photo, small: 'https://elsewhere.test/x.jpg' } }).photo).toEqual(photo);
  });
});

describe('stampUse', () => {
  it('stamps a new tick, keeps an old one, clears a removed one', () => {
    const prev = content();
    const next = { ...prev, homes: [home('h1', true), { ...home('h2', true), okBy: 'forged' }] };
    const out = stampUse(next, prev, 'Bernard', 'now').homes;
    expect([out[0]?.okBy, out[1]?.okBy, out[1]?.okAt]).toEqual(['Mei', 'Bernard', 'now']);
    expect(stampUse({ ...prev, homes: [home('h1', true)].map((h) => ({ ...h, ok: false })) }, prev, 'x', 'y').homes[0]?.okBy).toBeNull();
  });
  it('starts again when the photo behind a tick is changed', () => {
    const other = { key: KEY.replace(/1/g, '3'), kind: 'image' as const };
    expect(stampUse({ ...content(), homes: [{ ...home('h1', true), photo: other }] }, content(), 'Bernard', 'now').homes[0]?.okBy).toBe('Bernard');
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
  it('tell an open screen whether anything has changed, by the same stamp as the stories themselves', async () => {
    as(null);
    expect((await app.request('/product-stories/stamp', {}, env)).status).toBe(401);
    as('Sales Executive');
    const both = async (stories: object[], rest: Record<string, object[]> = {}) => {
      db.lists = { product_stories: stories, ...rest };
      const [all, check] = await Promise.all(['', '/stamp'].map(async (path) => (await (await app.request(`/product-stories${path}`, { headers: { authorization: 'Bearer t' } }, env)).json()) as { stamp: string }));
      expect(check).toEqual({ stamp: all!.stamp });
      return all!.stamp;
    };
    const at = (updated_at: string) => [{ model_id: 'm1', series: 2, spec: [], price: 4990, updated_at }];
    const stamps = [await both([]), await both([row()]), await both([row(), row()]), await both([{ ...row(), updated_at: '2026-12-22' }, row()])];
    // What Marketing View changes beside a story counts as well: a screen that is open shows it.
    for (const table of ['product_series', 'product_series_models', 'product_specs', 'product_own_prices']) stamps.push(await both([row()], { [table]: at('2026-12-23') }), await both([row()], { [table]: at('2026-12-24') }));
    expect(new Set(stamps).size).toBe(12);
    // Before the migration there is nothing to say of its tables, and no fault either.
    db.missing = ['products_from_marketing', 'product_specs', 'product_own_prices'];
    await both([row()]);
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

describe('once Marketing View writes them (0241)', () => {
  const SPEC = [{ name: 'Frame', text: 'Solid wood' }, { name: 'Warranty', text: 'Ten years' }];
  /** The database as it stands from the switch on. */
  const moved = () => {
    db.rows = { products_from_marketing: { since: '2027-01-05T00:00:00Z' }, product_stories: row(), product_series_models: inSeries(3, "2990's Atelier") };
    db.lists = { product_stories: [row({ price: 5990 })], product_series_models: [{ model_id: 'm1', series: 3 }], product_specs: [{ model_id: 'm1', spec: SPEC }, { model_id: 'm2', spec: [{ name: 'Broken' }] }], product_own_prices: [{ model_id: 'm1', price: 6990 }] };
  };
  const list = async () => (await app.request('/product-stories', { headers: { authorization: 'Bearer t' } }, env)).json() as Promise<Record<string, never> & { stories: Array<{ content: { price: number | null } }> }>;

  it('reads as before until then, also where the migration has not been run', async () => {
    as('Sales Executive');
    db.lists = { product_stories: [row({ price: 5990 })], product_series_models: [{ model_id: 'm1', series: 3 }] };
    expect(await list()).toMatchObject({ stories: [{ content: { price: 5990 } }], specs: {}, prices: {}, fromMarketing: false });
    db.missing = ['products_from_marketing', 'product_specs', 'product_own_prices'];
    expect(await list()).toMatchObject({ stories: [{ content: { price: 5990 } }], specs: {}, fromMarketing: false });
    db.rows = { product_story_shares: { story_id: ID, show_price: true }, product_stories: row() };
    expect((await app.request(`/product-stories/public/${TOKEN}`, {}, env)).status).toBe(200);
  });
  it('gives the specifications, and the price that stands beside the story', async () => {
    as('Sales Executive'); moved();
    expect(await list()).toMatchObject({ stories: [{ content: { price: 6990 } }], specs: { m1: SPEC, m2: [] }, prices: { m1: 6990 }, fromMarketing: true });
  });
  it('gives them to a customer too, the price only where the link shows it', async () => {
    moved();
    db.rows.product_story_shares = { story_id: ID, show_price: true };
    const open = async () => (await (await app.request(`/product-stories/public/${TOKEN}`, {}, env)).json()) as { story: object };
    expect(await open()).toMatchObject({ story: { spec: SPEC, price: 6990, priceFrom: false } });
    db.rows.product_story_shares = { story_id: ID, show_price: false };
    const hidden = await open();
    expect(hidden).toMatchObject({ story: { spec: SPEC, price: null } });
    expect(JSON.stringify(hidden)).not.toContain('6990');
  });
  it('refuses whoever still writes, in the words the database refuses with', async () => {
    as('Sales Marketing'); moved();
    const series = { name: 'x', baseUpdatedAt: 'v1' };
    const asked: Array<[string, string, unknown]> = [
      ['PUT', '/lists', { category: 'Sofa', groups: [] }], ['PUT', '/models/m1/series', { modelName: 'Hoolu', series: 2 }], ['PUT', '/series/2', series], ['POST', '', save],
      ['PUT', `/${ID}`, { ...save, baseUpdatedAt: '2026-12-21' }], ['DELETE', `/${ID}`, {}], ['POST', '/media', { contentType: 'image/png' }], ['POST', '/media/model', { photo: '/x' }], ['PUT', '/media/part', {}], ['POST', '/media/done', {}],
    ];
    for (const [method, path, body] of asked) {
      const res = await app.request(`/product-stories${path}`, send(method, body), env);
      expect([path, res.status, await res.json()]).toEqual([path, 409, { error: 'written_elsewhere', reason: WRITTEN_ELSEWHERE }]);
    }
    expect(db.writes).toEqual([]);
    // Links go on, both ways.
    expect((await app.request(`/product-stories/${ID}/shares`, send('POST', { showPrice: false }), env)).status).toBe(200);
    expect((await app.request(`/product-stories/${ID}/shares`, send('DELETE', {}), env)).status).toBe(200);
  });
  it('keeps one thing to write here: what an Atelier design is shown at', async () => {
    const price = (v: number | null) => app.request('/product-stories/models/m1/price', send('PUT', { modelName: 'Hoolu', price: v }), env);
    as('Sales Marketing'); moved();
    expect((await price(7990)).status).toBe(403);
    as('Sales Director');
    expect((await price(4989)).status).toBe(400);
    expect((await price(7990)).status).toBe(200);
    expect(db.writes.at(-1)).toMatchObject({ table: 'product_own_prices', values: { model_id: 'm1', model_name: 'Hoolu', price: 7990, updated_by_name: 'Bernard' } });
    expect((await price(null)).status).toBe(200);
    expect(db.writes.at(-1)).toMatchObject({ table: 'product_own_prices', values: { deleted: true }, held: { model_id: 'm1' } });
    db.rows.product_series_models = inSeries(2, "2990's Beyond");
    expect(await (await price(7990)).json()).toMatchObject({ reason: 'Only an Atelier design has a price of its own.' });
    db.rows = { product_series_models: inSeries(3, "2990's Atelier") };
    expect((await price(7990)).status).toBe(409);
    expect(db.writes).toHaveLength(2);
  });
  it('takes a product as the portal gives it', () => {
    const given = { hero: null, sections: [{ id: 'i1', lay: 'left', tint: false, hide: false, h: '', t: '', m: null }], homesOn: true, draft: false,
      items: [{ id: 'i1', name: 'About', h: '', t: 'From Selat', f: '', two: false, b1: '', b2: '', m: photo, p1: null }], homes: [{ id: 'h1', no: 1, photo, area: 'Muar', lay: 'Condo', say: '', ok: true }] };
    expect(contentSchema.parse(given)).toMatchObject(given);
  });
});

describe('a photo out of Marketing View', () => {
  const FILE = KEY.replace('product-stories/', '');
  const r2 = { ...env, SO_ITEM_PHOTOS: { get: async () => null } } as unknown as Env;
  const get = (headers: Record<string, string> = {}) => app.request(`/product-stories/media/${FILE}`, { headers }, r2);

  it('is passed on from the portal, for a minute at most', async () => {
    const f = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'text/html', 'content-length': '3' } }));
    vi.stubGlobal('fetch', f);
    const res = await get();
    expect(f).toHaveBeenCalledWith(`https://cdn.houzsventure.com/product-stories/${FILE}`, { redirect: 'manual', headers: {} });
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('access-control-allow-origin')]).toEqual([200, 'image/jpeg', 'public, max-age=60', '*']);
    expect((await res.arrayBuffer()).byteLength).toBe(3);
  });
  it('is passed on in parts, as a video is asked for', async () => {
    const f = vi.fn(async () => new Response(new Uint8Array([2]), { status: 206, headers: { 'content-range': 'bytes 1-1/3' } }));
    vi.stubGlobal('fetch', f);
    const res = await get({ range: 'bytes=1-1' });
    expect(f).toHaveBeenCalledWith(expect.any(String), { redirect: 'manual', headers: { range: 'bytes=1-1' } });
    expect([res.status, res.headers.get('content-range')]).toEqual([206, 'bytes 1-1/3']);
  });
  it('is gone here once it is gone there, and that is not kept', async () => {
    for (const status of [404, 302, 500]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
      const res = await get();
      expect([res.status, res.headers.get('cache-control')]).toEqual([404, 'no-store']);
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network'); }));
    expect((await get()).status).toBe(404);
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
  it('previews a product told by its homes alone with the first of them', async () => {
    const other = { key: KEY.replace(/1/g, '5'), kind: 'image' as const };
    db.rows = { product_story_shares: { story_id: ID, show_price: false }, product_stories: row({ hero: null, items: [], homes: [{ ...home('h1', false), photo: other }, home('h2', true)] }) };
    const html = async () => (await app.request(`/product-stories/open/${TOKEN}`, {}, env)).text();
    const shows = (key: string) => `<meta property="og:image" content="http://localhost/product-stories/media/${key.slice('product-stories/'.length)}">`;
    expect(await html()).toContain(shows(KEY));
    expect(await html()).toContain('<meta property="og:description" content="In real homes">');
    expect(await html()).not.toContain('55555555');
    // Its small copy, where there is one: a message shows it no larger.
    const small = KEY.replace(/1/g, '6');
    db.rows.product_stories = row({ hero: null, items: [], homes: [{ ...home('h2', true), photo: { ...photo, small } }] });
    expect(await html()).toContain(shows(small));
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
