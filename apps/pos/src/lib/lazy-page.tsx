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

let opening = 0;
/** The file being fetched is the one of a screen that is being opened. */
export const openingScreen = (): boolean => opening > 0;

/** A page of the router. `path` is how the addresses it is opened by begin. */
export function lazyPage(path: string, get: Load<object>): Screen<object> {
  let fetchedAhead = false;
  const Page = lazyScreen(() => {
    // Only the router's own fetch counts: one made ahead of it opens nothing.
    const counts = !fetchedAhead;
    if (counts) opening += 1;
    return get().finally(() => { if (counts) opening -= 1; });
  });
  pages.push({
    path,
    load: () => {
      fetchedAhead = true;
      const fetching = Page.load(); // calls `get` at once, so the flag is read before it is put down
      fetchedAhead = false;
      return fetching;
    },
  });
  return Page;
}

let guesses = 0;
/** A file is being fetched only because a finger or the mouse rested on a link. */
export const speculating = (): boolean => guesses > 0;

/** Fetches ahead what may be opened next. A failure here must reload nothing. */
export async function preloadPage(address: string): Promise<void> {
  const page = pageAt(address);
  if (!page) return;
  guesses += 1;
  await page.load().catch(() => { /* lazy() asks again when the screen is opened */ });
  guesses -= 1;
}

const pageAt = (address: string) =>
  pages.filter((p) => address.startsWith(p.path)).sort((a, b) => b.path.length - a.path.length)[0];

/** Fetches the screen this address opens, for a moment at most: a slow one is waited for on the
 *  screen, with "Loading…". */
export async function loadOpenedPage(address: string, atMostMs = 700): Promise<void> {
  const page = pageAt(address);
  if (!page) return;
  await Promise.race([
    page.load().catch(() => { /* lazy() asks again, and main.tsx knows what to do when it cannot */ }),
    new Promise((r) => setTimeout(r, atMostMs)),
  ]);
}
