// ----------------------------------------------------------------------------
// /product-stories — the story behind a Model: what Marketing writes, what every
// sales person shows, and what a customer opens from a link (migration 0229).
//
// ── SERIES (migration 0236, owner 2026-12-25) ───────────────────────────────
// 2990's Signature, Beyond and Atelier, and Non-series. A series belongs to the
// PRODUCT, story or no story (`product_series_models`; no row = Non-series), and
// a story follows it. Marketing writes each one's name, description, tone and
// features (`product_series`). product_stories.series is filled but never read.
//
// ── WRITTEN IN MARKETING VIEW (migration 0241, owner 2026-12-27) ────────────
// Stories, specifications, series and what those say are written in Marketing View, in the
// Venture Portal, and the POS's database reads them there. Until the day it starts to
// (`products_from_marketing.since`) they are written here, as before. From then on every
// route that writes one answers 409 in the words the database itself refuses with; reading,
// links and photos go on. An Atelier design's own price stays ours: PUT /models/:id/price.
//
// ── WHO MAY DO WHAT ─────────────────────────────────────────────────────────
//   · read a story, make a link   any signed-in Houzs member (owner 2026-12-21:
//                                 every sales person may share)
//   · write, upload, remove,      the Marketing rule (`canUseMarketing`)
//     and everything on series
//   · an Atelier design's price   whoever may open Maintain
//   · /public/:token, /open/:token, GET /media/*   anyone. A token is 128 random
//                                 bits, a media key a random uuid; neither lists.
//
// ── WHAT A CUSTOMER IS SENT ─────────────────────────────────────────────────
// Only `publicStory`'s fields. It drops staff names, a home's photo that is not used,
// the whole homes part when it is switched off, which town a home is in and when it was
// delivered (`forCustomers`), and — on a link made without the price — the price itself,
// not merely its display.
//
// ── UPLOADS ─────────────────────────────────────────────────────────────────
// Photos and videos go to R2 in parts, so a video may be longer than one request
// is allowed to be. They share the SO_ITEM_PHOTOS bucket under `product-stories/`.
// ----------------------------------------------------------------------------

import { Hono, type Context } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../lib/complete-client';
import { forCustomers } from '@2990s/shared/pos/story-homes';
import { ATELIER_FROM, WRITTEN_ELSEWHERE, priceOf, visibleHomes, type Series, type SpecLine } from '@2990s/shared/pos/story-model';
import { z } from 'zod';
import { opensMaintain } from '../lib/ai/kit';
import { bearerOf, callerOf, type HouzsCaller } from '../lib/houzs-identity';
import { refreshDirectory } from '../lib/product-directory';
import { canUseMarketing } from './marketing';
import type { Env, Variables } from '../env';

export const productStories = new Hono<{ Bindings: Env; Variables: Variables }>();

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

const admin = (c: Ctx): SupabaseClient =>
  createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

type Gate = { ok: true; caller: HouzsCaller } | { ok: false; res: Response };

async function staff(c: Ctx): Promise<Gate> {
  const r = await callerOf(c);
  if (!r.ok) return { ok: false, res: c.json({ error: 'unauthenticated', reason: r.reason }, r.status) };
  return { ok: true, caller: r.caller };
}

async function editor(c: Ctx): Promise<Gate> {
  const g = await staff(c);
  if (g.ok && !canUseMarketing(g.caller)) {
    return { ok: false, res: c.json({ error: 'forbidden', reason: 'Only Marketing can change a product story.' }, 403) };
  }
  return g;
}

/** Who may still write here. */
async function writer(c: Ctx): Promise<Gate> {
  const g = await editor(c);
  if (!g.ok) return g;
  const { data } = await admin(c).from('products_from_marketing').select('since').maybeSingle();
  return data?.since ? { ok: false, res: c.json({ error: 'written_elsewhere', reason: WRITTEN_ELSEWHERE }, 409) } : g;
}

/** How many rows of a table there are, and when one of them last changed. */
interface Mark { count: number; newest: string }
const NO_MARK: Mark = { count: 0, newest: '' };
const markOf = (rows: ReadonlyArray<{ updated_at?: unknown }> | null | undefined): Mark =>
  ({ count: rows?.length ?? 0, newest: (rows ?? []).reduce((at, r) => (String(r.updated_at ?? '') > at ? String(r.updated_at) : at), '') });
