// The Product story rules every screen shares: what counts as filled in, which
// customer photos may be shown, how the long page arranges itself, and the look
// of each series. One copy, so the editor, the sales view, the long page, the
// link, the PDF and the AI Connector can never disagree. Pure: no React, no fetch.

export interface StoryMedia {
  key: string; kind: 'image' | 'video'; dur?: number;
  /** The same photo about 640 pixels wide, to be there while the large one comes. */
  small?: string;
}
export interface StoryItem {
  id: string; name: string; h: string; t: string; f: string;
  two: boolean; b1: string; b2: string;
  /** null = the main photo. With two positions, `p1` is button 1's and `m` button 2's. */
  m: StoryMedia | null; p1: StoryMedia | null;
  /** This item's own photos and videos, to choose from. Read it with `picsOf`. */
  pics?: StoryMedia[];
}
export type SectionLayout = 'text' | 'wide' | 'left' | 'right';
export interface StorySection {
  id: string; own?: 'text' | 'pic'; h: string; t: string; m: StoryMedia | null;
  lay: SectionLayout; tint: boolean; hide: boolean;
}
/** What the customer's own order says of the sofa in the photo. Marketing View sends it, and any of it
 *  may be missing. How it is read: story-homes.ts. */
export interface HomeFacts {
  /** The compartments from the sofa's left end to its right, by their POS codes: 2A(LHF), L(RHF). */
  parts?: string[];
  /** "2A + L" */
  layout?: string;
  /** "L-shape", "3-seater", "2-seater", "Corner" */
  shape?: string;
  /** "28"; "24/28" for a sofa in two; a sofa made in one size may say "Flat". */
  seatSize?: string;
  /** "EM-05", and "EM-05 Rosewood" */
  fabricCode?: string; colour?: string;
  leg?: string;
  /** "Condo", "Landed" … */
  homeType?: string; town?: string;
  /** "2026-11" */
  deliveredMonth?: string;
}
export interface StoryHome {
  id: string; no: number; photo: StoryMedia | null; area: string; lay: string; say: string;
  /** Marketing chose to use the photo; `okBy` and `okAt` say who, and when. */
  ok: boolean; okBy: string | null; okAt: string | null;
  facts?: HomeFacts;
}
export interface StoryContent {
  /** Saved as a draft: only Marketing sees it, until it is saved for sales. */
  draft?: boolean;
  /** An Atelier design's own price, in whole RM; null until it has one. */
  price: number | null;
  photos: StoryMedia[]; hero: StoryMedia | null; items: StoryItem[];
  /** null = arranged automatically. */
  sections: StorySection[] | null; homesOn: boolean; homes: StoryHome[];
}
/** 0 = Non-series: a product in none of the three. */
export type Series = 0 | 1 | 2 | 3;
/** What the customer screens draw. `price` null = not shown, `priceFrom` = where it
 *  starts; `seriesName` as it reads beside the logo, '' = none. */
export interface StoryView { modelName: string; category: string; series: Series; seriesName: string; price: number | null; priceFrom: boolean; spec: SpecLine[]; content: StoryContent }
/** One line of a product's specifications. They are written in Marketing View. */
export interface SpecLine { name: string; text: string }
/** To whoever still writes a story, a series or an item's name here: the database's own words (migration 0241). */
export const WRITTEN_ELSEWHERE = 'Written in Marketing View now.';

export const emptyContent = (): StoryContent => ({ draft: false, price: null, photos: [], hero: null, items: [], sections: null, homesOn: true, homes: [] });

/* ── categories ───────────────────────────────────────────────────────────── */

export const CATEGORIES: Array<[string, string, string]> = [
  ['SOFA', 'Sofa', 'sofas'], ['BEDFRAME', 'Bedframe', 'bedframes'], ['ACCESSORY', 'Accessory', 'accessories'],
  ['FABRIC_ACCESSORY', 'Sofa Accessory', 'sofa accessories'], ['MATTRESS', 'Mattress', 'mattresses'],
  ['DINING', 'Dining', 'dining sets'], ['SERVICE', 'Service', 'services'],
];
export const categoryLabel = (c: string): string => CATEGORIES.find(([k]) => k === c)?.[1] ?? c;
export const categoryPlural = (label: string): string => CATEGORIES.find(([, l]) => l === label)?.[2] ?? 'products';

