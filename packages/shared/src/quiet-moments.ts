// When an open page may take a newer version by itself. The POS and the Backend go by the
// same rules: any doubt counts as busy.

export const CHECK_EVERY_MS = 2 * 60_000;
export const AWAY_MS = 2 * 60_000;
export const IDLE_MS = 10 * 60_000;
export const MIN_AGE_MS = 2 * 60 * 60_000;
export const SAVED_MS = 10_000;
export const LATER_MS = 30 * 60_000;
const TICK_MS = 30_000;
const TRIED_KEY = '__versionTried';

/** At most one reload of its own per two hours: this load has to be that old. */
export const oldEnough = (): boolean => Date.now() - performance.timeOrigin >= MIN_AGE_MS;

/** A version the page already reloaded for. Storage refused: every version counts as tried. */
export function alreadyTried(version: string): boolean {
  try { return sessionStorage.getItem(TRIED_KEY) === version; } catch { return true; }
}

/** False when it could not be written down, and then the page must not reload by itself. */
export function markTried(version: string): boolean {
  try { sessionStorage.setItem(TRIED_KEY, version); return true; } catch { return false; }
}

const DIALOG = [
  'dialog[open]', '[role="dialog"]', '[role="alertdialog"]', '[aria-modal="true"]',
  '[class*="backdrop" i]', '[class*="overlay" i]', '[class*="scrim" i]',
  '[style*="position: fixed"][style*="inset: 0"]',
].join(',');
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/* What the person does on a screen, other than scrolling, moving or following a link. */
const TOUCHES = ['click', 'input', 'change', 'paste', 'drop', 'keydown'];
/** The new-version bar: pressing it is not work on the screen. */
const BAR = '[data-update-bar]';
const HANDS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll', 'input'];

const displayed = (el: Element): boolean => {
  if (getComputedStyle(el).visibility === 'hidden') return false;
  for (let at: Element | null = el; at; at = at.parentElement) {
    if (getComputedStyle(at).display === 'none') return false;
  }
  return true;
};

export interface Person {
  /** Something a reload would lose: ask before leaving. */
  unsaved: () => boolean;
  /** A save or upload is on its way. */
  saving: () => boolean;
  /** Unsaved, or the screen has been touched since it opened. */
  busy: () => boolean;
  /** The address changed, so another screen is showing: what was done on the last one is gone. */
  newScreen: () => void;
  stop: () => void;
}

/** Watches the person at this page. `onQuiet` is called when they come back after being away,
 *  and while they have left it alone; ask `busy()` before doing anything then. */
export function watchPerson(onQuiet: () => void): Person {
  const typed = new Set<Element>();
  let touched = false;
  let lastHand = Date.now();
  let hiddenAt: number | null = document.hidden ? Date.now() : null;
  let cameBack = false;
  let writing = 0;
  let wroteAt = 0;

  // Every save and upload, whoever sends it.
  const send = window.fetch;
  const counted: typeof fetch = (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (method === 'GET' || method === 'HEAD') return send.call(window, input, init);
    writing += 1;
    return send.call(window, input, init).finally(() => { writing -= 1; wroteAt = Date.now(); });
  };
  window.fetch = counted;

  const onHand = () => { lastHand = Date.now(); cameBack = false; };
  const onTouch = (e: Event) => {
    const at = e.target instanceof Element ? e.target : null;
    if (!at || at.closest(BAR)) return;
    if (e.type === 'click' && at.closest('a[href]')) return;
    if (e.type === 'keydown' && !at.matches(FIELD)) return;
    touched = true;
    if (e.type === 'input' || e.type === 'change') typed.add(at);
  };
  const onVisibility = () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    lastHand = Date.now();
    if (away >= AWAY_MS) { cameBack = true; onQuiet(); }
  };
  const tick = window.setInterval(() => {
    if (!document.hidden && (cameBack || Date.now() - lastHand >= IDLE_MS)) onQuiet();
  }, TICK_MS);

  for (const ev of HANDS) window.addEventListener(ev, onHand, { capture: true, passive: true });
  for (const ev of TOUCHES) window.addEventListener(ev, onTouch, true);
  document.addEventListener('visibilitychange', onVisibility);

  /** A page's own "leave without saving?" guard. */
  const guarded = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  const unsaved = () =>
    writing > 0
    || Date.now() - wroteAt < SAVED_MS
    || [...typed].some((el) => el.isConnected)
    || [...document.querySelectorAll<HTMLInputElement>('input[type="file"], input[type="password"]')]
      .some((el) => el.value !== '')
    || [...document.querySelectorAll(DIALOG)].some(displayed)
    // A screen's own word that it holds changes not saved yet, where nothing is typed.
    || document.querySelector('[data-unsaved]') !== null
    || document.querySelector('video, audio[autoplay]') !== null
    || guarded();

  return {
    unsaved,
    saving: () => writing > 0,
    busy: () => touched || unsaved() || Boolean(document.activeElement?.matches(FIELD)),
    newScreen: () => {
      touched = false;
      for (const el of typed) if (!el.isConnected) typed.delete(el);
    },
    stop: () => {
      window.clearInterval(tick);
      for (const ev of HANDS) window.removeEventListener(ev, onHand, { capture: true });
      for (const ev of TOUCHES) window.removeEventListener(ev, onTouch, true);
      document.removeEventListener('visibilitychange', onVisibility);
      if (window.fetch === counted) window.fetch = send;
    },
  };
}
