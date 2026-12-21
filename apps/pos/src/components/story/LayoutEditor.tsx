// The long page in the back office: the page as customers see it, and a panel to
// arrange it. Every change goes into the story's content; Save keeps it.

import { useRef, useState, type CSSProperties } from 'react';
import { useViewport } from './parts';
import { LongPage } from './LongPage';
import { SANS, arrange, isFilled, visibleHomes, type SectionLayout, type StoryContent, type StorySection, type StoryView } from './story-model';
import { Choice, Upload, dashed, field, line, small, text } from './editor-parts';

type Bar = [number, number, number, number, number];
/** The four little drawings: x, y, width, height, corner. The first big one is the picture. */
const LAYOUTS: Array<[SectionLayout, string, Bar[]]> = [
  ['text', 'Text only', [[4, 8, 18, 3, 1.5], [26, 8, 26, 3, 1.5], [26, 15, 26, 3, 1.5], [26, 22, 18, 3, 1.5]]],
  ['wide', 'Wide picture', [[4, 3, 48, 17, 2], [4, 25, 16, 3, 1.5], [26, 25, 26, 3, 1.5]]],
  ['left', 'Picture left', [[4, 4, 28, 24, 2], [37, 9, 15, 3, 1.5], [37, 16, 15, 3, 1.5], [37, 23, 10, 3, 1.5]]],
  ['right', 'Picture right', [[24, 4, 28, 24, 2], [4, 9, 15, 3, 1.5], [4, 16, 15, 3, 1.5], [4, 23, 10, 3, 1.5]]],
];
const input: CSSProperties = { ...field, minHeight: 44, padding: '9px 12px', font: `400 14px ${SANS}` };

