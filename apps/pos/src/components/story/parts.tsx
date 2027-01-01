// The small pieces every Product story screen is made of.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { mediaUrl } from '../../lib/product-story-api';
import { LOOK, MARK, SANS, SERIF, money, videoLength, type Series, type StoryMedia } from './story-model';
import css from './story.module.css';

export const Icon = ({ d, size = 18, w = 1.75, style }: { d: string; size?: number; w?: number; style?: CSSProperties }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', ...style }}>
    <path d={d} />
  </svg>
);
export const ICON = {
  back: 'M20 12H4M11 5l-7 7 7 7', prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', tick: 'M20 6 9 17l-5-5', cross: 'M18 6 6 18M6 6l12 12', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  share: 'M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6', down: 'M12 3v12M7 10l5 5 5-5M4 21h16',
};

/* ── the screen ───────────────────────────────────────────────────────────── */

const viewport = () => ({ w: document.documentElement.clientWidth, h: window.innerHeight });
export const useViewport = () => {
  const [v, set] = useState(viewport);
  useEffect(() => {
    const on = () => set(viewport());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
};

/** A full screen drawn for an iPad 1180 wide. A smaller screen shows the same
 *  layout smaller, so nothing is squeezed into anything else. */
export const Stage = ({ bg, fg, label, minHeight = 600, children }: { bg: string; fg: string; label: string; minHeight?: number; children: ReactNode }) => {
  const { w, h } = useViewport();
  const zoom = Math.max(0.6, Math.min(1, w / 1180, h / minHeight));
  return (
    <div className={`${css.root} ${css.stage}`} style={{ background: bg }} role="region" aria-label={label}>
      <div style={{ zoom, position: 'relative', width: w / zoom, minWidth: 1180, height: h / zoom, minHeight, boxSizing: 'border-box', background: bg, color: fg, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    </div>
  );
};

/* ── brand and price ──────────────────────────────────────────────────────── */

export const Logo = ({ color }: { color: string }) => (
  <span style={{ fontFamily: MARK, fontWeight: 900, fontSize: 24, letterSpacing: '-.04em', color, lineHeight: 1 }}>2990<sup style={{ fontSize: 10, marginLeft: 2 }}>S</sup></span>
);

export const Brand = ({ series, name, onBack }: { series: Series; /** The series, as it reads beside the logo. */ name: string; onBack?: () => void }) => {
  const k = LOOK[series];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {onBack && (
        <button type="button" onClick={onBack} aria-label="Back" style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, margin: '0 0 0 -12px', padding: 0, border: 0, borderRadius: 999, background: 'transparent', color: k.brand, cursor: 'pointer' }}>
          <Icon d={ICON.back} size={24} />
        </button>
      )}
      <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 14 }}>
        <Logo color={k.brand} />
        {name && <span style={{ fontFamily: SERIF, fontWeight: 400, fontSize: 20, lineHeight: 1, letterSpacing: '.01em', color: k.series }}>{name}</span>}
      </span>
    </span>
  );
};

/** Atelier's price is set in the serif; the other two in the brand's own mark. */
export const Price = ({ series, amount, from = false, size = 34, color }: { series: Series; amount: number | null; /** Atelier only: where its prices start. */ from?: boolean; size?: number; color?: string }) => {
  if (amount == null) return null;
  const k = LOOK[series];
  if (series === 3 && !color) return <span style={{ flex: 'none', fontFamily: SERIF, fontWeight: 300, fontSize: size, color: k.series, whiteSpace: 'nowrap' }}>{from && 'From '}RM {money(amount)}</span>;
  return (
    <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'baseline', gap: 6, color: color ?? k.brand, fontFamily: MARK, fontWeight: 900, lineHeight: 1, whiteSpace: 'nowrap' }}>
      <span style={{ fontSize: size / 2, opacity: 0.85 }}>RM</span>
      <span style={{ fontSize: size, letterSpacing: '-.03em' }}>{money(amount)}</span>
    </span>
  );
};

/* ── photos and videos ────────────────────────────────────────────────────── */

const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' };
const PLAY = 'M7 4.5v15l12.5-7.5z';
const Play = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flex: 'none' }}><path d={PLAY} /></svg>
);

/** The small mark on a video's tile. */
export const VideoBadge = ({ m }: { m: StoryMedia | null }) => (m?.kind === 'video' ? (
  <span style={{ position: 'absolute', left: 4, bottom: 4, display: 'flex', alignItems: 'center', gap: 3, padding: '2px 6px 2px 4px', borderRadius: 6, background: 'rgba(22,16,14,.84)', color: '#FFFFFF', font: `500 12px/1.3 ${SANS}` }}>
    <Play size={11} />{videoLength(m.dur) || 'Video'}
  </span>
) : null);

