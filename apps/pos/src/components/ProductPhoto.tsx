// A product's photo, no larger than it is drawn (owner 2026-12-27: the Catalog is slow). Houzs keeps
// what was uploaded, some 230 KB of it for a card; our API hands out one of 30 KB made from it
// (apps/api/src/routes/product-photos.ts).
//
// Only where a photo is drawn: its address stays the one on Houzs everywhere else. Marketing saves it.

import { useState, type ImgHTMLAttributes } from 'react';

const OUR_API = import.meta.env.VITE_API_URL as string | undefined;
/** Where the POS has them from; not on the 2990 target, where our API serves them itself. */
const HOUZS = import.meta.env.VITE_BACKEND_TARGET === 'houzs' ? import.meta.env.VITE_HOUZS_API_URL as string | undefined : undefined;
const ON_HOUZS = /\/product-models\/([0-9a-f-]{36})\/photo\/product-models%2F\1%2F([0-9a-f-]{36}\.(?:jpe?g|png|webp))$/;

/** Its address for a card this many pixels wide. Any other picture keeps its own. */
export function photoAt(card: 640 | 1080, url: string): string {
  const [, model, file] = (OUR_API && HOUZS && url.startsWith(`${HOUZS}/`) && ON_HOUZS.exec(url)) || [];
  return file ? `${OUR_API}/product-photos/${card}/${model}/${file}` : url;
}

/** `sizes`: how wide it is drawn, where that is more than a thumbnail. */
export function ProductPhoto({ src, sizes, onError, ...img }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  // The small one could not be had: the photo itself.
  const [failed, setFailed] = useState<string | null>(null);
  const small = failed === src ? src : photoAt(640, src);
  return (
    <img
      {...img}
      {...(sizes && small !== src ? { sizes, srcSet: `${small} 640w, ${photoAt(1080, src)} 1080w` } : {})}
      src={small}
      onError={(e) => { if (small !== src) setFailed(src); else onError?.(e); }}
    />
  );
}
