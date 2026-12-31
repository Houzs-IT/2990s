// ---------------------------------------------------------------------------
// NewVersionBanner (A1) — takes a newer build, and says one is waiting.
//
// Mounted ONCE near the app root. When useVersionCheck names a newer build the
// page reloads by itself when nothing would be lost: on going to another page,
// on coming back after being away, or when left alone
// (@2990s/shared/quiet-moments). The address is kept, so the same screen comes
// back. Until then a small bar says so. Never under a form: a deploy
// mid-data-entry must not wipe anybody's work.
// Styled with design tokens only (no Tailwind).
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { RefreshCw } from 'lucide-react';
import { alreadyTried, LATER_MS, markTried, oldEnough, watchPerson, type Person } from '@2990s/shared/quiet-moments';
import { useVersionCheck } from '../lib/use-version-check';

/** What the banner needs of the app's router. */
export interface PageChanges {
  subscribe: (heard: (state: { location: { pathname: string; search: string }; historyAction: string }) => void) => () => void;
  state: { location: { pathname: string; search: string } };
}

let person: Person | undefined;
let offerReload: (() => void) | undefined;

/** Puts the bar up for a file that is missing. */
export const offerNewerVersion = (): void => offerReload?.();

/** A screen's file is missing. Reload for it, unless that would lose something:
 *  then the screen stays as it is and the bar offers the reload. */
export function reloadForMissingFile(event: Event): void {
  const KEY = '__chunkRetryAt';
  if (person?.unsaved()) { offerNewerVersion(); return; }
  const last = Number(sessionStorage.getItem(KEY) ?? 0);
  if (Date.now() - last > 60_000) {
    try { sessionStorage.setItem(KEY, String(Date.now())); } catch { return; }
    event.preventDefault(); // handled — don't rethrow into the app
    window.location.reload();
  }
}

/** A new or edit form, whatever is in it yet. */
const isForm = ({ pathname, search }: { pathname: string; search: string }) =>
  /\/(new|from-[a-z-]+)(\/|$)/.test(pathname) || new URLSearchParams(search).has('edit');

export function NewVersionBanner({ router }: { router: PageChanges }) {
  const { version, check } = useVersionCheck();
  const [missing, setMissing] = useState(false);
  const [later, setLater] = useState(false);
  const [asking, setAsking] = useState(false);
  const newest = useRef(version);
  newest.current = version;

  const take = useCallback(() => {
    const v = newest.current;
    if (!v || document.hidden || !navigator.onLine || !oldEnough() || alreadyTried(v)) return;
    if (markTried(v)) window.location.reload();
  }, []);

  useEffect(() => {
    const watch = watchPerson(() => {
      if (!watch.busy() && !isForm(router.state.location)) take();
    });
    person = watch;
    // "Later" was about the message then showing, not about this one.
    offerReload = () => { setMissing(true); setLater(false); };
    let shown = router.state.location;
    const unsubscribe = router.subscribe(({ location, historyAction }) => {
      if (location.pathname === shown.pathname && location.search === shown.search) return;
      const newPage = location.pathname !== shown.pathname;
      const movedOn = newPage && historyAction !== 'POP';
      shown = location;
      // A tick later. The next screen may not be drawn yet, so a form is never reloaded on the
      // way in: it clears the lines handed to it as it opens.
      window.setTimeout(() => {
        if (newPage) watch.newScreen();
        check();
        // Going back returns to a place in a list, which a reload would lose.
        if (movedOn && !isForm(location) && !watch.unsaved()) take();
      });
    });
    return () => {
      unsubscribe();
      watch.stop();
      person = undefined;
      offerReload = undefined;
    };
  }, [router, take, check]);

  useEffect(() => {
    if (!later) return;
    const back = window.setTimeout(() => setLater(false), LATER_MS);
    return () => window.clearTimeout(back);
  }, [later]);

  if ((!version && !missing) || later) return null;

  return (
    <div style={wrapStyle} role="status" aria-live="polite" data-update-bar>
      <span style={textStyle}>
        {asking ? 'Leave without saving?' : 'A newer version is ready. It will load by itself when you are free.'}
      </span>
      {asking ? (
        <>
          <button type="button" onClick={() => setAsking(false)} style={btnStyle}>Keep editing</button>
          <button type="button" onClick={() => window.location.reload()} style={plainStyle}>Discard and refresh</button>
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => (person?.unsaved() ? setAsking(true) : window.location.reload())}
            style={btnStyle}
          >
            <RefreshCw size={14} strokeWidth={2} />
            Refresh now
          </button>
          <button type="button" onClick={() => setLater(true)} style={plainStyle}>Later</button>
        </>
      )}
    </div>
  );
}

/* In the page, above the app: over it, it would cover the screen's own buttons. */
const wrapStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '10px 14px',
  background: 'var(--c-ink, #221F20)',
  color: 'var(--c-paper, #fff)',
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-13)',
  flexWrap: 'wrap',
  justifyContent: 'center',
};

const textStyle: CSSProperties = {
  textAlign: 'center',
};

const btnStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  flexShrink: 0,
  background: 'var(--c-orange, #c47b2f)',
  color: 'var(--c-paper, #fff)',
  border: 'none',
  borderRadius: 'var(--radius-pill, 999px)',
  padding: '6px 12px',
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-12)',
  fontWeight: 600,
  cursor: 'pointer',
};

const plainStyle: CSSProperties = {
  background: 'transparent',
  color: 'inherit',
  border: 'none',
  textDecoration: 'underline',
  fontFamily: 'var(--font-sans)',
  fontSize: 'var(--fs-12)',
  cursor: 'pointer',
};
