// The full story as a PDF. Each part of the long page is drawn on a canvas and
// becomes one page of its own height, so nothing is cut in half and any language
// or font prints as it looks on screen. Same rules as the page (story-model.ts), but
// it is passed on, as a link is: of someone's home it says as little (`forCustomers`).

import { forCustomers, homeCaption } from '@2990s/shared/pos/story-homes';
import { mediaUrl } from '../../lib/product-story-api';
import {
  LOOK, MARK, SANS, SERIF, VEIL, coverOf, filledItems, fitTitle, fullName, isPhotosOnly, isPlain, leadOf, money, pageSections, visibleHomes,
  type Look, type PageSection, type StoryHome, type StoryMedia, type StoryView,
} from './story-model';

const W = 1180;
const PAD = 72;
/** Pixels per unit: sharp in print, and still a file WhatsApp will take. */
const SCALE = 1.5;
/** iPad Safari stops drawing beyond about 16 million pixels on one canvas. */
const MAX_H = 5_800;
/** It goes by WhatsApp: a few homes say it, and the link has them all. */
const MAX_HOMES = 4;

type Pen = CanvasRenderingContext2D;
type Drawable = { el: CanvasImageSource; w: number; h: number };
interface Style { font: string; color: string; lead: number; size: number }

const photo = (src: string): Promise<Drawable | null> => new Promise((done) => {
  const el = new Image();
  el.crossOrigin = 'anonymous';
  el.onload = () => done({ el, w: el.naturalWidth, h: el.naturalHeight });
  el.onerror = () => done(null);
  el.src = src;
});
/** A PDF cannot play a video: its first frame stands for it. */
const frame = (src: string): Promise<Drawable | null> => new Promise((done) => {
  const el = document.createElement('video');
  const timer = window.setTimeout(() => done(null), 12_000);
  const end = (d: Drawable | null) => { window.clearTimeout(timer); done(d); };
  el.crossOrigin = 'anonymous';
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.onloadeddata = () => { el.currentTime = Math.min(0.1, (el.duration || 1) / 2); };
  el.onseeked = () => end({ el, w: el.videoWidth, h: el.videoHeight });
  el.onerror = () => end(null);
  el.src = src;
  el.load();
});

/** Break text to a width. Keeps the writer's own line breaks; a word wider than
 *  the line, and Chinese (no spaces), breaks between characters. */
export const wrapLines = (text: string, width: number, measure: (s: string) => number): string[] =>
  text.split('\n').flatMap((para) => {
    const out: string[] = [];
    let at = '';
    for (const piece of para.match(/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+|\s+/g) ?? []) {
      if (measure(at + piece.trimEnd()) <= width) { at += piece; continue; }
      if (at.trim()) out.push(at.trimEnd());
      let rest = piece.trimStart();
      while (rest && measure(rest) > width) {
        let n = rest.length - 1;
        while (n > 1 && measure(rest.slice(0, n)) > width) n--;
        out.push(rest.slice(0, Math.max(1, n)));
        rest = rest.slice(Math.max(1, n));
      }
      at = rest;
    }
    out.push(at.trimEnd());
    return out;
  });

export const pdfName = (modelName: string): string => `${modelName.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim() || 'Product'} story.pdf`;

