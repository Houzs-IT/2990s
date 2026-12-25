// Products, their series and their stories: Marketing › Product story, for the AI Connector.

import { z } from 'zod';
import { contentSchema, type StoryContent } from '../../routes/product-stories';
import { MARKETING, Refusal, anyone, but, change, changed, filled, opensMarketing, pick, read, same, type Kit, type Line, type Tool } from './kit';

/** The categories a story and a series are for, as the Product story screen has them. */
const CATEGORY: Record<string, string> = { SOFA: 'Sofa', MATTRESS: 'Mattress', BEDFRAME: 'Bedframe', DINING: 'Dining' };
interface Story { id: string; modelId: string; modelName: string; category: string; content: StoryContent; updatedAt: string; updatedByName: string | null }
interface SeriesInfo { series: number; name: string; description: string; tone: string; features: string; updatedAt: string; updatedByName: string | null }
interface Product { id: string; code: string; name: string; category: string; onPos: boolean; series: number; story: Story | null }
/** An item customers can see, as the POS counts it (its story-model.ts › isFilled). */
const isFilled = (i: StoryContent['items'][number]): boolean => !!(i.name.trim() && i.t.trim());

/** The products, the series and the stories, as far as the POS shows them to this person.
 *  What is not finished is Marketing's alone: a product not switched on in the POS, a draft,
 *  an item without its text, and what is written about a series. */
async function catalogue(k: Kit): Promise<{ products: Product[]; series: SeriesInfo[] }> {
  const [dir, s] = await Promise.all([
    k.sb.from('product_directory').select('model_id, code, name, category, active, on_pos, read_at'),
    k.get<{ stories: Story[]; series: SeriesInfo[]; seriesOf: Record<string, number> }>('/product-stories'),
  ]);
  if (dir.error) throw new Refusal('The product list could not be read. Please try again.');
  if (!dir.data?.length) throw new Refusal('The product list has not been read from Houzs yet. Open the Catalog in the POS once, then ask again.');
  const rows = dir.data as Array<{ model_id: string; code: string; name: string; category: string; active: boolean; on_pos: boolean; read_at: string }>;
  const newest = rows.reduce((m, r) => (r.read_at > m ? r.read_at : m), '');
  const all = opensMarketing(k.caller);
  const unsigned = { updatedAt: '', updatedByName: null };
  const readable = all ? s.stories : s.stories.filter((x) => !x.content.draft && x.content.items.some(isFilled))
    .map((x) => ({ ...x, ...unsigned, content: { ...x.content, items: x.content.items.filter(isFilled) } }));
  const stories = new Map(readable.map((x) => [x.modelId, x]));
  const product = (id: string, code: string, name: string, category: string, onPos: boolean): Product =>
    ({ id, code, name, category, onPos, series: s.seriesOf[id] ?? 0, story: stories.get(id) ?? null });
  const live = rows.filter((r) => r.read_at === newest && r.active && (all || r.on_pos) && CATEGORY[r.category])
    .map((r) => product(r.model_id, r.code, r.name, CATEGORY[r.category]!, r.on_pos));
  const ids = new Set(live.map((p) => p.id));
  // A story outlives its product's place on the list: Marketing can still reach its words.
  const kept = all ? readable.filter((x) => !ids.has(x.modelId)).map((x) => product(x.modelId, '', x.modelName, x.category, false)) : [];
  return {
    products: [...live, ...kept].sort((a, b) => a.name.localeCompare(b.name)),
    series: all ? s.series : s.series.map((x) => ({ ...x, ...unsigned, description: '', tone: '', features: '' })),
  };
}
const pickProduct = (list: Product[], asked: string): Product => pick(list, asked, (p) => [p.name, p.code, p.id], 'product');
const pickSeries = (list: SeriesInfo[], asked: string): SeriesInfo =>
  pick(list, asked, (s) => [s.name, s.name.replace(/^2990.?s\s+/i, ''), String(s.series)], 'series');
const nameOf = (list: SeriesInfo[], n: number): string => list.find((s) => s.series === n)?.name ?? 'Non-series';
const storyState = (p: Product): string =>
  (p.story?.content.draft ? 'Draft' : p.story?.content.items.some(isFilled) ? 'Ready for sales' : 'No info yet');

const productArg = z.string().trim().min(1).max(200).describe('The product: its name, code or id');
const seriesArg = z.string().trim().min(1).max(80).describe('The series, as get_series names it, e.g. Signature');
const VOICE = 'Customers read it, so write as 2990\'s does: warm, sincere and calm, in sentence case. No hype, no urgency, no emoji.';

