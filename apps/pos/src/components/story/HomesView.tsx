// "In real homes": customers' homes, one large photo at a time. It moves on by a swipe, the arrows or
// the small ones under it, and beside it stands which to look at, by shape and by colour, and what is
// known of the one on the screen. What is chosen and said is story-homes.ts's.
// A tablet has it as a part of the photo view; a phone, and a customer's link, on the long page.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { EVERY_HOME, coloursOf, homeCaption, homeRows, homesFor, shapesOf, type HomeChoice, type HomePick } from '@2990s/shared/pos/story-homes';
import { homePhotoUrl } from '../../lib/product-story-api';
import { Icon, ICON, outlined, useViewport } from './parts';
import { LOOK, visibleHomes, type Series, type StoryHome, type StoryMedia, type StoryView } from './story-model';
import css from './HomesView.module.css';

const colours = (series: Series): CSSProperties => {
  const k = LOOK[series];
  return {
    '--paper': k.bg, '--ink': k.fg, '--soft': k.soft, '--rule': k.line, '--ground': k.homesBg, '--round': `${k.round}px`, '--corner': `${k.radius}px`,
    '--on': k.ctaBg, '--on-ink': k.ctaFg, '--ring': k.underline, '--weight': k.weight,
  } as CSSProperties;
};

const ASK_AGAIN_MS = 20_000;
/** The homes whose photo can be had. One taken down a moment ago cannot, nor one that this tablet has never
 *  shown while there is no network: it is passed over, and nothing broken is seen. It is asked for again, out
 *  of sight, and is back once it is there: a slow moment of the network is no photo taken down. */
function useHomes(view: StoryView) {
  const [lost, setLost] = useState<ReadonlySet<string>>(() => new Set());
  const lose = useCallback((key: string) => setLost((was) => new Set(was).add(key)), []);
  useEffect(() => {
    if (!lost.size) return;
    const ask = () => lost.forEach((key) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => setLost((was) => new Set([...was].filter((k) => k !== key)));
      img.src = homePhotoUrl(key);
    });
    const every = window.setInterval(ask, ASK_AGAIN_MS);
    window.addEventListener('online', ask);
    return () => { window.clearInterval(every); window.removeEventListener('online', ask); };
  }, [lost]);
  const homes = useMemo(() => visibleHomes(view.content).filter(({ photo }) => [photo!.small, photo!.key].some((key) => key && !lost.has(key))), [view.content, lost]);
  return { homes, lost, lose };
}
interface Photos { lost: ReadonlySet<string>; lose: (key: string) => void }

/** The whole photo: an upright one is never cut, and has the series' soft ground at its sides. The small
 *  one is there at once; the large one comes over it. */
const Photo = ({ m, alt, thumb = false, lost, lose }: Photos & { m: StoryMedia; alt: string; thumb?: boolean }) => {
  const [here, setHere] = useState(false);
  const small = m.small && !lost.has(m.small) ? m.small : null;
  const large = lost.has(m.key) ? null : m.key;
  const img = (key: string, says: string, more: { style?: CSSProperties; onLoad?: () => void; loading?: 'lazy' } = {}) =>
    <img key={key} className={css.whole} src={homePhotoUrl(key)} alt={says} crossOrigin="anonymous" decoding="async" draggable={false} onError={() => lose(key)} {...more} />;
  if (thumb) return img((small ?? large)!, alt, { loading: 'lazy' });
  return <>{small && img(small, large ? '' : alt)}{large && img(large, alt, { onLoad: () => setHere(true), style: { opacity: here || !small ? 1 : 0 } })}</>;
};
const altOf = (h: StoryHome): string => homeCaption(h) || `In real homes ${h.no}`;

/* ── one at a time ────────────────────────────────────────────────────────── */

interface At extends Photos { homes: StoryHome[]; i: number; go: (i: number) => void }

/** The photo itself. The browser does the swiping: it scrolls from one to the next. One that is chosen any other
 *  way is put there at once: a slow scroll to it, met by a second tap, came to rest between two photos. */
