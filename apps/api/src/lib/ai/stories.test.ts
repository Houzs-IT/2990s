import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, db, env, instead, seen, start } from '../../../test/connector';
import type { StoryContent, StoryItem, StoryMedia } from '@2990s/shared/pos/story-model';
import { secondsOf } from './stories';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
afterEach(() => { vi.unstubAllGlobals(); });

const media = (n: number, ext = 'jpg') => ({ key: `product-stories/${String(n).padStart(8, '0')}-0000-4000-8000-000000000000.${ext}`, kind: ext === 'mp4' ? 'video' : 'image' }) as StoryMedia;
const [MAIN, SEAT, FILM, SPARE, HOME, HOME2] = [media(1), media(2), { ...media(3, 'mp4'), dur: 32 }, media(4), media(5), media(6)];
const item = (name: string, over: Partial<StoryItem> = {}): StoryItem => ({ id: `i-${name.toLowerCase()}`, name, h: '', t: '', f: '', two: false, b1: '', b2: '', m: null, p1: null, pics: [], ...over });
const ELKE: StoryContent = {
  draft: false, price: null, photos: [MAIN, SEAT, FILM, SPARE], hero: MAIN, sections: null, homesOn: true,
  items: [item('Material', { h: 'Soft leather', t: 'It wears in well.', m: SEAT, pics: [SEAT, FILM] }), item('Recliner', { t: 'It leans back.', two: true, b1: 'Upright', b2: 'Reclined', p1: SEAT, m: null, pics: [SEAT] }), item('Warranty', { h: 'Ten years' })],
  homes: [
    { id: 'h1', no: 1, photo: HOME, area: 'Petaling Jaya', lay: 'L shape', say: 'We live on it', ok: true, okBy: 'Mei', okAt: '2026-12-01T00:00:00Z' },
    { id: 'h2', no: 2, photo: HOME2, area: 'Klang', lay: '', say: '', ok: false, okBy: null, okAt: null },
  ],
};
const ID = '00000007-0000-4000-8000-000000000000';
const story = (content: Partial<StoryContent> = {}, over: object = {}) => ({
  id: ID, model_id: 'm-elke', model_name: 'ELKE', category: 'Sofa', archived_at: null, updated_at: '2026-12-20T00:00:00Z', updated_by_name: 'Mei', content: { ...ELKE, ...content }, ...over,
});
/** One story to start from, and everything around it. */
async function begin(content: Partial<StoryContent> = {}, series = 1) {
  const product = (id: string, name: string, category: string) => ({ model_id: id, code: name, name, category, active: true, on_pos: true, read_at: '2026-12-25T00:00:00Z' });
  await start({
    product_directory: [product('m-elke', 'ELKE', 'SOFA'), product('m-hoolu', 'HOOLU', 'SOFA'), product('m-bed', 'NILA', 'BEDFRAME')],
    product_series: ['Non-series', "2990's Signature", "2990's Beyond", "2990's Atelier"].map((name, n) => ({ series: n, name, description: '', tone: '', features: '', updated_at: '2026-12-25T00:00:00Z', updated_by_name: null })),
    product_series_models: [{ model_id: 'm-elke', model_name: 'ELKE', series }],
    product_stories: [story(content)],
  });
  const row = () => ({ id: crypto.randomUUID(), created_at: '2026-12-26T02:00:00Z' });
  db.defaults.product_stories = () => ({ ...row(), archived_at: null });
  db.defaults.product_story_shares = () => ({ ...row(), revoked_at: null });
}
beforeEach(() => begin());
const saved = (n = 0): StoryContent => db.tables.product_stories![n]!.content as StoryContent;
const inR2 = async (m: StoryMedia | null | undefined) => { const o = await env.SO_ITEM_PHOTOS.get(m!.key); return o && { type: o.httpMetadata?.contentType, size: (await o.arrayBuffer()).byteLength }; };
const PHOTO = '/product-models/m-hoolu/photo/product-models%2Fm-hoolu%2Fabc.png';
const hooluHasAPhoto = () => {
  instead['GET /product-models/m-hoolu'] = () => ({ model: { photo_url: PHOTO } });
  instead[`GET ${PHOTO}`] = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
};