export const LayoutEditor = ({ view, change, fromSales, onClose, onEditItem, onEditHomes, busy, onBusy, onError }: {
  view: StoryView; change: (f: (c: StoryContent) => StoryContent) => void; fromSales: boolean; onClose: () => void;
  onEditItem: (id: string) => void; onEditHomes: () => void; busy: boolean; onBusy: (on: boolean) => void; onError: (m: string) => void;
}) => {
  const { content } = view;
  const { w } = useViewport();
  const root = useRef<HTMLDivElement>(null);
  const [edit, setEdit] = useState(!fromSales);
  const sections = arrange(content);
  const [at, setAt] = useState<string | null>(sections[0]?.id ?? null);
  const [past, setPast] = useState<Array<StorySection[] | null>>([]);
  const i = sections.findIndex((e) => e.id === at);
  const sec = sections[i];
  const homes = visibleHomes(content);
  const itemOf = (e: StorySection) => content.items.find((x) => x.id === e.id);
  const nameOf = (e: StorySection) => (e.own ? e.h.trim() || (e.own === 'pic' ? 'Photo or video' : 'Text') : itemOf(e)?.name || 'No name yet');
  const waiting = (e: StorySection) => { const x = itemOf(e); return !e.own && !(x && isFilled(x)); };

  const store = (next: StorySection[] | null) => { setPast((p) => [...p, content.sections].slice(-30)); change((c) => ({ ...c, sections: next })); };
  /** Bring a section into view once the page has redrawn. */
  const show = (id: string) => window.setTimeout(() => {
    const box = root.current?.querySelector('[data-long]');
    const el = box?.querySelector(`[data-sec="${CSS.escape(id)}"]`);
    if (!box || !el) return;
    box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 40, behavior: 'smooth' });
  }, 60);
  const put = (v: Partial<StorySection>) => { if (sec) { store(sections.map((e) => (e.id === sec.id ? { ...e, ...v } : e))); show(sec.id); } };
  const step = (by: number) => {
    const b = i + by;
    if (!sec || b < 0 || b >= sections.length) return;
    const l = [...sections];
    [l[i], l[b]] = [l[b]!, l[i]!];
    store(l); show(sec.id);
  };
  const add = (own: 'text' | 'pic') => {
    const id = crypto.randomUUID();
    const l = [...sections];
    l.splice(i < 0 ? l.length : i + 1, 0, { id, own, h: '', t: '', m: null, lay: own === 'pic' ? 'wide' : 'text', tint: false, hide: false });
    store(l); setAt(id); show(id);
  };
  /* Typing is not one undo step per letter. */
  const type = (v: Partial<StorySection>) => change((c) => ({ ...c, sections: sections.map((e) => (e.id === at ? { ...e, ...v } : e)) }));
  const undo = () => { const was = past[past.length - 1]; if (was === undefined) return; setPast(past.slice(0, -1)); change((c) => ({ ...c, sections: was })); };

  const full = Math.max(1180, w);
  const zoom = edit ? (full - 330) / 1180 : 1;
  const row = (id: string, name: string, dim: boolean, state: string) => (
    <button key={id} type="button" aria-pressed={at === id} onClick={() => { setAt(id); show(id); }} style={{ flex: 'none', minHeight: 44, padding: '4px 12px', border: 0, borderRadius: 10, background: at === id ? '#F3E7CB' : 'transparent', color: dim ? '#6F665C' : '#221F20', font: `600 14px ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
      <span style={{ flex: 'none', fontWeight: 400, fontSize: 13, color: '#8A5300' }}>{state}</span>
    </button>
  );

  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, zIndex: 50, display: 'flex', flexDirection: 'column', background: '#FFF9EB', color: '#221F20' }}>
      <div style={{ flex: 'none', minHeight: 64, boxSizing: 'border-box', padding: '8px 20px', background: '#FFFFFF', borderBottom: line, display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0, paddingRight: 14 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Long page</div>
          <div role="status" style={{ fontSize: 13, color: '#5C5455', overflowWrap: 'anywhere' }}>{edit ? 'Tap a section to change how it looks.' : 'This is how customers will see it.'}</div>
        </div>
        {edit && <button type="button" onClick={undo} disabled={!past.length} style={{ ...small, color: past.length ? '#221F20' : '#8B8378' }}>Undo</button>}
        {edit && <button type="button" onClick={() => { store(null); setAt(null); }} style={small}>Arrange for me</button>}
        {!fromSales && <button type="button" onClick={() => setEdit(!edit)} style={small}>{edit ? 'Full-size preview' : 'Edit layout'}</button>}
        <button type="button" onClick={onClose} style={{ flex: 'none', minHeight: 44, padding: '0 20px', border: 0, borderRadius: 999, background: '#221F20', color: '#FFF9EB', font: `600 14px ${SANS}`, cursor: 'pointer' }}>{fromSales ? 'Back to sales view' : 'Back to editing'}</button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {edit && (
          <aside aria-label="Page layout" style={{ flex: 'none', width: 320, boxSizing: 'border-box', padding: '14px 14px 12px', display: 'flex', flexDirection: 'column', gap: 10, background: '#FFFFFF', borderRight: line, overflowY: 'auto', scrollbarWidth: 'thin' }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>Sections</div>
            <div style={{ flex: '1 0 140px', minHeight: 140, overflowY: 'auto', scrollbarWidth: 'thin', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {sections.map((e) => row(e.id, nameOf(e), e.hide || waiting(e), e.hide ? 'Hidden' : waiting(e) ? 'No text yet' : ''))}
              {homes.length > 0 && row('homes', 'In real homes', false, '')}
            </div>
            <div style={{ flex: 'none', display: 'flex', gap: 8 }}>
              <button type="button" onClick={() => add('text')} style={{ ...dashed, flex: 1 }}>Add text</button>
              <button type="button" onClick={() => add('pic')} style={{ ...dashed, flex: 1.4 }}>Add photo or video</button>
            </div>
            {at === 'homes' && homes.length > 0 && (
              <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 6, borderTop: line, paddingTop: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>In real homes</div>
                <div style={{ fontSize: 13, lineHeight: 1.5, color: '#5C5455' }}>Always the last section, before the price.</div>
                <button type="button" onClick={onEditHomes} style={{ ...text, alignSelf: 'flex-start' }}>Edit photos</button>
              </div>
            )}
            {sec && (
              <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 10, borderTop: line, paddingTop: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{nameOf(sec)}</div>
                {sec.own && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <input type="text" value={sec.h} maxLength={200} onChange={(e) => type({ h: e.target.value })} aria-label="Section heading" placeholder="Heading" style={input} />
                    <textarea rows={2} value={sec.t} maxLength={20000} onChange={(e) => type({ t: e.target.value })} aria-label="Section text" placeholder="Text" style={{ ...input, resize: 'none', lineHeight: 1.5, scrollbarWidth: 'thin' }} />
                  </div>
                )}
                <div role="group" aria-label="Section layout" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {LAYOUTS.map(([id, name, bars]) => (
                    <Choice key={id} on={sec.lay === id} onClick={() => put({ lay: id })} style={{ minHeight: 64, padding: '6px 4px 5px' }}>
                      <svg width="56" height="32" viewBox="0 0 56 32" fill="#8A6A52" aria-hidden="true" style={{ display: 'block', margin: '0 auto 2px' }}>
                        {bars.map(([x, y, bw, bh, r]) => <rect key={`${x}-${y}`} x={x} y={y} width={bw} height={bh} rx={r} opacity={r < 2 ? 0.55 : 1} />)}
                      </svg>{name}
                    </Choice>
                  ))}
                </div>
                <div role="group" aria-label="Section background" style={{ display: 'flex', gap: 8 }}>
                  <Choice on={!sec.tint} onClick={() => put({ tint: false })} style={{ flex: 1, minHeight: 44 }}>Plain</Choice>
                  <Choice on={sec.tint} onClick={() => put({ tint: true })} style={{ flex: 1, minHeight: 44 }}>Tinted background</Choice>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => step(-1)} style={small}>Move up</button>
                  <button type="button" onClick={() => step(1)} style={small}>Move down</button>
                  <div style={{ flex: 1 }} />
                  <button type="button" style={small} onClick={() => { if (sec.own) { store(sections.filter((e) => e.id !== sec.id)); setAt(null); } else put({ hide: !sec.hide }); }}>{sec.own ? 'Remove' : sec.hide ? 'Show' : 'Hide'}</button>
                </div>
                {!sec.own && <button type="button" onClick={() => onEditItem(sec.id)} style={{ ...text, alignSelf: 'flex-start' }}>Edit text, photo or video</button>}
                {sec.own && sec.lay !== 'text' && <Upload busy={busy} onBusy={onBusy} onError={onError} onDone={(m) => put({ m })} style={{ ...dashed, background: '#FFF9EB' }}>Upload photo or video</Upload>}
              </div>
            )}
          </aside>
        )}
        <div data-long="" tabIndex={0} role="region" aria-label="Long page" style={{ flex: 1, minWidth: 0, overflowX: 'hidden', overflowY: 'auto', scrollbarWidth: 'thin' }}>
          <div style={{ zoom }}>
            <LongPage view={view} editing={edit} selected={at} {...(edit ? { onPick: setAt } : {})}
              foot={<span style={{ fontSize: 15 }}>{edit ? 'End of the page' : ''}</span>} />
          </div>
        </div>
      </div>
    </div>
  );
};