const Viewer = ({ homes, i, go, arrows = false, lost, lose }: At & { arrows?: boolean }) => {
  const { w } = useViewport();
  const box = useRef<HTMLDivElement>(null);
  /** It is there because a finger brought it there: it is not to be moved as well. */
  const swiped = useRef(false);
  useLayoutEffect(() => {
    if (swiped.current) { swiped.current = false; return; }
    const el = box.current!;
    const put = () => el.scrollTo?.({ left: i * el.clientWidth, behavior: 'instant' });
    put();
    // And once it is drawn: a swipe may have been under way.
    const again = requestAnimationFrame(put);
    return () => cancelAnimationFrame(again);
  }, [i, homes, w]);
  const scrolled = () => {
    const el = box.current!;
    const n = Math.round(el.scrollLeft / el.clientWidth);
    if (n !== i && homes[n]) { swiped.current = true; go(n); }
  };
  const arrow = (to: number, d: string, name: string) => homes[to] && (
    <button type="button" aria-label={name} className={css.arrow} style={to < i ? { left: 16 } : { right: 16 }} onClick={() => go(to)}><Icon d={d} size={24} /></button>
  );
  return (
    <div className={css.viewer}>
      <div ref={box} className={css.track} tabIndex={0} role="region" aria-label="Photos" onScroll={scrolled}>
        {homes.map((h, n) => <div key={h.id} aria-hidden={n !== i}>{Math.abs(n - i) < 2 && <Photo m={h.photo!} alt={altOf(h)} lost={lost} lose={lose} />}</div>)}
      </div>
      {homes.length > 1 && <span className={css.count} role="status">{i + 1} / {homes.length}</span>}
      {arrows && <>{arrow(i - 1, ICON.prev, 'Previous photo')}{arrow(i + 1, ICON.next, 'Next photo')}</>}
    </div>
  );
};

/** All of them, small. The one on the screen is kept in sight. */
const Strip = ({ homes, i, go, lost, lose }: At) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [el, on] = [box.current, box.current?.children[i] as HTMLElement | undefined];
    if (el && on) el.scrollTo?.({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2 });
  }, [i, homes]);
  if (homes.length < 2) return null;
  return (
    <div ref={box} className={css.strip} role="group" aria-label="All photos">
      {homes.map((h, n) => <button key={h.id} type="button" aria-label={`Photo ${n + 1}, ${altOf(h)}`} aria-pressed={n === i} onClick={() => go(n)}><Photo m={h.photo!} alt="" thumb lost={lost} lose={lose} /></button>)}
    </div>
  );
};

