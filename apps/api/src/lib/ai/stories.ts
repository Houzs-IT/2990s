// ----------------------------------------------------------------------------
// Products, their series and their stories: Marketing › Product story, for the AI Connector.
// The rules are the story screens' own (packages/shared/src/pos/story-model.ts), and a save
// is the one their editor makes. A photo or a video the person sent stands in the story under
// a name of its own until they have said yes; only then is it sent (`settled`).
// ----------------------------------------------------------------------------

import { homeCaption, homeRows } from '@2990s/shared/pos/story-homes';
import {
  ATELIER_FROM, STARTING_LISTS, WRITTEN_ELSEWHERE, arrange, canOpen, categoryPlural, coverOf, emptyContent, isFilled, isPhotosOnly, isReady, pageSections, picsOf, positionNames, priceOf, videoLength, visibleHomes,
  type SectionLayout, type Series, type StoryContent, type StoryHome, type StoryItem, type SpecLine, type StoryMedia, type StorySection, type SuggestionGroup,
} from '@2990s/shared/pos/story-model';
import { z } from 'zod';
import { contentSchema } from '../../routes/product-stories';
import {
  EVERYONE, MAINTAIN, MARKETING, Refusal, WithPictures, anyone, but, change, changed, dayOf, filled, mustChange, myr, name, onOff, opensMaintain, opensMarketing, pick, read, same, words,
  type Call, type Doing, type Kit, type Line, type SentFile, type Tool,
} from './kit';

/** The categories a story and a series are for, as the Product story screen has them. */
const CATEGORY: Record<string, string> = { SOFA: 'Sofa', MATTRESS: 'Mattress', BEDFRAME: 'Bedframe', DINING: 'Dining' };
interface Story { id: string; modelId: string; modelName: string; category: string; content: StoryContent; updatedAt: string; updatedByName: string | null }
interface SeriesInfo { series: number; name: string; description: string; tone: string; features: string; updatedAt: string; updatedByName: string | null }
interface Product { id: string; code: string; name: string; category: string; onPos: boolean; series: Series; spec: SpecLine[]; story: Story | null }
interface State {
  stories: Story[]; series: SeriesInfo[]; seriesOf: Record<string, number>; lists: Record<string, SuggestionGroup[]>;
  /** Out of Marketing View. `prices`: Atelier's own, which stay the POS's. */
  specs: Record<string, SpecLine[]>; prices: Record<string, number>; fromMarketing: boolean;
}
const stateOf = (k: Kit): Promise<State> => k.get<State>('/product-stories');

/** A change to what is written of the products. Once Marketing View writes that, no tool does. */
const writes: typeof change = (t) => change({
  ...t,
  plan: async (k, a) => {
    if ((await stateOf(k)).fromMarketing) throw new Refusal(`${WRITTEN_ELSEWHERE} It reaches the POS within two minutes of being published there.`);
    return t.plan(k, a);
  },
});

/** The products, the series and the stories, as far as the POS shows them to this person.
 *  What is not finished is Marketing's alone: a product not switched on in the POS, a draft,
 *  an item without its text, and what is written about a series. */
async function catalogue(k: Kit): Promise<{ products: Product[]; series: SeriesInfo[]; prices: Record<string, number>; fromMarketing: boolean }> {
  const [dir, s] = await Promise.all([k.sb.from('product_directory').select('model_id, code, name, category, active, on_pos, read_at'), stateOf(k)]);
  if (dir.error) throw new Refusal('The product list could not be read. Please try again.');
  if (!dir.data?.length) throw new Refusal('The product list has not been read from Houzs yet. Open the Catalog in the POS once, then ask again.');
  const rows = dir.data as Array<{ model_id: string; code: string; name: string; category: string; active: boolean; on_pos: boolean; read_at: string }>;
  const newest = rows.reduce((m, r) => (r.read_at > m ? r.read_at : m), '');
  const all = opensMarketing(k.caller);
  const unsigned = { updatedAt: '', updatedByName: null };
  const readable = all ? s.stories : s.stories.filter((x) => canOpen(x.content))
    .map((x) => ({ ...x, ...unsigned, content: { ...x.content, items: x.content.items.filter(isFilled) } }));
  const stories = new Map(readable.map((x) => [x.modelId, x]));
  const product = (id: string, code: string, called: string, category: string, onPos: boolean): Product =>
    ({ id, code, name: called, category, onPos, series: (s.seriesOf[id] ?? 0) as Series, spec: s.specs[id] ?? [], story: stories.get(id) ?? null });
  const live = rows.filter((r) => r.read_at === newest && r.active && (all || r.on_pos) && CATEGORY[r.category])
    .map((r) => product(r.model_id, r.code, r.name, CATEGORY[r.category]!, r.on_pos));
  const ids = new Set(live.map((p) => p.id));
  // A story outlives its product's place on the list: Marketing can still reach its words.
  const kept = all ? readable.filter((x) => !ids.has(x.modelId)).map((x) => product(x.modelId, '', x.modelName, x.category, false)) : [];
  return {
    products: [...live, ...kept].sort((a, b) => a.name.localeCompare(b.name)),
    series: all ? s.series : s.series.map((x) => ({ ...x, ...unsigned, description: '', tone: '', features: '' })),
    prices: s.prices, fromMarketing: s.fromMarketing,
  };
}
const pickProduct = (list: Product[], asked: string): Product => pick(list, asked, (p) => [p.name, p.code, p.id], 'product');
const pickSeries = (list: SeriesInfo[], asked: string): SeriesInfo =>
  pick(list, asked, (s) => [s.name, s.name.replace(/^2990.?s\s+/i, ''), String(s.series)], 'series');
const nameOf = (list: SeriesInfo[], n: number): string => list.find((s) => s.series === n)?.name ?? 'Non-series';
const STATES = ['No info yet', 'Draft', 'Ready for sales', 'Photos only'] as const;
/** 'Photos only': nothing is written yet, and there are customers' homes to look at. */
const storyState = ({ story }: Product): (typeof STATES)[number] =>
  (!story ? 'No info yet' : story.content.draft ? 'Draft' : isReady(story.content) ? 'Ready for sales' : isPhotosOnly(story.content) ? 'Photos only' : 'No info yet');
/** What a story shows as its price: '' for a product in no series. */
const sayPrice = (p: Product, c: StoryContent): string => { const { price, priceFrom } = priceOf(p.series, c); return price == null ? '' : `${priceFrom ? 'From ' : ''}${myr(price)}`; };

const AREA = 'Products and stories';
const productArg = z.string().trim().min(1).max(200).describe('The product: its name, code or id');
const seriesArg = z.string().trim().min(1).max(80).describe('The series, as get_series names it, e.g. Signature');
const VOICE = 'Customers read it, so write as 2990\'s does: warm, sincere and calm, in sentence case. No hype, no urgency, no emoji.';

/* ── one story ────────────────────────────────────────────────────────────── */

