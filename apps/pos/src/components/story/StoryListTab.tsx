// Marketing → Product story: every product, and whether it has its story yet.

import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { resolvePhotoUrl } from '../../lib/queries';
import type { ProductModelRow } from '../../lib/products/product-models-queries';
import type { Story } from '../../lib/product-story-api';
import { Pic } from './parts';
import { LOOK, SANS, SERIES, categoryLabel, coverOf, isReady, seriesName, type Series } from './story-model';
import css from './story.module.css';

type Status = 'all' | 'none' | 'ready';
const btn: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 44, boxSizing: 'border-box', padding: '0 18px', borderRadius: 999, fontSize: 14, fontWeight: 600, textDecoration: 'none', whiteSpace: 'nowrap' };
const Pill = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) => (
  <button type="button" onClick={onClick} aria-pressed={on} style={{ minHeight: 44, padding: '0 18px', borderRadius: 999, border: `1.5px solid ${on ? '#221F20' : '#CFC4AE'}`, background: on ? '#221F20' : 'transparent', color: on ? '#FFF9EB' : '#221F20', font: `600 14px ${SANS}`, cursor: 'pointer' }}>{children}</button>
);

/** The Model's own photo, as the Catalog shows it; one that cannot load reads as none. */
const ModelPhoto = ({ raw, name }: { raw: string | null; name: string }) => {
  const src = resolvePhotoUrl(raw);
  const [failed, setFailed] = useState<string | null>(null);
  return src && failed !== src
    ? <img src={src} alt={name} loading="lazy" onError={() => setFailed(src)} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
    : <span style={{ fontSize: 12, color: '#5C5455' }}>No photo yet</span>;
};

export const StoryListTab = ({ models, stories }: { models: ProductModelRow[]; stories: Story[] }) => {
  const [status, setStatus] = useState<Status>('all');
  const [series, setSeries] = useState<Series | 0>(0);
  const byModel = new Map(stories.map((s) => [s.modelId, s]));
  const rows = models.filter((m) => m.active !== false || byModel.has(m.id)).map((m) => {
    const story = byModel.get(m.id) ?? null;
    return { m, story, cover: story && coverOf(story.content), ready: !!story && isReady(story.content) };
  }).sort((a, b) => Number(!!b.story) - Number(!!a.story) || a.m.name.localeCompare(b.m.name));
  const ready = rows.filter((r) => r.ready).length;
  const shown = rows.filter((r) => (status === 'all' || r.ready === (status === 'ready')) && (!series || r.story?.series === series));
  const none = !rows.length ? 'No products yet.'
    : status === 'none' ? (series ? 'Every product in this series has its info.' : 'Every product has its info.')
      : series ? 'No product in this series yet.' : 'No product has its info yet.';

  return (
    <div className={css.root} style={{ color: '#221F20' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, margin: '0 0 14px' }}>
        <div role="group" aria-label="Status" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Pill on={status === 'all'} onClick={() => setStatus('all')}>{`All ${rows.length}`}</Pill>
          <Pill on={status === 'none'} onClick={() => setStatus('none')}>{`No info yet ${rows.length - ready}`}</Pill>
          <Pill on={status === 'ready'} onClick={() => setStatus('ready')}>{`Ready ${ready}`}</Pill>
        </div>
        <div role="group" aria-label="Series" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Pill on={!series} onClick={() => setSeries(0)}>All series</Pill>
          {SERIES.map(([n]) => <Pill key={n} on={series === n} onClick={() => setSeries(n)}>{String(n * 1000 + 1990)}</Pill>)}
        </div>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, background: '#FFFFFF', border: '1px solid #E4DCCB', borderRadius: 16, overflow: 'hidden' }}>
        {shown.map(({ m, story, cover, ready: ok }) => (
          <li key={m.id} className={css.storyRow}>
            <div style={{ position: 'relative', height: 62, borderRadius: 10, background: story ? LOOK[story.series].slot : '#ECEAE5', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {cover ? <Pic m={cover} alt={m.name} still />
                : <ModelPhoto raw={m.photo_url} name={m.name} />}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{m.name}</div>
              <div style={{ fontSize: 14, color: '#5C5455' }}>{story ? seriesName(story.series) : categoryLabel(m.category)}</div>
            </div>
            <span style={{ fontSize: 14, fontWeight: 500, color: ok ? '#2F5D4F' : '#8A5300' }}>{ok ? 'Ready for sales' : 'No info yet'}</span>
            <div className={css.storyRowActions}>
              {ok && <Link to={`/product-story/${m.id}`} style={{ ...btn, border: '1.5px solid #CFC4AE', color: '#221F20' }}>See sales view</Link>}
              <Link to={`/marketing/story/${m.id}`} style={ok ? { ...btn, border: '1.5px solid #A6471E', color: '#A6471E' } : { ...btn, background: '#A6471E', color: '#FFF9EB' }}>{ok ? 'Edit info' : 'Add info'}</Link>
            </div>
          </li>
        ))}
        {!shown.length && <li style={{ padding: '28px 20px', fontSize: 15, color: '#5C5455' }}>{none}</li>}
      </ul>
    </div>
  );
};
