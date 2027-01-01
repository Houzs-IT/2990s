// The Product story editor (back office UI 1): choose the product, add its items,
// write each one and give it photos, arrange the long page, then Save.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import { modelPhoto, useSaveList, useSaveStory, type StoriesState, type Story } from '../../lib/product-story-api';
import { AddItems } from './AddItems';
import { HomesEditor } from './HomesEditor';
import { ItemEditor } from './ItemEditor';
import { LayoutEditor } from './LayoutEditor';
import { SalesScreen } from './SalesScreen';
import { PhotoScreen } from './PhotoScreen';
import { Icon, ICON, Logo, Price, Stage } from './parts';
import {
  ATELIER_FROM, SANS, SERIES, STARTING_LISTS, categoryLabel, emptyContent, isFilled, money, picsOf, positionNames, priceOf, seriesName, shortName, storyCategories, storySeries, visibleHomes,
  type Series, type StoryContent, type StoryItem, type StoryMedia, type StoryView,
} from './story-model';
import { Choice, field, label, line, pill, quiet, text } from './editor-parts';

type Panel = 'item' | 'add' | 'homes';
type Over = null | 'sales' | 'photo' | 'homes' | 'long' | 'long-from-sales';
interface Doc { modelId: string; series: Series; content: StoryContent }

