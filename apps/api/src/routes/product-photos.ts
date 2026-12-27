// A product's photo, no larger than the POS draws it (owner 2026-12-27: the Catalog is slow).
//
//   GET /product-photos/:card/:model/:file   for a card 640 or 1080 pixels wide
//
// Houzs keeps a photo as it was uploaded: 1,254 to 1,600 pixels wide, some 230 KB, for a card that is
// 540 on an iPad. The 56 of them are 10 MB, and one takes 6 to 10 MB of the tablet's memory once it is
// drawn. These are 30 KB each.
//
//  · Made once by Cloudflare Images (the IMAGES binding: 5,000 new ones a month are free, and we make
//    two of a photo, once) and kept in R2. A new photo has a new name, so one is never out of date.
//  · Given from Cloudflare's cache in the city the request comes in to: R2 is 0.2 s further, and the
//    nine photos in sight took twice as long as the originals, which are cached there too.
//  · Public, as the original is, and only for a Model's photo on Houzs: no other address can be asked for.
//  · Whatever goes wrong, they are sent to the original: no photo goes missing because of this.

import { Hono } from 'hono';
import type { Env } from '../env';

export const productPhotos = new Hono<{ Bindings: Env }>();

const CARDS = [640, 1080];
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const MODEL_RE = new RegExp(`^${UUID}$`);
const FILE_RE = new RegExp(`^${UUID}\\.(?:jpe?g|png|webp)$`);
/** What Cloudflare Images takes. */
const MAX_BYTES = 20 * 1024 * 1024;

/** Not there in a test, nor on workers.dev. */
const cacheHere = () => (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;

const photo = (body: ReadableStream | ArrayBuffer) => new Response(body as BodyInit, {
  headers: {
    'Content-Type': 'image/webp',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  },
});

/** Wide enough to fill a 4:3 card of this many pixels: a long, low photo is as high as the card, and wider. */
export const widthFor = (card: number, { width, height }: { width: number; height: number }): number =>
  Math.min(width, Math.ceil(Math.max(card, (card * 0.75 * width) / height)));

productPhotos.get('/:card/:model/:file', async (c) => {
  const { model, file } = c.req.param();
  const card = Number(c.req.param('card'));
  if (!CARDS.includes(card) || !MODEL_RE.test(model) || !FILE_RE.test(file)) return c.json({ error: 'not_found' }, 404);
  const original = `${c.env.HOUZS_API_ROOT.replace(/\/+$/, '')}/scm/product-models/${model}/photo/${encodeURIComponent(`product-models/${model}/${file}`)}`;
  try {
    const here = cacheHere();
    const address = c.req.url.split('?')[0]!;
    const near = await here?.match(address);
    if (near) return near;
    const give = (body: ReadableStream | ArrayBuffer) => {
      const res = photo(body);
      if (here) c.executionCtx.waitUntil(here.put(address, res.clone()));
      return res;
    };

    const key = `product-photos/${card}/${file}.webp`;
    const kept = await c.env.SO_ITEM_PHOTOS.get(key);
    if (kept) return give(kept.body as unknown as ReadableStream);

    const { IMAGES } = c.env;
    if (!IMAGES) throw new Error('no IMAGES binding');
    const res = await fetch(original, { redirect: 'manual' });
    if (res.status === 404) return c.json({ error: 'not_found' }, 404);
    if (res.status !== 200) throw new Error(`Houzs answered ${res.status}`);
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error(`${bytes.byteLength} bytes`);
    const stream = () => new Blob([bytes]).stream() as unknown as Parameters<typeof IMAGES.input>[0];
    const size = await IMAGES.info(stream());
    if (!('width' in size)) throw new Error(`a ${size.format}`);
    const made = await IMAGES.input(stream()).transform({ width: widthFor(card, size), fit: 'scale-down' }).output({ format: 'image/webp', quality: 82 });
    const small = await made.response().arrayBuffer();
    c.executionCtx.waitUntil(c.env.SO_ITEM_PHOTOS.put(key, small, { httpMetadata: { contentType: 'image/webp' } }));
    return give(small);
  } catch (e) {
    console.error('[product-photos]', card, file, e);
    // Asked for again the next time: it may only have been a moment.
    c.header('Cache-Control', 'no-store');
    return c.redirect(original, 302);
  }
});
