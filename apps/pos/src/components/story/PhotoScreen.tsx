// Photo view: one item at a time over its photo, chosen from the row below, and after them
// "In real homes". A product of which nothing is written yet has that alone.

import { useState, type CSSProperties, type ReactNode } from 'react';
import { HomesScreen, type HomeAction } from './HomesView';
import { Brand, Fade, Price, Stage, see, solid } from './parts';
import { LOOK, SANS, SERIF, coverOf, ctaFor, filledItems, fitTitle, isPlain, leadOf, veilCss, visibleHomes, type StoryItem, type StoryView } from './story-model';

export const PhotoScreen = ({ view, atHomes = false, homeAction, onBack, onFull, onChoose, top }: {
  view: StoryView; /** Open on the customers' homes. */ atHomes?: boolean; homeAction?: HomeAction; onBack: () => void; onFull: () => void; onChoose?: () => void;
  /** At the right of the brand. */ top?: ReactNode;
}) => {
  const { series, content, modelName } = view;
  const k = LOOK[series];
  /* It opens on the main photo and the name. A first item that has a photo or
     positions of its own keeps its own turn, after an opening. */
  const cover = coverOf(content);
  const filled = filledItems(content);
  const opening: StoryItem = { id: 'opening', name: modelName, h: '', t: '', f: '', two: false, b1: '', b2: '', m: null, p1: null };
  const some = visibleHomes(content).length > 0;
  const items = !filled[0] && some ? [] : filled[0] && (!filled[0].m || filled[0].m.key === cover?.key) && !filled[0].two ? filled : [opening, ...filled];
  /* By its id: the story can change under an open screen, and an item above this one may be gone. */
  const [open, setOpen] = useState('');
  const at = Math.max(0, items.findIndex((x) => x.id === open));
  const [wantHomes, setWantHomes] = useState(atHomes);
  const homes = some && (wantHomes || !items.length);
  const [second, setSecond] = useState(true);
  const [reading, setReading] = useState(false);
  const item = items[at];
  const read = reading && !!item?.f.trim();
  const first = at === 0;
  const sig = isPlain(series);
  const atelier = series === 3;
  const now = (item?.two && !second ? item.p1 : item?.m) ?? cover;
  const all = [cover, ...items.flatMap((x) => [x.m, x.two ? x.p1 : null])];
  const ground = atelier
    ? 'linear-gradient(90deg, rgba(27,10,13,.82) 0%, rgba(27,10,13,.55) 32%, rgba(27,10,13,0) 56%), linear-gradient(0deg, rgba(27,10,13,.95) 0%, rgba(27,10,13,.76) 12%, rgba(27,10,13,0) 32%)'
    : first ? veilCss(2) : 'linear-gradient(90deg, #C3D2E3 0%, rgba(195,210,227,.92) 36%, rgba(195,210,227,0) 52%)';
  const wash = atelier ? 'linear-gradient(90deg, #1B0A0D 0%, rgba(27,10,13,.96) 34%, rgba(27,10,13,0) 60%)' : 'linear-gradient(90deg, #C3D2E3 0%, #C3D2E3 42%, rgba(195,210,227,0) 64%)';
  const link: CSSProperties = { alignSelf: 'flex-start', flex: 'none', minHeight: 46, padding: 0, border: 0, background: 'transparent', color: k.fg, font: `500 16px ${SANS}`, textDecoration: 'underline', textDecorationColor: k.underline, textUnderlineOffset: 7, cursor: 'pointer' };
  const go = (id: string) => { setOpen(id); setSecond(true); setReading(false); setWantHomes(false); };
  const tab = (name: string, on: boolean, open: () => void, key: string) => (
    <button key={key} type="button" onClick={open} aria-pressed={on} style={{ flex: 'none', minHeight: atelier ? 44 : 48, padding: 0, border: 0, borderBottom: `${atelier ? 1 : 2}px solid ${on ? k.underline : 'transparent'}`, background: 'transparent', color: on ? k.fg : k.soft, font: `${atelier ? 400 : 500} ${atelier ? 15 : 16}px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap' }}>{name}</button>
  );
  /* Percentages, so a shorter screen moves the words up instead of into the row below. */
  const spot = (i: number): CSSProperties => {
    const base: CSSProperties = { position: 'absolute', bottom: 124, overflowY: 'auto', scrollbarWidth: 'none', display: 'flex', flexDirection: 'column' };
    if (atelier) return { ...base, left: 58, paddingLeft: 6, top: '23.2%', width: i ? 356 : 560, gap: 24 };
    if (sig) return { ...base, left: 64, top: i ? '18.3%' : '13.7%', width: 480, gap: 16 };
    return i ? { ...base, left: 64, top: '18.3%', width: 350, gap: 20 } : { ...base, left: 64, right: 64, top: '16.1%', textAlign: 'center' };
  };
  const plane: CSSProperties = { position: 'absolute', inset: 0 };

  return (
    <Stage bg={k.bg} fg={k.fg} label={`${modelName}, photo view`}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: atelier ? 0 : 92, overflow: 'hidden', background: k.slot }}>
        {sig ? (
          <>
            <div style={{ ...plane, ...see(first), transition: 'opacity .7s ease, visibility .7s' }}>
              {cover && <Fade all={[cover]} now={cover} alt={modelName} />}
              <div style={{ ...plane, background: veilCss(1), pointerEvents: 'none' }} />
            </div>
            <div style={{ ...plane, background: k.bg, ...see(!first), transition: 'opacity .7s ease, visibility .7s' }}>
              <div style={{ position: 'absolute', right: 0, top: 0, bottom: 0, left: 620, overflow: 'hidden', background: k.homesBg }}>
                <Fade all={all} now={first ? null : now} alt={item?.name ?? ''} />
              </div>
            </div>
          </>
        ) : (
          <>
            <Fade all={all} now={now} alt={`${modelName}${item ? `, ${item.name}` : ''}`} slow={atelier ? 1.1 : 0.9} inset={first && !atelier ? 0 : 420} />
            <div style={{ ...plane, background: ground, pointerEvents: 'none' }} />
            <div style={{ ...plane, background: wash, pointerEvents: 'none', ...see(read), transition: 'opacity .6s ease, visibility .6s' }} />
          </>
        )}
      </div>

      {items.map((x, i) => {
        const on = i === at && !read && !homes;
        const middle = series === 2 && !i;
        const title = i ? x.h.trim() || x.name : leadOf(series, modelName, content);
        return (
          <section key={x.id} style={{ ...spot(i), ...see(on), transition: `opacity .5s ease ${on ? '.2s' : '0s'}, visibility .5s ${on ? '.2s' : '0s'}`, pointerEvents: middle ? 'none' : 'auto' }}>
            {i === 0
              ? <h1 style={{ margin: atelier ? '0 0 4px -6px' : sig ? 0 : '0 0 6px', fontFamily: SERIF, fontWeight: k.weight, fontSize: atelier ? fitTitle(title, 136, 520, 44) : fitTitle(title, 56, sig ? 480 : 1000), lineHeight: atelier ? 1 : 1.2, letterSpacing: atelier ? '-.05em' : '-.01em', overflowWrap: 'anywhere' }}>{title}</h1>
              : <h2 style={{ margin: 0, fontFamily: SERIF, fontSize: atelier ? 44 : 42, letterSpacing: '-.01em', textWrap: 'balance', fontWeight: k.weight, lineHeight: atelier ? 1.22 : 1.2, overflowWrap: 'anywhere' }}>{title}</h2>}
            {(i > 0 || atelier) && x.t && <p style={{ margin: 0, maxWidth: atelier ? 356 : 'none', textWrap: 'pretty', fontSize: atelier ? 17 : 18, lineHeight: atelier ? 1.75 : 1.65, overflowWrap: 'anywhere' }}>{x.t}</p>}
            {x.two && (
              <div role="group" aria-label="Position" style={{ flex: 'none', display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: middle ? 'center' : 'flex-start', pointerEvents: 'auto' }}>
                {[x.b1, x.b2].map((n, j) => {
                  const sel = second === (j === 1);
                  return (
                    <button key={j} type="button" onClick={() => setSecond(j === 1)} aria-pressed={sel} style={{ minHeight: atelier ? 46 : 54, padding: '0 20px', borderRadius: k.radius, border: `1px solid ${atelier && !sel ? '#A58080' : k.outline}`, background: sel ? k.segOn : atelier ? 'transparent' : 'rgba(255,255,255,.9)', color: sel ? k.segOnFg : k.fg, font: `${atelier ? 400 : 600} ${atelier ? 15 : 16}px ${SANS}`, cursor: 'pointer', transition: 'background-color .5s ease, color .5s ease' }}>
                      {n.trim() || `Position ${j + 1}`}
                    </button>
                  );
                })}
              </div>
            )}
            {x.f.trim() && <button type="button" onClick={() => setReading(true)} style={{ ...link, pointerEvents: 'auto', ...(middle ? { alignSelf: 'center' } : {}) }}>Read more</button>}
          </section>
        );
      })}

      <section aria-label="Read more" style={{ position: 'absolute', boxSizing: 'border-box', left: 0, top: 0, bottom: atelier ? 124 : 92, width: sig ? 620 : 504, padding: sig ? '96px 64px 20px' : atelier ? '96px 0 0 64px' : '96px 0 20px 64px', display: 'flex', flexDirection: 'column', background: sig ? k.bg : 'transparent', ...see(read), transform: `translateY(${read ? '0px' : '14px'})`, transition: `opacity .5s ease ${read ? '.2s' : '0s'}, visibility .5s ${read ? '.2s' : '0s'}, transform .7s cubic-bezier(.4, 0, .1, 1) ${read ? '.2s' : '0s'}` }}>
        <h2 style={{ margin: '18px 0 0', fontFamily: SERIF, fontSize: 36, letterSpacing: '-.01em', textWrap: 'balance', fontWeight: k.weight, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{item?.h.trim() || item?.name}</h2>
        <div tabIndex={read ? 0 : -1} style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin', scrollbarColor: `${k.scroll} transparent`, margin: '20px 0 12px', paddingRight: 16, fontSize: 17, lineHeight: 1.75, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{item?.f}</div>
        <button type="button" onClick={onFull} style={{ flex: 'none', minHeight: 48, padding: 0, border: 0, borderTop: `1px solid ${k.line}`, background: 'transparent', color: k.fg, font: `500 15px ${SANS}`, textAlign: 'left', cursor: 'pointer' }}>Full story</button>
      </section>

      {homes && <HomesScreen view={view} {...(homeAction ? { action: homeAction } : {})} />}

      <header style={{ position: 'absolute', left: 64, right: 64, top: atelier ? 26 : 22, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', pointerEvents: 'none' }}>
        <span style={{ pointerEvents: 'auto' }}><Brand series={series} name={view.seriesName} onBack={read ? () => setReading(false) : onBack} /></span>
        {top && <div style={{ pointerEvents: 'auto' }}>{top}</div>}
      </header>
      <footer style={{ position: 'absolute', left: atelier ? 64 : 0, right: atelier ? 64 : 0, bottom: atelier ? 36 : 0, height: atelier ? 'auto' : 92, boxSizing: 'border-box', padding: atelier ? 0 : '0 64px', background: atelier ? 'transparent' : k.bg, borderTop: sig ? '1px solid #DAD8D3' : 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 32 }}>
        <nav aria-label="Items" style={{ flex: 1, minWidth: 0, display: 'flex', gap: atelier ? 36 : 34, overflowX: 'auto', scrollbarWidth: 'thin', scrollbarColor: `${k.scroll} transparent` }}>
          {items.map((x, i) => tab(x.name, i === at && !homes, () => go(x.id), x.id))}
          {some && tab('In real homes', homes, () => { setReading(false); setWantHomes(true); }, 'homes')}
        </nav>
        <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: atelier ? 32 : 28 }}>
          <Price series={series} amount={view.price} from={view.priceFrom} size={atelier ? 22 : 30} />
          <button type="button" onClick={onChoose} style={{ ...solid(series), padding: '0 28px', ...(atelier ? {} : { font: `600 16px ${SANS}` }) }}>{ctaFor(view.category)}</button>
        </div>
      </footer>
    </Stage>
  );
};