describe('reading a story', () => {
  it('gives Marketing all of it, by names the other tools take', async () => {
    const got = await (await app('mkt')).look('get_story', { product: 'elke', pages: true });
    expect(got).toMatchObject({
      story: 'Ready for sales', price_shown: 'RM 2,990', opens_on: 'Main photo', customer_homes: 1, homes_part: 'On', long_page_arranged: 'By itself',
      items: [
        { item_name: 'Material', heading: 'Soft leather', shows: 'Material 1' },
        { item_name: 'Recliner', first_button: 'Upright: Material 1', second_button: 'Reclined: no photo yet' },
        { item_name: 'Warranty', has_photo: false },
      ],
      homes: [{ home: 1, area: 'Petaling Jaya', layout: 'L shape', their_words: 'We live on it', used: 'Yes, chosen by Mei' }, { home: 2, used: 'No, so it is not shown' }],
      long_page: [{ part: 1, name: 'Material', looks: 'Picture left' }, { part: 2, name: 'Recliner', looks: 'Text only, tinted background' }, { part: 3, name: 'Warranty', looks: 'Text only' }],
      pages: { sales_view: 'https://pos.test/product-story/m-elke', full_story_with_download_pdf: 'https://pos.test/product-story/m-elke?view=full', edit_it: 'https://pos.test/marketing/story/m-elke', customers_links: [] },
    });
    expect(got.photos.map((x: { name: string; kind: string }) => [x.name, x.kind])).toEqual([
      ['Material 1', 'Photo'], ['Material 2', 'Video 0:32'], ['Main photo', 'Photo'], ['Other 1', 'Photo'], ['Home 1', 'Photo'], ['Home 2', 'Photo'],
    ]);
    expect(got.photos[0].also_called).toBe('Recliner 1');
    expect(got.photos[2].link).toBe(`https://api.test/product-stories/media/${MAIN.key.slice(16)}`);
    expect(got.item_names_to_choose_from[0]).toBe('Introduction: About, Featured, Background');
  });

  it('gives sales what customers see, and nothing else', async () => {
    db.tables.product_stories![0]!.content = { ...ELKE, sections: [{ id: 's1', own: 'text', h: 'Made slowly', t: 'By hand.', m: null, lay: 'text', tint: false, hide: false }, { id: 's2', own: 'text', h: '', t: '', m: null, lay: 'text', tint: false, hide: false }] };
    const sales = await app('sales');
    const got = await sales.look('get_story', { product: 'ELKE', pages: true });
    expect(got.items.map((x: { item_name: string }) => x.item_name)).toEqual(['Material', 'Recliner']);
    expect(got.homes).toEqual([{ home: 1, area: 'Petaling Jaya', layout: 'L shape', their_words: 'We live on it' }]);
    expect(got.also_on_the_long_page).toEqual([{ name: 'Made slowly', heading: 'Made slowly', text: 'By hand.' }]);
    expect(got.photos.map((x: { name: string }) => x.name)).toEqual(['Material 1', 'Main photo', 'Home 1']);
    expect(got.pages).not.toHaveProperty('edit_it');
    expect(JSON.stringify(got)).not.toMatch(/Mei|Klang|Warranty|long_page_arranged|item_names/);
    expect((await sales.look('get_story', { product: 'ELKE', pictures: ['Home 2'] })).refused).toMatch(/No photo of this story matches "Home 2"/);
    await begin({ draft: true });
    expect(await (await app('sales')).look('get_story', { product: 'ELKE', pages: true })).toMatchObject({ story: 'No info yet', pages: 'There is no story to open yet.' });
  });

  it('tells sales of a home what its screen does, and what a sofa like it is made with', async () => {
    const facts = { parts: ['2A(LHF)', 'L(RHF)'], layout: '2A + L', shape: 'L-shape', seatSize: '28', fabricCode: 'EM-05', colour: 'EM-05 Rosewood', homeType: 'Condo', town: 'Ipoh', deliveredMonth: '2026-11' };
    // Nothing is written of it: the photos alone are worth a look, and a link.
    await begin({ items: [], hero: null, photos: [], homes: [{ ...ELKE.homes[0]!, area: '', lay: '', say: '', facts }, ELKE.homes[1]!] });
    const sales = await app('sales');
    expect(await sales.look('get_story', { product: 'ELKE', pages: true })).toMatchObject({
      story: 'Photos only', customer_homes: 1, pages: { sales_view: 'https://pos.test/product-story/m-elke' },
      homes: [{ home: 1, layout: '2A + L', compartments_left_to_right: '2A(LHF) + L(RHF)', seat_size: '28″', colour: 'EM-05 Rosewood', fabric_code: 'EM-05', area: 'Condo, Ipoh', delivered: 'November 2026' }],
    });
    expect((await sales.look('list_products', { story: 'Photos only' })).products.map((x: { name: string }) => x.name)).toEqual(['ELKE']);
    expect(await (await sales.propose('share_story', { product: 'ELKE' })).yes()).toMatch(/The link: https:/);
  });

  it('shows its photos, and gives the link of a video instead', async () => {
    const mkt = await app('mkt');
    await env.SO_ITEM_PHOTOS.put(SEAT.key, new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: 'image/jpeg' } });
    expect(await mkt.pictures('get_story', { product: 'ELKE', pictures: ['recliner 1'] })).toEqual([{ data: 'AQID', mimeType: 'image/jpeg' }]);
    expect((await mkt.look('get_story', { product: 'ELKE', pictures: ['Material 2'] })).refused).toBe(`Material 2 is a video. Its link plays it: https://api.test/product-stories/media/${FILM.key.slice(16)}`);
  });
});

