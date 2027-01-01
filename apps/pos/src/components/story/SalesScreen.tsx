// The sales view (version A): the product's items as an opening list, its photo
// beside them, then its specifications, and "In real homes" last.

import { useState, type CSSProperties } from 'react';
import { homeCaption } from '@2990s/shared/pos/story-homes';
import { Brand, Fade, ICON, Pic, Positions, Price, Stage, outlined, see, solid } from './parts';
import { SpecList } from './SpecList';
import { LOOK, SANS, SERIF, coverOf, ctaFor, filledItems, fitTitle, fullName, homeSpan, isPlain, leadOf, same, visibleHomes, type StoryView } from './story-model';

export const SalesScreen = ({ view, startId, onBack, onPhoto, onFull, onChoose, onEdit }: {
  view: StoryView; startId?: string | null; onBack: () => void; onPhoto: () => void; onFull: () => void; onChoose?: () => void; onEdit?: () => void;
}) => {
  const { series, content, modelName } = view;
  const k = LOOK[series];
  const sig = isPlain(series);
  const items = filledItems(content);
  const cover = coverOf(content);
  const homes = visibleHomes(content);
  const [open, setOpen] = useState<string | null>(() => (items.some((x) => x.id === startId) ? startId ?? null : items[0]?.id ?? null));
  const [second, setSecond] = useState(true);
  const [reading, setReading] = useState(false);
  const atHomes = open === 'homes' && homes.length > 0;
  const item = items.find((x) => x.id === open) ?? null;
  const read = reading && !!item?.f.trim();
  const now = (item?.two && !second ? item.p1 : item?.m) ?? cover;
  const lead = leadOf(series, modelName, content);
  const width = sig ? 428 : series === 3 ? 336 : 316;
  const rows = [
    ...items.map((x) => ({ id: x.id, name: x.name, h: x.h, t: x.t, more: !!x.f.trim() })),
    ...(view.spec.length ? [{ id: 'spec', name: 'Specifications', h: '', t: '', more: false }] : []),
    ...(homes.length ? [{ id: 'homes', name: 'In real homes', h: '', t: 'See how it looks in customers’ homes.', more: false }] : []),
  ];
  const pick = (id: string) => { setOpen(open === id ? null : id); setSecond(true); setReading(false); };
  const column: CSSProperties = { position: 'absolute', left: 48, top: 88, bottom: 36, display: 'flex', flexDirection: 'column' };

  const media = (
    <Fade all={[cover, ...items.flatMap((x) => [x.m, x.two ? x.p1 : null])]} now={now}
      alt={`${modelName}${item ? `, ${item.name}` : ''}`} slow={series === 3 ? 1.1 : 0.9} inset={sig ? 0 : 420} />
  );
  const gallery = (
    <div aria-label="In real homes" style={{ position: 'absolute', inset: 0, background: k.homesBg, ...see(atHomes), transition: 'opacity .5s ease, visibility .5s' }}>
      <div tabIndex={0} role="region" aria-label="Photos" style={{ position: 'absolute', left: sig ? 40 : 470, right: 48, top: 88, bottom: 36, overflowY: 'auto', scrollbarWidth: 'thin', scrollbarColor: `${k.scroll} transparent`, display: 'grid', gridTemplateColumns: '1fr 1fr', gridAutoRows: homes.length > 4 ? '290px' : 'minmax(0, 1fr)', gap: 18 }}>
        {homes.map((h, i) => (
          <figure key={h.id} style={{ margin: 0, minWidth: 0, minHeight: 0, gridColumn: `span ${homeSpan(i, homes.length)}`, display: 'flex', flexDirection: 'column' }}>
            <div style={{ position: 'relative', flex: 1, minHeight: 0, borderRadius: k.round, background: k.slot, overflow: 'hidden' }}>
              {h.photo && <Pic m={h.photo} alt={homeCaption(h) || `In real homes ${h.no}`} live={atHomes} />}
            </div>
            {homeCaption(h) && <figcaption style={{ flex: 'none', marginTop: 8, fontSize: 14, fontWeight: 500, lineHeight: 1.5, color: k.fg, overflowWrap: 'anywhere' }}>{homeCaption(h)}</figcaption>}
          </figure>
        ))}
      </div>
    </div>
  );
  const positions = (
    <div style={{ position: 'absolute', left: sig ? 0 : 470, right: sig ? 0 : 48, bottom: sig ? 32 : 36, display: 'flex', justifyContent: 'center', pointerEvents: 'none', ...see(!!item?.two), transition: 'opacity .5s ease, visibility .5s' }}>
      <div style={{ pointerEvents: 'auto' }}><Positions series={series} names={[item?.b1 ?? '', item?.b2 ?? '']} second={second} onPick={setSecond} /></div>
    </div>
  );

  return (
    <Stage bg={k.bg} fg={k.fg} label={`${modelName}, sales view`}>
      {sig ? (
        <div style={{ position: 'absolute', left: 520, right: 0, top: 0, bottom: 0, overflow: 'hidden', background: k.slot }}>{media}{positions}{gallery}</div>
      ) : (
        <>
          <div style={{ position: 'absolute', inset: 0, background: k.slot }}>{media}</div>
          <div style={{ position: 'absolute', inset: 0, background: k.fade, pointerEvents: 'none' }} />
          <div style={{ position: 'absolute', inset: 0, background: k.wash, pointerEvents: 'none', ...see(read), transition: 'opacity .5s ease, visibility .5s' }} />
          {gallery}
        </>
      )}
      <header style={{ position: 'absolute', left: 48, right: 48, top: 18, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', pointerEvents: 'none' }}>
        <span style={{ pointerEvents: 'auto' }}><Brand series={series} name={view.seriesName} onBack={read ? () => setReading(false) : onBack} /></span>
        {onEdit && (
          <button type="button" onClick={onEdit} style={{ pointerEvents: 'auto', minHeight: sig ? 46 : 44, cursor: 'pointer', color: k.fg, font: `500 15px ${SANS}`, whiteSpace: 'nowrap', ...(sig ? { padding: '0 14px', border: '1px solid #DAD8D3', borderRadius: 999, background: '#FFFFFF' } : { padding: 0, border: 0, background: 'transparent' }) }}>Edit info</button>
        )}
      </header>

      <div style={{ ...column, width, ...see(!read), transition: 'opacity .35s ease, visibility .35s' }}>
        {sig ? (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ minWidth: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{fullName(view)}</div>
              <Price series={series} amount={view.price} from={view.priceFrom} />
            </div>
            <h1 style={{ margin: '6px 0 0', fontFamily: SERIF, fontWeight: 400, fontSize: fitTitle(lead, 42, width), lineHeight: 1.2, letterSpacing: '-.01em', textWrap: 'balance', overflowWrap: 'anywhere' }}>{lead}</h1>
          </>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: '2px 16px' }}>
            <h1 style={{ margin: '0 0 0 -2px', fontFamily: SERIF, fontWeight: k.weight, fontSize: fitTitle(modelName, series === 3 ? 56 : 42, width), lineHeight: 1.2, letterSpacing: '-.02em', overflowWrap: 'anywhere' }}>{modelName}</h1>
            <Price series={series} amount={view.price} from={view.priceFrom} size={series === 3 ? 28 : 34} />
          </div>
        )}
        <nav aria-label="Features" style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', scrollbarColor: `${k.scroll} transparent`, marginTop: 22 }}>
          {rows.map((x) => {
            const on = open === x.id;
            return (
              <div key={x.id} style={{ borderTop: `1px solid ${k.line}` }}>
                <button type="button" onClick={() => pick(x.id)} aria-expanded={on} style={{ width: '100%', minHeight: 48, padding: '9px 2px 9px 0', border: 0, background: 'transparent', color: k.fg, opacity: on || !open ? 1 : 0.76, transition: 'opacity .4s ease', font: `500 18px ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{x.name}</span>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none' }}>
                    <path d={ICON.minus} /><path d="M12 5v14" style={{ transform: `scaleY(${on ? 0 : 1})`, transformOrigin: '12px 12px', transition: 'transform .45s cubic-bezier(.4, 0, .1, 1)' }} />
                  </svg>
                </button>
                <div style={{ display: 'grid', gridTemplateRows: on ? '1fr' : '0fr', transition: 'grid-template-rows .6s cubic-bezier(.4, 0, .1, 1)' }}>
                  <div style={{ minHeight: 0, overflow: 'hidden', paddingRight: 12, ...see(on), transition: `opacity .45s ease ${on ? '.15s' : '0s'}, visibility .6s` }}>
                    {x.h.trim() && !same(x.h, lead) && <h2 style={{ fontFamily: SERIF, fontSize: 25, letterSpacing: '-.01em', textWrap: 'balance', fontWeight: k.weight, lineHeight: 1.32, margin: '2px 0 10px', overflowWrap: 'anywhere' }}>{x.h}</h2>}
                    {x.id === 'spec' ? <SpecList spec={view.spec} series={series} />
                      : <p style={{ margin: 0, textWrap: 'pretty', fontSize: 16, lineHeight: 1.65, color: k.soft, overflowWrap: 'anywhere' }}>{x.t}</p>}
                    <div style={{ paddingBottom: 14 }}>
                      {x.more && <button type="button" onClick={() => setReading(true)} style={{ minHeight: 46, padding: 0, border: 0, background: 'transparent', color: k.fg, font: `500 15px ${SANS}`, textDecoration: 'underline', textDecorationColor: k.underline, textUnderlineOffset: 6, cursor: 'pointer' }}>Read more</button>}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          {!items.length && <p style={{ margin: 0, padding: '14px 0', borderTop: `1px solid ${k.line}`, fontSize: 16, lineHeight: 1.65, color: k.soft }}>Add text to at least one item and it will appear here.</p>}
        </nav>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, paddingTop: 16 }}>
          <button type="button" onClick={onPhoto} style={outlined(series)}>Photo view</button>
          <button type="button" onClick={onFull} style={outlined(series)}>Full story</button>
          <button type="button" onClick={onChoose} style={{ ...solid(series), gridColumn: '1 / -1' }}>{ctaFor(view.category)}</button>
        </div>
      </div>

      <section aria-label="Read more" style={{ ...column, width: sig ? 428 : 408, transform: `translateY(${read ? '0px' : '14px'})`, ...see(read), transition: 'opacity .5s ease, visibility .5s, transform .6s cubic-bezier(.4, 0, .1, 1)' }}>
        <div style={{ fontSize: 15, color: k.soft, marginTop: 16, overflowWrap: 'anywhere' }}>{item?.h.trim() ? item.name : ''}</div>
        <h2 style={{ margin: '6px 0 0', fontFamily: SERIF, fontSize: 36, letterSpacing: '-.01em', textWrap: 'balance', fontWeight: k.weight, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{item?.h.trim() || item?.name}</h2>
        <div tabIndex={read ? 0 : -1} style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', scrollbarColor: `${k.scroll} transparent`, margin: '18px 0 14px', paddingRight: 14, fontSize: 17, lineHeight: 1.75, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{item?.f}</div>
        <button type="button" onClick={onFull} style={{ flex: 'none', minHeight: 54, padding: 0, border: 0, borderTop: `1px solid ${k.line}`, background: 'transparent', color: k.fg, font: `500 15px ${SANS}`, textAlign: 'left', cursor: 'pointer' }}>Full story</button>
      </section>
      {!sig && positions}
    </Stage>
  );
};