/** What is known of the home on the screen. */
const Known = ({ h }: { h: StoryHome }) => (
  <>
    <dl className={css.known}>{homeRows(h).map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
    {h.say.trim() && <p className={css.say}>{h.say.trim()}</p>}
  </>
);

/** Which one is looked at. It stays on that home when the list changes around it, and goes on to the next
 *  when the home itself has gone. */
function useAt(homes: StoryHome[]) {
  const [at, setAt] = useState({ id: '', i: 0 });
  const found = homes.findIndex((h) => h.id === at.id);
  const i = found < 0 ? Math.max(0, Math.min(at.i, homes.length - 1)) : found;
  const id = homes[i]?.id ?? '';
  useEffect(() => { if (id !== at.id || i !== at.i) setAt({ id, i }); }, [id, i, at]);
  return { i, go: (n: number) => setAt({ id: homes[n]!.id, i: n }), first: () => setAt({ id: '', i: 0 }) };
}

/** What can be done with the home on the screen. Left out on a customer's page. */
export type HomeAction = (h: StoryHome) => ReactNode;

/* ── the tablet's ─────────────────────────────────────────────────────────── */

/** The rest opens: a sofa can have a dozen colours, and what is known of the home has to stay in sight. */
const FEW = 5;
const Choices = ({ name, all, list, on, pick, counted = false }: { name: string; all: number; list: HomeChoice[]; on: string; pick: (id: string) => void; counted?: boolean }) => {
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  const now = list.some((x) => x.id === on) ? on : '';
  const shown = open || list.length <= FEW + 1 ? list : list.slice(0, FEW);
  return (
    <div role="group" aria-label={name} className={css.choices} data-small={!counted || undefined}>
      <p>{name}</p>
      <div>
        {[{ id: '', name: 'All', count: all }, ...shown].map((x) => <button key={x.id} type="button" aria-pressed={x.id === now} onClick={() => pick(x.id)}>{x.name}{counted && ` ${x.count}`}</button>)}
        {shown.length < list.length && <button type="button" aria-expanded={false} onClick={() => setOpen(true)}>+{list.length - FEW} more</button>}
      </div>
    </div>
  );
};

/** Under the brand and above the row of items, on a screen 1180 wide. */
export const HomesScreen = ({ view, action }: { view: StoryView; action?: HomeAction }) => {
  const { homes: every, lost, lose } = useHomes(view);
  const [pick, setPick] = useState<HomePick>(EVERY_HOME);
  const { homes, note } = useMemo(() => homesFor(every, pick), [every, pick]);
  const { i, go, first } = useAt(homes);
  const choose = (v: Partial<HomePick>) => { setPick({ ...pick, ...v }); first(); };
  const h = homes[i];
  const at = { homes, i, go, lost, lose };
  return (
    <section aria-label="In real homes" className={css.screen} style={colours(view.series)}>
      <div className={css.look}>{h ? <><Viewer {...at} arrows /><Strip {...at} /></> : <p className={css.none}>These photos could not be loaded. Please check the network.</p>}</div>
      <div className={css.side}>
        <div>
          <h1>{view.modelName}</h1>
          <Choices name="Shape" counted all={every.length} list={shapesOf(every)} on={pick.shape} pick={(shape) => choose({ shape })} />
          <Choices name="Colour" all={every.length} list={coloursOf(every)} on={pick.colour} pick={(colour) => choose({ colour })} />
          {h && note(h) && <p role="status" className={css.note}>{note(h)}</p>}
          {h && <Known h={h} />}
        </div>
        {h && action?.(h)}
      </div>
    </section>
  );
};

/* ── the long page's ──────────────────────────────────────────────────────── */

/** So many are loaded before someone asks for the rest. */
const FIRST = 6;

/** On a phone one at a time, as the tablet has it; on a wider page side by side. */
export const HomesPart = ({ view, phone, action, children }: { view: StoryView; phone: boolean; action?: HomeAction; children?: ReactNode }) => {
  const { homes, lost, lose } = useHomes(view);
  const { i, go } = useAt(homes);
  const [all, setAll] = useState(false);
  const h = homes[i];
  if (!h) return null;
  const at = { homes, i, go, lost, lose };
  return (
    <section aria-label="In real homes" data-sec="homes" className={css.part} data-phone={phone || undefined} style={{ ...colours(view.series), '--paper': LOOK[view.series].pageBg } as CSSProperties}>
      <h2>In real homes</h2>
      {phone ? <><Viewer {...at} /><Strip {...at} /><Known h={h} />{action && <div className={css.act}>{action(h)}</div>}</> : (
        <>
          <div className={css.grid}>
            {homes.slice(0, all ? undefined : FIRST).map((x) => (
              <figure key={x.id}>
                <div><Photo m={x.photo!} alt={altOf(x)} lost={lost} lose={lose} /></div>
                <figcaption><span>{homeCaption(x)}</span>{x.say.trim() && <span>{x.say.trim()}</span>}</figcaption>
              </figure>
            ))}
          </div>
          {!all && homes.length > FIRST && <button type="button" onClick={() => setAll(true)} style={{ ...outlined(view.series), marginTop: 40, padding: '0 28px' }}>Show all {homes.length}</button>}
        </>
      )}
      {children}
    </section>
  );
};