const ATELIER = 3;
/** The story of a product, as it is saved now, to change it. */
async function storyOf(k: Kit, asked: string): Promise<{ p: Product; c: StoryContent; story: Story }> {
  const p = pickProduct((await catalogue(k)).products, asked);
  if (!p.story) throw new Refusal(`${p.name} has no story yet. Write its first words with write_story.`);
  return { p, c: p.story.content, story: p.story };
}
/** The save the editor makes. Only an Atelier design keeps a price of its own. */
function saving(p: Product, content: StoryContent): Call {
  const body = { modelId: p.id, modelName: p.name, category: p.category, content: { ...content, price: p.series === ATELIER ? content.price : null } };
  return p.story ? { method: 'PUT', path: `/product-stories/${p.story.id}`, body: { ...body, baseUpdatedAt: p.story.updatedAt } } : { method: 'POST', path: '/product-stories', body };
}
/** Who sees a change to it, and when. */
const seen = (p: Product, what: string): string =>
  (!p.story || p.story.content.draft ? 'It is a draft: customers do not see it until Marketing publishes it.' : `This story is live: sales and customers see ${what} at once.`);
const itemName = (x: StoryItem): string => x.name.trim() || 'No name yet';
const pickItem = (c: StoryContent, asked: string): StoryItem => pick(c.items, asked, (x) => [itemName(x)], 'item of this story');
const mustAsk = (args: Record<string, unknown>, otherwise: string): void => { if (Object.values(args).every((v) => v === undefined)) throw new Refusal(otherwise); };
/** The ones named first, in the order they were named; then the rest as they were. */
const inOrder = <T>(list: T[], first: T[]): T[] => { const lead = [...new Set(first)].filter((x) => list.includes(x)); return [...lead, ...list.filter((x) => !lead.includes(x))]; };

/* ── its photos and videos ────────────────────────────────────────────────── */

interface Shot { m: StoryMedia; names: string[] }
/** The photos and videos an item can show, by the names they go by here: "Material 2" is the second one of the item Material. */
function shotsOf(c: StoryContent): Shot[] {
  const by = new Map<string, Shot>();
  const put = (m: StoryMedia | null, called: string): void => {
    if (!m) return;
    const had = by.get(m.key);
    if (had) had.names.push(called); else by.set(m.key, { m, names: [called] });
  };
  for (const x of c.items) picsOf(x).forEach((m, i) => put(m, `${itemName(x)} ${i + 1}`));
  put(c.hero, 'Main photo');
  let others = 0;
  for (const m of c.photos) if (!by.has(m.key)) put(m, `Other ${(others += 1)}`);
  return [...by.values()];
}
/** All there is to look at. A home's photo is named apart: it may only be shown as that home, once it is used. */
function everyShot(c: StoryContent): Shot[] {
  const parts = (c.sections ?? []).filter((e) => e.own && e.m);
  return [...shotsOf(c), ...c.homes.flatMap((h) => (h.photo ? [{ m: h.photo, names: [`Home ${h.no}`] }] : [])), ...parts.map((e, i) => ({ m: e.m!, names: [`Long page ${i + 1}`] }))];
}
/** What sales and customers are shown of them. */
function shownShots(c: StoryContent, modelName: string): Shot[] {
  const on = new Set([coverOf(c), ...c.items.flatMap((x) => [x.m, x.two ? x.p1 : null]), ...visibleHomes(c).map((h) => h.photo), ...pageSections(c, modelName).map((s) => s.media)].map((m) => m?.key));
  return everyShot(c).filter((s) => on.has(s.m.key));
}
const called = (c: StoryContent, m: StoryMedia | null): string => (m ? everyShot(c).find((s) => s.m.key === m.key)?.names[0] ?? 'A photo' : '');
const mediaPath = (m: StoryMedia): string => `/product-stories/media/${m.key.slice(m.key.indexOf('/') + 1)}`;

/** Photos that are not the story's yet, each under its stand-in, and how to send it. */
type Waiting = Map<string, (d: Doing) => Promise<StoryMedia>>;
const FILE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const photoArg = (about: string) => words(200, `${about}: a file_id from upload_link, a photo this story has by its name in get_story, or "none"`).optional();

