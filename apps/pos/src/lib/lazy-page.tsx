// A screen in a file of its own, fetched when it is first opened.
//
// React's lazy() alone shows "Loading…" for 0.3 s or more, also when the file is here a moment
// later: a fallback, once shown, is held that long. So where the POS opens by an address (a reload
// onto a new version, an iPad that had put the app away) that screen's file is fetched before
// anything is drawn, and a screen whose file is here is drawn without lazy().

import { lazy, useState, type ComponentType, type ReactNode } from 'react';

type Screen<P> = (props: P) => ReactNode;
type Load<P> = () => Promise<{ default: Screen<P> }>;
/** A screen whose file can be fetched ahead of it. */
export type LazyScreen<P> = Screen<P> & { load: Load<P> };

export function lazyScreen<P extends object>(get: Load<P>): LazyScreen<P> {
  let here: ComponentType<P> | undefined;
  const load: Load<P> = () => get().then((m) => { here = m.default; return m; });
  const Lazy = lazy<ComponentType<P>>(load) as ComponentType<P>;
  const Page = (props: P) => {
    // The same one for as long as the screen is open: changing over would start it afresh.
    const [Now] = useState<ComponentType<P>>(() => here ?? Lazy);
    return <Now {...props} />;
  };
  return Object.assign(Page, { load });
}

const pages: { path: string; load: () => Promise<unknown> }[] = [];

/** A page of the router. `path` is how the addresses it is opened by begin. */
export function lazyPage(path: string, get: Load<object>): Screen<object> {
  const Page = lazyScreen(get);
  pages.push({ path, load: Page.load });
  return Page;
}

/** Fetches the screen this address opens, for a moment at most: a slow one is waited for on the
 *  screen, with "Loading…". */
export async function loadOpenedPage(address: string, atMostMs = 700): Promise<void> {
  const page = pages.filter((p) => address.startsWith(p.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (!page) return;
  await Promise.race([
    page.load().catch(() => { /* lazy() asks again, and main.tsx knows what to do when it cannot */ }),
    new Promise((r) => setTimeout(r, atMostMs)),
  ]);
}