/** The tables are not there until 0241 is run, and the API may be there first. */
const notThere = (error: { code: string } | null): boolean => !!error && ['42P01', 'PGRST205'].includes(error.code);

/** What Marketing View gave beside the stories. `on`: the POS reads from there. `prices`: Atelier's own, kept here. */
interface Told { on: boolean; specs: Record<string, SpecLine[]>; prices: Record<string, number>; marks: Mark[] }
const NOTHING_TOLD: Told = { on: false, specs: {}, prices: {}, marks: [NO_MARK, NO_MARK] };
const specSchema = z.array(z.object({ name: z.string(), text: z.string() }));

/** Of every product, or of one. null when it cannot be read. */
async function readTold(sb: SupabaseClient, modelId?: string): Promise<Told | null> {
  const rows = (table: string) => { const q = sb.from(table).select('*'); return modelId ? q.eq('model_id', modelId) : q; };
  const [moved, specs, prices] = await Promise.all([sb.from('products_from_marketing').select('since').maybeSingle(), rows('product_specs'), rows('product_own_prices')]);
  const error = moved.error ?? specs.error ?? prices.error;
  if (error) return notThere(error) ? NOTHING_TOLD : null;
  return {
    on: !!moved.data?.since,
    specs: Object.fromEntries((specs.data ?? []).map((r) => [String(r.model_id), specSchema.safeParse(r.spec).data ?? []])),
    prices: Object.fromEntries((prices.data ?? []).map((r) => [String(r.model_id), Number(r.price)])),
    marks: [markOf(specs.data), markOf(prices.data)],
  };
}

/* ── the story ────────────────────────────────────────────────────────────── */

const MEDIA_PREFIX = 'product-stories/';
const TYPES: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/quicktime': { ext: 'mov', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
};
const KEY_RE = /^product-stories\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|mov|webm)$/;

const file = z.object({
  key: z.string().regex(KEY_RE), kind: z.enum(['image', 'video']),
  /** A video's length in seconds, for its badge. */
  dur: z.number().min(0).max(86_400).optional(),
  /** The same photo, small. */
  small: z.string().regex(KEY_RE).optional().catch(undefined),
});
const media = file.nullable().default(null);
const id = z.string().min(1).max(64);
const line = z.string().max(200).default('');
const text = z.string().max(20_000).default('');

const item = z.object({
  id, name: line, h: line, t: text, f: text,
  two: z.boolean().default(false), b1: line, b2: line,
  /** The photo or video; with two positions, the second one's. */
  m: media,
  p1: media,
  /** This item's own photos and videos, to choose `m` and `p1` from. Marketing's only. */
  pics: z.array(file).max(200).default([]),
});
const section = z.object({
  id, own: z.enum(['text', 'pic']).optional(), h: line, t: text, m: media,
  lay: z.enum(['text', 'wide', 'left', 'right']), tint: z.boolean().default(false), hide: z.boolean().default(false),
});
/* What the portal says of a home's sofa, off the customer's order (HomeFacts). Any of it may be missing. One
   that does not read is left out by itself: read strictly, it would take the whole story with it. */
const fact = (max: number) => z.string().trim().min(1).max(max).optional().catch(undefined);
const facts = z.object({
  parts: z.array(z.string().trim().min(1).max(40)).min(1).max(40).optional().catch(undefined),
  layout: fact(200), shape: fact(40), seatSize: fact(40), fabricCode: fact(60), colour: fact(200), leg: fact(60),
  homeType: fact(60), town: fact(200), deliveredMonth: fact(7),
}).optional().catch(undefined);
const home = z.object({
  id, no: z.number().int().min(1), photo: media, area: line, lay: line, say: z.string().max(1000).default(''),
  ok: z.boolean().default(false),
  okBy: z.string().max(200).nullable().default(null),
  okAt: z.string().max(40).nullable().default(null),
  facts,
});
export const contentSchema = z.object({
  /** Still being written: sales are not shown it, and its links do not open. */
  draft: z.boolean().default(false),
  /** An Atelier design's own price, in whole RM; null until it has one. The floor
   *  is checked when it is saved, not here: a story must always read back. */
  price: z.number().int().min(1).max(9_999_999).nullable().default(null),
  /** Everything uploaded for this product, to choose from. */
  photos: z.array(file).max(500).default([]),
  /** The main photo: what shows where an item has none of its own. */
  hero: media,
  items: z.array(item).max(100).default([]),
  sections: z.array(section).max(200).nullable().default(null),
  homesOn: z.boolean().default(true),
  homes: z.array(home).max(500).default([]),
});
export type StoryContent = z.infer<typeof contentSchema>;