describe('writing a story', () => {
  it('renames an item, and gives a new one the two buttons its name says', async () => {
    const p = await (await app('mkt')).propose('write_story', { product: 'ELKE', items: [{ item_name: 'Material', new_name: 'Leather' }, { item_name: 'Headrest', short_text: 'It lifts.' }] });
    expect(p.shown).toContain('Material, name: Material → Leather.');
    expect(p.shown).toContain('Headrest, two buttons to switch its photo: empty → Headrest back and Headrest forward.');
    await p.yes();
    expect(saved().items.map((x) => x.name)).toEqual(['Leather', 'Recliner', 'Warranty', 'Headrest']);
    expect(saved().items[0]).toMatchObject({ h: 'Soft leather', m: SEAT });
    expect(saved().items[3]).toMatchObject({ two: true, b1: 'Headrest back', b2: 'Headrest forward' });
    expect(await (await app('mkt')).refused('write_story', { product: 'ELKE', items: [{ item_name: 'Leather', new_name: 'warranty' }] })).toBe('There is an item called warranty already.');
  });

  it('sets a price only for an Atelier design, from RM 4,990', async () => {
    expect(await (await app('mkt')).refused('write_story', { product: 'ELKE', price_rm: 5990 })).toBe("ELKE is in 2990's Signature. Only an Atelier design has a price of its own.");
    await begin({}, 3);
    const mkt = await app('mkt');
    expect(await mkt.refused('write_story', { product: 'ELKE', price_rm: 3990 })).toBe('The price starts from RM 4,990.');
    const p = await mkt.propose('write_story', { product: 'ELKE', price_rm: 6990 });
    expect(p.shown).toContain('Price: From RM 4,990 → RM 6,990.');
    await p.yes();
    expect(saved().price).toBe(6990);
    await (await mkt.propose('write_story', { product: 'ELKE', price_rm: 0 })).yes();
    expect(saved().price).toBeNull();
  });

  it('starts a new story on the photo the product has', async () => {
    hooluHasAPhoto();
    const mkt = await app('mkt');
    const p = await mkt.propose('write_story', { product: 'HOOLU', items: [{ item_name: 'Seat', short_text: 'Deep.' }] });
    expect(p.shown).toContain('Main photo: empty → The photo it has in Modular.');
    expect(await p.yes()).toMatch(/^Done\. Write the story of HOOLU\./);
    expect(db.tables.product_stories![1]).toMatchObject({ model_id: 'm-hoolu', model_name: 'HOOLU', category: 'Sofa', content: { draft: true, items: [{ name: 'Seat', t: 'Deep.' }] } });
    expect(saved(1).photos).toEqual([saved(1).hero]);
    expect(await inR2(saved(1).hero)).toEqual({ type: 'image/png', size: 3 });
  });

  it('still saves the words when that photo cannot be used', async () => {
    hooluHasAPhoto();
    delete instead[`GET ${PHOTO}`];
    const p = await (await app('mkt')).propose('write_story', { product: 'HOOLU', items: [{ item_name: 'Seat', short_text: 'Deep.' }] });
    expect(await p.yes()).toContain('could not be used, so it has no photo yet.');
    expect(saved(1)).toMatchObject({ hero: null, photos: [], items: [{ name: 'Seat' }] });
  });

  it('moves items, and takes one out with its words', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('arrange_story_items', { product: 'ELKE', order: ['warranty'], remove: ['Recliner'] });
    expect(p.shown).toContain('Recliner, taken out: It leans back. → empty.');
    expect(p.shown).toContain('Order of the items: Material, Warranty → Warranty, Material.');
    await p.yes();
    expect(saved().items.map((x) => x.name)).toEqual(['Warranty', 'Material']);
    expect((await mkt.propose('arrange_story_items', { product: 'ELKE', remove: ['Material'] })).shown).toContain('No words are left. Sales and customers still see the homes of customers.');
    expect(await mkt.refused('arrange_story_items', { product: 'ELKE', order: ['Warranty', 'Material'] })).toMatch(/Nothing to change/);
    await begin({ homes: [] });
    expect((await (await app('mkt')).propose('arrange_story_items', { product: 'ELKE', remove: ['Material', 'Recliner'] })).shown).toContain('Nothing is left to show, so sales no longer see this story.');
  });

  it('publishes a draft, and says what stays hidden', async () => {
    await begin({ draft: true });
    const mkt = await app('mkt');
    const p = await mkt.propose('publish_story', { product: 'ELKE', publish: true });
    expect(p.shown).toBe('Publish the story of ELKE. Story: Draft → Ready for sales. Sales and customers see 2 of its 3 items and 1 home of customers, priced at RM 2,990. Not shown until they have a short text: Warranty.');
    await p.yes();
    expect(saved().draft).toBe(false);
    await (await mkt.propose('publish_story', { product: 'ELKE', publish: false })).yes();
    expect(saved()).toMatchObject({ draft: true, items: ELKE.items });
    await begin({ draft: true, items: [item('Seat')], homes: [] });
    expect(await (await app('mkt')).refused('publish_story', { product: 'ELKE', publish: true })).toBe('There is nothing to show yet: no item of ELKE has a short text.');
    // The homes of customers are worth opening without a word.
    await begin({ draft: true, items: [] });
    expect((await (await app('mkt')).propose('publish_story', { product: 'ELKE', publish: true })).shown).toBe('Publish the story of ELKE. Story: Draft → Photos only. Sales and customers see 1 home of customers, priced at RM 2,990.');
  });

  it('deletes a story, and its links stop opening', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('delete_story', { product: 'ELKE' });
    expect(p.shown).toContain('Story: Ready for sales, 3 items: Material, Recliner, Warranty → empty.');
    await p.yes();
    expect(db.tables.product_stories![0]).toMatchObject({ archived_by_name: 'Mei', content: { items: expect.any(Array) } });
    expect(await mkt.look('get_story', { product: 'ELKE' })).toMatchObject({ story: 'No info yet', series: "2990's Signature" });
    expect(await mkt.refused('delete_story', { product: 'ELKE' })).toBe('ELKE has no story yet. Write its first words with write_story.');
  });
});

