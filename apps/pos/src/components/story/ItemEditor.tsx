// One item: its words, its photos or videos, and beside them what customers will see.

import { useState, type CSSProperties } from 'react';
import { Fade, ICON, Icon, Pic, VideoBadge } from './parts';
import { LOOK, SANS, SERIF, coverOf, picsOf, positionNames, type Series, type StoryContent, type StoryItem, type StoryMedia } from './story-model';
import { Upload, field, label, line, text } from './editor-parts';

const square: CSSProperties = { width: 46, height: 46, padding: 0, border: '1px solid #CFC4AE', borderRadius: 10, background: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' };
const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 };
const PREVIEW: Record<Series, { bg: string; fg: string; line: string; seg: string; slot: string }> = {
  1: { bg: '#ECEAE5', fg: '#221F20', line: 'rgba(34,31,32,.18)', seg: 'rgba(255,255,255,.94)', slot: '#F8F7F4' },
  2: { bg: '#C3D2E3', fg: '#221F20', line: 'rgba(34,31,32,.18)', seg: 'rgba(255,255,255,.94)', slot: '#FFF9EB' },
  3: { bg: '#1B0A0D', fg: '#FFF9EB', line: 'rgba(255,249,235,.22)', seg: 'rgba(27,10,13,.9)', slot: '#34151A' },
};