/** 0 is Non-series. */
const seriesNo = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const modelName = z.string().trim().min(1).max(200);

const saveSchema = z.object({
  modelId: z.string().trim().min(1).max(64),
  modelName,
  category: z.string().trim().min(1).max(60),
  /** Sent only when this writer changed it: someone else may have set the
   *  product's series while the story was open. Absent leaves it as it is. */
  series: seriesNo.optional(),
  content: contentSchema,
  /** The version being replaced; absent on a first save. */
  baseUpdatedAt: z.string().nullable().optional(),
});

/** The item names suggested for a category, shared by every product in it. */
const listSchema = z.object({
  category: z.string().trim().min(1).max(60),
  groups: z.array(z.tuple([z.string().max(100), z.array(z.string().max(100)).max(100)])).max(6),
});

/** What Marketing writes about a series itself. */
const seriesInfoSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(5000).default(''),
  tone: z.string().max(2000).default(''),
  features: z.string().max(2000).default(''),
  /** The version being replaced. */
  baseUpdatedAt: z.string().min(1),
});

const SELECT = 'id, model_id, model_name, category, content, created_at, updated_at, updated_by_name';
const SERIES_SELECT = 'series, name, description, tone, features, updated_at, updated_by_name';
/** The one series whose designs have prices of their own. */
const ATELIER = 3;

/** Read stored content back; anything malformed reads as empty, never as a crash. */
const contentOf = (raw: unknown): StoryContent => {
  const p = contentSchema.safeParse(raw ?? {});
  return p.success ? p.data : contentSchema.parse({});
};

const toWire = (r: Record<string, unknown>, series: number, told: Told = NOTHING_TOLD) => {
  const content = contentOf(r.content);
  return {
    id: String(r.id),
    modelId: String(r.model_id),
    modelName: String(r.model_name),
    category: String(r.category),
    series,
    // A story out of Marketing View carries no price: an Atelier design's stands apart from it.
    content: told.on ? { ...content, price: told.prices[String(r.model_id)] ?? null } : content,
    updatedAt: String(r.updated_at),
    updatedByName: r.updated_by_name == null ? null : String(r.updated_by_name),
  };
};

const seriesToWire = (r: Record<string, unknown>) => ({
  series: Number(r.series),
  name: String(r.name),
  description: String(r.description ?? ''),
  tone: String(r.tone ?? ''),
  features: String(r.features ?? ''),
  updatedAt: String(r.updated_at),
  updatedByName: r.updated_by_name == null ? null : String(r.updated_by_name),
});

/** The series a product is in, and what it is called. */
interface ProductSeries { series: number; name: string }

/** What a customer may see. See the header. */
export const publicStory = (r: Record<string, unknown>, of: ProductSeries, showPrice: boolean, told: Told = NOTHING_TOLD) => {
  const s = toWire(r, of.series, told);
  const c = s.content;
  const filled = c.items.filter((x) => x.name.trim() && x.t.trim());
  const ids = new Set(filled.map((x) => x.id));
  return {
    modelName: s.modelName,
    category: s.category,
    series: s.series,
    // "Non-series" is a word for staff.
    seriesName: of.series ? of.name : '',
    ...(showPrice ? priceOf(s.series as Series, c) : { price: null, priceFrom: false }),
    spec: told.specs[s.modelId] ?? [],
    content: {
      hero: c.hero,
      items: filled.map(({ pics: _, ...x }) => x),
      // An item that is hidden has to say so: the page puts in every item its arrangement does not name.
      sections: c.sections?.filter((x) => (x.own ? !x.hide : ids.has(x.id))) ?? null,
      homesOn: c.homesOn,
      homes: visibleHomes(c).map(forCustomers),
    },
  };
};

/** Who chose to use a home's photo, and when, is the server's to say: stamped when
 *  the tick goes on, kept while it stays, cleared when it comes off. */
export const stampUse = (next: StoryContent, prev: StoryContent | null, by: string, at: string): StoryContent => ({
  ...next,
  homes: next.homes.map((h) => {
    if (!h.ok) return { ...h, okBy: null, okAt: null };
    const was = prev?.homes.find((x) => x.id === h.id && x.ok && x.photo?.key === h.photo?.key);
    return { ...h, okBy: was?.okBy ?? by, okAt: was?.okAt ?? at };
  }),
});