export const STORY_TOOLS: Tool[] = [
  read({
    name: 'list_products', title: 'Look up products', area: 'Products and stories', who: but('products not on the POS yet', MARKETING), may: anyone,
    about: 'The sofas, mattresses, bedframes and dining sets, each with its series and whether its story is written.',
    args: {
      search: z.string().trim().max(100).optional().describe('Part of a name or code'),
      category: z.enum(['Sofa', 'Mattress', 'Bedframe', 'Dining']).optional(),
      series: seriesArg.optional(),
      story: z.enum(['No info yet', 'Draft', 'Ready for sales']).optional().describe('Only products whose story is at this stage'),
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
    name: 'get_series', title: 'Read the series', area: 'Products and stories', who: but('the description, tone and features', MARKETING), may: anyone,
    about: 'The four series and the products in each, with the description, tone and features written for it.',
    args: {},
    run: async (k) => {
      const { products, series } = await catalogue(k);
      return { series: series.map((s) => filled({ name: s.name, description: s.description, tone: s.tone, features: s.features, products: products.filter((p) => p.series === s.series).map((p) => p.name), last_changed: s.updatedAt, last_changed_by: s.updatedByName })) };
    },
  }),
  read({
    name: 'get_story', title: 'Read a product story', area: 'Products and stories', who: but('drafts and unfinished items', MARKETING), may: anyone,
    about: 'One product\'s story: every item with its heading, short text and read more text.',
    args: { product: productArg },
    run: async (k, a) => {
      const { products, series } = await catalogue(k);
      const p = pickProduct(products, a.product);
      const c = p.story?.content;
      return filled({
        product: p.name, category: p.category, series: nameOf(series, p.series), story: storyState(p),
        items: c?.items.map((i) => filled({ item_name: i.name, heading: i.h, short_text: i.t, read_more_text: i.f, has_photo: !!(i.m ?? i.p1) })),
        // Only an Atelier design is shown at a price of its own.
        own_price: p.series === 3 && c?.price ? `RM ${c.price}` : '', customer_homes: c && (c.homesOn ? c.homes.filter((h) => h.ok && h.photo).length : 0),
        last_changed: p.story?.updatedAt, last_changed_by: p.story?.updatedByName,
      });
    },
  }),
  change({
    name: 'set_series', title: 'Put products in a series', area: 'Products and stories', who: MARKETING, may: opensMarketing,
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
  change({
    name: 'edit_series', title: 'Change what a series says', area: 'Products and stories', who: MARKETING, may: opensMarketing,
    about: 'Rewrites a series\'s name, description, tone or features.',
    hint: `Send only what should change. A new name shows on the Catalog badge and every story in the series. ${VOICE}`,
    args: {
      series: seriesArg, name: z.string().trim().min(1).max(80).optional(), description: z.string().max(5000).optional(),
      tone: z.string().max(2000).optional(), features: z.string().max(2000).optional(),
    },
    plan: async (k, a) => {
      const s = pickSeries((await catalogue(k)).series, a.series);
      const next = { name: a.name ?? s.name, description: a.description ?? s.description, tone: a.tone ?? s.tone, features: a.features ?? s.features };
      const lines = changed([
        { what: 'Name', from: s.name, to: next.name }, { what: 'Description', from: s.description, to: next.description },
        { what: 'Tone', from: s.tone, to: next.tone }, { what: 'Features', from: s.features, to: next.features },
      ]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      return { title: `Change what ${s.name} says`, lines, calls: [{ method: 'PUT', path: `/product-stories/series/${s.series}`, body: { ...next, baseUpdatedAt: s.updatedAt } }] };
    },
  }),
  change({
    name: 'write_story', title: 'Write a product story', area: 'Products and stories', who: MARKETING, may: opensMarketing,
    about: 'Writes or rewrites the words of a product\'s story. A new story is saved as a draft, for Marketing to add photos and publish.',
    hint: `Read get_story first. An item with the same name is rewritten, a new name is added, and the rest stay. Send only the texts that change. Never invent a material, size, warranty or price: ask. ${VOICE}`,
    args: {
      product: productArg,
      items: z.array(z.object({
        item_name: z.string().trim().min(1).max(200).describe('For example Material, Seat, Warranty'),
        heading: z.string().max(200).optional().describe('One short line'),
        short_text: z.string().max(20_000).optional().describe('One or two sentences customers can read at a glance'),
        read_more_text: z.string().max(20_000).optional().describe('Opens when someone taps Read more'),
      }).strict()).min(1).max(20),
    },
    plan: async (k, a) => {
      const p = pickProduct((await catalogue(k)).products, a.product);
      const c: StoryContent = p.story?.content ?? contentSchema.parse({ draft: true });
      const items = [...c.items];
      const lines: Line[] = [];
      for (const w of a.items) {
        const i = items.findIndex((x) => same(x.name, w.item_name));
        const was = items[i] ?? { id: crypto.randomUUID(), name: w.item_name, h: '', t: '', f: '', two: false, b1: '', b2: '', m: null, p1: null, pics: [] };
        const now = { ...was, h: w.heading ?? was.h, t: w.short_text ?? was.t, f: w.read_more_text ?? was.f };
        const words = changed([
          { what: `${was.name}, heading`, from: was.h, to: now.h }, { what: `${was.name}, short text`, from: was.t, to: now.t }, { what: `${was.name}, read more text`, from: was.f, to: now.f },
        ]);
        if (i < 0 && !words.length) throw new Refusal(`There are no words for ${was.name} yet. Give it a heading or a text.`);
        lines.push(...words);
        if (i < 0) items.push(now); else items[i] = now;
      }
      if (!lines.length) throw new Refusal('Nothing to change: the story already says this.');
      const draft = { modelId: p.id, modelName: p.story?.modelName ?? p.name, category: p.category, content: { ...c, items } };
      return {
        title: `${p.story ? 'Change' : 'Write'} the story of ${p.name}`, lines,
        note: !p.story || c.draft ? 'It is a draft: customers do not see it until Marketing publishes it.' : 'This story is live: sales and customers see the new words at once.',
        calls: [p.story
          ? { method: 'PUT', path: `/product-stories/${p.story.id}`, body: { ...draft, baseUpdatedAt: p.story.updatedAt } }
          : { method: 'POST', path: '/product-stories', body: draft }],
      };
    },
  }),
];