/** An MP4 of this many seconds, its header after this many bytes of film. */
function mp4(seconds: number, film = 0): Uint8Array<ArrayBuffer> {
  const box = (type: string, inside: Uint8Array) => { const b = new Uint8Array(8 + inside.length); new DataView(b.buffer).setUint32(0, b.length); b.set(new TextEncoder().encode(type), 4); b.set(inside, 8); return b; };
  const head = new Uint8Array(100);
  new DataView(head.buffer).setUint32(12, 600);
  new DataView(head.buffer).setUint32(16, seconds * 600);
  const parts = [box('ftyp', new TextEncoder().encode('isom')), box('mdat', new Uint8Array(film)), box('moov', box('mvhd', head))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

describe('the photos of a story', () => {
  it('sends a photo once they have agreed, and puts it on the item', async () => {
    const mkt = await app('mkt');
    const photo = await mkt.file('image/jpeg', 'seat.jpg');
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', item: 'warranty', photo, main_photo: photo });
    expect(p.shown).toBe('Change the photos of Warranty in the story of ELKE. Warranty, shown: empty → a new photo, "seat.jpg". Main photo: Main photo → a new photo, "seat.jpg". This story is live: sales and customers see the change at once.');
    expect(saved()).toEqual(ELKE);
    await p.yes();
    const { hero, photos, items } = saved();
    expect(hero!.key).toMatch(/^product-stories\/[0-9a-f-]{36}\.jpg$/);
    expect(items[2]).toMatchObject({ m: hero, pics: [hero] });
    expect(photos).toEqual([...ELKE.photos, hero]);
    expect(await inR2(hero)).toEqual({ type: 'image/jpeg', size: 7 });
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Warranty', photo: 'none' })).yes();
    expect(saved().items[2]).toMatchObject({ m: null, pics: [hero] });
  });

  it('sends a long video in parts, with how long it plays', async () => {
    const mkt = await app('mkt');
    const film = mp4(95, 21 * 1024 * 1024);
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Recliner', photo: await mkt.file('video/mp4', 'lean.mp4', film) });
    expect(p.shown).toContain('Recliner, shown by the second button: empty → a new video, "lean.mp4".');
    await p.yes();
    expect(saved().items[1]!.m).toMatchObject({ kind: 'video', dur: 95 });
    expect(await inR2(saved().items[1]!.m)).toEqual({ type: 'video/mp4', size: film.byteLength });
    expect((await mkt.look('get_story', { product: 'ELKE' })).photos.map((x: { kind: string }) => x.kind)).toContain('Video 1:35');
  });

  it('gives an item two buttons, and one photo again', async () => {
    const mkt = await app('mkt');
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', item: 'Material', first_photo: 'Main photo' })).toBe('Material shows one photo or video. For two, send two_positions: true as well.');
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Material', two_positions: true, first_photo: 'Main photo', first_button: 'New', second_button: 'Worn in', photo: 'material 2' });
    for (const line of ['photos sales can switch between: 1 → 2', 'first button: empty → New', 'second button: empty → Worn in', 'shown by the first button: empty → Main photo', 'shown by the second button: Material 1 → Material 2']) expect(p.shown).toContain(`Material, ${line}.`);
    await p.yes();
    expect(saved().items[0]).toMatchObject({ two: true, b1: 'New', b2: 'Worn in', p1: MAIN, m: FILM, pics: [SEAT, FILM, MAIN] });
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Material', two_positions: false })).yes();
    expect(saved().items[0]).toMatchObject({ two: false, b1: 'New', p1: MAIN, m: FILM });
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Recliner', two_positions: false })).yes();
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Recliner', two_positions: true })).yes();
    expect(saved().items[1]).toMatchObject({ two: true, b1: 'Upright', b2: 'Reclined' });
  });

  it('deletes a photo as the editor does: another item keeps its own, and the next one shows', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Material', delete_photos: ['Material 1'] });
    expect(p.shown).toContain('Material, deleted: Material 1 → empty. Material, shown: Material 1 → Material 2.');
    await p.yes();
    expect(saved().items[0]).toMatchObject({ m: FILM, pics: [FILM] });
    expect(saved().items[1]).toMatchObject({ p1: SEAT, pics: [SEAT] });
    expect(saved().photos).toEqual(ELKE.photos);
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Recliner', delete_photos: ['Recliner 1'] })).yes();
    expect(saved().items[1]).toMatchObject({ p1: null, pics: [] });
    expect(saved().photos).toEqual([MAIN, FILM, SPARE]);
    await (await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Warranty', photo: 'Main photo' })).yes();
    expect((await mkt.propose('set_story_photos', { product: 'ELKE', item: 'Warranty', delete_photos: ['Warranty 1'] })).shown).toContain('Main photo: Warranty 1 → empty.');
  });

  it('opens the story on a photo, never on a video or on a home', async () => {
    const mkt = await app('mkt');
    await (await mkt.propose('set_story_photos', { product: 'ELKE', main_photo: 'other 1' })).yes();
    expect(saved()).toEqual({ ...ELKE, hero: SPARE });
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', main_photo: 'Material 2' })).toBe('A story opens on a photo, not a video.');
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', main_photo: 'Home 1' })).toMatch(/No photo of this story matches/);
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', item: 'Material', photo: await mkt.file('application/pdf', 'care.pdf') })).toBe('"care.pdf" is not a photo or a video.');
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', photo: 'Other 1' })).toBe('Say which item it is for.');
  });

  it('opens it on the photo the product has in Modular', async () => {
    instead['GET /product-models/m-elke'] = () => ({ model: { photo_url: PHOTO } });
    instead[`GET ${PHOTO}`] = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } });
    const mkt = await app('mkt');
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', main_photo: 'product' });
    expect(p.shown).toContain('Main photo: Main photo → The photo it has in Modular.');
    await p.yes();
    expect(saved().hero!.key).toMatch(/\.png$/);
    expect(saved().photos).toEqual([...ELKE.photos, saved().hero]);
    instead['GET /product-models/m-elke'] = () => ({ model: { photo_url: null } });
    expect(await mkt.refused('set_story_photos', { product: 'ELKE', main_photo: 'product' })).toBe('ELKE has no photo in Modular.');
  });

  it('reads how long a film plays, and only where it is written', async () => {
    let most = 0;
    const plays = (b: Uint8Array<ArrayBuffer>) => secondsOf({ size: b.length, read: async (from = 0, length = b.length) => { most = Math.max(most, length); return b.slice(from, from + length); } });
    expect(await plays(mp4(32))).toBe(32);
    expect(await plays(new Uint8Array(40))).toBeUndefined();
    expect(await plays(mp4(32).slice(0, 50))).toBeUndefined();
    const long = mp4(0);
    const v = new DataView(long.buffer);
    const at = long.length - 100;
    long[at] = 1;
    v.setUint32(at + 20, 1000);
    v.setBigUint64(at + 24, 61_500n);
    expect(await plays(long)).toBe(61.5);
    // Never the film itself, which can be 80 MB.
    expect(most).toBe(32);
  });
});