/** What there is, and as of when: the stories, the series and which products are in them, the specifications and
 *  Atelier's own prices. An open screen asks for it three times a minute, and reads all of it again when it is
 *  another one: a photo that is taken down has to leave it. */
const stampOf = (marks: Mark[]): string => marks.map((m) => `${m.count} ${m.newest}`).join(' | ');

const json = async (c: Ctx): Promise<unknown> => c.req.json().catch(() => undefined);
const issues = (e: z.ZodError) => e.issues.map((i) => ({ path: i.path, message: i.message }));

productStories.get('/', async (c) => {
  const g = await staff(c);
  if (!g.ok) return g.res;
  const sb = admin(c);
  // Every sales screen asks this, so it is what keeps the AI Connector's product list fresh.
  refreshDirectory(c, sb, bearerOf(c.req));
  const [stories, lists, series, members, told] = await Promise.all([
    sb.from('product_stories').select(SELECT).is('archived_at', null).order('updated_at', { ascending: false }),
    sb.from('product_story_lists').select('category, groups'),
    sb.from('product_series').select(SERIES_SELECT).order('series'),
    sb.from('product_series_models').select('model_id, series, updated_at'),
    readTold(sb),
  ]);
  const error = stories.error ?? lists.error ?? series.error ?? members.error;
  if (error || !told) return c.json({ error: 'fetch_failed', reason: error?.message ?? 'The stories could not be read. Please try again.' }, 500);
  const seriesOf: Record<string, number> = Object.fromEntries((members.data ?? []).map((r) => [String(r.model_id), Number(r.series)]));
  return c.json({
    stamp: stampOf([markOf(stories.data), markOf(series.data), markOf(members.data), ...told.marks]),
    stories: (stories.data ?? []).map((r) => toWire(r as Record<string, unknown>, seriesOf[String(r.model_id)] ?? 0, told)),
    lists: Object.fromEntries((lists.data ?? []).flatMap((r) => {
      const l = listSchema.safeParse(r);
      return l.success ? [[l.data.category, l.data.groups]] : [];
    })),
    series: (series.data ?? []).map((r) => seriesToWire(r as Record<string, unknown>)),
    seriesOf,
    specs: told.specs,
    prices: told.prices,
    fromMarketing: told.on,
  });
});

productStories.get('/stamp', async (c) => {
  const g = await staff(c);
  if (!g.ok) return g.res;
  const sb = admin(c);
  const newest = (table: string) => sb.from(table).select('updated_at', { count: 'exact' }).order('updated_at', { ascending: false }).limit(1);
  const got = await Promise.all([newest('product_stories').is('archived_at', null), ...['product_series', 'product_series_models', 'product_specs', 'product_own_prices'].map(newest)]);
  const error = got.map((r) => r.error).find((e) => e && !notThere(e));
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ stamp: stampOf(got.map((r) => (r.error ? NO_MARK : { count: r.count ?? 0, newest: String(r.data?.[0]?.updated_at ?? '') }))) });
});

productStories.put('/lists', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const body = listSchema.safeParse(await json(c));
  if (!body.success) return c.json({ error: 'validation_failed', reason: 'This list could not be read.' }, 400);
  const { error } = await admin(c).from('product_story_lists').upsert({
    ...body.data, updated_by: String(g.caller.userId), updated_by_name: g.caller.name || 'Staff', updated_at: new Date().toISOString(),
  }, { onConflict: 'category' });
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── series ───────────────────────────────────────────────────────────────── */

interface By { id: string; name: string }
const byOf = (caller: HouzsCaller): By => ({ id: String(caller.userId), name: caller.name || 'Staff' });

/** null when it cannot be read. A product with no row is in Non-series. */
async function readSeries(sb: SupabaseClient, modelId: string): Promise<ProductSeries | null> {
  const { data, error } = await sb.from('product_series_models')
    .select('series, product_series(name)').eq('model_id', modelId).maybeSingle();
  if (error) return null;
  const r = data as unknown as { series: number; product_series: { name: string } | null } | null;
  return { series: Number(r?.series ?? 0), name: r?.product_series?.name ?? '' };
}

/** Put a product in a series: null when done, else why not. */
async function setSeries(sb: SupabaseClient, modelId: string, name: string, series: number, by: By): Promise<string | null> {
  const { error } = await sb.from('product_series_models').upsert({
    model_id: modelId, model_name: name, series, updated_by: by.id, updated_by_name: by.name, updated_at: new Date().toISOString(),
  }, { onConflict: 'model_id' });
  return error?.message ?? null;
}

productStories.put('/models/:modelId{[A-Za-z0-9_-]{1,64}}/series', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const body = z.object({ modelName, series: seriesNo }).safeParse(await json(c));
  if (!body.success) return c.json({ error: 'validation_failed', reason: 'Choose one of the four series.', issues: issues(body.error) }, 400);
  const refused = await setSeries(admin(c), c.req.param('modelId'), body.data.modelName, body.data.series, byOf(g.caller));
  if (refused) return c.json({ error: 'save_failed', reason: refused }, 500);
  return c.json({ ok: true });
});