/** What gets a story (owner 2026-12-22): sofas, mattresses, bedframes and dining. */
const STORY_CATEGORIES = ['Sofa', 'Mattress', 'Bedframe', 'Dining'];
/** Those, and any other a product with a story is in. */
export const storyCategories = (models: Array<{ category: string }>): string[] =>
  [...new Set([...STORY_CATEGORIES, ...models.map((m) => categoryLabel(m.category))])];

/** The Models a story is for: every one in use in these categories, on the POS
 *  shelf or not, plus any that already has a story, so its words can be reached. */
export const storyModels = <M extends { id: string; category: string; active?: boolean }>(
  models: M[], storied: Iterable<string> = [],
): M[] => {
  const has = new Set(storied);
  return models.filter((m) => has.has(m.id) || (m.active !== false && STORY_CATEGORIES.includes(categoryLabel(m.category))));
};

/** What the main button of a customer screen says. */
export const ctaFor = (label: string): string => {
  if (label === 'Bedframe' || label === 'Mattress') return 'Choose size';
  if (label === 'Dining') return 'Choose set';
  if (label === 'Accessory' || label === 'Sofa Accessory' || label === 'Service') return 'Add to order';
  return 'Choose layout';
};

export type SuggestionGroup = [string, string[]];
const INTRODUCTION: SuggestionGroup = ['Introduction', ['About', 'Featured', 'Background']];
/** Where a category's list starts, until Marketing saves its own. */
export const STARTING_LISTS: Record<string, SuggestionGroup[]> = {
  Sofa: [INTRODUCTION, ['Movement', ['Push back', 'Recliner', 'Incliner', 'Headrest', 'Footrest']], ['Comfort', ['Seat', 'Backrest', 'Armrest', 'Foam']], ['Material and build', ['Material', 'Colour', 'Frame', 'Legs']], ['Good to know', ['Size', 'Storage', 'Care', 'Warranty']]],
  Mattress: [INTRODUCTION, ['Feel and support', ['Feel', 'Springs', 'Foam', 'Edge support']], ['Material', ['Material', 'Cover']], ['Size', ['Size', 'Height']], ['Good to know', ['Care', 'Warranty']]],
  Bedframe: [INTRODUCTION, ['Design', ['Headboard', 'Colour', 'Legs']], ['Material and build', ['Material', 'Frame', 'Storage']], ['Good to know', ['Size', 'Care', 'Warranty']]],
  Accessory: [INTRODUCTION, ['Design', ['Colour', 'Shape']], ['Material', ['Material']], ['Good to know', ['Size', 'Care', 'Warranty']]],
  'Sofa Accessory': [INTRODUCTION, ['Comfort', ['Headrest', 'Armrest', 'Cushion']], ['Material', ['Material', 'Colour']], ['Good to know', ['Size', 'Fits which sofa', 'Care']]],
  Service: [INTRODUCTION, ['The service', ['What is included', 'How it works']], ['Good to know', ['Time needed', 'Area covered', 'Warranty']]],
  Dining: [INTRODUCTION, ['Table', ['Table top', 'Table legs']], ['Chairs', ['Chairs', 'Seat', 'Backrest']], ['Material', ['Material', 'Colour']], ['Good to know', ['Size', 'Care', 'Warranty']]],
};

/** Two positions come with button names when the item's name says which. */
export const positionNames = (name: string): [string, string] => {
  const t = name.toLowerCase();
  if (/head/.test(t)) return ['Headrest back', 'Headrest forward'];
  if (/push/.test(t)) return ['Upright', 'Pushed back'];
  if (/inclin/.test(t)) return ['Upright', 'Lowered'];
  if (/reclin|foot/.test(t)) return ['Upright', 'Reclined'];
  return ['', ''];
};

