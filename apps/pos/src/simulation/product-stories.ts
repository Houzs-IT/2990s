// Local-simulation stand-in for 2990's /product-stories API. Starts empty, as the
// live one does. Never calls fetch.

type Row = Record<string, any>;
const KEY = '2990:mobile-simulation:product-stories:v1';
const load = (): { stories: Row[]; lists: Row } => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '') as { stories: Row[]; lists: Row }; } catch { return { stories: [], lists: {} }; }
};
const store = load();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* memory still works */ } };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});

export function resetProductStories(): void { store.stories = []; store.lists = {}; keep(); }

/** `canEdit` mirrors the server: anyone reads and shares, Marketing writes. */
export function productStoriesDispatch(path: string, method: string, body: Row, canEdit: boolean): Response | null {
  if (!path.startsWith('/product-stories')) return null;
  const rest = path.slice('/product-stories'.length);
  if (rest === '' && method === 'GET') return json({ stories: store.stories, lists: store.lists });
  const open = /^\/public\/([01])-(.+)$/.exec(rest);
  if (open) {
    const s = store.stories.find((x) => x.id === open[2]);
    if (!s || s.content.draft) return json({ error: 'not_found', reason: 'This link is no longer open.' }, 404);
    const homes = s.content.homesOn ? s.content.homes.filter((h: Row) => h.ok && h.photo) : [];
    return json({ story: { modelName: s.modelName, category: s.category, series: s.series, price: open[1] === '1' ? s.series * 1000 + 1990 : null, content: { ...s.content, homes } } });
  }
  const share = /^\/([^/]+)\/shares$/.exec(rest);
  if (share && method === 'POST') {
    const token = `${body.showPrice ? 1 : 0}-${share[1]}`;
    return json({ token, url: `${location.origin}/story/${token}` });
  }
  if (!canEdit) return json({ error: 'forbidden', reason: 'Only Marketing can change a product story.' }, 403);
  if (rest === '/lists') { store.lists[body.category] = body.groups; keep(); return json({ ok: true }); }
  if (rest === '/media/model') return json({ key: body.photo, kind: 'image' });
  if (rest === '/media') return json({ error: 'demo', reason: 'Uploading is off in the simulation.' }, 400);
  const id = rest.slice(1);
  const was = store.stories.find((s) => s.id === id);
  if (was && body.baseUpdatedAt !== was.updatedAt) return json({ error: 'changed', reason: 'Someone else saved this story after you opened it. Reopen it to see their changes.' }, 409);
  const { baseUpdatedAt: _, ...draft } = body;
  const story = { ...draft, id: was?.id ?? `demo-story-${store.stories.length + 1}`, updatedAt: new Date().toISOString(), updatedByName: 'Marketing' };
  store.stories = [story, ...store.stories.filter((s) => s.id !== story.id)];
  keep();
  return json({ story });
}