/** What an Atelier design is shown at, once its story is written in Marketing View: until then it is typed in the story. */
productStories.put('/models/:modelId{[A-Za-z0-9_-]{1,64}}/price', async (c) => {
  const g = await staff(c);
  if (!g.ok) return g.res;
  if (!opensMaintain(g.caller)) return c.json({ error: 'forbidden', reason: 'Only those who can open Maintain can set this price.' }, 403);
  const body = z.object({ modelName, price: z.number().int().min(ATELIER_FROM).max(9_999_999).nullable() }).safeParse(await json(c));
  if (!body.success) return c.json({ error: 'price_too_low', reason: 'The price starts from RM 4,990.', issues: issues(body.error) }, 400);
  const sb = admin(c);
  const modelId = c.req.param('modelId');
  const [of, told] = await Promise.all([readSeries(sb, modelId), readTold(sb, modelId)]);
  if (!of || !told) return c.json({ error: 'fetch_failed', reason: 'Not saved. Please try again.' }, 500);
  if (!told.on) return c.json({ error: 'in_the_story', reason: 'This price is written in its story, in Marketing.' }, 409);
  if (of.series !== ATELIER) return c.json({ error: 'not_atelier', reason: 'Only an Atelier design has a price of its own.' }, 409);
  const by = byOf(g.caller);
  const { error } = body.data.price === null
    ? await sb.from('product_own_prices').delete().eq('model_id', modelId)
    : await sb.from('product_own_prices').upsert({
      model_id: modelId, model_name: body.data.modelName, price: body.data.price, updated_by: by.id, updated_by_name: by.name, updated_at: new Date().toISOString(),
    }, { onConflict: 'model_id' });
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

productStories.put('/series/:series{[0-3]}', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const parsed = seriesInfoSchema.safeParse(await json(c));
  if (!parsed.success) return c.json({ error: 'validation_failed', reason: 'This series could not be read. It needs a name.', issues: issues(parsed.error) }, 400);
  const { baseUpdatedAt, ...v } = parsed.data;
  const by = byOf(g.caller);
  const { data, error } = await admin(c).from('product_series')
    .update({ ...v, updated_by: by.id, updated_by_name: by.name, updated_at: new Date().toISOString() })
    .eq('series', Number(c.req.param('series'))).eq('updated_at', baseUpdatedAt).select(SERIES_SELECT).maybeSingle();
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'changed', reason: 'Someone else saved this series after you opened it. Reopen it to see their changes.' }, 409);
  return c.json({ series: seriesToWire(data as Record<string, unknown>) });
});

/* ── saving a story ───────────────────────────────────────────────────────── */

