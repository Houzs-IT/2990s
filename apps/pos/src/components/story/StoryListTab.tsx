// Marketing → Product story: 2990's Collection, then every product with the
// series it is in and whether it has its story yet. Once Marketing View writes them,
// this only says what the tablets have.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { resolvePhotoUrl } from '../../lib/queries';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import { useSetSeries, type StoriesState } from '../../lib/product-story-api';
import { ProductPhoto } from '../ProductPhoto';
import { SeriesCards } from './SeriesCards';
import { Icon, Pic } from './parts';
import { field, label } from './editor-parts';
import { LOOK, SANS, SERIES, WRITTEN_ELSEWHERE, categoryLabel, categoryPlural, coverOf, isPhotosOnly, isReady, seriesName, storyCategories, type Series } from './story-model';
import css from './story.module.css';

type Status = 'all' | 'none' | 'photos' | 'draft' | 'ready';
/** 'photos': nothing is written of it yet, and customers' homes are there to show. */
const STATE: Record<Exclude<Status, 'all'>, [string, string]> = { none: ['No info yet', '#8A5300'], photos: ['Photos only', '#2F5D4F'], draft: ['Draft', '#5C5455'], ready: ['Ready for sales', '#2F5D4F'] };
const btn: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 44, boxSizing: 'border-box', padding: '0 18px', borderRadius: 999, fontSize: 14, fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap' };