/* ── rules ────────────────────────────────────────────────────────────────── */

export const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** An item customers can see: it has a name and a short text. */
export const isFilled = (x: StoryItem): boolean => !!(x.name.trim() && x.t.trim());
export const filledItems = (c: StoryContent): StoryItem[] => c.items.filter(isFilled);
/** Ready for sales: not a draft, and at least one item customers can see. */
export const isReady = (c: StoryContent): boolean => !c.draft && c.items.some(isFilled);
/** Homes customers can see: the part is on, the photo is there, and Marketing uses it. */
export const visibleHomes = (c: StoryContent): StoryHome[] => (c.homesOn ? c.homes.filter((h) => h.ok && h.photo) : []);
/** Nothing is written of it, and there are customers' homes to look at. */
export const isPhotosOnly = (c: StoryContent): boolean => !c.draft && !c.items.some(isFilled) && visibleHomes(c).length > 0;
/** Sales and customers can open it: for its words, or for the homes alone. */
export const canOpen = (c: StoryContent): boolean => isReady(c) || isPhotosOnly(c);

/** Each item has photos of its own. A story saved before that has only its choices. */
export const picsOf = (x: StoryItem): StoryMedia[] =>
  [...(x.pics ?? []), x.p1, x.m].filter((m, i, l): m is StoryMedia => !!m && l.findIndex((y) => y?.key === m.key) === i);

/** The product's picture: the main photo, or until one is set the first photo an
 *  item uses. It opens the story, and stands in for an item with none chosen.
 *  Worked out, never written into an item: each item's own choice stays its own. */
export const coverOf = (c: StoryContent): StoryMedia | null =>
  c.hero ?? c.items.flatMap((x) => [x.m, x.two ? x.p1 : null]).find((m) => m?.kind === 'image') ?? null;

/** The long page's sections: the saved arrangement with every newer item added.
 *  Items on the cover's photo become text; the others alternate left and right. */
export const arrange = (c: StoryContent): StorySection[] => {
  const kept = (c.sections ?? []).filter((e) => e.own || c.items.some((x) => x.id === e.id));
  let pics = kept.filter((e) => e.lay === 'left' || e.lay === 'right').length;
  let words = 0;
  const cover = coverOf(c)?.key;
  const out = [...kept];
  for (const x of c.items) {
    if (kept.some((e) => e.id === x.id)) continue;
    const word = !x.m || x.m.key === cover;
    out.push({ id: x.id, h: '', t: '', m: null, lay: word ? 'text' : pics++ % 2 ? 'right' : 'left', tint: word && words++ % 2 === 0, hide: false });
  }
  return out;
};

export interface PageSection { id: string; lay: SectionLayout; tint: boolean; heading: string; text: string; media: StoryMedia | null; name: string }
/** The sections customers can see, in order. `editing` keeps an own section that
 *  is still empty, so it can be tapped and filled in. */
export const pageSections = (c: StoryContent, modelName: string, editing = false): PageSection[] =>
  arrange(c).flatMap((e): PageSection[] => {
    if (e.hide) return [];
    if (e.own) {
      const has = !!(e.h.trim() || e.t.trim() || e.m);
      if (!has && !editing) return [];
      const ask = editing && e.own === 'text';
      return [{ id: e.id, lay: e.lay, tint: e.tint, heading: e.h || (ask ? 'Your heading' : ''), text: e.t || (ask ? 'Your text' : ''), media: e.m, name: '' }];
    }
    const x = c.items.find((i) => i.id === e.id);
    if (!x || !isFilled(x)) return [];
    return [{
      id: e.id, lay: e.lay, tint: e.tint, name: x.name, media: x.m ?? coverOf(c),
      heading: x.h.trim() && !same(x.h, modelName) ? x.h : x.name, text: x.f.trim() || x.t.trim(),
    }];
  });