async function save(c: Ctx, storyId: string | null): Promise<Response> {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const parsed = saveSchema.safeParse(await json(c));
  if (!parsed.success) return c.json({ error: 'validation_failed', reason: 'This story could not be read.', issues: issues(parsed.error) }, 400);
  const v = parsed.data;
  if (v.content.price != null && v.content.price < ATELIER_FROM) return c.json({ error: 'price_too_low', reason: 'The price starts from RM 4,990.' }, 400);
  const sb = admin(c);
  const by = byOf(g.caller);
  const at = new Date().toISOString();

  let prev: StoryContent | null = null;
  if (storyId) {
    const { data, error } = await sb.from('product_stories').select(SELECT).eq('id', storyId).is('archived_at', null).maybeSingle();
    if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
    if (!data) return c.json({ error: 'not_found', reason: 'This story is no longer there.' }, 404);
    prev = contentOf((data as Record<string, unknown>).content);
  }
  const refused = v.series === undefined ? null : await setSeries(sb, v.modelId, v.modelName, v.series, by);
  if (refused) return c.json({ error: 'save_failed', reason: refused }, 500);
  const series = v.series ?? (await readSeries(sb, v.modelId))?.series;
  if (series === undefined) return c.json({ error: 'fetch_failed', reason: 'Not saved. Please try again.' }, 500);
  const row = {
    // `series` here is the old column: it takes 1 to 3, and nothing reads it (0236).
    model_id: v.modelId, model_name: v.modelName, category: v.category, series: series || 1,
    content: stampUse(v.content, prev, by.name, at),
    updated_by: by.id, updated_by_name: by.name, updated_at: at,
  };
  const q = storyId
    // The version check is in the write itself, so two saves at once cannot both win.
    ? sb.from('product_stories').update(row).eq('id', storyId).eq('updated_at', v.baseUpdatedAt ?? '').is('archived_at', null).select(SELECT).maybeSingle()
    : sb.from('product_stories').insert({ ...row, created_by: by.id, created_by_name: by.name }).select(SELECT).maybeSingle();
  const { data, error } = await q;
  if (error?.code === '23505') return c.json({ error: 'exists', reason: 'This product already has a story. Open it from the list.' }, 409);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'changed', reason: 'Someone else saved this story after you opened it. Reopen it to see their changes.' }, 409);
  return c.json({ story: toWire(data as Record<string, unknown>, series) });
}

productStories.post('/', (c) => save(c, null));
productStories.put('/:id{[0-9a-f-]{36}}', (c) => save(c, c.req.param('id')));

