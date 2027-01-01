// The long page: cover, sections, specifications, "In real homes", then the price. One component
// for the full story in the POS, the preview Marketing arranges, and what a
// customer's link opens (`phone` = laid out for a phone).

import type { ReactNode } from 'react';
import { homeCaption } from '@2990s/shared/pos/story-homes';
import { Brand, Pic, Price } from './parts';
import { SpecList } from './SpecList';
import { LOOK, SANS, SERIF, coverOf, filledItems, fitTitle, fullName, isPlain, leadOf, pageSections, veilCss, visibleHomes, type StoryView } from './story-model';

export const LongPage = ({ view, phone = false, editing = false, selected, onPick, onBack, top, foot }: {
  view: StoryView; phone?: boolean; editing?: boolean; selected?: string | null; onPick?: (id: string) => void;
  onBack?: () => void; top?: ReactNode; foot?: ReactNode;
}) => {
  const { series, content, modelName, price } = view;
  const k = LOOK[series];
  const atelier = series === 3;
  const sig = isPlain(series);
  const pad = phone ? 24 : 72;
  const cover = coverOf(content);
  const lead = leadOf(series, modelName, content);
  const intro = sig && lead !== modelName ? filledItems(content)[0]?.t : '';
  const sections = pageSections(content, lead, editing);
  const homes = visibleHomes(content);
  const title = phone ? fitTitle(lead, atelier ? 84 : 44, 320) : fitTitle(lead, atelier ? 140 : 56, sig ? 480 : 1000);
  /* On a phone Signature's message is too tall to sit on the photo: the photo goes under it. */
  const stacked = phone && sig;
  const ring = (id: string) => (editing && selected === id
    ? <div style={{ position: 'absolute', inset: 0, boxSizing: 'border-box', border: '4px solid #E86B3A', pointerEvents: 'none' }} /> : null);

  return (
    <div style={{ boxSizing: 'border-box', width: '100%', background: k.pageBg, color: k.fg, fontFamily: SANS, overflow: 'hidden' }}>
      <section style={{ position: 'relative', ...(stacked ? { minHeight: 'max(560px, 88svh)', display: 'flex', flexDirection: 'column' } : { height: phone ? 'max(560px, 88svh)' : sig ? 860 : 820 }), overflow: 'hidden', background: k.slot }}>
        {!stacked && cover && <Pic m={cover} alt={modelName} />}
        {!stacked && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: veilCss(series) }} />}
        <div style={{ position: 'relative', zIndex: 20, padding: `${atelier ? 26 : 22}px ${pad}px${atelier ? '' : ' 0'}`, minHeight: 44, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Brand series={series} name={view.seriesName} onBack={onBack} />
          {top}
        </div>
        {sig ? (
          <div style={{ ...(stacked ? { position: 'relative', margin: `54px ${pad}px 24px` } : { position: 'absolute', left: pad, top: 120, width: 480 }), pointerEvents: 'none' }}>
            {lead !== modelName && <div style={{ position: 'absolute', left: 0, bottom: 'calc(100% + 4px)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{fullName(view)}</div>}
            <h1 style={{ margin: '0 0 22px', fontFamily: SERIF, fontWeight: 400, fontSize: title, lineHeight: 1.2, letterSpacing: '-.01em', textWrap: 'balance', overflowWrap: 'anywhere' }}>{lead}</h1>
            {intro && <p style={{ margin: 0, fontSize: phone ? 17 : 18, lineHeight: 1.65, textWrap: 'pretty', overflowWrap: 'anywhere' }}>{intro}</p>}
          </div>
        ) : (
          <>
            <h1 style={{ position: atelier ? 'relative' : 'absolute', left: 0, right: 0, top: atelier ? 0 : phone ? 110 : 160, margin: 0, padding: `0 ${pad}px`, pointerEvents: 'none', textAlign: 'center', fontFamily: SERIF, fontWeight: k.weight, fontSize: title, lineHeight: atelier ? 1 : 1.2, letterSpacing: atelier ? '-.05em' : '-.01em', overflowWrap: 'anywhere' }}>{modelName}</h1>
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: atelier ? 48 : 44, textAlign: 'center', pointerEvents: 'none' }}>
              <Price series={series} amount={price} from={view.priceFrom} size={atelier ? 26 : 38} {...(series === 2 ? { color: k.fg } : {})} />
            </div>
          </>
        )}
        {stacked && cover && <div style={{ position: 'relative', flex: '1 0 300px' }}><Pic m={cover} alt={modelName} /></div>}
      </section>

      {sections.map((x) => {
        const side = !phone && (x.lay === 'left' || x.lay === 'right');
        const pictured = x.lay !== 'text' && (!!x.media || editing);
        const both = !!x.heading.trim() && !!x.text.trim();
        const wordPad = side ? 0 : phone ? (pictured ? '28px 24px 44px' : '52px 24px') : pictured ? '48px 72px 72px' : '88px 72px';
        return (
          <section key={x.id} data-sec={x.id} onClick={onPick && (() => onPick(x.id))} style={{ position: 'relative', background: x.tint ? k.tint : 'transparent', cursor: onPick ? 'pointer' : 'default' }}>
            <div style={{ display: 'flex', flexDirection: side ? (x.lay === 'left' ? 'row' : 'row-reverse') : 'column', gap: side ? 72 : 0, alignItems: side ? 'center' : 'stretch', padding: side ? '56px 72px' : 0 }}>
              {pictured && (
                <div style={{ position: 'relative', boxSizing: 'border-box', flex: side ? 1.3 : 'none', minWidth: 0, width: side ? 'auto' : '100%', height: phone ? 'min(76vw, 420px)' : side ? 500 : 600, overflow: 'hidden', borderRadius: side ? k.round : 0, background: k.slot }}>
                  {x.media ? <Pic m={x.media} alt={x.heading || modelName} />
                    : <div style={{ position: 'absolute', inset: 0, boxSizing: 'border-box', padding: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontSize: 15 }}>Photo or video{x.name ? `: ${x.name}` : ''}</div>}
                </div>
              )}
              {(both || x.heading.trim() || x.text.trim()) && (
                <div style={{ boxSizing: 'border-box', flex: side ? 1 : 'none', minWidth: 0, width: side ? 'auto' : '100%', display: 'grid', gridTemplateColumns: side || phone || !both ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1.25fr)', gap: side ? 20 : phone ? 16 : 72, alignItems: 'start', padding: wordPad }}>
                  {x.heading.trim() && <h2 style={{ margin: 0, fontFamily: SERIF, fontSize: phone ? 30 : k.h2, letterSpacing: '-.01em', textWrap: 'balance', fontWeight: k.weight, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{x.heading}</h2>}
                  {x.text.trim() && <p style={{ margin: 0, textWrap: 'pretty', fontSize: phone ? 17 : k.body, lineHeight: k.lead, whiteSpace: 'pre-line', overflowWrap: 'anywhere', color: atelier ? k.soft : k.fg }}>{x.text}</p>}
                </div>
              )}
            </div>
            {ring(x.id)}
          </section>
        );
      })}
      {!sections.length && <div style={{ padding: pad, fontSize: 17, lineHeight: 1.6 }}>{editing ? 'Add text to at least one item and it will appear here.' : 'This story is being prepared.'}</div>}

      {view.spec.length > 0 && (
        <section aria-label="Specifications" style={{ padding: phone ? '52px 24px' : '88px 72px' }}>
          <h2 style={{ margin: 0, fontFamily: SERIF, fontWeight: k.weight, fontSize: phone ? 30 : 42, lineHeight: 1.2, letterSpacing: '-.01em' }}>Specifications</h2>
          <div style={{ marginTop: phone ? 20 : 32 }}><SpecList spec={view.spec} series={series} large /></div>
        </section>
      )}

      {homes.length > 0 && (
        <section aria-label="In real homes" data-sec="homes" style={{ position: 'relative', padding: phone ? '64px 24px' : '104px 72px' }}>
          <h2 style={{ margin: 0, fontFamily: SERIF, fontWeight: k.weight, fontSize: phone ? 30 : 42, lineHeight: 1.2, letterSpacing: '-.01em' }}>In real homes</h2>
          <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap: 28, marginTop: phone ? 24 : 40 }}>
            {homes.map((h) => (
              <figure key={h.id} style={{ margin: 0, minWidth: 0 }}>
                <div style={{ position: 'relative', height: phone ? 280 : 340, borderRadius: k.round, background: k.slot, overflow: 'hidden' }}>
                  {h.photo && <Pic m={h.photo} alt={homeCaption(h) || `In real homes ${h.no}`} />}
                </div>
                <figcaption style={{ marginTop: 16, fontSize: 15, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
                  <span style={{ display: 'block', fontWeight: 500 }}>{homeCaption(h)}</span>
                  {h.say.trim() && <span style={{ display: 'block', marginTop: 4, color: k.soft }}>{h.say}</span>}
                </figcaption>
              </figure>
            ))}
          </div>
          {ring('homes')}
        </section>
      )}

      {(price != null || !!foot) && (
        <footer style={{ borderTop: `1px solid ${k.line}`, marginTop: 32, padding: `28px ${pad}px`, minHeight: 54, display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center', justifyContent: 'space-between' }}>
          <span><Price series={series} amount={price} from={view.priceFrom} size={atelier ? 28 : 38} /></span>
          {foot}
        </footer>
      )}
    </div>
  );
};
