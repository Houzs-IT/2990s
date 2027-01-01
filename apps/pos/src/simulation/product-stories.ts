// Local-simulation stand-in for 2990's /product-stories API. Starts empty, as the
// live one does. Never calls fetch.
//
//   localStorage['2990:simulation:marketing-view'] = 'on'
//     as it is once Marketing View writes the stories (migration 0241): here they are only
//     read, with specifications and customers' homes (marketing-view.ts), and an Atelier
//     design's price is typed in SKU Master.

import { forCustomers } from '@2990s/shared/pos/story-homes';
import { WRITTEN_ELSEWHERE, canOpen, visibleHomes, type SpecLine, type StoryContent } from '@2990s/shared/pos/story-model';
import { models } from './fixtures';
import { TOLD_SERIES, toldStories } from './marketing-view';

type Row = Record<string, any>;
interface Store { stories: Row[]; lists: Row; series: Row[]; seriesOf: Record<string, number>; prices?: Record<string, number> }
// v2: the four series, and which one a product is in (0236).
const KEY = '2990:mobile-simulation:product-stories:v2';
const series = (n: number, name: string, description: string): Row => ({ series: n, name, description, tone: '', features: '', updatedAt: '2026-12-25T00:00:00.000Z', updatedByName: null });
const empty = (): Store => ({
  stories: [], lists: {}, seriesOf: {},
  series: [
    series(0, 'Non-series', ''),
    series(1, "2990's Signature", "2990's Signature is the collection that carries our name. It brings together the designs that define how we make furniture: timeless in design, made for everyday living, and built to the same 2990's standard."),
    series(2, "2990's Beyond", "2990's Beyond is a collection of designs that take one idea further.\n\nEvery piece comes with a distinct feature, so you know exactly where its character lies."),
    series(3, "2990's Atelier", '/əˈtɛlieɪ/ — the private studio where a design is first imagined, then shaped by hand.\nThe Atelier is our most considered work.'),
  ],
});
const load = (): Store => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '') as Store; } catch { return empty(); }
};
const store = load();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* memory still works */ } };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});

export function resetProductStories(): void { Object.assign(store, empty()); keep(); }

const fromMarketing = (): boolean => { try { return localStorage.getItem('2990:simulation:marketing-view') === 'on'; } catch { return false; } };
const SPEC = [{ name: 'Frame', text: 'Solid wood' }, { name: 'Foam', text: 'High density, 35 kg per cubic metre' }, { name: 'Warranty', text: 'Ten years on the frame, two on the foam' }];
/** Every sofa has them, story or no story. */
const specs = (): Record<string, SpecLine[]> => (fromMarketing() ? Object.fromEntries(models.filter((m) => m.category === 'SOFA').map((m) => [m.id, SPEC])) : {});
const ownPrice = (s: Row): number | null => (fromMarketing() ? store.prices?.[s.modelId] ?? null : s.content.price);

const stories = (): Row[] => (fromMarketing() ? toldStories() : store.stories);
const seriesOf = (): Record<string, number> => (fromMarketing() ? { ...TOLD_SERIES, ...store.seriesOf } : store.seriesOf);
const stamp = (): string => `${stories().length} ${stories().map((s) => s.updatedAt).sort().at(-1) ?? ''}`;

/** As the server sends it: a story follows its product's series. */
const wire = (s: Row): Row => ({ ...s, series: seriesOf()[s.modelId] ?? 0, content: { ...s.content, price: ownPrice(s) } });
const PRICE = [null, 2990, 3990, 4990];

/** `canEdit` mirrors the server: anyone reads and shares, Marketing writes. */
export function productStoriesDispatch(path: string, method: string, body: Row, canEdit: boolean): Response | null {
  if (!path.startsWith('/product-stories')) return null;
  const rest = path.slice('/product-stories'.length);
  if (rest === '/stamp') return json({ stamp: stamp() });
  if (rest === '' && method === 'GET') return json({ ...store, stamp: stamp(), stories: stories().map(wire), seriesOf: seriesOf(), specs: specs(), prices: fromMarketing() ? store.prices ?? {} : {}, fromMarketing: fromMarketing() });
  const open = /^\/public\/([01])-(.+)$/.exec(rest);
  if (open) {
    const s = stories().find((x) => x.id === open[2]);
    if (!s || !canOpen(s.content as StoryContent)) return json({ error: 'not_found', reason: 'This link is no longer open.' }, 404);
    const homes = visibleHomes(s.content as StoryContent).map(forCustomers);
    const n = wire(s).series as number;
    const own = n === 3 ? ownPrice(s) : null;
    const price = open[1] === '1' ? { price: own ?? PRICE[n], priceFrom: n === 3 && !own } : { price: null, priceFrom: false };
    return json({ story: { modelName: s.modelName, category: s.category, series: n, seriesName: store.series.find((x) => x.series === n)?.name ?? '', ...price, spec: specs()[s.modelId] ?? [], content: { ...s.content, price: null, homes } } });
  }
  const share = /^\/([^/]+)\/shares$/.exec(rest);
  if (share && method === 'POST') {
    const token = `${body.showPrice ? 1 : 0}-${share[1]}`;
    return json({ token, url: `${location.origin}/story/${token}` });
  }
  if (!canEdit) return json({ error: 'forbidden', reason: 'Only Marketing can change a product story.' }, 403);
  const priced = /^\/models\/([^/]+)\/price$/.exec(rest);
  if (priced && !fromMarketing()) return json({ error: 'in_the_story', reason: 'This price is written in its story, in Marketing.' }, 409);
  if (priced) {
    const { [priced[1]!]: _was, ...others } = store.prices ?? {};
    store.prices = body.price === null ? others : { ...others, [priced[1]!]: body.price };
    keep();
    return json({ ok: true });
  }
  if (fromMarketing()) return json({ error: 'written_elsewhere', reason: WRITTEN_ELSEWHERE }, 409);
  if (rest === '/lists') { store.lists[body.category] = body.groups; keep(); return json({ ok: true }); }
  const member = /^\/models\/([^/]+)\/series$/.exec(rest);
  if (member) { store.seriesOf[member[1]!] = body.series; keep(); return json({ ok: true }); }
  const info = store.series.find((x) => rest === `/series/${x.series}`);
  if (info) {
    if (body.baseUpdatedAt !== info.updatedAt) return json({ error: 'changed', reason: 'Someone else saved this series after you opened it. Reopen it to see their changes.' }, 409);
    const { baseUpdatedAt: _, ...words } = body;
    Object.assign(info, words, { updatedAt: new Date().toISOString(), updatedByName: 'Marketing' });
    keep();
    return json({ series: info });
  }
  if (rest === '/media/model') return json({ key: body.photo, kind: 'image' });
  if (rest === '/media') return json({ error: 'demo', reason: 'Uploading is off in the simulation.' }, 400);
  const id = rest.slice(1);
  const was = store.stories.find((s) => s.id === id);
  if (was && body.baseUpdatedAt !== was.updatedAt) return json({ error: 'changed', reason: 'Someone else saved this story after you opened it. Reopen it to see their changes.' }, 409);
  const { baseUpdatedAt: _, series: chosen, ...draft } = body;
  if (chosen !== undefined) store.seriesOf[draft.modelId] = chosen;
  const story: Row = { ...draft, id: was?.id ?? `demo-story-${store.stories.length + 1}`, updatedAt: new Date().toISOString(), updatedByName: 'Marketing' };
  store.stories = [story, ...store.stories.filter((s) => s.id !== story.id)];
  keep();
  return json({ story: wire(story) });
}