/** One shape for the "In real homes" gallery: an odd first photo is wide. */
export const homeSpan = (i: number, count: number): 1 | 2 => (count === 2 || (count % 2 === 1 && i === 0) ? 2 : 1);

export const videoLength = (dur?: number): string => {
  if (!dur) return '';
  const s = Math.max(1, Math.round(dur));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
/** The largest size at which one word fits its width. */
export const fitTitle = (title: string, max: number, width: number, min = 30): number => {
  const longest = Math.max(1, ...title.split(/\s+/).map((w) => w.length));
  return Math.max(min, Math.min(max, Math.floor(width / (longest * 0.62))));
};
export const money = (n: number): string => n.toLocaleString('en-MY');

/* ── the four series ──────────────────────────────────────────────────────── */

/** A series as Marketing writes it, at the top of the Product story list. */
export interface SeriesInfo { series: Series; name: string; description: string; tone: string; features: string; updatedAt: string; updatedByName: string | null }

/** In the order they are listed. */
export const SERIES: Series[] = [1, 2, 3, 0];
/** Where Atelier starts: every design has a price of its own (owner 2026-12-25). */
export const ATELIER_FROM = 4990;
/** What a story shows. Signature and Beyond are one price each, Non-series has
 *  none, and an Atelier design with no price of its own yet says "From". */
export const priceOf = (s: Series, c: StoryContent): Pick<StoryView, 'price' | 'priceFrom'> =>
  (s === 3 && c.price != null ? { price: c.price, priceFrom: false } : { price: [null, 2990, 3990, ATELIER_FROM][s] ?? null, priceFrom: s === 3 });
const FIRST_NAMES: Record<Series, string> = { 0: 'Non-series', 1: "2990's Signature", 2: "2990's Beyond", 3: "2990's Atelier" };
export const seriesName = (list: readonly SeriesInfo[] | undefined, s: Series): string => list?.find((x) => x.series === s)?.name || FIRST_NAMES[s];
/** The name without the brand: "2990's Beyond" is "Beyond" beside the 2990 logo. */
export const shortName = (name: string): string => name.replace(/^2990\W?s\s+/i, '');
/** What a story calls its series. A product in none has nothing to call it. */
export const storySeries = (s: Series, name: string): string => (s ? shortName(name) : '');
/** "Signature BOOQIT", or only the product's name. */
export const fullName = (v: StoryView): string => [v.seriesName, v.modelName].filter(Boolean).join(' ');
/** Signature's layout, its message beside the photo. A product in no series has it too. */
export const isPlain = (s: Series): boolean => s < 2;

export interface Look {
  bg: string; fg: string; soft: string; line: string; slot: string; brand: string; series: string;
  /** Heading weight, and the corner of buttons and of pictures. */
  weight: 300 | 400; radius: number; round: number;
  outline: string; ctaBg: string; ctaFg: string; ctaLine: string; underline: string; scroll: string;
  segOn: string; segOnFg: string; segFg: string; segBg: string; segLine: string; segRadius: number; segIn: number;
  homesBg: string; pageBg: string; tint: string; h2: number; body: number; lead: number; fade: string; wash: string;
}
const PLAIN: Look = {
  bg: '#F8F7F4', fg: '#161616', soft: '#5A5856', line: '#CBC8C1', slot: '#DAD8D3', brand: '#161616', series: '#161616',
  weight: 400, radius: 999, round: 16, outline: '#161616', ctaBg: '#161616', ctaFg: '#F8F7F4', ctaLine: '#161616', underline: '#161616', scroll: '#8B8883',
  segOn: '#161616', segOnFg: '#F8F7F4', segFg: '#161616', segBg: 'rgba(255,255,255,.9)', segLine: '#CBC8C1', segRadius: 999, segIn: 999,
  homesBg: '#ECEAE5', pageBg: '#F8F7F4', tint: '#ECEAE5', h2: 42, body: 18, lead: 1.65, fade: '', wash: '',
};
export const LOOK: Record<Series, Look> = {
  0: PLAIN,
  1: PLAIN,
  2: {
    bg: '#C3D2E3', fg: '#12233D', soft: '#34496A', line: '#93ABC8', slot: '#B1C5DC', brand: '#1F4488', series: '#1F4488',
    weight: 400, radius: 8, round: 12, outline: '#1F4488', ctaBg: '#1F4488', ctaFg: '#FFFFFF', ctaLine: '#1F4488', underline: '#1F4488', scroll: '#7F98B8',
    segOn: '#1F4488', segOnFg: '#FFFFFF', segFg: '#12233D', segBg: 'rgba(255,255,255,.9)', segLine: '#93ABC8', segRadius: 12, segIn: 8,
    homesBg: '#DCE6F1', pageBg: '#E9F0F7', tint: '#C3D2E3', h2: 42, body: 18, lead: 1.65,
    fade: 'linear-gradient(90deg, #C3D2E3 0%, rgba(195,210,227,.92) 32%, rgba(195,210,227,0) 46%)',
    wash: 'linear-gradient(90deg, #C3D2E3 0%, #C3D2E3 36%, rgba(195,210,227,0) 56%)',
  },
  3: {
    bg: '#1B0A0D', fg: '#F6EADD', soft: '#D6BDB4', line: '#6E3D42', slot: '#34151A', brand: '#F6EADD', series: '#DDC18A',
    weight: 300, radius: 3, round: 0, outline: '#F6EADD', ctaBg: '#DDC18A', ctaFg: '#1B0A0D', ctaLine: '#F6EADD', underline: '#DDC18A', scroll: '#6E3D42',
    segOn: '#F6EADD', segOnFg: '#1B0A0D', segFg: '#F6EADD', segBg: 'rgba(27,10,13,.86)', segLine: '#6E3D42', segRadius: 4, segIn: 2,
    homesBg: '#1B0A0D', pageBg: '#1B0A0D', tint: '#2C1216', h2: 36, body: 16, lead: 1.8,
    fade: 'linear-gradient(90deg, #1B0A0D 0%, rgba(27,10,13,.92) 32%, rgba(27,10,13,0) 46%)',
    wash: 'linear-gradient(90deg, #1B0A0D 0%, #1B0A0D 36%, rgba(27,10,13,0) 56%)',
  },
};
/** A light veil in the series' own colour behind the words on a cover, so they
 *  stay readable on any photo: [direction, colour, [where, how strong]...]. */
type Veil = Array<['down' | 'up', string, Array<[number, number]>]>;
const PLAIN_VEIL: Veil = [['down', '218,216,211', [[0, 0.9], [0.24, 0.6], [0.42, 0]]]];
export const VEIL: Record<Series, Veil> = {
  0: PLAIN_VEIL,
  1: PLAIN_VEIL,
  2: [['down', '195,210,227', [[0, 0.8], [0.24, 0.45], [0.4, 0]]], ['up', '195,210,227', [[0, 0.6], [0.16, 0]]]],
  3: [['down', '27,10,13', [[0, 0.5], [0.3, 0.3], [0.45, 0]]], ['up', '27,10,13', [[0, 0.55], [0.2, 0]]]],
};
export const veilCss = (s: Series): string =>
  VEIL[s].map(([dir, rgb, stops]) => `linear-gradient(${dir === 'down' ? 180 : 0}deg, ${stops.map(([at, a]) => `rgba(${rgb},${a}) ${at * 100}%`).join(', ')})`).join(', ');
/** What a cover is headed with: Signature leads with its message, the others with the name. */
export const leadOf = (series: Series, modelName: string, c: StoryContent): string =>
  (isPlain(series) && filledItems(c)[0]?.h.trim()) || modelName;

export const SERIF = 'Merriweather, Georgia, serif';
export const SANS = 'Poppins, system-ui, sans-serif';
export const MARK = 'Archivo, "Arial Black", sans-serif';