export const ItemEditor = ({ item, content, series, change, first, last, onMove, onRemove, busy, onBusy, onError }: {
  item: StoryItem; content: StoryContent; series: Series; change: (f: (c: StoryContent) => StoryContent) => void; first: boolean; last: boolean;
  onMove: (by: number) => void; onRemove: () => void; busy: boolean; onBusy: (on: boolean) => void; onError: (m: string) => void;
}) => {
  const [tab, setTab] = useState<1 | 2>(1);
  const [pos, setPos] = useState<1 | 2>(2);
  /* What the last delete took, until something else is chosen or added. */
  const [gone, setGone] = useState<{ m: StoryMedia; pics: StoryMedia[]; at: Pick<StoryItem, 'm' | 'p1'>; main: boolean } | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const k = LOOK[series];
  const p = PREVIEW[series];
  const set = (v: Partial<StoryItem>) => change((c) => ({ ...c, items: c.items.map((x) => (x.id === item.id ? { ...x, ...v } : x)) }));
  const side = item.two ? pos : 2;
  const own = side === 1 ? item.p1 : item.m;
  const cover = coverOf(content);
  const names = [item.b1, item.b2] as const;
  const nameOf = (n: 1 | 2) => names[n - 1]!.trim() || `Button ${n} name`;
  /* Only this item's own: no other item's photo shows, changes or goes with it. */
  const mine = picsOf(item);
  const pick = (x: StoryItem, m: StoryMedia | null): StoryItem => ({ ...x, pics: picsOf(x), ...(side === 1 ? { p1: m } : { m }) });
  const edit = (f: (x: StoryItem) => StoryItem) => change((c) => ({ ...c, items: c.items.map((x) => (x.id === item.id ? f(x) : x)) }));
  const choose = (m: StoryMedia | null) => { setGone(null); edit((x) => pick(x, m)); };
  const added = (m: StoryMedia, index: number) => {
    setGone(null); setBrowsing(false);
    change((c) => ({
      ...c, photos: c.photos.some((y) => y.key === m.key) ? c.photos : [...c.photos, m],
      items: c.items.map((x) => (x.id !== item.id ? x : { ...(index === 0 ? pick(x, m) : x), pics: [...picsOf(x), ...(picsOf(x).some((y) => y.key === m.key) ? [] : [m])] })),
    }));
  };
  /* The product's other photos, offered only when asked for. */
  const elsewhere = [content.hero, ...content.photos, ...content.items.flatMap(picsOf)]
    .filter((m, i, l): m is StoryMedia => !!m && l.findIndex((y) => y?.key === m.key) === i && !mine.some((y) => y.key === m.key));
  const isMain = !!own && own.key === content.hero?.key;
  const removePhoto = (gonePhoto: StoryMedia) => {
    const { key } = gonePhoto;
    const shared = content.items.some((x) => x.id !== item.id && picsOf(x).some((m) => m.key === key));
    const main = !shared && content.hero?.key === key;
    setGone({ m: gonePhoto, pics: mine, at: { m: item.m, p1: item.p1 }, main });
    change((c) => ({
      ...c, photos: shared ? c.photos : c.photos.filter((m) => m.key !== key), hero: main ? null : c.hero,
      items: c.items.map((x) => {
        if (x.id !== item.id) return x;
        const pics = picsOf(x).filter((m) => m.key !== key);
        const next = (m: StoryMedia | null) => (m?.key === key ? pics[0] ?? null : m);
        return { ...x, pics, m: next(x.m), p1: next(x.p1) };
      }),
    }));
  };
  const undo = () => {
    if (!gone) return;
    change((c) => ({
      ...c, photos: c.photos.some((m) => m.key === gone.m.key) ? c.photos : [...c.photos, gone.m], hero: gone.main ? gone.m : c.hero,
      items: c.items.map((x) => (x.id === item.id ? { ...x, pics: gone.pics, ...gone.at } : x)),
    }));
    setGone(null);
  };
  const twoOn = () => { const [b1, b2] = positionNames(item.name); setPos(2); set({ two: true, b1: item.b1 || b1, b2: item.b2 || b2 }); };
  const area = (extra: CSSProperties): CSSProperties => ({ ...field, resize: 'none', lineHeight: 1.55, scrollbarWidth: 'thin', ...extra });

  const grid = (list: StoryMedia[], nameIt: (m: StoryMedia, i: number) => string, tap: (m: StoryMedia) => void, trash = false) => (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${item.two ? (series === 2 ? 6 : 4) : series === 2 ? 4 : 3}, minmax(0, 1fr))`, gap: item.two ? 8 : '14px 12px' }}>
      {list.map((m, i) => {
        const on = own?.key === m.key;
        return (
          <div key={m.key} style={{ position: 'relative', minWidth: 0 }}>
          <button type="button" onClick={() => tap(m)} aria-pressed={on} style={{ width: '100%', padding: 0, border: 0, background: 'transparent', color: '#221F20', font: `500 13px ${SANS}`, textAlign: 'center', cursor: 'pointer' }}>
            <span style={{ position: 'relative', display: 'block', height: item.two ? 56 : series === 2 ? 96 : 124, boxSizing: 'border-box', overflow: 'hidden', borderRadius: 10, border: `2px solid ${on ? '#A6471E' : '#E4DCCB'}`, background: '#F3E7CB', marginBottom: 5 }}><Pic m={m} still /><VideoBadge m={m} /></span>
            {nameIt(m, i)}
          </button>
          {trash && (
            <button type="button" onClick={() => removePhoto(m)} aria-label={`Delete ${nameIt(m, i)}`} title="Delete" style={{ position: 'absolute', top: 0, right: 0, width: 44, height: 44, padding: 0, border: 0, background: 'transparent', color: '#A6471E', display: 'flex', alignItems: 'flex-start', justifyContent: 'flex-end', cursor: 'pointer' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, margin: 6, borderRadius: 999, background: '#FFFFFF', boxShadow: '0 1px 4px rgba(34,31,32,.28)' }}><Icon d={ICON.trash} size={17} /></span>
            </button>
          )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <section style={{ background: '#FFFFFF', border: line, borderRadius: 16, padding: '16px 20px', minWidth: 0, minHeight: 0 }}>
        <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
            <div role="group" aria-label="What to edit" style={{ flex: 1, display: 'flex', gap: 26 }}>
              {([[1, 'Text'], [2, 'Photo / Video']] as const).map(([n, name]) => (
                <button key={n} type="button" onClick={() => setTab(n)} aria-pressed={tab === n} style={{ minHeight: 46, padding: 0, border: 0, borderBottom: `2px solid ${tab === n ? '#A6471E' : 'transparent'}`, background: 'transparent', color: tab === n ? '#221F20' : '#5C5455', font: `600 16px ${SANS}`, cursor: 'pointer' }}>{name}</button>
              ))}
            </div>
            <button type="button" onClick={() => onMove(-1)} disabled={first} aria-label="Move item up" title="Move item up" style={{ ...square, color: first ? '#8B8378' : '#221F20' }}><Icon d="M12 19V5M5 12l7-7 7 7" /></button>
            <button type="button" onClick={() => onMove(1)} disabled={last} aria-label="Move item down" title="Move item down" style={{ ...square, color: last ? '#8B8378' : '#221F20' }}><Icon d="M12 5v14M19 12l-7 7-7-7" /></button>
            <button type="button" onClick={onRemove} style={{ ...text, minHeight: 46, padding: '0 2px 0 10px' }}>Remove item</button>
          </div>

          {tab === 1 ? (
            <div style={{ display: 'flex', flex: 1, minHeight: 0, flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.55fr)', gap: 12 }}>
                <div style={stack}><label htmlFor="story-nm" style={label}>Item name</label><input id="story-nm" type="text" value={item.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} placeholder="For example, Material" style={{ ...field, fontWeight: 600 }} /></div>
                <div style={stack}><label htmlFor="story-hd" style={label}>Heading</label><input id="story-hd" type="text" value={item.h} maxLength={200} onChange={(e) => set({ h: e.target.value })} placeholder="One short line" style={field} /></div>
              </div>
              <div style={stack}><label htmlFor="story-sh" style={label}>Short text</label><textarea id="story-sh" rows={3} value={item.t} maxLength={20000} onChange={(e) => set({ t: e.target.value })} placeholder="One or two sentences customers can read at a glance" style={area({})} /></div>
              <div style={{ ...stack, flex: 1, minHeight: 0 }}><label htmlFor="story-fl" style={label}>Read more text</label><textarea id="story-fl" rows={4} value={item.f} maxLength={20000} onChange={(e) => set({ f: e.target.value })} placeholder="Opens when someone taps Read more" style={area({ flex: 1, minHeight: 0, lineHeight: 1.65 })} /></div>
            </div>
          ) : (
            <div style={{ display: 'flex', flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 }}>
                <div style={{ fontSize: 15, lineHeight: 1.5, color: '#5C5455' }}>{item.two ? 'Sales can tap to switch.' : 'Customers see one photo or video.'}</div>
                <div role="group" aria-label="Number of positions" style={{ flex: 'none', display: 'flex', padding: 3, borderRadius: 12, background: '#F3EDE0' }}>
                  {[false, true].map((two) => (
                    <button key={String(two)} type="button" onClick={() => (two ? twoOn() : set({ two: false }))} aria-pressed={item.two === two} style={{ minHeight: 44, padding: '0 14px', border: 0, borderRadius: 8, background: item.two === two ? '#221F20' : 'transparent', color: item.two === two ? '#FFF9EB' : '#221F20', font: `600 13px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}>{two ? 'Two positions' : 'One position'}</button>
                  ))}
                </div>
              </div>
              {item.two && (
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 12 }}>
                  {([1, 2] as const).map((n) => {
                    const m = n === 1 ? item.p1 : item.m;
                    return (
                      <div key={n} style={{ ...stack, minWidth: 0, padding: 12, border: `2px solid ${side === n ? '#A6471E' : '#E4DCCB'}`, borderRadius: 14, background: side === n ? '#FBEFE3' : '#FFFFFF' }}>
                        <label htmlFor={`story-b${n}`} style={{ fontSize: 13, fontWeight: 600 }}>Button {n}</label>
                        <input id={`story-b${n}`} type="text" value={names[n - 1]} maxLength={60} onChange={(e) => set(n === 1 ? { b1: e.target.value } : { b2: e.target.value })} onFocus={() => setPos(n)} placeholder="Button name" style={field} />
                        <button type="button" onClick={() => setPos(n)} aria-pressed={side === n} aria-label={`Choose the photo or video for button ${n}`} style={{ position: 'relative', marginTop: 4, width: '100%', height: 162, padding: 0, border: 0, borderRadius: 10, overflow: 'hidden', background: '#F3E7CB', cursor: 'pointer' }}>
                          {m ? <Pic m={m} still /> : <span style={{ color: '#221F20', font: `500 14px ${SANS}` }}>Your photo or video</span>}
                          <VideoBadge m={m} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 10 }}>
                  <div style={{ minWidth: 0, fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{item.two ? `Photo or video for ${names[side - 1]!.trim() || `button ${side}`}` : 'Choose a photo or video'}</div>
                  <Upload multiple plus busy={busy} onBusy={onBusy} onError={onError} onDone={added} style={{ flex: 'none', minHeight: 44, padding: '0 14px 0 10px', border: '1.5px dashed #B9AB90', borderRadius: 10, background: '#FFFFFF', color: '#A6471E', font: `600 14px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}>Upload photo or video</Upload>
                </div>
                {!mine.length && <p style={{ margin: 0, padding: '14px 0', fontSize: 15, lineHeight: 1.5, color: '#5C5455' }}>No photos for this item yet.</p>}
                {grid(mine, (m, i) => (m.key === content.hero?.key ? 'Main photo' : `${m.kind === 'video' ? 'Video' : 'Photo'} ${i + 1}`), (m) => choose(own?.key === m.key ? null : m), true)}
                {gone ? (
                  <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 8, fontSize: 14, color: '#5C5455' }}>
                    {gone.m.kind === 'video' ? 'Video' : 'Photo'} deleted<button type="button" onClick={undo} style={text}>Undo</button>
                  </div>
                ) : own?.kind === 'image' && !isMain && (
                  <button type="button" onClick={() => change((c) => ({ ...c, hero: own }))} style={{ ...text, marginTop: 8 }}>Make this the main photo</button>
                )}
                {elsewhere.length > 0 && (
                  <div style={{ marginTop: 14, borderTop: line, paddingTop: 4 }}>
                    <button type="button" onClick={() => setBrowsing(!browsing)} aria-expanded={browsing} style={{ ...text, color: '#221F20' }}>{browsing ? 'Hide other photos' : `Use a photo already in this product (${elsewhere.length})`}</button>
                    {browsing && grid(elsewhere, (m) => (m.key === content.hero?.key ? 'Main photo' : m.kind === 'video' ? 'Video' : 'Photo'), (m) => added(m, 0))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      <aside aria-label="Customers will see" style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
        <div style={{ flex: 1, minHeight: 0, borderRadius: 16, background: p.bg, color: p.fg, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div style={{ position: 'relative', height: 270, flex: 'none', overflow: 'hidden', background: p.slot }}>
            {own ? <Fade all={[item.m, item.two ? item.p1 : null]} now={own} alt="" slow={0.3} />
              : <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 40px', textAlign: 'center', fontSize: 14, lineHeight: 1.5 }}>{cover ? `No photo for this ${item.two ? 'button' : 'item'} yet. Until you add one, customers see the product’s ${content.hero ? 'main' : 'first'} photo.` : 'Your photo or video will appear here'}</div>}
            {item.two && (
              <div style={{ position: 'absolute', left: 12, right: 12, bottom: 12, display: 'flex', justifyContent: 'center' }}>
                <div role="group" aria-label="Buttons sales will see" style={{ display: 'flex', maxWidth: '100%', boxSizing: 'border-box', padding: 3, border: `1px solid ${p.line}`, borderRadius: 8, background: p.seg }}>
                  {([1, 2] as const).map((n) => {
                    const on = side === n;
                    return <button key={n} type="button" onClick={() => setPos(n)} aria-pressed={on} style={{ minWidth: 0, minHeight: 44, padding: '0 10px', border: 0, borderRadius: 6, background: on ? (series === 1 ? '#221F20' : k.segOn) : 'transparent', color: on ? (series === 3 ? '#1B0A0D' : '#FFFFFF') : series === 3 ? '#F6EADD' : '#221F20', font: `500 13px ${SANS}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' }}>{nameOf(n)}</button>;
                  })}
                </div>
              </div>
            )}
          </div>
          <div tabIndex={0} role="region" aria-label="Preview text" style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', padding: '22px 24px' }}>
            <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{item.name || 'No name yet'}</div>
            {item.h && <h2 style={{ margin: '8px 0 0', fontFamily: SERIF, fontWeight: 400, fontSize: 24, letterSpacing: '-.01em', textWrap: 'balance', lineHeight: 1.3, overflowWrap: 'anywhere' }}>{item.h}</h2>}
            <p style={{ margin: '8px 0 0', textWrap: 'pretty', fontSize: 15, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{item.t || 'Your text will appear here.'}</p>
          </div>
          <div style={{ flex: 'none', margin: '0 24px', padding: '14px 0 16px', borderTop: `1px solid ${p.line}`, fontSize: 13 }}>Preview of what customers will see</div>
        </div>
      </aside>
    </>
  );
};