describe('the homes of customers', () => {
  it('adds one, shown only once it is used, in the name of whoever says so', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('edit_customer_homes', { product: 'ELKE', add: [{ photo_file: await mkt.file('image/jpeg', 'hall.jpg'), area: 'Ipoh', their_words: 'So soft', use: true }], change: [{ home: 2, layout: '3 seater' }], remove: [1] });
    expect(p.shown).toContain('Home 1: L shape, Petaling Jaya, "We live on it" → empty.');
    expect(p.shown).toContain('Home 2, layout: empty → 3 seater.');
    expect(p.shown).toContain('Home 3: empty → a new photo, "hall.jpg", Ipoh, "So soft", used.');
    expect(p.shown).toContain('Your name is kept with the photos you use. A home is not shown until its photo is used.');
    await p.yes();
    expect(saved().homes).toMatchObject([{ no: 2, lay: '3 seater', ok: false, okBy: null }, { no: 3, area: 'Ipoh', say: 'So soft', ok: true, okBy: 'Mei', photo: { kind: 'image' } }]);
    expect(await inR2(saved().homes[1]!.photo)).toEqual({ type: 'image/jpeg', size: 7 });
    expect(saved().photos).toEqual(ELKE.photos);
  });

  it('switches the part off and keeps the photos, and says which homes there are', async () => {
    const mkt = await app('mkt');
    await (await mkt.propose('edit_customer_homes', { product: 'ELKE', show_to_customers: false })).yes();
    expect(saved()).toEqual({ ...ELKE, homesOn: false });
    expect(await mkt.refused('edit_customer_homes', { product: 'ELKE', remove: [9] })).toBe('ELKE has no home 9. There are: 1, 2.');
    expect(await mkt.refused('edit_customer_homes', { product: 'ELKE', add: [{ photo_file: 'Material 1' }] })).toMatch(/needs a new photo/);
    expect(await mkt.refused('edit_customer_homes', { product: 'ELKE', add: [{ photo_file: await mkt.file('video/mp4', 'a.mp4', mp4(3)) }] })).toBe('A home is shown with a photo, not a video.');
    expect(await mkt.refused('edit_customer_homes', { product: 'ELKE', change: [{ home: 1, area: 'Ipoh' }], remove: [1] })).toMatch(/changed and removed at once/);
  });
});