export async function storyPdf(view: StoryView): Promise<Blob> {
  const { series, content, modelName, price } = view;
  const k: Look = LOOK[series];
  const sig = isPlain(series);
  const [{ jsPDF }] = await Promise.all([
    import('jspdf'),
    ...[`${k.weight} 40px Merriweather`, '400 20px Merriweather', '400 18px Poppins', '500 18px Poppins', '900 30px Archivo'].map((f) => document.fonts.load(f).catch(() => [])),
  ]);
  const lead = leadOf(series, modelName, content);
  const sections = pageSections(content, lead);
  const got = new Map<string, Promise<Drawable | null>>();
  const load = (m: StoryMedia | null): Promise<Drawable | null> => {
    if (!m) return Promise.resolve(null);
    const had = got.get(m.key);
    if (had) return had;
    const next = m.kind === 'video' ? frame(mediaUrl(m)) : photo(mediaUrl(m));
    got.set(m.key, next);
    return next;
  };

  /* In real homes: the first four whose photo can be had. */
  const homes: Array<{ h: StoryHome; pic: Drawable }> = [];
  for (const h of visibleHomes(content).map(forCustomers)) {
    const pic = homes.length < MAX_HOMES && await load(h.photo);
    if (pic) homes.push({ h, pic });
  }

  const pages: Array<{ jpg: string; h: number }> = [];
  const page = (h: number, bg: string, draw: (g: Pen) => void) => {
    const c = document.createElement('canvas');
    c.width = W * SCALE;
    c.height = Math.ceil(h) * SCALE;
    const g = c.getContext('2d');
    if (!g) throw new Error('The PDF could not be made on this device.');
    g.scale(SCALE, SCALE);
    g.textBaseline = 'alphabetic';
    g.fillStyle = bg;
    g.fillRect(0, 0, W, h + 1);
    draw(g);
    pages.push({ jpg: c.toDataURL('image/jpeg', 0.88), h: Math.ceil(h) });
    c.width = 0; // Give the memory back at once; an iPad has little.
  };
  const ruler = document.createElement('canvas').getContext('2d')!;
  const lines = (t: string, s: Style, width: number) => { ruler.font = s.font; return wrapLines(t, width, (x) => ruler.measureText(x).width); };
  /** Even lines, as `text-wrap: balance` breaks a heading on the screen. */
  const balanced = (t: string, s: Style, width: number) => {
    const n = lines(t, s, width).length;
    let low = 0, high = width;
    while (n > 1 && high - low > 1) { const mid = (low + high) / 2; if (lines(t, s, mid).length > n) low = mid; else high = mid; }
    return lines(t, s, high);
  };
  const write = (g: Pen, ls: string[], s: Style, x: number, y: number, align: CanvasTextAlign = 'left') => {
    g.font = s.font; g.fillStyle = s.color; g.textAlign = align;
    ls.forEach((l, i) => g.fillText(l, x, y + i * s.size * s.lead + s.size * (s.lead / 2 + 0.35)));
  };
  /** `whole`: not cut at any side, on the soft ground of a home's photo. `to`: where it stands across its box. */
  const cover = (g: Pen, d: Drawable | null, x: number, y: number, w: number, h: number, r = 0, whole = false, to = 0.5) => {
    g.save();
    g.beginPath();
    if (r) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = whole ? k.homesBg : k.slot;
    g.fillRect(x, y, w, h);
    if (d?.w && d.h) {
      const z = Math[whole ? 'min' : 'max'](w / d.w, h / d.h);
      g.drawImage(d.el, x + (w - d.w * z) * to, y + (h - d.h * z) / 2, d.w * z, d.h * z);
    }
    g.restore();
  };
  /** The price as the page shows it. `y` is its baseline. */
  const priceAt = (g: Pen, x: number, y: number, size: number, center: boolean, color: string) => {
    if (price == null) return;
    g.textAlign = 'left';
    g.fillStyle = color;
    if (series === 3) {
      g.font = `300 ${size}px ${SERIF}`;
      const t = `${view.priceFrom ? 'From ' : ''}RM ${money(price)}`;
      g.fillText(t, center ? x - g.measureText(t).width / 2 : x, y);
      return;
    }
    const small = `900 ${size / 2}px ${MARK}`;
    const big = `900 ${size}px ${MARK}`;
    g.font = small;
    const a = g.measureText('RM').width + 6;
    g.font = big;
    const left = center ? x - (a + g.measureText(money(price)).width) / 2 : x;
    g.fillText(money(price), left + a, y);
    g.font = small;
    g.fillText('RM', left, y);
  };
  const h2: Style = { font: `${k.weight} ${k.h2}px ${SERIF}`, color: k.fg, lead: 1.2, size: k.h2 };
  const body: Style = { font: `400 ${k.body}px ${SANS}`, color: series === 3 ? k.soft : k.fg, lead: k.lead, size: k.body };
  const tall = (n: number, s: Style) => n * s.size * s.lead;

  /* The cover. */
  const H = sig ? 860 : 820;
  const hero = await load(coverOf(content));
  page(H, k.slot, (g) => {
    /* One told by its customers' homes alone opens on the first, clear of the name. */
    if (isPhotosOnly(content)) cover(g, homes[0]?.pic ?? null, 0, 0, W, H, 0, true, sig ? 1 : 0.5); else cover(g, hero, 0, 0, W, H);
    for (const [dir, rgb, stops] of VEIL[series]) {
      const v = dir === 'down' ? g.createLinearGradient(0, 0, 0, H) : g.createLinearGradient(0, H, 0, 0);
      for (const [at, a] of stops) v.addColorStop(at, `rgba(${rgb},${a})`);
      g.fillStyle = v;
      g.fillRect(0, 0, W, H);
    }
    g.textAlign = 'left';
    g.fillStyle = k.brand;
    g.font = `900 24px ${MARK}`;
    g.fillText('2990', PAD, 56);
    const mark = g.measureText('2990').width;
    g.font = `900 10px ${MARK}`;
    g.fillText('S', PAD + mark + 2, 45);
    g.font = `400 20px ${SERIF}`;
    g.fillStyle = k.series;
    g.fillText(view.seriesName, PAD + mark + 26, 56);
    const size = fitTitle(lead, series === 3 ? 140 : 56, sig ? 480 : 1000);
    const name: Style = { font: `${k.weight} ${size}px ${SERIF}`, color: k.fg, lead: series === 3 ? 1 : 1.2, size };
    const ls = balanced(lead, name, sig ? 480 : 1036);
    if (sig) {
      write(g, ls, name, PAD, 120);
      if (lead !== modelName) {
        const small: Style = { font: `600 15px ${SANS}`, color: k.fg, lead: 1.5, size: 15 };
        const say: Style = { font: `400 18px ${SANS}`, color: k.fg, lead: 1.65, size: 18 };
        write(g, lines(fullName(view), small, 480).slice(0, 1), small, PAD, 94);
        write(g, lines(filledItems(content)[0]?.t ?? '', say, 480), say, PAD, 120 + tall(ls.length, name) + 22);
      }
    } else {
      write(g, ls, name, W / 2, series === 3 ? 96 : 160, 'center');
      priceAt(g, W / 2, H - (series === 3 ? 54 : 50), series === 3 ? 26 : 38, true, series === 3 ? k.series : k.fg);
    }
  });

  /* The sections, each to its own height. */
  const block = async (x: PageSection) => {
    const pic = x.lay === 'text' || !x.media ? null : await load(x.media);
    const pictured = x.lay !== 'text' && !!x.media;
    const side = pictured && (x.lay === 'left' || x.lay === 'right');
    const both = !!x.heading.trim() && !!x.text.trim();
    const inner = W - PAD * 2;
    const textW = side ? (inner - 72) / 2.3 : both ? (inner - 72) / 2.25 : inner;
    const bodyW = side ? textW : both ? inner - 72 - textW : inner;
    const head = x.heading.trim() ? balanced(x.heading, h2, textW) : [];
    const words = x.text.trim() ? lines(x.text.trim(), body, bodyW) : [];
    const bg = x.tint ? k.tint : k.pageBg;
    const full = side ? tall(head.length, h2) + (both ? 20 : 0) + tall(words.length, body) : Math.max(tall(head.length, h2), tall(words.length, body));
    if (side) {
      const h = Math.min(MAX_H, Math.max(500, full) + 112);
      page(h, bg, (g) => {
        const picW = inner - 72 - textW;
        const left = x.lay === 'left';
        cover(g, pic, left ? PAD : PAD + textW + 72, (h - 500) / 2, picW, 500, k.round);
        const tx = left ? PAD + picW + 72 : PAD;
        const ty = (h - full) / 2;
        write(g, head, h2, tx, ty);
        write(g, words, body, tx, ty + tall(head.length, h2) + (both ? 20 : 0));
      });
      return;
    }
    const top = pictured ? 600 + (full ? 48 : 0) : 88;
    const under = full ? (pictured ? 72 : 88) : 0;
    /* A very long text continues on further pages. */
    const fit = Math.max(1, Math.floor((MAX_H - top - under) / (body.size * body.lead)));
    page(top + Math.min(full, MAX_H - top - under) + under, bg, (g) => {
      if (pictured) cover(g, pic, 0, 0, W, 600);
      write(g, head, h2, PAD, top);
      write(g, words.slice(0, fit), body, both ? PAD + textW + 72 : PAD, top);
    });
    for (let i = fit; i < words.length; i += fit) {
      const more = words.slice(i, i + fit);
      page(tall(more.length, body) + 176, bg, (g) => write(g, more, body, both ? PAD + textW + 72 : PAD, 88));
    }
  };
  for (const x of sections) await block(x);

  /* Specifications, ruled, as many to a page as fit. After the homes of a product told by those alone. */
  const specPages = () => {
    const nameW = (W - PAD * 2 - 16) * 0.38;
    const nameIs: Style = { font: `500 17px ${SANS}`, color: k.fg, lead: 1.5, size: 17 };
    const textIs: Style = { font: `400 17px ${SANS}`, color: k.soft, lead: 1.5, size: 17 };
    const top = 88 + 42 * 1.2 + 32;
    const all = view.spec.map((x) => {
      const [name, text] = [lines(x.name, nameIs, nameW), lines(x.text, textIs, W - PAD * 2 - 16 - nameW)];
      return { name, text, h: Math.max(tall(name.length, nameIs), tall(text.length, textIs)) + 32 };
    });
    for (let i = 0; i < all.length;) {
      const start = i ? 88 : top;
      const some = [all[i++]!];
      let high = some[0]!.h;
      while (i < all.length && start + high + all[i]!.h + 88 <= MAX_H) { high += all[i]!.h; some.push(all[i++]!); }
      page(start + high + 88, k.pageBg, (g) => {
        if (some[0] === all[0]) write(g, ['Specifications'], { ...h2, font: `${k.weight} 42px ${SERIF}`, size: 42 }, PAD, 88);
        let y = start;
        for (const x of some) {
          g.fillStyle = k.line;
          g.fillRect(PAD, y, W - PAD * 2, 1);
          write(g, x.name, nameIs, PAD, y + 16);
          write(g, x.text, textIs, PAD + nameW + 16, y + 16);
          y += x.h;
        }
      });
    }
  };
  if (!isPhotosOnly(content)) specPages();

  /* In real homes, two to a row. */
  const gap = 28;
  const across = Math.min(homes.length, 2);
  const cell = (W - PAD * 2 - gap * (across - 1)) / across;
  const high = across === 1 ? 640 : 420;
  const cap: Style = { font: `500 15px ${SANS}`, color: k.fg, lead: 1.6, size: 15 };
  const quote: Style = { font: `400 15px ${SANS}`, color: k.soft, lead: 1.6, size: 15 };
  if (homes.length) {
    const all = homes.map(({ h, pic }) => ({ pic, cap: homeCaption(h) ? lines(homeCaption(h), cap, cell) : [], say: h.say.trim() ? lines(h.say.trim(), quote, cell) : [] }));
    const rows = [all.slice(0, 2), all.slice(2)].filter((r) => r.length);
    const deep = rows.map((r) => high + 16 + Math.max(...r.map((c) => tall(c.cap.length, cap) + (c.say.length ? 4 + tall(c.say.length, quote) : 0))));
    const start = 104 + 42 * 1.2 + 40;
    page(start + deep.reduce((a, b) => a + b, 0) + gap * (rows.length - 1) + 104, k.pageBg, (g) => {
      write(g, ['In real homes'], { ...h2, font: `${k.weight} 42px ${SERIF}`, size: 42 }, PAD, 104);
      let y = start;
      rows.forEach((r, a) => {
        r.forEach((c, b) => {
          const x = PAD + b * (cell + gap);
          cover(g, c.pic, x, y, cell, high, k.round, true);
          write(g, c.cap, cap, x, y + high + 16);
          write(g, c.say, quote, x, y + high + 16 + tall(c.cap.length, cap) + 4);
        });
        y += deep[a]! + gap;
      });
    });
  }
  if (isPhotosOnly(content)) specPages();

  if (price != null) {
    page(110, k.pageBg, (g) => {
      g.fillStyle = k.line;
      g.fillRect(0, 0, W, 1);
      priceAt(g, PAD, 66, series === 3 ? 28 : 38, false, series === 3 ? k.series : k.brand);
    });
  }

  const way = (h: number): 'l' | 'p' => (W >= h ? 'l' : 'p');
  const pt = 0.75;
  const pdf = new jsPDF({ unit: 'pt', format: [W * pt, pages[0]!.h * pt], orientation: way(pages[0]!.h), compress: true });
  pdf.setProperties({ title: `${modelName} story` });
  pages.forEach((p, i) => {
    if (i) pdf.addPage([W * pt, p.h * pt], way(p.h));
    pdf.addImage(p.jpg, 'JPEG', 0, 0, W * pt, p.h * pt, undefined, 'FAST');
  });
  return pdf.output('blob');
}
