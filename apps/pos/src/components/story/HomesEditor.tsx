// "In real homes": photos from customers' homes. One is shown only when the part
// is on, the photo is there and the customer agreed (story-model visibleHomes).

import { useRef, type CSSProperties } from 'react';
import { Icon, ICON, Pic } from './parts';
import { SANS, type StoryContent, type StoryHome } from './story-model';
import { Upload, field, heading, line, said, text } from './editor-parts';

const lab: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, fontSize: 13, fontWeight: 600 };
const inp: CSSProperties = { ...field, minHeight: 44, padding: '8px 12px', font: `400 14px ${SANS}` };

export const HomesEditor = ({ content, change, busy, onBusy, onError }: {
  content: StoryContent; change: (f: (c: StoryContent) => StoryContent) => void; busy: boolean; onBusy: (on: boolean) => void; onError: (m: string) => void;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const { homes, homesOn } = content;
  const set = (id: string, v: Partial<StoryHome>) => change((c) => ({ ...c, homes: c.homes.map((h) => (h.id === id ? { ...h, ...v } : h)) }));
  const slot: CSSProperties = { position: 'relative', height: 132, borderRadius: 10, background: '#F3E7CB', overflow: 'hidden' };
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24 }}>
        <div>
          <h2 style={heading}>In real homes</h2>
          <p style={said}>Photos from customers’ homes, shown at the end of the story.</p>
        </div>
        <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 18 }}>
          <button type="button" role="switch" aria-checked={homesOn} onClick={() => change((c) => ({ ...c, homesOn: !c.homesOn }))} style={{ minHeight: 48, padding: 0, border: 0, background: 'transparent', color: '#221F20', font: `600 14px ${SANS}`, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap' }}>
            Show to customers
            <span aria-hidden="true" style={{ position: 'relative', flex: 'none', width: 50, height: 30, borderRadius: 999, background: homesOn ? '#2F5D4F' : '#8B8378', transition: 'background-color .2s ease' }}>
              <span style={{ position: 'absolute', left: 3, top: 3, width: 24, height: 24, borderRadius: '50%', background: '#FFFFFF', transform: `translateX(${homesOn ? '20px' : '0px'})`, transition: 'transform .2s ease' }} />
            </span>
          </button>
          <Upload multiple photosOnly busy={busy} onBusy={onBusy} onError={onError} style={{ flex: 'none', minHeight: 48, padding: '0 18px', border: '1.5px dashed #A6471E', borderRadius: 10, background: '#FFFFFF', color: '#A6471E', font: `600 14px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}
            onDone={(photo) => {
              change((c) => {
                const no = Math.max(0, ...c.homes.map((h) => h.no)) + 1;
                return { ...c, homes: [...c.homes, { id: crypto.randomUUID(), no, photo, area: '', lay: '', say: '', ok: false, okBy: null, okAt: null }] };
              });
              window.setTimeout(() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }), 60);
            }}>Upload photo</Upload>
        </div>
      </div>
      {!homesOn && <div role="status" style={{ flex: 'none', padding: '12px 16px', borderRadius: 10, background: '#F3EDE0', fontSize: 14, lineHeight: 1.5 }}>This part is off. Customers cannot see it on any page. Your photos are kept.</div>}
      <div ref={box} style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 14 }}>
          {homes.map((h) => (
            <div key={h.id} style={{ minWidth: 0, padding: 12, border: line, borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={slot}>{h.photo && <Pic m={h.photo} alt={`In real homes ${h.no}`} still />}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={lab}>Area<input type="text" value={h.area} maxLength={200} onChange={(e) => set(h.id, { area: e.target.value })} placeholder="Petaling Jaya" style={inp} /></label>
                <label style={lab}>Layout<input type="text" value={h.lay} maxLength={200} onChange={(e) => set(h.id, { lay: e.target.value })} placeholder="L shape" style={inp} /></label>
              </div>
              <label style={lab}>Customer’s own words (optional)<input type="text" value={h.say} maxLength={1000} onChange={(e) => set(h.id, { say: e.target.value })} placeholder="One sentence" style={inp} /></label>
              <button type="button" role="checkbox" aria-checked={h.ok} onClick={() => set(h.id, { ok: !h.ok })} style={{ minHeight: 48, padding: 0, border: 0, background: 'transparent', color: '#221F20', font: `500 14px/1.4 ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 'none', width: 24, height: 24, boxSizing: 'border-box', border: `2px solid ${h.ok ? '#2F5D4F' : '#8B8378'}`, borderRadius: 7, background: h.ok ? '#2F5D4F' : '#FFFFFF', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{h.ok && <Icon d={ICON.tick} size={15} w={3} />}</span>
                Customer agreed to public use
              </button>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTop: line, paddingTop: 4 }}>
                <span role="status" style={{ fontSize: 13, color: !h.ok ? '#8A5300' : homesOn ? '#2F5D4F' : '#5C5455' }}>{!h.ok ? 'Not shown yet' : homesOn ? 'Shown to customers' : 'Hidden'}</span>
                <button type="button" onClick={() => change((c) => ({ ...c, homes: c.homes.filter((x) => x.id !== h.id) }))} aria-label={`Remove In real homes ${h.no}`} style={{ ...text, flex: 'none', font: `600 13px ${SANS}` }}>Remove</button>
              </div>
            </div>
          ))}
        </div>
        {!homes.length && <p style={{ margin: 0, padding: '28px 0', fontSize: 15, color: '#5C5455' }}>No photos yet. This part stays hidden from customers.</p>}
      </div>
    </div>
  );
};