describe('the long page', () => {
  it('moves, tints and hides the items, and adds a text and a picture between them', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('arrange_long_page', {
      product: 'ELKE', order: ['Warranty', '1'], change: [{ part: 'Material', layout: 'Wide picture', tinted: true }, { part: '2', hidden: true }],
      add: [{ heading: 'Made slowly', text: 'By hand.', after: 'Warranty' }, { photo: 'Other 1' }],
    });
    expect(p.shown).toContain('Material: Picture left → Wide picture, tinted background.');
    expect(p.shown).toContain('Recliner: Text only, tinted background → Text only, tinted background, hidden.');
    expect(p.shown).toContain('Order of the page: Material, Recliner, Warranty → Warranty, Material, Recliner.');
    expect(p.shown).toContain('Added after Warranty: empty → Made slowly, By hand., Text only.');
    expect(p.shown).toContain('Added after Recliner: empty → Other 1, Wide picture.');
    await p.yes();
    expect(saved().sections).toMatchObject([
      { id: 'i-warranty', lay: 'text' }, { own: 'text', h: 'Made slowly', t: 'By hand.', lay: 'text' }, { id: 'i-material', lay: 'wide', tint: true }, { id: 'i-recliner', hide: true }, { own: 'pic', m: SPARE, lay: 'wide' },
    ]);

    const q = await mkt.propose('arrange_long_page', { product: 'ELKE', change: [{ part: 'Made slowly', heading: 'Made by hand', photo: 'Main photo', layout: 'Picture right' }], remove: ['Photo or video'] });
    expect(q.shown).toContain('Photo or video, taken out: Other 1 → empty.');
    expect(q.shown).toContain('Made slowly, photo: empty → Main photo.');
    await q.yes();
    expect(saved().sections!.find((e) => e.own)).toMatchObject({ h: 'Made by hand', t: 'By hand.', m: MAIN, lay: 'right' });
    expect(saved().sections).toHaveLength(4);

    const back = await mkt.propose('arrange_long_page', { product: 'ELKE', arrange_for_me: true });
    expect(back.shown).toContain('Made by hand, taken out: Made by hand, By hand., Main photo → empty. Arranged: By Marketing → By itself.');
    await back.yes();
    expect(saved()).toEqual(ELKE);
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', arrange_for_me: true })).toBe('Nothing to change: it arranges itself already.');
  });

  it('keeps an item\'s own words and photos out of it, and never hides a photo by its layout', async () => {
    const mkt = await app('mkt');
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', change: [{ part: 'Material', heading: 'x' }] })).toBe('Material is an item of the story, so it cannot be reworded here. Use write_story or set_story_photos.');
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', remove: ['Material'] })).toMatch(/Hide it here, or take it out of the story with arrange_story_items/);
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', add: [{ photo: 'Other 1', layout: 'Text only' }] })).toMatch(/shows no photo/);
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', add: [{ after: 'Material' }] })).toBe('Give what you add a heading, a text or a photo.');
    await (await mkt.propose('arrange_long_page', { product: 'ELKE', add: [{ text: 'By hand.', after: 'top' }] })).yes();
    expect(saved().sections![0]).toMatchObject({ own: 'text', t: 'By hand.' });
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', remove: ['Text'], add: [{ text: 'x', after: 'Text' }] })).toBe('Text is taken out, so nothing can go after it.');
    expect(await mkt.refused('arrange_long_page', { product: 'ELKE', arrange_for_me: true, order: ['Material'] })).toBe('arrange_for_me goes alone.');
  });
});