/** One filter: its name, and what is chosen, opening to the list. A long list can be searched. */
const Drop = <T extends string | number>({ name, value, options, onChange, search = false, end = false }: {
  name: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void; search?: boolean; end?: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const now = options.find(([v]) => v === value)?.[1] ?? '';
  const found = options.filter(([, t]) => t.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div ref={box} style={{ position: 'relative', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span aria-hidden="true" style={label}>{name}</span>
      <button ref={button} type="button" onClick={() => { setOpen(!open); setQ(''); }} aria-expanded={open} aria-label={`${name}: ${now}`} style={{ ...field, padding: '0 14px', font: `600 15px ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{now}</span><Icon d="M6 9l6 6 6-6" />
      </button>
      {open && (
        <div role="group" aria-label={name} className={css.dropMenu} style={end ? { right: 0 } : { left: 0 }}>
          {search && <input autoFocus type="search" aria-label={`Search ${name.toLowerCase()}`} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...field, flex: 'none', padding: '0 14px', marginBottom: 6 }} />}
          <div style={{ overflowY: 'auto', scrollbarWidth: 'thin' }}>
            {found.map(([v, t]) => (
              <button key={v} type="button" aria-pressed={v === value} onClick={() => { onChange(v); setOpen(false); button.current?.focus(); }} style={{ display: 'block', width: '100%', minHeight: 44, padding: '8px 12px', border: 0, borderRadius: 8, background: v === value ? '#F3E7CB' : 'transparent', color: '#221F20', font: `${v === value ? 600 : 500} 15px ${SANS}`, textAlign: 'left', overflowWrap: 'anywhere', cursor: 'pointer' }}>{t}</button>
            ))}
            {!found.length && <p style={{ margin: 0, padding: 12, fontSize: 14, color: '#5C5455' }}>Nothing with this name.</p>}
          </div>
        </div>
      )}
    </div>
  );
};

/** The category last looked at, so coming back from a product lands in the same place. */
let lastCategory = '';

/** The Model's own photo, as the Catalog shows it; one that cannot load reads as none. */
const ModelPhoto = ({ raw, name }: { raw: string | null; name: string }) => {
  const src = resolvePhotoUrl(raw);
  const [failed, setFailed] = useState<string | null>(null);
  return src && failed !== src
    ? <ProductPhoto src={src} alt={name} loading="lazy" onError={() => setFailed(src)} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
    : <span style={{ fontSize: 12, color: '#5C5455' }}>No photo yet</span>;
};

export const StoryListTab = ({ models, state, toast }: { models: ProductModelRow[]; state: StoriesState; toast: (t: string) => void }) => {
  const [status, setStatus] = useState<Status>('all');
  const [series, setSeries] = useState<Series | 'all'>('all');
  const [cat, setCat] = useState(lastCategory);
  const [model, setModel] = useState('');
  const pickCat = (c: string) => { lastCategory = c; setCat(c); setModel(''); };
  const byModel = new Map(state.stories.map((s) => [s.modelId, s]));
  const seriesOf = (m: ProductModelRow): Series => state.seriesOf[m.id] ?? 0;
  const nameOf = (n: Series) => seriesName(state.series, n);
  const all = models.filter((m) => m.active !== false || byModel.has(m.id));
  const inCat = all.filter((m) => !cat || categoryLabel(m.category) === cat);
  const rows = inCat.filter((m) => !model || m.id === model).map((m) => {
    const story = byModel.get(m.id) ?? null;
    return { m, of: seriesOf(m), story, cover: story && coverOf(story.content), is: (!story ? 'none' : story.content.draft ? 'draft' : isReady(story.content) ? 'ready' : isPhotosOnly(story.content) ? 'photos' : 'none') as Exclude<Status, 'all'> };
  }).sort((a, b) => Number(!!b.story) - Number(!!a.story) || a.m.name.localeCompare(b.m.name));
  const count = (s: Status) => rows.filter((r) => r.is === s).length;
  const shown = rows.filter((r) => (status === 'all' || r.is === status) && (series === 'all' || r.of === series));
  const none = !rows.length ? (cat ? `No ${categoryPlural(cat)} yet.` : 'No products yet.')
    : status === 'draft' ? 'No drafts here.'
    : status === 'none' ? (series !== 'all' ? 'Every product in this series has its info.' : cat ? 'Every product here has its info.' : 'Every product has its info.')
      : status === 'all' && series === 0 ? 'Every product here is in a series.'
      : series !== 'all' ? 'No product in this series yet.' : cat ? 'No product here has its info yet.' : 'No product has its info yet.';

  const save = useSetSeries();
  const put = async (m: ProductModelRow, to: Series) => {
    try {
      await save.mutateAsync({ modelId: m.id, modelName: m.name, series: to });
      toast(`${m.name} is now in ${nameOf(to)}`);
    } catch (e) { toast(`${m.name} was not changed. ${e instanceof Error ? e.message : 'Please try again.'}`); }
  };

  const onlyRead = !!state.fromMarketing;

  return (
    <div className={css.root} style={{ color: '#221F20' }}>
      {onlyRead && <p role="note" style={{ margin: '0 0 20px', padding: '14px 18px', borderRadius: 12, background: '#F3EDE0', fontSize: 15, lineHeight: 1.5 }}>{WRITTEN_ELSEWHERE} What is published there is on the tablets within two minutes.</p>}
      <SeriesCards list={state.series} count={(n) => all.filter((m) => seriesOf(m) === n).length} toast={toast} onlyRead={onlyRead} />
      <div className={css.drops}>
        <Drop name="Category" value={cat} onChange={pickCat} options={[['', 'All categories'], ...storyCategories(models).map((t): [string, string] => [t, t])]} />
        <Drop name="Model" value={model} onChange={setModel} search options={[['', 'All models'], ...[...inCat].sort((a, b) => a.name.localeCompare(b.name)).map((m): [string, string] => [m.id, m.name])]} />
        <Drop name="Status" value={status} onChange={setStatus} options={[['all', `All (${rows.length})`], ['none', `No info yet (${count('none')})`], ...(count('photos') ? [['photos', `Photos only (${count('photos')})`] as [Status, string]] : []), ['draft', `Draft (${count('draft')})`], ['ready', `Ready (${count('ready')})`]]} />
        <Drop<Series | 'all'> name="Series" value={series} onChange={setSeries} end options={[['all', 'All series'], ...SERIES.map((n): [Series, string] => [n, `${nameOf(n)} (${rows.filter((x) => x.of === n).length})`])]} />
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, background: '#FFFFFF', border: '1px solid #E4DCCB', borderRadius: 16, overflow: 'hidden' }}>
        {shown.map(({ m, of, cover, is }) => (
          <li key={m.id} className={css.storyRow}>
            <div className={css.storyRowPhoto} style={{ position: 'relative', height: 62, borderRadius: 10, background: cover ? LOOK[of].slot : '#ECEAE5', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {cover ? <Pic m={cover} alt={m.name} still />
                : <ModelPhoto raw={m.photo_url} name={m.name} />}
            </div>
            <div className={css.storyRowName}>
              <div style={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{m.name}</div>
              <div style={{ fontSize: 14, color: '#5C5455' }}>{categoryLabel(m.category)}</div>
            </div>
            <div className={css.storyRowSeries}>
              {onlyRead ? <span style={{ fontSize: 15, ...(of ? { fontWeight: 600 } : { color: '#5C5455' }) }}>{nameOf(of)}</span> : <select aria-label={`Series of ${m.name}`} value={of} onChange={(e) => void put(m, Number(e.target.value) as Series)}
                style={{ ...field, padding: '0 10px', cursor: 'pointer', ...(of ? { fontWeight: 600 } : { color: '#5C5455' }) }}>
                {SERIES.map((n) => <option key={n} value={n}>{nameOf(n)}</option>)}
              </select>}
            </div>
            <div className={css.storyRowState} style={{ fontSize: 14, fontWeight: 500, color: STATE[is][1] }}>{STATE[is][0]}</div>
            <div className={css.storyRowActions}>
              {(is === 'ready' || is === 'photos') && <Link to={`/product-story/${m.id}`} style={{ ...btn, border: '1.5px solid #CFC4AE', color: '#221F20' }}>Sales view</Link>}
              {!onlyRead && <Link to={`/marketing/story/${m.id}`} style={is !== 'none' ? { ...btn, border: '1.5px solid #A6471E', color: '#A6471E' } : { ...btn, background: '#A6471E', color: '#FFF9EB' }}>{is !== 'none' ? 'Edit info' : 'Add info'}</Link>}
            </div>
          </li>
        ))}
        {!shown.length && <li style={{ padding: '28px 20px', fontSize: 15, color: '#5C5455' }}>{none}</li>}
      </ul>
    </div>
  );
};