/** The photo or video a person means, and what to call it. */
async function shotAsked(k: Kit, c: StoryContent, asked: string, waiting: Waiting): Promise<{ m: StoryMedia | null; said: string }> {
  if (same(asked, 'none')) return { m: null, said: '' };
  if (!FILE.test(asked)) { const s = pick(shotsOf(c), asked, (x) => x.names, 'photo of this story'); return { m: s.m, said: s.names[0]! }; }
  const f = await k.file(asked);
  if (!/^(image|video)\//.test(f.type)) throw new Refusal(`"${f.name}" is not a photo or a video.`);
  const m: StoryMedia = { key: asked, kind: f.type.startsWith('video/') ? 'video' : 'image' };
  waiting.set(asked, (d) => sendFile(d, f));
  return { m, said: `a new ${m.kind === 'video' ? 'video' : 'photo'}, "${f.name}"` };
}
/** The photo the product has in Modular: its address there. */
const productPhoto = async (k: Kit, modelId: string): Promise<string | null> => (await k.houzs<{ model?: { photo_url?: string | null } }>(`/product-models/${encodeURIComponent(modelId)}`)).model?.photo_url ?? null;
const copyOf = (d: Doing, photo: string): Promise<StoryMedia> => d.send<StoryMedia>({ method: 'POST', path: '/product-stories/media/model', body: { photo } });
/** The story with every stand-in sent, and in its place the photo it became. */
async function settled(d: Doing, c: StoryContent, waiting: Waiting): Promise<StoryContent> {
  const sent = new Map<string, StoryMedia>();
  for (const [key, send] of waiting) sent.set(key, await send(d));
  const out = JSON.parse(JSON.stringify(c), (_, v: { key?: string } | null) => (v && typeof v === 'object' && v.key && sent.get(v.key)) || v) as StoryContent;
  return { ...out, photos: out.photos.filter((m, i, l) => l.findIndex((y) => y.key === m.key) === i) };
}

/** R2 wants every part but the last the same size, 5 MB or more: the editor's own size (the POS's lib/product-story-api.ts). */
const PART = 10 * 1024 * 1024;
async function sendFile(d: Doing, f: SentFile): Promise<StoryMedia> {
  const at = '/product-stories/media';
  const { key, kind, uploadId } = await d.send<{ key: string; kind: StoryMedia['kind']; uploadId: string }>({ method: 'POST', path: at, body: { contentType: f.type } });
  const parts: unknown[] = [];
  for (let from = 0; from < f.size; from += PART) {
    parts.push(await d.send({ method: 'PUT', path: `${at}/part?${new URLSearchParams({ key, uploadId, part: String(parts.length + 1) })}`, body: await f.read(from, PART) }));
  }
  await d.send({ method: 'POST', path: `${at}/done`, body: { key, uploadId, parts } });
  const dur = kind === 'video' ? await secondsOf(f) : undefined;
  return { key, kind, ...(dur ? { dur } : {}) };
}
/** How long an MP4 or MOV plays, from the movie header it carries (moov › mvhd). Undefined: not said. Each box starts with its length, so the film itself is never read. */
export async function secondsOf(f: Pick<SentFile, 'size' | 'read'>): Promise<number | undefined> {
  const view = async (at: number, length: number): Promise<DataView> => { const b = await f.read(at, length); return new DataView(b.buffer, b.byteOffset, b.byteLength); };
  const box = async (type: string, from: number, to: number): Promise<[number, number] | null> => {
    for (let at = from, seen = 0; at + 16 <= to && seen < 50; seen += 1) {
      const v = await view(at, 16);
      const long = v.getUint32(0) === 1;
      const size = long ? Number(v.getBigUint64(8)) : v.getUint32(0) || to - at;
      if (size < 8) return null;
      if (String.fromCharCode(v.getUint8(4), v.getUint8(5), v.getUint8(6), v.getUint8(7)) === type) return [at + (long ? 16 : 8), Math.min(to, at + size)];
      at += size;
    }
    return null;
  };
  const moov = await box('moov', 0, f.size);
  const [at, end] = (moov && await box('mvhd', ...moov)) ?? [0, 0];
  if (end - at < 20) return undefined;
  const v = await view(at, Math.min(32, end - at));
  const long = v.getUint8(0) === 1;
  if (long && v.byteLength < 32) return undefined;
  const n = (long ? Number(v.getBigUint64(24)) : v.getUint32(16)) / v.getUint32(long ? 20 : 12);
  return Number.isFinite(n) && n > 0 && n <= 86_400 ? n : undefined;
}

/* ── its long page, and its pages ─────────────────────────────────────────── */

const LAY = { 'Text only': 'text', 'Wide picture': 'wide', 'Picture left': 'left', 'Picture right': 'right' } as const satisfies Record<string, SectionLayout>;
const LAYS = Object.keys(LAY) as [keyof typeof LAY, ...Array<keyof typeof LAY>];
const partName = (c: StoryContent, e: StorySection): string =>
  (e.own ? e.h.trim() || (e.own === 'pic' ? 'Photo or video' : 'Text') : c.items.find((x) => x.id === e.id)?.name.trim() || 'No name yet');
const look = (e: StorySection): string => [LAYS.find((l) => LAY[l] === e.lay)!, e.tint ? 'tinted background' : '', e.hide ? 'hidden' : ''].filter(Boolean).join(', ');

interface OpenLink { token: string; show_price: boolean; created_by_name: string | null; created_at: string }
/** The links customers can open now: at most one with the price and one without. */
async function openLinks(k: Kit, storyId: string): Promise<OpenLink[]> {
  const { data, error } = await k.sb.from('product_story_shares').select('token, show_price, created_by_name, created_at').eq('story_id', storyId).is('revoked_at', null).order('created_at');
  if (error) throw new Refusal('The links of this story could not be read. Please try again.');
  return (data ?? []) as OpenLink[];
}
const linkTo = (k: Kit, token: string): string => `${k.site}/product-stories/open/${token}`;
async function pagesOf(k: Kit, p: Product): Promise<Record<string, unknown> | string> {
  const pos = (k.env.POS_PORTAL_URL || 'https://pos.2990shome.com').replace(/\/+$/, '');
  const all = opensMarketing(k.caller);
  const edit = all ? { edit_it: `${pos}/marketing/story/${p.id}` } : {};
  if (!p.story || !canOpen(p.story.content)) return all ? edit : 'There is no story to open yet.';
  return {
    sales_view: `${pos}/product-story/${p.id}`, photo_view: `${pos}/product-story/${p.id}?view=photo`, full_story_with_download_pdf: `${pos}/product-story/${p.id}?view=full`, ...edit,
    customers_links: (await openLinks(k, p.story.id)).map((l) => filled({ link: linkTo(k, l.token), shows_the_price: l.show_price ? 'Yes' : 'No', made_by: all ? l.created_by_name : '', made: dayOf(l.created_at) })),
  };
}
const groupsOf = async (k: Kit, category: string): Promise<SuggestionGroup[]> => (await stateOf(k)).lists?.[category] ?? STARTING_LISTS[category] ?? [];
const LIST_CATEGORIES = Object.keys(STARTING_LISTS) as [string, ...string[]];

/** The parts of the long page, in order. Sales are told only what was added between the items: the items themselves they have already. */
const partsOf = (c: StoryContent, all: boolean): Array<Record<string, unknown>> =>
  arrange(c).flatMap((e, i) => (!all && (!e.own || e.hide || !(e.h.trim() || e.t.trim() || e.m)) ? [] : [filled({
    part: all ? i + 1 : '', name: partName(c, e), looks: all ? look(e) : '', ...(e.own ? { heading: e.h, text: e.t, photo: called(c, e.m), added_by_hand: all ? 'Yes' : '' } : {}),
  })]));
/** What only Marketing is shown. */
const behind = async (k: Kit, p: Product, c: StoryContent | undefined): Promise<Record<string, unknown>> => ({
  ...(c ? { price_shown: sayPrice(p, c), homes_part: onOff(c.homesOn), long_page_arranged: c.sections ? 'By Marketing' : 'By itself' } : {}),
  item_names_to_choose_from: (await groupsOf(k, p.category)).map(([group, list]) => `${group}: ${list.join(', ')}`),
});

const homeWords = {
  area: words(200, 'e.g. Petaling Jaya').optional(), layout: words(200, 'e.g. L shape').optional(), their_words: words(1000, 'One sentence of the customer\'s own').optional(),
  use: z.boolean().optional().describe('true uses the photo. Until then the home is not shown'),
};
const sayHome = (h: StoryHome): string => [homeCaption(h), h.say.trim() && `"${h.say.trim()}"`].filter(Boolean).join(', ');
/** A home as the In real homes screen tells of it. The compartments and the fabric's code are what a sofa like it is made with. */
const readHome = (h: StoryHome): Record<string, unknown> => {
  const said = new Map(homeRows(h));
  return {
    home: h.no, layout: said.get('Layout'), compartments_left_to_right: h.facts?.parts?.join(' + '), seat_size: said.get('Seat size'), colour: said.get('Colour'), fabric_code: h.facts?.fabricCode,
    area: said.get('Home'), delivered: said.get('Delivered'), their_words: h.say,
  };
};
const partArg = name('A part of the long page, by its name or its number in get_story');

/* ── the tools ────────────────────────────────────────────────────────────── */

export const STORY_TOOLS: Tool[] = [
  read({
    name: 'list_products', title: 'Look up products', area: AREA, who: but('products not on the POS yet', MARKETING), may: anyone,
    about: 'The sofas, mattresses, bedframes and dining sets, each with its series and whether its story is written.',
    args: {
      search: z.string().trim().max(100).optional().describe('Part of a name or code'),
      category: z.enum(['Sofa', 'Mattress', 'Bedframe', 'Dining']).optional(),
      series: seriesArg.optional(),
      story: z.enum(STATES).optional().describe('Only products whose story is at this stage'),
    },
    run: async (k, a) => {
      const { products, series } = await catalogue(k);
      const of = a.series ? pickSeries(series, a.series).series : null;
      const q = a.search?.toLowerCase();
      const found = products.filter((p) => (!q || `${p.name} ${p.code}`.toLowerCase().includes(q)) && (!a.category || p.category === a.category)
        && (of === null || p.series === of) && (!a.story || storyState(p) === a.story));
      return { total: found.length, products: found.map((p) => filled({ name: p.name, code: p.code === p.name ? '' : p.code, category: p.category, on_the_pos: p.onPos ? 'Yes' : 'No', series: nameOf(series, p.series), story: storyState(p), id: p.id })) };
    },
  }),
  read({
    name: 'get_series', title: 'Read the series', area: AREA, who: but('the description, tone and features', MARKETING), may: anyone,
    about: 'The four series and the products in each, with the description, tone and features written for it.',
    args: {},
    run: async (k) => {
      const { products, series } = await catalogue(k);
      return { series: series.map((s) => filled({ name: s.name, description: s.description, tone: s.tone, features: s.features, products: products.filter((p) => p.series === s.series).map((p) => p.name), last_changed: s.updatedAt, last_changed_by: s.updatedByName })) };
    },
  }),
  read({
    name: 'get_story', title: 'Read a product story', area: AREA, who: but('drafts, unfinished items and how the page is arranged', MARKETING), may: anyone,
    about: 'One product\'s specifications and story: every item with its heading, short text, read more text and photos, and the homes of customers. For Marketing also how the long page is arranged, and the item names to choose from.',
    hint: 'pages: true gives the addresses too: the sales view, the full story where the PDF is downloaded, and the links customers have. For a sofa like the one in a home, give price_check, change_cart or save_quote its compartments as the layout, its seat size and its fabric code as the colour; say so if one of them is not sold now.',
    args: {
      product: productArg, pages: z.boolean().optional().describe('true: the addresses of its pages and links too'),
      pictures: z.array(words(200)).min(1).max(4).optional().describe('Look at these photos too, by the names given here, e.g. "Material 1"'),
    },
    run: async (k, a) => {
      const { products, series } = await catalogue(k);
      const p = pickProduct(products, a.product);
      const c = p.story?.content;
      const all = opensMarketing(k.caller);
      const shots = c ? (all ? everyShot(c) : shownShots(c, p.name)) : [];
      const button = (label: string, n: number, m: StoryMedia | null): string => `${label.trim() || `Button ${n}`}: ${c && m ? called(c, m) : 'no photo yet'}`;
      const found = filled({
        product: p.name, category: p.category, series: nameOf(series, p.series), story: storyState(p),
        specifications: p.spec.map((x) => `${x.name}: ${x.text}`),
        items: c?.items.map((i) => filled({
          item_name: i.name, heading: i.h, short_text: i.t, read_more_text: i.f, has_photo: !!(i.m ?? i.p1), shows: i.two ? '' : called(c, i.m),
          first_button: i.two ? button(i.b1, 1, i.p1) : '', second_button: i.two ? button(i.b2, 2, i.m) : '',
        })),
        // Only an Atelier design is shown at a price of its own.
        own_price: p.series === ATELIER && c?.price ? `RM ${c.price}` : '', customer_homes: c && visibleHomes(c).length,
        homes: c && (all ? c.homes : visibleHomes(c)).map((h) => filled({
          ...readHome(h), used: !all ? '' : h.ok ? `Yes${h.okBy ? `, chosen by ${h.okBy}` : ''}` : 'No, so it is not shown',
        })),
        [all ? 'long_page' : 'also_on_the_long_page']: c && partsOf(c, all), opens_on: c ? called(c, coverOf(c)) : '',
        photos: shots.map((s) => filled({ name: s.names[0], also_called: s.names.slice(1).join(', '), kind: s.m.kind === 'video' ? `Video ${videoLength(s.m.dur)}`.trim() : 'Photo', link: `${k.site}${mediaPath(s.m)}` })),
        ...(all ? await behind(k, p, c) : {}), ...(a.pages ? { pages: await pagesOf(k, p) } : {}),
        last_changed: p.story?.updatedAt, last_changed_by: p.story?.updatedByName,
      });
      if (!a.pictures) return found;
      const asked = a.pictures.map((x) => pick(shots, x, (s) => s.names, 'photo of this story'));
      const film = asked.find((s) => s.m.kind === 'video');
      if (film) throw new Refusal(`${film.names[0]} is a video. Its link plays it: ${k.site}${mediaPath(film.m)}`);
      const got = await Promise.all(asked.map((s) => k.picture(mediaPath(s.m))));
      return new WithPictures({ ...found, pictures_in_this_order: asked.map((s) => s.names[0]) }, got.map((f, i) => ({ ...f, name: asked[i]!.names[0]! })));
    },
  }),
  writes({
    name: 'set_series', title: 'Put products in a series', area: AREA, who: MARKETING, may: opensMarketing,
    about: 'Moves one or more products into Signature, Beyond, Atelier or Non-series.',
    args: { products: z.array(productArg).min(1).max(30).describe('Up to 30 products'), series: seriesArg },
    plan: async (k, a) => {
      const { products, series } = await catalogue(k);
      const to = pickSeries(series, a.series);
      const moving = [...new Map(a.products.map((q) => pickProduct(products, q)).map((p) => [p.id, p])).values()].filter((p) => p.series !== to.series);
      if (!moving.length) throw new Refusal(`Nothing to change: already in ${to.name}.`);
      return {
        title: `Put ${moving.length === 1 ? moving[0]!.name : `${moving.length} products`} in ${to.name}`,
        lines: moving.map((p) => ({ what: p.name, from: nameOf(series, p.series), to: to.name })),
        note: moving.some((p) => p.story) ? 'A story shows the price of its series, so that changes with it.' : undefined,
        calls: moving.map((p) => ({ method: 'PUT', path: `/product-stories/models/${encodeURIComponent(p.id)}/series`, body: { modelName: p.name, series: to.series } })),
      };
    },
  }),
  writes({
    name: 'edit_series', title: 'Change what a series says', area: AREA, who: MARKETING, may: opensMarketing,
    about: 'Rewrites a series\'s name, description, tone or features.',
    hint: `Send only what should change. A new name shows on the Catalog badge and every story in the series. ${VOICE}`,
    args: {
      series: seriesArg, name: z.string().trim().min(1).max(80).optional(), description: z.string().max(5000).optional(),
      tone: z.string().max(2000).optional(), features: z.string().max(2000).optional(),
    },
    plan: async (k, a) => {
      const s = pickSeries((await catalogue(k)).series, a.series);
      const next = { name: a.name ?? s.name, description: a.description ?? s.description, tone: a.tone ?? s.tone, features: a.features ?? s.features };
      const lines = mustChange([
        { what: 'Name', from: s.name, to: next.name }, { what: 'Description', from: s.description, to: next.description },
        { what: 'Tone', from: s.tone, to: next.tone }, { what: 'Features', from: s.features, to: next.features },
      ]);
      return { title: `Change what ${s.name} says`, lines, calls: [{ method: 'PUT', path: `/product-stories/series/${s.series}`, body: { ...next, baseUpdatedAt: s.updatedAt } }] };
    },
  }),
  writes({
    name: 'write_story', title: 'Write a product story', area: AREA, who: MARKETING, may: opensMarketing,
    about: 'Writes or rewrites the words of a product\'s story, renames its items, or sets the price of an Atelier design. A new story is saved as a draft.',
    hint: `Read get_story first. An item with the same name is rewritten, a new name is added, and the rest stay. Send only the texts that change. For photos use set_story_photos; to show it to sales, publish_story. Never invent a material, size, warranty or price: ask. ${VOICE}`,
    args: {
      product: productArg,
      items: z.array(z.object({
        item_name: z.string().trim().min(1).max(200).describe('For example Material, Seat, Warranty'),
        new_name: name('What to call this item from now on').optional(),
        heading: z.string().max(200).optional().describe('One short line'),
        short_text: z.string().max(20_000).optional().describe('One or two sentences customers can read at a glance'),
        read_more_text: z.string().max(20_000).optional().describe('Opens when someone taps Read more'),
      }).strict()).min(1).max(20).optional(),
      price_rm: z.number().int().min(0).max(9_999_999).optional().describe('An Atelier design only: its own price, RM 4,990 or more. 0 takes it off, so it reads "From RM 4,990"'),
    },
    plan: async (k, a) => {
      const { products, series } = await catalogue(k);
      const p = pickProduct(products, a.product);
      if (!a.items && a.price_rm === undefined) throw new Refusal('Say which items to write, or the price.');
      const c: StoryContent = p.story?.content ?? contentSchema.parse({ draft: true });
      const items = [...c.items];
      const lines: Line[] = [];
      for (const w of a.items ?? []) {
        const i = items.findIndex((x) => same(x.name, w.item_name));
        const [b1, b2] = positionNames(w.item_name);
        const was: StoryItem = items[i] ?? { id: crypto.randomUUID(), name: w.item_name, h: '', t: '', f: '', two: !!b1, b1, b2, m: null, p1: null, pics: [] };
        if (w.new_name && i < 0) throw new Refusal(`There is no item called ${w.item_name} to rename.`);
        if (w.new_name && items.some((x, n) => n !== i && same(x.name, w.new_name!))) throw new Refusal(`There is an item called ${w.new_name} already.`);
        const now = { ...was, name: w.new_name ?? was.name, h: w.heading ?? was.h, t: w.short_text ?? was.t, f: w.read_more_text ?? was.f };
        const said = changed([
          { what: `${was.name}, name`, from: was.name, to: now.name }, { what: `${was.name}, heading`, from: was.h, to: now.h },
          { what: `${was.name}, short text`, from: was.t, to: now.t }, { what: `${was.name}, read more text`, from: was.f, to: now.f },
        ]);
        if (i < 0 && !said.length) throw new Refusal(`There are no words for ${was.name} yet. Give it a heading or a text.`);
        lines.push(...said, ...(i < 0 && b1 ? [{ what: `${was.name}, two buttons to switch its photo`, from: '', to: `${b1} and ${b2}` }] : []));
        if (i < 0) items.push(now); else items[i] = now;
      }
      if (a.price_rm !== undefined) {
        if (p.series !== ATELIER) throw new Refusal(`${p.name} is in ${nameOf(series, p.series)}. Only an Atelier design has a price of its own.`);
        if (a.price_rm && a.price_rm < ATELIER_FROM) throw new Refusal(`The price starts from ${myr(ATELIER_FROM)}.`);
        lines.push(...changed([{ what: 'Price', from: sayPrice(p, c), to: sayPrice(p, { ...c, price: a.price_rm || null }) }]));
      }
      if (!lines.length) throw new Refusal('Nothing to change: the story already says this.');
      const next = { ...c, items, ...(a.price_rm === undefined ? {} : { price: a.price_rm || null }) };
      // A new story opens on the photo the product already has, as the editor starts one.
      const photo = p.story ? null : await productPhoto(k, p.id).catch(() => null);
      return {
        title: `${p.story ? 'Change' : 'Write'} the story of ${p.name}`, lines: [...lines, ...(photo ? [{ what: 'Main photo', from: '', to: 'The photo it has in Modular' }] : [])], note: seen(p, 'the new words'),
        ...(photo ? {
          run: async (d) => {
            const m = await copyOf(d, photo).catch((e: unknown) => { if (e instanceof Refusal) return null; throw e; });
            await d.send(saving(p, m ? { ...next, photos: [m], hero: m } : next));
            return m ? undefined : 'The photo it has in Modular could not be used, so it has no photo yet.';
          },
        } : { calls: [saving(p, next)] }),
      };
    },
  }),
  writes({
    name: 'arrange_story_items', title: 'Move or remove story items', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Puts the items of a product\'s story in another order, or takes items out with their words.',
    args: {
      product: productArg, order: z.array(name('An item')).min(1).max(100).optional().describe('The items in their new order. Any left out follow as they are now'),
      remove: z.array(name('An item')).min(1).max(100).optional(),
    },
    plan: async (k, { product, ...a }) => {
      mustAsk(a, 'Say the new order of the items, or which to remove.');
      const { p, c } = await storyOf(k, product);
      const gone = (a.remove ?? []).map((x) => pickItem(c, x));
      const left = c.items.filter((x) => !gone.includes(x));
      const items = inOrder(left, (a.order ?? []).map((x) => pickItem(c, x)));
      const names = (list: StoryItem[]): string => list.map(itemName).join(', ');
      const lines = mustChange([...gone.map((x) => ({ what: `${itemName(x)}, taken out`, from: [x.h, x.t].map((t) => t.trim()).filter(Boolean).join(': ') || 'No words yet', to: '' })), { what: 'Order of the items', from: names(left), to: names(items) }]);
      return {
        title: `${gone.length ? 'Take items out of' : 'Change the order of the items in'} the story of ${p.name}`, lines,
        note: isReady(c) && !items.some(isFilled) ? (canOpen({ ...c, items }) ? 'No words are left. Sales and customers still see the homes of customers.' : 'Nothing is left to show, so sales no longer see this story.') : seen(p, 'the change'), calls: [saving(p, { ...c, items })],
      };
    },
  }),
  writes({
    name: 'set_story_photos', title: 'Set the photos of a story', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Puts photos or videos on an item of a story, gives it two buttons that switch between two, deletes its photos, or sets the photo the story opens on.',
    hint: 'For a new photo or video use upload_link first. get_story names the ones there are, and shows them with pictures.',
    args: {
      product: productArg, item: name('The item they are for. Only main_photo goes without one').optional(),
      photo: photoArg('What the item shows; with two buttons, what the second one shows'), first_photo: photoArg('With two buttons: what the first one shows'),
      two_positions: z.boolean().optional().describe('true: two buttons sales tap to switch, e.g. Upright and Reclined. false: one photo or video'),
      first_button: words(60, 'What the first button says').optional(), second_button: words(60, 'What the second button says').optional(),
      add_files: z.array(name('A file_id from upload_link', 60)).min(1).max(10).optional().describe('More photos or videos to keep with the item, to choose from later'),
      delete_photos: z.array(name('A photo or video of this item, by its name in get_story')).min(1).max(50).optional(),
      main_photo: words(200, 'What the story opens on, and what stands in for an item with no photo: a file_id, a photo by its name, or "product" for the one it has in Modular').optional(),
    },
    plan: async (k, { product, item, main_photo, ...a }) => {
      mustAsk({ main_photo, ...a }, 'Say which photo to set: one of an item, or main_photo.');
      const { p, c } = await storyOf(k, product);
      if (!item && Object.values(a).some((v) => v !== undefined)) throw new Refusal('Say which item it is for.');
      const waiting: Waiting = new Map();
      const names = new Map(shotsOf(c).map((s) => [s.m.key, s.names]));
      const say = (m: StoryMedia | null): string => (m ? names.get(m.key)?.[0] ?? 'A photo' : '');
      let next: StoryContent = c;
      const lines: Line[] = [];
      /** The photo meant, now one of the story's own to choose from. */
      const take = async (asked: string): Promise<StoryMedia | null> => {
        const { m, said } = await shotAsked(k, c, asked, waiting);
        if (!m) return null;
        if (!names.has(m.key)) names.set(m.key, [said]);
        if (!next.photos.some((y) => y.key === m.key)) next = { ...next, photos: [...next.photos, m] };
        return m;
      };
      if (item) {
        const was = pickItem(c, item);
        const of = itemName(was);
        const x = { ...was, pics: picsOf(was) };
        for (const asked of a.delete_photos ?? []) {
          const m = pick(x.pics, asked, (y) => names.get(y.key) ?? [], `photo of ${of}`);
          // Another item keeps it, when it is that item's too.
          const shared = c.items.some((o) => o.id !== was.id && picsOf(o).some((y) => y.key === m.key));
          x.pics = x.pics.filter((y) => y.key !== m.key);
          if (x.m?.key === m.key) x.m = x.pics[0] ?? null;
          if (x.p1?.key === m.key) x.p1 = x.pics[0] ?? null;
          if (!shared) next = { ...next, photos: next.photos.filter((y) => y.key !== m.key), hero: next.hero?.key === m.key ? null : next.hero };
          lines.push({ what: `${of}, deleted`, from: say(m), to: '' });
        }
        if (a.two_positions) { const [b1, b2] = positionNames(was.name); Object.assign(x, { two: true, b1: x.b1 || b1, b2: x.b2 || b2 }); }
        if (a.two_positions === false) x.two = false;
        if (!x.two && [a.first_photo, a.first_button, a.second_button].some((v) => v !== undefined)) throw new Refusal(`${of} shows one photo or video. For two, send two_positions: true as well.`);
        x.b1 = a.first_button ?? x.b1;
        x.b2 = a.second_button ?? x.b2;
        const choose = async (asked: string): Promise<StoryMedia | null> => { const m = await take(asked); if (m && !x.pics.some((y) => y.key === m.key)) x.pics.push(m); return m; };
        for (const f of a.add_files ?? []) lines.push({ what: `${of}, to choose from`, from: '', to: say(await choose(f)) });
        if (a.photo !== undefined) x.m = await choose(a.photo);
        if (a.first_photo !== undefined) x.p1 = await choose(a.first_photo);
        lines.push(
          { what: `${of}, photos sales can switch between`, from: was.two ? '2' : '1', to: x.two ? '2' : '1' }, { what: `${of}, first button`, from: was.two ? was.b1 : '', to: x.two ? x.b1 : '' }, { what: `${of}, second button`, from: was.two ? was.b2 : '', to: x.two ? x.b2 : '' },
          { what: `${of}, shown by the first button`, from: was.two ? say(was.p1) : '', to: x.two ? say(x.p1) : '' }, { what: `${of}, shown${x.two ? ' by the second button' : ''}`, from: say(was.m), to: say(x.m) },
        );
        next = { ...next, items: next.items.map((o) => (o.id === was.id ? x : o)) };
      }
      if (main_photo && same(main_photo, 'product')) {
        const photo = await productPhoto(k, p.id);
        if (!photo) throw new Refusal(`${p.name} has no photo in Modular.`);
        waiting.set('product', (d) => copyOf(d, photo));
        names.set('product', ['The photo it has in Modular']);
        const m: StoryMedia = { key: 'product', kind: 'image' };
        next = { ...next, photos: [...next.photos, m], hero: m };
      } else if (main_photo) {
        const m = await take(main_photo);
        if (m && m.kind !== 'image') throw new Refusal('A story opens on a photo, not a video.');
        next = { ...next, hero: m };
      }
      lines.push({ what: 'Main photo', from: say(c.hero), to: say(next.hero) });
      return { title: `Change the photos of ${item ? `${itemName(pickItem(c, item))} in ` : ''}the story of ${p.name}`, lines: mustChange(lines), note: seen(p, 'the change'), run: async (d) => { await d.send(saving(p, await settled(d, next, waiting))); } };
    },
  }),
  writes({
    name: 'edit_customer_homes', title: 'Edit the customers\' homes of a story', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Adds, changes or removes the photos from customers\' homes at the end of a story, or switches that part on or off.',
    hint: 'A home is shown only once its photo is used. That is for the person to say; never assume it.',
    args: {
      product: productArg, show_to_customers: z.boolean().optional().describe('The whole part on or off. Off keeps the photos'),
      add: z.array(z.object({ photo_file: name('The file_id of the photo, from upload_link', 60), ...homeWords }).strict()).min(1).max(10).optional(),
      change: z.array(z.object({ home: z.number().int().min(1).describe('Its number in get_story'), ...homeWords }).strict()).min(1).max(50).optional(),
      remove: z.array(z.number().int().min(1)).min(1).max(50).optional().describe('Homes, by their number'),
    },
    plan: async (k, { product, ...a }) => {
      mustAsk(a, 'Say what to change: show_to_customers, or homes to add, change or remove.');
      const { p, c } = await storyOf(k, product);
      const the = (no: number): StoryHome => { const h = c.homes.find((x) => x.no === no); if (!h) throw new Refusal(`${p.name} has no home ${no}.${c.homes.length ? ` There are: ${c.homes.map((x) => x.no).join(', ')}.` : ''}`); return h; };
      const waiting: Waiting = new Map();
      const lines: Line[] = [{ what: 'Shown to customers', from: onOff(c.homesOn), to: onOff(a.show_to_customers ?? c.homesOn) }];
      const gone = (a.remove ?? []).map(the);
      lines.push(...gone.map((h) => ({ what: `Home ${h.no}`, from: sayHome(h) || 'A photo', to: '' })));
      let homes = c.homes.filter((h) => !gone.includes(h));
      for (const w of a.change ?? []) {
        const was = the(w.home);
        if (gone.includes(was)) throw new Refusal(`Home ${was.no} cannot be changed and removed at once.`);
        const now = { ...was, area: w.area ?? was.area, lay: w.layout ?? was.lay, say: w.their_words ?? was.say, ok: w.use ?? was.ok };
        const of = `Home ${was.no}`;
        lines.push({ what: `${of}, area`, from: was.area, to: now.area }, { what: `${of}, layout`, from: was.lay, to: now.lay }, { what: `${of}, their words`, from: was.say, to: now.say }, { what: `${of}, used`, from: was.ok ? 'Yes' : 'No', to: now.ok ? 'Yes' : 'No' });
        homes = homes.map((h) => (h.id === was.id ? now : h));
      }
      for (const w of a.add ?? []) {
        if (!FILE.test(w.photo_file)) throw new Refusal('A home needs a new photo: send its file_id from upload_link.');
        const { m, said } = await shotAsked(k, c, w.photo_file, waiting);
        if (m?.kind !== 'image') throw new Refusal('A home is shown with a photo, not a video.');
        const h: StoryHome = { id: crypto.randomUUID(), no: Math.max(0, ...[...c.homes, ...homes].map((x) => x.no)) + 1, photo: m, area: w.area ?? '', lay: w.layout ?? '', say: w.their_words ?? '', ok: w.use === true, okBy: null, okAt: null };
        lines.push({ what: `Home ${h.no}`, from: '', to: [said, sayHome(h), h.ok ? 'used' : 'not used yet'].filter(Boolean).join(', ') });
        homes = [...homes, h];
      }
      const chosen = homes.some((h) => h.ok && !c.homes.find((x) => x.id === h.id)?.ok);
      return {
        title: `Change the customers' homes in the story of ${p.name}`, lines: mustChange(lines),
        note: [chosen ? 'Your name is kept with the photos you use.' : '', homes.some((h) => !h.ok) ? 'A home is not shown until its photo is used.' : '', seen(p, 'the change')].filter(Boolean).join(' '),
        run: async (d) => { await d.send(saving(p, await settled(d, { ...c, homes, homesOn: a.show_to_customers ?? c.homesOn }, waiting))); },
      };
    },
  }),
  writes({
    name: 'arrange_long_page', title: 'Arrange the long page of a story', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Changes how the full story is laid out: the order of its parts, where each picture sits, a tinted background, hiding a part, or texts and pictures added between the items.',
    hint: 'get_story lists the parts. The words and photos of an item itself are changed with write_story and set_story_photos.',
    args: {
      product: productArg, arrange_for_me: z.boolean().optional().describe('true, alone: back to how the POS arranges it by itself. What was added here goes'),
      order: z.array(partArg).min(1).max(200).optional().describe('The parts in their new order. Any left out follow as they are now'),
      change: z.array(z.object({
        part: partArg, layout: z.enum(LAYS).optional(), tinted: z.boolean().optional().describe('A tinted background'), hidden: z.boolean().optional().describe('An item only'),
        heading: words(200, 'Only a part that was added here').optional(), text: words(20_000, 'Only a part that was added here').optional(), photo: photoArg('Only a part that was added here'),
      }).strict()).min(1).max(100).optional(),
      add: z.array(z.object({
        heading: words(200).optional(), text: words(20_000).optional(), photo: photoArg('Its photo or video'), layout: z.enum(LAYS).optional(), tinted: z.boolean().optional(), after: name('Put it after this part, or "top". Last if left out').optional(),
      }).strict()).min(1).max(20).optional().describe('Texts and pictures of its own between the items'),
      remove: z.array(name('A part that was added here')).min(1).max(50).optional(),
    },
    plan: async (k, { product, arrange_for_me, ...a }) => {
      mustAsk({ arrange_for_me, ...a }, 'Say what to arrange: order, change, add, remove, or arrange_for_me.');
      const { p, c } = await storyOf(k, product);
      const was = arrange(c);
      const title = `Arrange the long page of ${p.name}`;
      if (arrange_for_me) {
        if (Object.values(a).some((v) => v !== undefined)) throw new Refusal('arrange_for_me goes alone.');
        if (!c.sections) throw new Refusal('Nothing to change: it arranges itself already.');
        return {
          title, note: seen(p, 'the change'), lines: [...was.filter((e) => e.own).map((e) => ({ what: `${partName(c, e)}, taken out`, from: [e.h, e.t, called(c, e.m)].map((t) => t.trim()).filter(Boolean).join(', ') || 'Empty', to: '' })), { what: 'Arranged', from: 'By Marketing', to: 'By itself' }],
          calls: [saving(p, { ...c, sections: null })],
        };
      }
      const the = (asked: string): StorySection => (/^\d{1,3}$/.test(asked) ? was[Number(asked) - 1] : undefined) ?? pick(was, asked, (e) => [partName(c, e)], 'part of the long page');
      const own = (e: StorySection, act: string): StorySection => { if (!e.own) throw new Refusal(`${partName(c, e)} is an item of the story, so it cannot be ${act} here. ${act === 'removed' ? 'Hide it here, or take it out of the story with arrange_story_items.' : 'Use write_story or set_story_photos.'}`); return e; };
      const shows = (e: StorySection): StorySection => { if (e.m && e.lay === 'text') throw new Refusal('"Text only" shows no photo. Give that part another layout.'); return e; };
      const waiting: Waiting = new Map();
      const lines: Line[] = [];
      const gone = (a.remove ?? []).map((x) => own(the(x), 'removed'));
      lines.push(...gone.map((e) => ({ what: `${partName(c, e)}, taken out`, from: [e.h, e.t, called(c, e.m)].map((t) => t.trim()).filter(Boolean).join(', ') || 'Empty', to: '' })));
      const now = new Map(was.filter((e) => !gone.includes(e)).map((e) => [e.id, e]));
      for (const w of a.change ?? []) {
        const e = the(w.part);
        const of = partName(c, e);
        if (!now.has(e.id)) throw new Refusal(`${of} cannot be changed and removed at once.`);
        if (w.heading !== undefined || w.text !== undefined || w.photo !== undefined) own(e, 'reworded');
        if (e.own && w.hidden !== undefined) throw new Refusal(`${of} was added here: remove it instead of hiding it.`);
        const shot = w.photo === undefined ? { m: e.m, said: called(c, e.m) } : await shotAsked(k, c, w.photo, waiting);
        const to: StorySection = { ...e, lay: w.layout ? LAY[w.layout] : e.lay, tint: w.tinted ?? e.tint, hide: w.hidden ?? e.hide, h: w.heading ?? e.h, t: w.text ?? e.t, m: shot.m };
        if (w.photo !== undefined) shows(to);
        lines.push({ what: of, from: look(e), to: look(to) }, { what: `${of}, heading`, from: e.h, to: to.h }, { what: `${of}, text`, from: e.t, to: to.t }, { what: `${of}, photo`, from: called(c, e.m), to: shot.said });
        now.set(e.id, to);
      }
      let sections = inOrder([...now.values()], (a.order ?? []).map((x) => now.get(the(x).id)!));
      const names = (list: StorySection[]): string => list.map((e) => partName(c, e)).join(', ');
      lines.push({ what: 'Order of the page', from: names([...now.values()]), to: names(sections) });
      for (const w of a.add ?? []) {
        if (!w.heading && !w.text && !w.photo) throw new Refusal('Give what you add a heading, a text or a photo.');
        const { m, said } = w.photo ? await shotAsked(k, c, w.photo, waiting) : { m: null, said: '' };
        const e = shows({ id: crypto.randomUUID(), own: m ? 'pic' : 'text', h: w.heading ?? '', t: w.text ?? '', m, lay: w.layout ? LAY[w.layout] : m ? 'wide' : 'text', tint: w.tinted ?? false, hide: false });
        const after = w.after && !same(w.after, 'top') ? the(w.after) : null;
        const at = after ? sections.findIndex((x) => x.id === after.id) + 1 : w.after ? 0 : sections.length;
        if (after && !at) throw new Refusal(`${partName(c, after)} is taken out, so nothing can go after it.`);
        lines.push({ what: at ? `Added after ${partName(c, sections[at - 1]!)}` : 'Added at the top', from: '', to: [e.h, e.t, said, look(e)].filter(Boolean).join(', ') });
        sections = [...sections.slice(0, at), e, ...sections.slice(at)];
      }
      return { title, lines: mustChange(lines), note: seen(p, 'the change'), run: async (d) => { await d.send(saving(p, await settled(d, { ...c, sections }, waiting))); } };
    },
  }),
  writes({
    name: 'publish_story', title: 'Publish a story, or make it a draft', area: AREA, who: MARKETING, may: opensMarketing,
    about: 'Shows a product\'s story to sales and customers, or makes it a draft again that only Marketing sees.',
    args: { product: productArg, publish: z.boolean().describe('true shows it to sales and customers. false makes it a draft') },
    plan: async (k, a) => {
      const { p, c } = await storyOf(k, a.product);
      const homes = visibleHomes(c).length;
      if (a.publish && !canOpen({ ...c, draft: false })) throw new Refusal(`There is nothing to show yet: no item of ${p.name} has a short text.`);
      const waiting = c.items.filter((x) => !isFilled(x)).map(itemName);
      const price = sayPrice(p, c);
      return {
        title: a.publish ? `Publish the story of ${p.name}` : `Make the story of ${p.name} a draft again`,
        lines: mustChange([{ what: 'Story', from: storyState(p), to: a.publish ? storyState({ ...p, story: { ...p.story!, content: { ...c, draft: false } } }) : 'Draft' }]),
        note: a.publish ? [`Sales and customers see ${[c.items.length && `${c.items.length - waiting.length} of its ${c.items.length} items`, homes && `${homes} ${homes === 1 ? 'home' : 'homes'} of customers`].filter(Boolean).join(' and ')}${price ? `, priced ${price.startsWith('From') ? price.replace('From', 'from') : `at ${price}`}` : ''}.`, waiting.length ? `Not shown until they have a short text: ${waiting.join(', ')}.` : ''].filter(Boolean).join(' ')
          : 'Sales no longer see it, and its links do not open until it is published again.',
        calls: [saving(p, { ...c, draft: !a.publish })],
      };
    },
  }),
  change({
    name: 'set_story_price', title: 'Set the price of an Atelier design', area: AREA, who: MAINTAIN, may: opensMaintain,
    about: 'Sets the price that the story of an Atelier design shows, once stories are written in Marketing View. Orders go by the price list, which stays as it is.',
    args: { product: productArg, price_rm: z.number().int().min(0).max(9_999_999).describe('RM 4,990 or more. 0 takes it off, so it reads "From RM 4,990"') },
    plan: async (k, a) => {
      const { products, series, prices, fromMarketing } = await catalogue(k);
      const p = pickProduct(products, a.product);
      if (!fromMarketing) throw new Refusal('This price is still written in the story itself. Use write_story.');
      if (p.series !== ATELIER) throw new Refusal(`${p.name} is in ${nameOf(series, p.series)}. Only an Atelier design has a price of its own.`);
      if (a.price_rm && a.price_rm < ATELIER_FROM) throw new Refusal(`The price starts from ${myr(ATELIER_FROM)}.`);
      const at = (price: number | null): string => sayPrice(p, { ...emptyContent(), price });
      return {
        title: `Set the price of ${p.name}`, lines: mustChange([{ what: 'Price', from: at(prices[p.id] ?? null), to: at(a.price_rm || null) }]),
        note: p.story ? 'Its story and its links show it at once.' : undefined,
        calls: [{ method: 'PUT', path: `/product-stories/models/${encodeURIComponent(p.id)}/price`, body: { modelName: p.name, price: a.price_rm || null } }],
      };
    },
  }),
  change({
    name: 'share_story', title: 'Make a link to a story', area: AREA, who: EVERYONE, may: anyone,
    about: 'Makes the link that a customer opens a product\'s story with, with or without its price. No sign-in is needed to open it.',
    hint: 'get_story with pages gives the links there are, and the page where the story is downloaded as a PDF.',
    args: { product: productArg, show_price: z.boolean().optional().describe('false: the customer does not see the price') },
    plan: async (k, a) => {
      const p = pickProduct((await catalogue(k)).products, a.product);
      if (!p.story || !canOpen(p.story.content)) throw new Refusal(`${p.name} has no story to send yet.${p.story?.content.draft ? ' It is a draft: publish it first with publish_story.' : ''}`);
      const { id, content } = p.story;
      const price = sayPrice(p, content);
      const showPrice = !!price && a.show_price !== false;
      const had = (await openLinks(k, id)).find((l) => l.show_price === showPrice);
      if (had) throw new Refusal(`There is a link ${showPrice ? 'with' : 'without'} the price already: ${linkTo(k, had.token)}`);
      return {
        title: `Make a link to the story of ${p.name}`, lines: [{ what: 'Link for customers', from: '', to: showPrice ? `It shows the price: ${price}` : 'It shows no price' }], note: 'Anyone who has the link can open the story.',
        run: async (d) => {
          const link = linkTo(k, (await d.send<{ token: string }>({ method: 'POST', path: `/product-stories/${id}/shares`, body: { showPrice } })).token);
          return `The link: ${link} To send it on WhatsApp: https://wa.me/?text=${encodeURIComponent(`${p.name}, 2990’s\n${link}`)}`;
        },
      };
    },
  }),
  change({
    name: 'close_story_links', title: 'Close the links to a story', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Closes every link customers have to a product\'s story. A new one can be made afterwards.',
    args: { product: productArg },
    plan: async (k, a) => {
      const { p, story } = await storyOf(k, a.product);
      const links = await openLinks(k, story.id);
      if (!links.length) throw new Refusal(`There is no open link to the story of ${p.name}.`);
      return {
        title: `Close the links to the story of ${p.name}`, note: 'Customers who have one are asked to get a new one from their sales person.',
        lines: links.map((l) => ({ what: `Link ${l.show_price ? 'with' : 'without'} the price`, from: `Open${l.created_by_name ? `, made by ${l.created_by_name}` : ''}, ${dayOf(l.created_at)}`, to: 'Closed' })),
        run: async (d) => { await d.send({ method: 'DELETE', path: `/product-stories/${story.id}/shares` }); },
      };
    },
  }),
  writes({
    name: 'edit_story_item_names', title: 'Edit the item names to choose from', area: AREA, who: MARKETING, may: opensMarketing,
    about: 'Changes the list of item names offered when a story is written, for all products of one category.',
    hint: 'Send the whole new list. get_story of any product in the category shows the one there is.',
    args: {
      category: z.enum(LIST_CATEGORIES),
      groups: z.array(z.object({ group: words(100, 'For example Comfort'), names: z.array(name('An item name', 100)).min(1).max(100) }).strict()).min(1).max(6),
    },
    plan: async (k, a) => {
      const was = await groupsOf(k, a.category);
      const taken: string[] = [];
      const groups = a.groups.map(({ group, names }): SuggestionGroup => [group || 'Other', names.filter((n) => !taken.some((t) => same(t, n)) && taken.push(n))]).filter(([, l]) => l.length);
      const list = (from: SuggestionGroup[], g: string): string => from.filter(([n]) => same(n, g)).flatMap(([, l]) => l).join(', ');
      return {
        title: `Change the item names for ${categoryPlural(a.category)}`, note: 'Items already in a story stay as they are.',
        lines: mustChange([...was, ...groups].map(([g]) => g).filter((g, i, l) => l.findIndex((x) => same(x, g)) === i).map((g) => ({ what: g, from: list(was, g), to: list(groups, g) })).concat(
          { what: 'Order of the groups', from: was.map(([g]) => g).join(', '), to: groups.map(([g]) => g).join(', ') })),
        calls: [{ method: 'PUT', path: '/product-stories/lists', body: { category: a.category, groups } }],
      };
    },
  }),
  writes({
    name: 'delete_story', title: 'Delete a product story', area: AREA, who: MARKETING, may: opensMarketing, removes: true,
    about: 'Takes a product\'s whole story away. To hide it for now, make it a draft with publish_story.',
    args: { product: productArg },
    plan: async (k, a) => {
      const { p, c, story } = await storyOf(k, a.product);
      return {
        title: `Delete the story of ${p.name}`, note: 'Its links stop opening. The product stays, in its series.',
        lines: [{ what: 'Story', from: `${storyState(p)}, ${c.items.length} items: ${c.items.map(itemName).join(', ')}`, to: '' }],
        run: async (d) => { await d.send({ method: 'DELETE', path: `/product-stories/${story.id}` }); },
      };
    },
  }),
];