describe('sending a story to a customer', () => {
  const open = async (link: string) => { const { productStories } = await import('../../routes/product-stories'); return productStories.request(new URL(link).pathname.replace('/product-stories/open', '/public'), {}, env); };

  it('lets any sales person make a link, with the price or without, and gives the same one again', async () => {
    const sales = await app('sales');
    const p = await sales.propose('share_story', { product: 'ELKE' });
    expect(p.shown).toBe('Make a link to the story of ELKE. Link for customers: empty → It shows the price: RM 2,990. Anyone who has the link can open the story.');
    const done = await p.yes();
    const link = /https:\/\/api\.test\/product-stories\/open\/[0-9a-f]{32}/.exec(done)![0];
    expect(done).toContain(`https://wa.me/?text=${encodeURIComponent(`ELKE, 2990’s\n${link}`)}`);
    expect(await (await open(link)).json()).toMatchObject({ story: { modelName: 'ELKE', price: 2990 } });
    expect(await sales.refused('share_story', { product: 'ELKE' })).toBe(`There is a link with the price already: ${link}`);

    const quiet = /https:\S+\/open\/\w+/.exec(await (await sales.propose('share_story', { product: 'ELKE', show_price: false })).yes())![0];
    expect(await (await open(quiet)).json()).toMatchObject({ story: { price: null } });
    expect((await sales.look('get_story', { product: 'ELKE', pages: true })).pages.customers_links).toEqual([{ link, shows_the_price: 'Yes', made: '2026-12-26' }, { link: quiet, shows_the_price: 'No', made: '2026-12-26' }]);

    const mkt = await app('mkt');
    expect((await mkt.look('get_story', { product: 'ELKE', pages: true })).pages.customers_links[0]).toMatchObject({ made_by: 'Tan' });
    const close = await mkt.propose('close_story_links', { product: 'ELKE' });
    expect(close.shown).toContain('Link with the price: Open, made by Tan, 2026-12-26 → Closed. Link without the price: Open, made by Tan, 2026-12-26 → Closed.');
    await close.yes();
    expect((await open(link)).status).toBe(404);
    expect(await mkt.refused('close_story_links', { product: 'ELKE' })).toBe('There is no open link to the story of ELKE.');
  });

  it('has no price to show for a product in no series, and no link to a draft', async () => {
    await begin({}, 0);
    expect((await (await app('sales')).propose('share_story', { product: 'ELKE', show_price: true })).shown).toContain('It shows no price');
    await begin({ draft: true });
    expect(await (await app('sales')).refused('share_story', { product: 'ELKE' })).toBe('ELKE has no story to send yet.');
    expect(await (await app('mkt')).refused('share_story', { product: 'ELKE' })).toBe('ELKE has no story to send yet. It is a draft: publish it first with publish_story.');
  });
});

describe('what a series says', () => {
  it('saves only what was changed, and not over what someone else saved meanwhile', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('edit_series', { series: 'Beyond', name: "2990's Beyond Plus", tone: 'Warm' });
    expect(p.shown).toContain("Name: 2990's Beyond → 2990's Beyond Plus. Tone: empty → Warm.");
    expect(await p.yes()).toBe("Done. Change what 2990's Beyond says.");
    const beyond = () => db.tables.product_series!.find((s) => s.series === 2)!;
    expect(beyond()).toMatchObject({ name: "2990's Beyond Plus", description: '', tone: 'Warm', features: '', updated_by_name: 'Mei' });
    const late = await mkt.propose('edit_series', { series: 'Beyond', features: 'Recliner' });
    Object.assign(beyond(), { features: 'Headrest', updated_at: '2026-12-26T09:00:00Z' });
    expect(await late.yes()).not.toMatch(/^Done/);
    expect(beyond().features).toBe('Headrest');
    expect(await mkt.refused('edit_series', { series: 'Beyond', tone: 'Warm' })).toMatch(/Nothing to change/);
  });
});

describe('the item names to choose from', () => {
  it('saves the list of one category for all its products', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('edit_story_item_names', { category: 'Bedframe', groups: [{ group: 'Design', names: ['Headboard', 'headboard', 'Colour'] }, { group: '', names: ['Size', 'Colour'] }] });
    expect(p.shown).toContain('Change the item names for bedframes.');
    expect(p.shown).toContain('Design: Headboard, Colour, Legs → Headboard, Colour.');
    expect(p.shown).toContain('Other: empty → Size.');
    await p.yes();
    expect(db.tables.product_story_lists).toMatchObject([{ category: 'Bedframe', groups: [['Design', ['Headboard', 'Colour']], ['Other', ['Size']]] }]);
    expect((await mkt.look('get_story', { product: 'NILA' })).item_names_to_choose_from).toEqual(['Design: Headboard, Colour', 'Other: Size']);
  });
});