export const StoryEditor = ({ models, state, story, modelId, onLeave, onOpen }: {
  models: ProductModelRow[]; state: StoriesState; story: Story | null; modelId: string | null;
  onLeave: () => void; onOpen: (modelId: string) => void;
}) => {
  const seriesOf = (id: string): Series => state.seriesOf[id] ?? 0;
  const start = (): Doc => { const id = story?.modelId ?? modelId ?? ''; return { modelId: id, series: seriesOf(id), content: { ...emptyContent(), ...story?.content } }; };
  const [doc, setDoc] = useState<Doc>(start);
  /* The product's series as it was opened: only a change made here is saved. */
  const [seriesWas, setSeriesWas] = useState(doc.series);
  const [saved, setSaved] = useState(() => JSON.stringify(doc));
  const [base, setBase] = useState<{ id: string; at: string } | null>(story && { id: story.id, at: story.updatedAt });
  const model = models.find((m) => m.id === doc.modelId);
  const modelName = model?.name ?? (story?.modelId === doc.modelId ? story.modelName : '');
  const [cat, setCat] = useState(() => (model ? categoryLabel(model.category) : story?.category ?? 'Sofa'));
  const chosen = !!modelName && (model ? categoryLabel(model.category) : story?.category) === cat;
  const { content, series } = doc;

  const [cur, setCur] = useState<string | null>(content.items[0]?.id ?? null);
  const [panel, setPanel] = useState<Panel>('item');
  const [over, setOver] = useState<Over>(null);
  /* A short word clear of the buttons, gone after a moment. */
  const [told, setTold] = useState('');
  useEffect(() => {
    if (!told) return;
    const t = window.setTimeout(() => setTold(''), 5_000);
    return () => window.clearTimeout(t);
  }, [told]);
  const [picks, setPicks] = useState<string[]>([]);
  const [gone, setGone] = useState<{ at: number; x: StoryItem } | null>(null);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const save = useSaveStory();
  const saveList = useSaveList();

  const now = JSON.stringify(doc);
  const kept = now === saved && !!base;
  const draft = !!content.draft;
  const dirty = now !== saved;
  useEffect(() => {
    if (!dirty && !busy) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [dirty, busy]);

  /* A story with no photos starts with the one the product already has, as its main
     photo. On a new story that is not yet a change of Marketing's own to save. */
  const given = useRef<string | null>(null);
  const isNew = !base;
  const empty = !content.photos.length && !content.hero;
  const photoUrl = model?.photo_url ?? null;
  useEffect(() => {
    if (!photoUrl || !empty) return;
    let live = true;
    const id = doc.modelId;
    modelPhoto(photoUrl).then((m) => {
      if (!live) return;
      given.current = m.key;
      const add = (d: Doc): Doc => (d.modelId !== id || d.content.photos.length ? d : { ...d, content: { ...d.content, photos: [m], hero: m } });
      setDoc(add);
      if (isNew) setSaved((s) => JSON.stringify(add(JSON.parse(s) as Doc)));
    }, () => { /* No photo to start with: the editor asks for one, as before. */ });
    return () => { live = false; };
    // Once per product: a photo Marketing deletes must not come back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.modelId, photoUrl]);

  const change = (f: (c: StoryContent) => StoryContent) => setDoc((d) => ({ ...d, content: f(d.content) }));
  const at = content.items.findIndex((x) => x.id === cur);
  const item = content.items[at] ?? null;
  const show: Panel = panel === 'homes' ? 'homes' : panel === 'add' || !item ? 'add' : 'item';
  const groups = state.lists[cat] ?? STARTING_LISTS[cat] ?? [];
  const ready = content.homes.filter((h) => h.ok && h.photo).length;
  const wait = content.homesOn ? content.homes.length - ready : 0;
  const homesSay = !content.homesOn ? 'Off' : !content.homes.length ? 'None yet' : wait ? `${wait} not used yet` : `${visibleHomes(content).length} shown`;
  const view: StoryView = useMemo(() => ({
    spec: [],
    modelName: modelName || 'Product name', category: cat, series, seriesName: storySeries(series, seriesName(state.series, series)), ...priceOf(series, content), content,
  }), [modelName, cat, series, state.series, content]);

  const guard = (go: () => void) => { if (busy) setError('Please wait for the upload to finish.'); else if (dirty) setLeaving(() => go); else go(); };
  /** Save for sales, or as a draft that only Marketing sees. */
  const keep = async (asDraft: boolean): Promise<boolean> => {
    if (busy) { setError('Please wait for the upload to finish.'); return false; }
    if (!chosen) { setError('Choose a product first, then save.'); return false; }
    /* Only an Atelier design keeps a price of its own. */
    const own = series === 3 ? content.price : null;
    if (own != null && own < ATELIER_FROM) { setError(`The price starts from RM ${money(ATELIER_FROM)}.`); return false; }
    const next: Doc = { ...doc, content: { ...content, draft: asDraft, price: own } };
    try {
      const s = await save.mutateAsync({
        id: base?.id ?? null, baseUpdatedAt: base?.at ?? null,
        draft: { modelId: doc.modelId, modelName, category: cat, ...(series !== seriesWas ? { series } : {}), content: next.content },
      });
      change((c) => ({ ...c, draft: asDraft, ...(own === content.price ? {} : { price: own }) }));
      setDoc((d) => (d.series === series ? { ...d, series: s.series } : d)); setSeriesWas(s.series);
      setBase({ id: s.id, at: s.updatedAt }); setSaved(JSON.stringify({ ...next, series: s.series })); setError('');
      setTold(asDraft ? 'Saved as a draft. Sales cannot see it until you press Save.' : '');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not saved. Please try again.');
      return false;
    }
  };
  /** A product has one story: choosing another product opens that product's own.
   *  Only a story not saved yet, for a product with none, simply moves over. */
  const choose = (m: ProductModelRow) => {
    setMenu(false); setQ('');
    if (m.id === doc.modelId) return;
    if (!base && !state.stories.some((s) => s.modelId === m.id)) {
      // The last product's own photo does not move over with the words.
      const drop = (x: StoryMedia | null) => (x?.key === given.current ? null : x);
      setDoc((d) => {
        const photos = d.content.photos.filter((x) => x.key !== given.current);
        return {
          ...d, modelId: m.id, series: seriesOf(m.id),
          content: {
            ...d.content, photos, hero: drop(d.content.hero),
            items: d.content.items.map((x) => ({ ...x, m: drop(x.m), p1: drop(x.p1), pics: picsOf(x).filter((y) => y.key !== given.current) })), sections: d.content.sections?.map((e) => ({ ...e, m: drop(e.m) })) ?? null,
          },
        };
      });
      setSeriesWas(seriesOf(m.id));
    }
    else guard(() => onOpen(m.id));
  };
  const addItems = (names: string[]) => {
    const fresh = names.map((name): StoryItem => {
      const [b1, b2] = positionNames(name);
      return { id: crypto.randomUUID(), name, h: '', t: '', f: '', two: !!b1, b1, b2, m: null, p1: null };
    });
    change((c) => ({ ...c, items: [...c.items, ...fresh] }));
    setCur(fresh[0]?.id ?? null); setPanel('item'); setPicks([]); setGone(null);
  };
  const remove = () => {
    if (!item) return;
    const left = content.items.filter((x) => x.id !== item.id);
    change((c) => ({ ...c, items: c.items.filter((x) => x.id !== item.id) }));
    setCur(left[Math.min(at, left.length - 1)]?.id ?? null); setGone({ at, x: item });
  };
  const undo = () => {
    if (!gone) return;
    change((c) => { const l = [...c.items]; l.splice(gone.at, 0, gone.x); return { ...c, items: l }; });
    setCur(gone.x.id); setPanel('item'); setGone(null);
  };
  const move = (by: number) => change((c) => {
    const l = [...c.items];
    const b = at + by;
    if (b < 0 || b >= l.length) return c;
    [l[at], l[b]] = [l[b]!, l[at]!];
    return { ...c, items: l };
  });

  const notice = (
    <div role="status" style={{ position: 'fixed', zIndex: 1000, ...(over ? { top: 24, right: 24 } : { bottom: 40, left: '50%', transform: 'translateX(-50%)' }), width: 'max-content', maxWidth: 'calc(100vw - 48px)' }}>
      {told && <div style={{ boxSizing: 'border-box', padding: '14px 20px', borderRadius: 12, background: '#221F20', color: '#FFF9EB', font: `500 15px/1.5 ${SANS}`, boxShadow: '0 12px 32px rgba(34,31,32,.28)' }}>{told}</div>}
    </div>
  );
  /* The order button leaves the story, so in a preview it says so instead. */
  const noOrder = () => setTold('This is a preview. The button works when sales open the saved story from the Catalog.');
  if (over === 'sales' || over === 'photo' || over === 'homes') {
    return (
      <>
        {over === 'sales'
          ? <SalesScreen view={view} startId={cur} onBack={() => setOver(null)} onPhoto={() => setOver('photo')} onHomes={() => setOver('homes')} onFull={() => setOver('long-from-sales')} onChoose={noOrder} />
          : <PhotoScreen view={view} atHomes={over === 'homes'} onBack={() => setOver('sales')} onFull={() => setOver('long-from-sales')} onChoose={noOrder} />}
        {notice}
      </>
    );
  }

  const list = models.filter((m) => m.active !== false && categoryLabel(m.category) === cat && m.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const navRow = (on: boolean) => ({ flex: 'none', width: '100%', border: 0, background: on ? '#F3E7CB' : 'transparent', color: '#221F20', fontFamily: 'inherit', fontWeight: 400, textAlign: 'left', cursor: 'pointer' } as const);

  return (
    <Stage bg="#FFF9EB" fg="#221F20" label="Product story editor" minHeight={680}>
      <header style={{ flex: 'none', height: 68, boxSizing: 'border-box', padding: '0 28px', background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <Logo color="#A6471E" />
          <button type="button" onClick={() => guard(onLeave)} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, padding: 0, border: 0, background: 'transparent', color: '#221F20', font: `500 15px ${SANS}`, cursor: 'pointer' }}><Icon d="M19 12H5M12 19l-7-7 7-7" />Product story</button>
        </div>
        {show !== 'add' && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" onClick={() => setOver('long')} style={pill}>Preview long page</button>
            <button type="button" onClick={() => setOver('sales')} style={pill}>Sales view</button>
            {[true, false].map((d) => {
              const done = kept && draft === d;
              const saving = save.isPending && !!save.variables?.draft.content.draft === d;
              return (
                <button key={String(d)} type="button" disabled={save.isPending} onClick={() => void keep(d)} style={{ ...pill, minWidth: d ? 132 : 112, padding: '0 20px', borderColor: done ? '#2F5D4F' : '#221F20', background: done ? '#EAF1ED' : d ? 'transparent' : '#221F20', color: done ? '#2F5D4F' : d ? '#221F20' : '#FFF9EB', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  {done && <Icon d={ICON.tick} size={16} w={2.25} />}<span role="status">{saving ? 'Saving' : d ? (done ? 'Draft saved' : 'Save draft') : done ? 'Saved' : 'Save'}</span>
                </button>
              );
            })}
          </div>
        )}
      </header>

      <section aria-label="Product" style={{ flex: 'none', background: '#FFFFFF', borderBottom: line, padding: '2px 28px 16px', display: 'grid', gridTemplateColumns: '210px 172px minmax(0, 1fr) auto', gap: 18, alignItems: 'end' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="story-model" style={label}>Product name</label>
          <div onKeyDown={(e) => { if (e.key === 'Escape') setMenu(false); }} style={{ position: 'relative', zIndex: menu ? 30 : 'auto' }}>
            <button id="story-model" type="button" onClick={() => { setMenu(!menu); setQ(''); }} aria-expanded={menu} aria-label={`Product name: ${chosen ? modelName : 'Choose a model'}`} style={{ ...field, padding: '0 14px', color: chosen ? '#221F20' : '#5C5455', font: `600 15px ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{chosen ? modelName : 'Choose a model'}</span><Icon d="M6 9l6 6 6-6" />
            </button>
            {menu && (
              <>
                <div onClick={() => setMenu(false)} aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 39 }} />
                <div role="group" aria-label="Choose a model" style={{ position: 'absolute', left: 0, top: 'calc(100% + 6px)', zIndex: 40, width: 300, boxSizing: 'border-box', padding: 10, background: '#FFFFFF', border: '1px solid #CFC4AE', borderRadius: 14, boxShadow: '0 12px 32px rgba(34,31,32,.18)', color: '#221F20' }}>
                  <input type="search" aria-label="Search models" placeholder="Search models" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...field, padding: '0 14px' }} />
                  <div style={{ maxHeight: 288, overflowY: 'auto', marginTop: 8, display: 'flex', flexDirection: 'column', gap: 2, scrollbarWidth: 'thin' }}>
                    {list.map((m) => {
                      const on = chosen && m.id === doc.modelId;
                      return (
                        <button key={m.id} type="button" onClick={() => choose(m)} aria-pressed={on} style={{ flex: 'none', minHeight: 44, padding: '6px 12px', border: 0, borderRadius: 10, background: on ? '#FBEFE3' : 'transparent', color: '#221F20', font: `500 15px ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{m.name}</span>{on && <Icon d={ICON.tick} size={16} w={2.25} style={{ color: '#A6471E' }} />}
                        </button>
                      );
                    })}
                    {!list.length && <p style={{ margin: 0, padding: 12, fontSize: 14, color: '#5C5455' }}>No model with that name.</p>}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="story-cat" style={label}>Category</label>
          <select id="story-cat" value={cat} onChange={(e) => { setCat(e.target.value); setPicks([]); setMenu(false); }} style={field}>
            {[...new Set([...storyCategories(models), cat])].map((l) => <option key={l}>{l}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={label}>Series</div>
          <div role="group" aria-label="Series" style={{ display: 'flex', gap: 8 }}>
            {SERIES.map((n) => <Choice key={n} on={series === n} onClick={() => setDoc((d) => ({ ...d, series: n }))} style={{ flex: 1, minWidth: 0, minHeight: 46, padding: '0 10px', font: `600 14px ${SANS}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shortName(seriesName(state.series, n))}</Choice>)}
          </div>
        </div>
        {series === 3 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="story-price" style={label}>Price (RM)</label>
            <input id="story-price" type="text" inputMode="numeric" maxLength={9} value={content.price ?? ''} placeholder={`From ${money(ATELIER_FROM)}`}
              onChange={(e) => { const price = Number(e.target.value.replace(/\D/g, '').slice(0, 7)) || null; change((c) => ({ ...c, price })); }}
              style={{ ...field, width: 128, padding: '0 14px', font: `600 15px ${SANS}` }} />
          </div>
        ) : <div style={{ minWidth: 118, paddingBottom: 7 }}><Price series={series} amount={view.price} size={30} color="#A6471E" /></div>}
      </section>

      <div style={{ flex: 1, minHeight: 0, padding: '16px 28px 18px', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: `196px ${show === 'item' ? 'minmax(0, 1fr) 312px' : 'minmax(0, 1fr)'}`, gridTemplateRows: 'minmax(0, 1fr)', gap: 16 }}>
          <nav aria-label="Product items" style={{ minHeight: 0, background: '#FFFFFF', border: line, borderRadius: 16, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {content.items.map((x) => {
                const on = show === 'item' && x.id === cur;
                const ok = isFilled(x);
                return (
                  <button key={x.id} type="button" onClick={() => { setCur(x.id); setPanel('item'); setPicks([]); }} aria-pressed={on} style={{ ...navRow(on), minHeight: 50, padding: '7px 12px 7px 14px', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 15, fontWeight: on ? 600 : 500, overflowWrap: 'anywhere' }}>{x.name || 'No name yet'}</span>
                      {!ok && <span style={{ display: 'block', fontSize: 13, color: '#8A5300' }}>To fill in</span>}
                    </span>
                    {ok && <span role="img" aria-label="Text added" style={{ display: 'flex', color: '#2F5D4F' }}><Icon d={ICON.tick} size={16} w={2.25} /></span>}
                  </button>
                );
              })}
              {show === 'add' && picks.map((p) => (
                <div key={p} style={{ flex: 'none', boxSizing: 'border-box', minHeight: 56, padding: '7px 2px 7px 13px', border: '1.5px dashed #C58A6C', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{p}</span>
                    <span style={{ display: 'block', fontSize: 13, color: '#A6471E' }}>New</span>
                  </div>
                  <button type="button" onClick={() => setPicks(picks.filter((x) => x !== p))} aria-label={`Take out ${p}`} style={{ flex: 'none', width: 40, height: 44, padding: 0, border: 0, background: 'transparent', color: '#A6471E', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}><Icon d={ICON.cross} size={16} /></button>
                </div>
              ))}
            </div>
            {gone && (
              <div role="status" style={{ flex: 'none', padding: '10px 14px 4px', fontSize: 13, lineHeight: 1.4, color: '#5C5455', overflowWrap: 'anywhere' }}>
                {gone.x.name || 'Item'} removed
                <button type="button" onClick={undo} style={{ ...text, display: 'block', textDecoration: 'underline' }}>Undo</button>
              </div>
            )}
            {show !== 'add' && (
              <>
                <button type="button" onClick={() => { setPanel('homes'); setGone(null); }} aria-pressed={show === 'homes'} style={{ ...navRow(show === 'homes'), minHeight: 56, padding: '7px 12px 7px 14px', borderTop: line, borderRadius: show === 'homes' ? 12 : 0 }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: show === 'homes' ? 600 : 500 }}>In real homes</span>
                  <span style={{ display: 'block', fontSize: 13, color: wait ? '#8A5300' : '#5C5455' }}>{homesSay}</span>
                </button>
                <button type="button" onClick={() => { setPanel('add'); setPicks([]); setGone(null); }} style={{ flex: 'none', minHeight: 52, border: '1.5px solid #A6471E', borderRadius: 12, background: '#FFFFFF', color: '#A6471E', font: `600 15px ${SANS}`, cursor: 'pointer' }}>Add item</button>
              </>
            )}
          </nav>

          {show === 'item' && item ? (
            <ItemEditor key={item.id} item={item} content={content} series={series} change={change} first={at === 0} last={at === content.items.length - 1}
              onMove={move} onRemove={remove} busy={busy} onBusy={setBusy} onError={setError} />
          ) : (
            <section style={{ background: '#FFFFFF', border: line, borderRadius: 16, padding: '16px 20px', minWidth: 0, minHeight: 0 }}>
              {show === 'homes'
                ? <HomesEditor content={content} change={change} busy={busy} onBusy={setBusy} onError={setError} />
                : <AddItems key={cat} category={cat} items={content.items} groups={groups} picks={picks} onPicks={setPicks} onAdd={addItems}
                    onCancel={item ? () => { setPanel('item'); setPicks([]); } : null} onSaveList={async (g) => { await saveList.mutateAsync({ category: cat, groups: g }); }} />}
            </section>
          )}
        </div>
      </div>

      {(over === 'long' || over === 'long-from-sales') && (
        <LayoutEditor view={view} change={change} fromSales={over === 'long-from-sales'} busy={busy} onBusy={setBusy} onError={setError}
          onClose={() => setOver(over === 'long' ? null : 'sales')}
          onEditItem={(id) => { setCur(id); setPanel('item'); setOver(null); }} onEditHomes={() => { setPanel('homes'); setOver(null); }} />
      )}
      {notice}
      {error && (
        <div role="alert" style={{ position: 'absolute', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 70, maxWidth: 640, boxSizing: 'border-box', padding: '8px 8px 8px 20px', borderRadius: 14, background: '#221F20', color: '#FFF9EB', fontSize: 14, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{error}</span>
          <button type="button" onClick={() => setError('')} style={{ flex: 'none', minHeight: 44, padding: '0 14px', border: 0, borderRadius: 10, background: 'transparent', color: '#FFF9EB', font: `600 14px ${SANS}`, cursor: 'pointer' }}>Close</button>
        </div>
      )}
      {leaving && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 80, background: 'rgba(34,31,32,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div role="dialog" aria-modal="true" aria-label="Save before leaving?" onKeyDown={(e) => { if (e.key === 'Escape') setLeaving(null); }} style={{ width: 480, boxSizing: 'border-box', padding: 24, borderRadius: 16, background: '#FFFFFF' }}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Save before leaving?</h2>
            <p style={{ margin: '8px 0 20px', fontSize: 15, lineHeight: 1.5, color: '#5C5455' }}>What you changed is not saved yet.</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setLeaving(null)} style={quiet}>Keep editing</button>
              <button type="button" onClick={leaving} style={{ ...quiet, color: '#A6471E' }}>Leave without saving</button>
              <button type="button" autoFocus disabled={save.isPending} onClick={() => void keep(draft || !base).then((ok) => { if (ok) leaving(); else setLeaving(null); })} style={{ ...quiet, background: '#221F20', borderColor: '#221F20', color: '#FFF9EB' }}>{draft || !base ? 'Save draft' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}
    </Stage>
  );
};