productStories.delete('/:id{[0-9a-f-]{36}}', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const sb = admin(c);
  const at = new Date().toISOString();
  const { error } = await sb.from('product_stories')
    .update({ archived_at: at, archived_by: String(g.caller.userId), archived_by_name: g.caller.name || 'Staff' })
    .eq('id', c.req.param('id'));
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── links ────────────────────────────────────────────────────────────────── */

const newToken = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The story's live link with, or without, the price: the one there is, else a new one. */
productStories.post('/:id{[0-9a-f-]{36}}/shares', async (c) => {
  const g = await staff(c);
  if (!g.ok) return g.res;
  const body = z.object({ showPrice: z.boolean() }).safeParse(await json(c));
  if (!body.success) return c.json({ error: 'validation_failed', reason: 'Choose whether to show the price.' }, 400);
  const sb = admin(c);
  const storyId = c.req.param('id');
  const story = await sb.from('product_stories').select('id').eq('id', storyId).is('archived_at', null).maybeSingle();
  if (story.error) return c.json({ error: 'fetch_failed', reason: story.error.message }, 500);
  if (!story.data) return c.json({ error: 'not_found', reason: 'This story is no longer there.' }, 404);
  const live = () => sb.from('product_story_shares').select('token')
    .eq('story_id', storyId).eq('show_price', body.data.showPrice).is('revoked_at', null).maybeSingle();
  const had = await live();
  if (had.error) return c.json({ error: 'fetch_failed', reason: had.error.message }, 500);
  let token = (had.data as { token: string } | null)?.token;
  if (!token) {
    token = newToken();
    const { error } = await sb.from('product_story_shares').insert({
      token, story_id: storyId, show_price: body.data.showPrice,
      created_by: String(g.caller.userId), created_by_name: g.caller.name || 'Staff',
    });
    // Two people sharing at the same moment: use the link that landed first.
    if (error?.code === '23505') token = ((await live()).data as { token: string } | null)?.token ?? token;
    else if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  }
  return c.json({ token, url: `${new URL(c.req.url).origin}/product-stories/open/${token}` });
});

/** Close every link of a story. */
productStories.delete('/:id{[0-9a-f-]{36}}/shares', async (c) => {
  const g = await editor(c);
  if (!g.ok) return g.res;
  const { error } = await admin(c).from('product_story_shares')
    .update({ revoked_at: new Date().toISOString(), revoked_by: String(g.caller.userId) })
    .eq('story_id', c.req.param('id')).is('revoked_at', null);
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

const TOKEN_RE = /^[0-9a-f]{32}$/;

async function shared(c: Ctx, token: string): Promise<ReturnType<typeof publicStory> | null> {
  if (!TOKEN_RE.test(token)) return null;
  const sb = admin(c);
  const share = await sb.from('product_story_shares').select('story_id, show_price').eq('token', token).is('revoked_at', null).maybeSingle();
  if (share.error || !share.data) return null;
  const s = share.data as { story_id: string; show_price: boolean };
  const story = await sb.from('product_stories').select(SELECT).eq('id', s.story_id).is('archived_at', null).maybeSingle();
  if (story.error || !story.data || contentOf((story.data as Record<string, unknown>).content).draft) return null;
  const modelId = String(story.data.model_id);
  const [of, told] = await Promise.all([readSeries(sb, modelId), readTold(sb, modelId)]);
  return of && told && publicStory(story.data as Record<string, unknown>, of, s.show_price === true, told);
}

productStories.get('/public/:token', async (c) => {
  const story = await shared(c, c.req.param('token'));
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  if (!story) return c.json({ error: 'not_found', reason: 'This link is no longer open.' }, 404);
  return c.json({ story });
});

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);

/** The address that is sent. WhatsApp and Facebook read the title and photo
 *  here (they run no script), and a person goes straight on to the page. */
productStories.get('/open/:token', async (c) => {
  const token = c.req.param('token');
  const story = await shared(c, token);
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  if (!story) return c.html('<!doctype html><meta name="viewport" content="width=device-width"><title>2990’s</title><p style="font:16px sans-serif;padding:32px">This link is no longer open. Please ask your 2990’s sales person for a new one.</p>', 404);
  const origin = new URL(c.req.url).origin;
  const { content } = story;
  // A product told by its customers' homes alone is known by the first of them, in the size a message shows.
  const own = [content.hero, ...content.items.flatMap((x) => [x.m, x.p1])].find((m) => m?.kind === 'image');
  const pic = own?.key ?? content.homes[0]?.photo?.small ?? content.homes[0]?.photo?.key;
  const title = `${story.modelName} | 2990’s`;
  const about = content.items[0]?.h || content.items[0]?.t.slice(0, 160) || (content.homes.length ? 'In real homes' : 'The story behind the product');
  const to = `${(c.env.POS_PORTAL_URL || 'https://pos.2990shome.com').replace(/\/+$/, '')}/story/${token}`;
  return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">
${pic ? `<meta property="og:image" content="${esc(`${origin}/product-stories/media/${pic.slice(MEDIA_PREFIX.length)}`)}"><meta name="twitter:card" content="summary_large_image">` : ''}
<meta http-equiv="refresh" content="0;url=${esc(to)}"></head><body><a href="${esc(to)}">Open the story</a></body></html>`);
});

/* ── photos and videos ────────────────────────────────────────────────────── */

const partQuery = z.object({ key: z.string().regex(KEY_RE), uploadId: z.string().min(1).max(2000) });

productStories.post('/media', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const body = z.object({ contentType: z.string() }).safeParse(await json(c));
  const type = body.success ? TYPES[body.data.contentType] : undefined;
  if (!body.success || !type) return c.json({ error: 'bad_type', reason: 'Use a JPG, PNG or WebP photo, or an MP4, MOV or WebM video.' }, 400);
  const key = `${MEDIA_PREFIX}${crypto.randomUUID()}.${type.ext}`;
  const up = await c.env.SO_ITEM_PHOTOS.createMultipartUpload(key, { httpMetadata: { contentType: body.data.contentType } });
  return c.json({ key, kind: type.kind, uploadId: up.uploadId });
});

/** The photo the Model already has in Houzs, as a story photo: a copy, so a link
 *  or PDF keeps its picture whatever later happens to the Model's. The key comes
 *  from the photo's address, so asking again finds the copy already made. */
const MODEL_PHOTO_RE = /^\/product-models\/[\w-]{1,64}\/photo\/[\w%.-]{1,400}$/;
const MODEL_PHOTO_MAX = 10 * 1024 * 1024;

productStories.post('/media/model', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const none = (status: 400 | 404) => c.json({ error: 'no_photo', reason: 'This product photo could not be used.' }, status);
  const body = z.object({ photo: z.string().max(1000) }).safeParse(await json(c));
  if (!body.success) return none(400);
  const root = `${c.env.HOUZS_API_ROOT.replace(/\/+$/, '')}/scm`;
  const raw = body.data.photo.startsWith(`${root}/`) ? body.data.photo.slice(root.length) : body.data.photo;
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  // Only a Model photo on Houzs itself: this must not fetch any address it is handed.
  if (!MODEL_PHOTO_RE.test(path) || path.includes('..')) return none(400);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path)))]
    .slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  const name = hash.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const keys = ['jpg', 'png', 'webp'].map((ext) => `${MEDIA_PREFIX}${name}.${ext}`);
  const had = (await Promise.all(keys.map((k) => c.env.SO_ITEM_PHOTOS.head(k)))).find(Boolean);
  if (had) return c.json({ key: had.key, kind: 'image' });
  const res = await fetch(`${root}${path}`, { redirect: 'manual' }).catch(() => null);
  const contentType = res?.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  const type = TYPES[contentType];
  if (!res || res.status !== 200 || type?.kind !== 'image') return none(404);
  const bytes = await res.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MODEL_PHOTO_MAX) return none(404);
  const key = `${MEDIA_PREFIX}${name}.${type.ext}`;
  await c.env.SO_ITEM_PHOTOS.put(key, bytes, { httpMetadata: { contentType } });
  return c.json({ key, kind: 'image' });
});

productStories.put('/media/part', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const q = partQuery.extend({ part: z.coerce.number().int().min(1).max(10_000) }).safeParse(c.req.query());
  if (!q.success) return c.json({ error: 'validation_failed', reason: 'This upload could not be read.' }, 400);
  const bytes = await c.req.arrayBuffer();
  if (!bytes.byteLength) return c.json({ error: 'empty', reason: 'This file is empty.' }, 400);
  const part = await c.env.SO_ITEM_PHOTOS.resumeMultipartUpload(q.data.key, q.data.uploadId).uploadPart(q.data.part, bytes);
  return c.json({ partNumber: part.partNumber, etag: part.etag });
});

productStories.post('/media/done', async (c) => {
  const g = await writer(c);
  if (!g.ok) return g.res;
  const body = partQuery.extend({
    parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().min(1).max(200) })).min(1).max(10_000),
  }).safeParse(await json(c));
  if (!body.success) return c.json({ error: 'validation_failed', reason: 'This upload could not be read.' }, 400);
  await c.env.SO_ITEM_PHOTOS.resumeMultipartUpload(body.data.key, body.data.uploadId).complete(body.data.parts);
  return c.json({ ok: true });
});

const mediaHeaders = (type: string, keep: string): Headers => new Headers({
  'Content-Type': type,
  'Cache-Control': keep,
  'Accept-Ranges': 'bytes',
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
});

/** Marketing View's public copies. One it takes back is gone from there at once, so nobody keeps it for longer than a minute. */
const PORTAL_MEDIA = 'https://cdn.houzsventure.com/product-stories/';
async function fromPortal(c: Ctx, file: string, asked: string | undefined): Promise<Response> {
  const res = await fetch(PORTAL_MEDIA + file, { redirect: 'manual', headers: asked ? { range: asked } : {} }).catch(() => null);
  const type = Object.entries(TYPES).find(([, t]) => file.endsWith(`.${t.ext}`))?.[0];
  if (!res || !type || (res.status !== 200 && res.status !== 206)) {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'not_found' }, 404);
  }
  const headers = mediaHeaders(type, 'public, max-age=60');
  for (const h of ['content-length', 'content-range']) { const v = res.headers.get(h); if (v) headers.set(h, v); }
  return new Response(res.body, { status: res.status, headers });
}

/** Public, and in ranges: a long video plays while it loads. */
productStories.get('/media/:file', async (c) => {
  const file = c.req.param('file');
  const key = MEDIA_PREFIX + file;
  if (!KEY_RE.test(key)) return c.json({ error: 'not_found' }, 404);
  const asked = c.req.header('range');
  const obj = await c.env.SO_ITEM_PHOTOS.get(key, asked ? { range: c.req.raw.headers } : undefined);
  if (!obj) return fromPortal(c, file, asked);
  const headers = mediaHeaders(obj.httpMetadata?.contentType ?? 'application/octet-stream', 'public, max-age=31536000, immutable');
  const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (asked && r) {
    const start = r.suffix != null ? Math.max(0, obj.size - r.suffix) : r.offset ?? 0;
    const length = r.suffix != null ? obj.size - start : r.length ?? obj.size - start;
    headers.set('Content-Range', `bytes ${start}-${start + length - 1}/${obj.size}`);
    headers.set('Content-Length', String(length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers });
});