describe('once Marketing View writes them', () => {
  const moved = async (series = 3) => {
    await begin({}, series);
    db.tables.products_from_marketing = [{ id: true, since: '2027-01-05T00:00:00Z' }];
    db.tables.product_specs = [{ model_id: 'm-elke', model_name: 'ELKE', spec: [{ name: 'Frame', text: 'Solid wood' }] }];
    db.tables.product_own_prices = [{ model_id: 'm-elke', model_name: 'ELKE', price: 5990 }];
  };
  it('reads the specifications, for sales too, and the price that stands beside the story', async () => {
    await moved();
    expect(await (await app('sales')).look('get_story', { product: 'ELKE' })).toMatchObject({ specifications: ['Frame: Solid wood'] });
    expect(await (await app('mkt')).look('get_story', { product: 'ELKE' })).toMatchObject({ specifications: ['Frame: Solid wood'], price_shown: 'RM 5,990' });
  });
  it('writes none of it, and says where it is written', async () => {
    await moved();
    const mkt = await app('mkt');
    const asked: Array<[string, object]> = [
      ['set_series', { products: ['ELKE'], series: 'Beyond' }], ['edit_series', { series: 'Beyond', tone: 'Calm' }], ['write_story', { product: 'ELKE', items: [{ item_name: 'Seat', short_text: 'Soft' }] }],
      ['arrange_story_items', { product: 'ELKE', remove: ['Warranty'] }], ['set_story_photos', { product: 'ELKE', main_photo: 'none' }], ['edit_customer_homes', { product: 'ELKE', remove: [1] }],
      ['arrange_long_page', { product: 'ELKE', order: ['Recliner'] }], ['publish_story', { product: 'ELKE', publish: false }], ['edit_story_item_names', { category: 'Sofa', groups: [{ group: 'Comfort', names: ['Seat'] }] }], ['delete_story', { product: 'ELKE' }],
    ];
    for (const [tool, args] of asked) expect([tool, await mkt.refused(tool, args)]).toEqual([tool, expect.stringContaining('Written in Marketing View now.')]);
  });
  it('sets an Atelier design\'s price here, and only then', async () => {
    await begin({}, 3);
    expect(await (await app('boss')).refused('set_story_price', { product: 'ELKE', price_rm: 7990 })).toContain('Use write_story');
    await moved();
    const boss = await app('boss');
    expect(await boss.refused('set_story_price', { product: 'ELKE', price_rm: 4000 })).toContain('RM 4,990');
    expect(await boss.refused('set_story_price', { product: 'ELKE', price_rm: 5990 })).toContain('Nothing to change');
    const p = await boss.propose('set_story_price', { product: 'ELKE', price_rm: 7990 });
    expect(p.shown).toContain('Price: RM 5,990 → RM 7,990');
    await p.yes();
    expect(db.tables.product_own_prices).toMatchObject([{ model_id: 'm-elke', price: 7990 }]);
    await (await boss.propose('set_story_price', { product: 'ELKE', price_rm: 0 })).yes();
    expect(db.tables.product_own_prices).toEqual([]);
    await moved(2);
    expect(await (await app('boss')).refused('set_story_price', { product: 'ELKE', price_rm: 7990 })).toContain('Only an Atelier design');
  });
});

describe('who may', () => {
  it('lets sales look and share, and nothing else', async () => {
    const sales = await app('sales');
    const asked: Array<[string, object]> = [
      ['write_story', { product: 'ELKE', price_rm: 0 }], ['arrange_story_items', { product: 'ELKE', remove: ['Material'] }], ['publish_story', { product: 'ELKE', publish: false }],
      ['set_story_photos', { product: 'ELKE', main_photo: 'none' }], ['edit_customer_homes', { product: 'ELKE', show_to_customers: false }], ['arrange_long_page', { product: 'ELKE', arrange_for_me: true }],
      ['close_story_links', { product: 'ELKE' }], ['delete_story', { product: 'ELKE' }], ['edit_story_item_names', { category: 'Sofa', groups: [{ group: 'x', names: ['y'] }] }],
    ];
    for (const [tool, args] of asked) expect(await sales.refused(tool, args), tool).toMatch(/^This account cannot open that part of the POS/);
    expect(saved()).toEqual(ELKE);
    expect(seen.filter((s) => s.method !== 'GET')).toEqual([]);
  });

  it('says what a tool needs when it is asked for nothing', async () => {
    const mkt = await app('mkt');
    for (const tool of ['arrange_story_items', 'set_story_photos', 'edit_customer_homes', 'arrange_long_page', 'write_story']) expect(await mkt.refused(tool, { product: 'ELKE' }), tool).toMatch(/^Say /);
  });

  it('keeps what someone else saved while the question waited', async () => {
    const mkt = await app('mkt');
    const p = await mkt.propose('set_story_photos', { product: 'ELKE', main_photo: 'none' });
    db.tables.product_stories![0] = story({ items: [item('Seat', { t: 'Deep.' })] }, { updated_at: '2026-12-26T00:00:00Z' });
    await p.yes();
    expect(saved()).toMatchObject({ hero: null, items: [{ name: 'Seat', t: 'Deep.' }] });
  });
});