/** A photo or video filling its box. `live` false = faded out, so a video stops.
 *  `still` = a thumbnail, never played. `inset` keeps the play button clear of
 *  the words on the left. */
export const Pic = ({ m, alt = '', live = true, still = false, inset = 0 }: { m: StoryMedia; alt?: string; live?: boolean; still?: boolean; inset?: number }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { if (!live) ref.current?.pause(); }, [live]);
  const src = mediaUrl(m);
  if (m.kind === 'image') return <img src={src} alt={alt} draggable={false} decoding="async" style={FILL} />;
  return (
    <>
      {/* The hash makes an iPad draw the first frame before the video is played. */}
      <video ref={ref} src={src.startsWith('data:') ? src : `${src}#t=0.1`} playsInline preload="metadata" muted={still} aria-label={alt || 'Video'} style={FILL}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      {!still && (
        <button type="button" aria-label={playing ? 'Pause video' : 'Play video'} tabIndex={live ? 0 : -1}
          onClick={(e) => { e.stopPropagation(); const v = ref.current; if (v) void (v.paused ? v.play() : v.pause()); }}
          style={{ position: 'absolute', inset: `0 0 0 ${inset}px`, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: 0, background: 'transparent', cursor: 'pointer' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 18px 10px 14px', borderRadius: 999, background: 'rgba(22,16,14,.84)', color: '#FFFFFF', font: `500 14px/1.4 ${SANS}`, opacity: playing ? 0 : 1, transition: 'opacity .3s ease' }}>
            <Play size={18} />Video {videoLength(m.dur)}
          </span>
        </button>
      )}
    </>
  );
};

/** Several pictures in one place, the current one faded in over the first, which
 *  stays underneath: nothing dims half way through a change. */
export const Fade = ({ all, now, alt, slow = 0.9, inset }: { all: Array<StoryMedia | null>; now: StoryMedia | null; alt: string; slow?: number; inset?: number }) => {
  const list = all.filter((m, i): m is StoryMedia => !!m && all.findIndex((x) => x?.key === m.key) === i);
  return (
    <>
      {list.map((m, i) => {
        const on = m.key === now?.key;
        const base = i === 0 && m.kind === 'image' && !!now;
        return (
          <div key={m.key} aria-hidden={!on} style={{ position: 'absolute', inset: 0, ...see(on || base), transition: `opacity ${slow}s ${slow > 1 ? 'cubic-bezier(.45, 0, .3, 1)' : 'ease'}, visibility ${slow}s` }}>
            <Pic m={m} alt={on ? alt : ''} live={on} inset={inset} />
          </div>
        );
      })}
    </>
  );
};

export const see = (on: boolean): CSSProperties => ({ opacity: on ? 1 : 0, visibility: on ? 'visible' : 'hidden' });

/* ── buttons ──────────────────────────────────────────────────────────────── */

/** The two buttons of an item with two positions. */
export const Positions = ({ series, names, second, onPick }: { series: Series; names: [string, string]; second: boolean; onPick: (second: boolean) => void }) => {
  const k = LOOK[series];
  return (
    <div role="group" aria-label="Position" style={{ display: 'flex', padding: 4, border: `1px solid ${k.segLine}`, borderRadius: k.segRadius, background: k.segBg }}>
      {names.map((n, i) => {
        const on = second === (i === 1);
        return (
          <button key={i} type="button" onClick={() => onPick(i === 1)} aria-pressed={on} style={{ position: 'relative', minHeight: 46, padding: '0 22px', border: 0, borderRadius: k.segIn, background: on ? k.segOn : 'transparent', color: on ? k.segOnFg : k.segFg, font: `500 15px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap', maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', transition: 'background-color .5s ease, color .5s ease' }}>
            {n.trim() || `Position ${i + 1}`}
          </button>
        );
      })}
    </div>
  );
};

export const outlined = (series: Series): CSSProperties => {
  const k = LOOK[series];
  return { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: 54, boxSizing: 'border-box', border: `1px solid ${k.outline}`, borderRadius: k.radius, font: `500 15px ${SANS}`, cursor: 'pointer', whiteSpace: 'nowrap', color: k.fg, background: 'transparent' };
};
export const solid = (series: Series): CSSProperties => {
  const k = LOOK[series];
  return { ...outlined(series), border: `1px solid ${k.ctaLine}`, background: k.ctaBg, color: k.ctaFg };
};
