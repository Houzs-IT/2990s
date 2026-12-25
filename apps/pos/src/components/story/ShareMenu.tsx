// Share and Download PDF, with the one choice both ask: show the price or not.

import { useEffect, useState, type CSSProperties } from 'react';
import { shareStory } from '../../lib/product-story-api';
import { Icon, ICON, outlined } from './parts';
import { LOOK, SANS, isPlain, type StoryView } from './story-model';

const row: CSSProperties = { width: '100%', minHeight: 50, padding: '6px 12px', border: 0, borderRadius: 10, background: 'transparent', color: '#221F20', font: `500 15px/1.35 ${SANS}`, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 14 };
const hint: CSSProperties = { display: 'block', fontSize: 13, fontWeight: 400, color: '#5C5455' };
const D = {
  wa: 'M7.9 20A9 9 0 1 0 4 16.1L2 22z', fb: 'M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z', em: 'M3 5h18v14H3zM3 7l9 6 9-6',
  more: 'M5 12h.01M12 12h.01M19 12h.01', link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
};

const save = (blob: Blob, name: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
};

export const ShareMenu = ({ storyId, view, price, kind = 'share', at }: {
  storyId: string; /** With no price; the tick decides. */ view: StoryView; /** null: there is none to show, so nothing to tick. */ price: number | null; kind?: 'share' | 'pdf'; at: 'header' | 'footer';
}) => {
  const { series, modelName } = view;
  const [open, setOpen] = useState(false);
  const [ticked, setOn] = useState(true);
  const on = ticked && price != null;
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const [links, setLinks] = useState<{ yes?: string; no?: string }>({});
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState(false);
  const url = on ? links.yes : links.no;

  /* The link is made as the menu opens: a browser only lets a tap open WhatsApp
     when nothing has to be waited for in between. */
  useEffect(() => {
    if (!open || kind !== 'share' || url) return;
    let live = true;
    shareStory(storyId, on).then(
      (r) => { if (live) setLinks((l) => ({ ...l, [on ? 'yes' : 'no']: r.url })); },
      (e: unknown) => { if (live) setMsg({ t: e instanceof Error ? e.message : 'The link could not be made. Please try again.', bad: true }); },
    );
    return () => { live = false; };
  }, [open, kind, on, url, storyId]);

  const note = on || price == null ? '' : ' No price is shown.';
  const say = (t: string, bad = false) => setMsg({ t: bad ? t : t + note, bad });
  const words = `${modelName}, 2990’s`;
  const go = (href: string, t: string) => { window.open(href, '_blank', 'noopener'); say(t); };
  const more = async () => {
    if (!navigator.share) return say('This device has no share list. Use Copy link.', true);
    try { await navigator.share({ title: words, url: url! }); say('Shared.'); } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) say('The share list did not open. Use Copy link.', true);
    }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url!); say('Link copied.'); } catch { say('The link was not copied. Please try again.', true); }
  };
  const pdf = async () => {
    setBusy(true); setMsg(null);
    try {
      const { storyPdf, pdfName } = await import('./story-pdf');
      save(await storyPdf({ ...view, price: on ? price : null }), pdfName(modelName));
      setGot(true);
      if (kind === 'share') say(`${pdfName(modelName)} is saved.`);
    } catch (e) { say(e instanceof Error && e.message ? e.message : 'The PDF was not made. Please try again.', true); } finally { setBusy(false); }
  };
  const status = msg && <p role="status" style={{ margin: '4px 0 0', padding: '10px 12px', borderRadius: 10, background: msg.bad ? '#FBEFE3' : '#EAF1ED', color: msg.bad ? '#8F3A16' : '#2F5D4F', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{msg.t}</p>;
  const wait = !url && !msg?.bad;
  const way = (d: string, name: string, act: () => void, sub?: string) => (
    <button type="button" disabled={!url} onClick={act} style={{ ...row, opacity: url ? 1 : 0.55 }}>
      <Icon d={d} size={20} /><span>{name}{sub && <span style={hint}>{sub}</span>}</span>
    </button>
  );
  const name = kind === 'pdf' ? 'Download PDF' : 'Share';

  return (
    <div onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} style={{ position: 'relative' }}>
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setMsg(null); setGot(false); }}
        style={at === 'header'
          ? { minHeight: 44, padding: 0, border: 0, background: 'transparent', color: LOOK[series].fg, font: `500 15px ${SANS}`, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8, ...(isPlain(series) ? { padding: '0 22px', borderRadius: 999, background: '#FFFFFF' } : {}) }
          : { ...outlined(series), padding: '0 24px', gap: 10 }}>
        <Icon d={kind === 'pdf' ? ICON.down : ICON.share} />{name}
      </button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} aria-hidden="true" style={{ position: 'fixed', inset: 0, zIndex: 39 }} />
          <div role="group" aria-label={kind === 'pdf' ? 'Download PDF' : 'Share this story'} style={{ position: 'absolute', right: 0, ...(at === 'header' ? { top: 'calc(100% + 10px)' } : { bottom: 'calc(100% + 10px)' }), zIndex: 40, width: 320, boxSizing: 'border-box', padding: 10, background: '#FFFFFF', border: '1px solid #DAD5CB', borderRadius: 16, boxShadow: '0 16px 40px rgba(20,14,14,.28)', color: '#221F20', textAlign: 'left' }}>
            <div style={{ padding: `8px 12px ${kind === 'pdf' ? 10 : 6}px`, fontSize: 16, fontWeight: 600 }}>{kind === 'pdf' ? 'Download PDF' : 'Share this story'}</div>
            {price != null && <div style={{ paddingBottom: kind === 'pdf' ? 0 : 6 }}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => { setOn(!on); setMsg(null); setGot(false); }} style={{ ...row, minHeight: 56, background: '#F6F3EC', gap: 12 }}>
                <span aria-hidden="true" style={{ flex: 'none', width: 24, height: 24, boxSizing: 'border-box', border: `2px solid ${on ? '#2F5D4F' : '#8B8378'}`, borderRadius: 7, background: on ? '#2F5D4F' : '#FFFFFF', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{on && <Icon d={ICON.tick} size={15} w={3} />}</span>
                <span>Show price<span style={hint}>{on ? 'Customers will see the price' : 'Customers will not see the price'}</span></span>
              </button>
            </div>}
            {kind === 'pdf' ? (
              <>
                <button type="button" disabled={busy} onClick={() => void pdf()} style={{ width: '100%', minHeight: 50, marginTop: 10, border: 0, borderRadius: 10, background: '#221F20', color: '#FFFFFF', font: `600 15px ${SANS}`, cursor: 'pointer' }}>{busy ? 'Making the PDF' : got ? 'PDF saved' : 'Download PDF'}</button>
                {status}
              </>
            ) : (
              <>
                {way(D.wa, 'WhatsApp', () => go(`https://wa.me/?text=${encodeURIComponent(`${words}\n${url!}`)}`, 'WhatsApp opens with the link and photo.'))}
                {way(D.fb, 'Facebook', () => go(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url!)}`, 'Facebook opens with the link and photo.'))}
                {way(D.em, 'Email', () => { window.location.href = `mailto:?subject=${encodeURIComponent(words)}&body=${encodeURIComponent(url!)}`; say('A new email opens with the link.'); })}
                {way(D.more, 'More apps', () => void more(), `Instagram, WeChat and others on this ${window.innerWidth < 760 ? 'phone' : 'iPad'}`)}
                <div style={{ height: 1, margin: '6px 12px', background: '#E9E5DC' }} />
                {way(D.link, wait ? 'Making the link' : 'Copy link', () => void copy())}
                <button type="button" disabled={busy} onClick={() => void pdf()} style={row}><Icon d={ICON.down} size={20} /><span>{busy ? 'Making the PDF' : 'Download PDF'}</span></button>
                {status}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};
