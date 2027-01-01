// 2990's Collection, above the Product story list (owner 2026-12-25): the four
// series, each in its own story's colours. A card opens what is written about
// the series: its name, description, tone and features. Once Marketing View writes
// them (`onlyRead`), a card only says it.

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { useSaveSeries } from '../../lib/product-story-api';
import { field, heading, label, line, quiet } from './editor-parts';
import { LOOK, SANS, SERIES, SERIF, type Series, type SeriesInfo } from './story-model';
import css from './story.module.css';

export const SeriesCards = ({ list, count, toast, onlyRead = false }: { list: SeriesInfo[]; count: (s: Series) => number; toast: (t: string) => void; onlyRead?: boolean }) => {
  const [open, setOpen] = useState<SeriesInfo | null>(null);
  const from = useRef<HTMLButtonElement | null>(null);
  const close = () => { setOpen(null); from.current?.focus(); };
  return (
    <section aria-label="2990's Collection">
      <h2 style={{ ...heading, fontSize: 22 }}>2990's Collection</h2>
      <div className={css.series}>
        {SERIES.flatMap((n) => list.find((x) => x.series === n) ?? []).map((x) => {
          const k = LOOK[x.series];
          const n = count(x.series);
          const style = x.series ? { background: k.bg, color: k.fg, borderColor: k.line } : { background: 'transparent', color: '#221F20', borderColor: '#CFC4AE' };
          const card = (
            <>
              <span style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere', fontFamily: SERIF, fontSize: 18, lineHeight: 1.3, color: x.series ? k.series : 'inherit' }}>{x.name}</span>
                {!onlyRead && <Pencil size={16} strokeWidth={1.75} aria-hidden="true" style={{ flex: 'none' }} />}
              </span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{n} {n === 1 ? 'product' : 'products'}</span>
              <span className={css.twoLines} style={{ fontSize: 14, lineHeight: 1.45, color: x.series ? k.soft : '#5C5455' }}>
                {x.description.trim() || (x.series ? 'No description yet' : 'Products that are not in a series')}
              </span>
            </>
          );
          return onlyRead ? <div key={x.series} className={css.seriesCard} style={{ ...style, cursor: 'default' }}>{card}</div> : (
            <button key={x.series} type="button" className={css.seriesCard} aria-label={`Edit ${x.name}`} onClick={(e) => { from.current = e.currentTarget; setOpen(x); }} style={style}>{card}</button>
          );
        })}
      </div>
      {open && <SeriesDialog key={open.series} info={open} onClose={close} onSaved={(name) => { close(); toast(`${name} saved`); }} />}
    </section>
  );
};

const SeriesDialog = ({ info, onClose, onSaved }: { info: SeriesInfo; onClose: () => void; onSaved: (name: string) => void }) => {
  const [v, setV] = useState({ name: info.name, description: info.description, tone: info.tone, features: info.features });
  const [error, setError] = useState('');
  const save = useSaveSeries();
  const id = useId();
  /* On the dialog, not in a field: opening it to read brings up no keyboard. */
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.focus(); }, []);

  type Key = keyof typeof v;
  const same = (Object.keys(v) as Key[]).every((k) => v[k] === info[k]);
  const keep = async (e: FormEvent) => {
    e.preventDefault();
    const name = v.name.trim();
    if (!name) { setError('Give this series a name.'); return; }
    if (same) { onClose(); return; }
    try {
      await save.mutateAsync({ ...info, ...v, name });
      onSaved(name);
    } catch (x) { setError(x instanceof Error ? x.message : 'Not saved. Please try again.'); }
  };
  const area = (key: Key, title: string, rows: number, max: number, hint?: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label htmlFor={`${id}-${key}`} style={label}>{title}</label>
      <textarea id={`${id}-${key}`} rows={rows} maxLength={max} placeholder={hint} value={v[key]} onChange={(e) => { setV({ ...v, [key]: e.target.value }); setError(''); }}
        style={{ ...field, resize: 'vertical', lineHeight: 1.55, scrollbarWidth: 'thin' }} />
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, boxSizing: 'border-box', padding: 24, background: 'rgba(34,31,32,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <form ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={(e) => void keep(e)}
        onKeyDown={(e) => { if (e.key === 'Escape' && same) onClose(); }}
        style={{ width: 'min(680px, 100%)', maxHeight: '100%', borderRadius: 16, background: '#FFFFFF', color: '#221F20', outline: 'none', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <h2 id={`${id}-title`} style={{ ...heading, flex: 'none', padding: '20px 24px 14px', borderBottom: line }}>{info.name}</h2>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor={`${id}-name`} style={label}>Name</label>
            <input id={`${id}-name`} maxLength={80} value={v.name} onChange={(e) => { setV({ ...v, name: e.target.value }); setError(''); }} style={field} />
          </div>
          {area('description', 'Description', 9, 5000)}
          {area('tone', 'Tone', 2, 2000, 'How it should feel and sound')}
          {area('features', 'Features', 3, 2000, 'What sets it apart')}
        </div>
        <div style={{ flex: 'none', padding: '14px 24px', borderTop: line, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
          <span role={error ? 'alert' : undefined} style={{ flex: '1 1 200px', minWidth: 0, fontSize: 14, lineHeight: 1.45, color: error ? '#8F3A16' : '#5C5455', overflowWrap: 'anywhere' }}>
            {error || (info.updatedByName ? `Last saved by ${info.updatedByName}` : '')}
          </span>
          <button type="button" onClick={onClose} style={{ ...quiet, padding: '0 18px' }}>Cancel</button>
          <button type="submit" disabled={save.isPending} style={{ ...quiet, minWidth: 92, background: '#221F20', borderColor: '#221F20', color: '#FFF9EB', font: `600 14px ${SANS}` }}>{save.isPending ? 'Saving' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
};
