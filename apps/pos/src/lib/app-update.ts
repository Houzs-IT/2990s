// New versions install themselves (owner 2026-12-25).
//
// A deploy used to wait behind a "A new version is ready · Refresh" toast. Now it
// downloads in the background and takes over as the salesperson goes to another
// screen, when the old one is being given up anyway, or when the tablet has been
// put away or left alone (@2990s/shared/quiet-moments). Never more than once in
// two hours, and a bar says it is waiting.
//
// Taking over means reloading the page, and a reload drops whatever is only in
// memory: the cart change of the last moment, a save on its way, a customer's
// details on the handover form. It waits for those: canSwitch, switchVersion.
//
// The worker is registered here rather than by vite-plugin-pwa's client, which
// reloads EVERY open tab the moment one of them takes the new version, also a tab
// with a half-filled form.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  alreadyTried, CHECK_EVERY_MS, markTried, oldEnough, watchPerson, type Person,
} from '@2990s/shared/quiet-moments';
import { useAuth } from './auth';
import { saveCartNow } from './cart-sync';
import { loadHandoverFormSnapshot } from './handover-helpers';
import { openingScreen, speculating } from './lazy-page';
import { IS_SIMULATION } from './simulation-mode';

/** Between two checks, and between two attempts to take over: a version that
 *  cannot must not hold up every screen. */
const AT_MOST_EVERY_MS = 60_000;
const GIVE_UP_MS = 5_000;
const TRIED_AT = '__switchedAt';

let registration: ServiceWorkerRegistration | undefined;
/** A newer version is on this device, complete. */
let ready = false;
let checkedAt = 0;
/** Something was typed on the screen now showing. */
let typed = false;
/** Which newer version it is, so that one which did not take is not tried again. */
let version: string | null = null;
let person: Person | undefined;
/** The root layout's way to take over while the salesperson stays on a screen. */
let takeOverHere: (() => void) | null = null;
/** Screen files found missing so far. */
let missed = 0;
/** The last "Refresh now" stayed: the cart could not be saved. */
let cartNotSaved = false;
const readers = new Set<() => void>();
const tell = () => readers.forEach((read) => read());

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* For a few seconds around a deploy, Cloudflare answers a script it does not have
   yet with the app's own HTML and a 200 (the blank pages of July 2026, #728). A
   worker downloading just then keeps that HTML as the script and serves it on every
   reload. Fetch those again; while one is still missing, stay on this version. */
async function isWhole(): Promise<boolean> {
  const isHtml = (res: Response) => res.headers.get('content-type')?.includes('text/html');
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const req of await cache.keys()) {
      const { pathname } = new URL(req.url);
      if (!/\.(js|css)$/.test(pathname)) continue;
      const kept = await cache.match(req);
      if (!kept || !isHtml(kept)) continue;
      // The query gets it past the worker's copy, no-store past the browser's.
      const again = await fetch(`${pathname}?${Date.now()}`, { cache: 'no-store' });
      if (!again.ok || isHtml(again)) return false;
      await cache.put(req, again);
    }
  }
  return true;
}

/** The worker file lists every file of its build, so its text names the version. */
async function readVersion(): Promise<string | null> {
  try {
    const res = await fetch('/sw.js', { cache: 'no-store' });
    if (!res.ok || res.headers.get('content-type')?.includes('text/html')) return null;
    let hash = 0;
    for (const c of await res.text()) hash = (hash * 31 + c.charCodeAt(0)) | 0;
    return String(hash);
  } catch {
    return null;
  }
}

async function newer(): Promise<void> {
  version = await readVersion();
  ready = true;
  tell();
}

/** Is a newer version waiting? Without an active one this is a first visit. */
async function look(): Promise<void> {
  if (!registration?.waiting || !registration.active) return;
  if (await isWhole().catch(() => false)) await newer();
}

function check(): void {
  if (!registration || document.hidden || Date.now() - checkedAt < AT_MOST_EVERY_MS) return;
  checkedAt = Date.now();
  // Offline, or halfway through a deploy: the next check asks again.
  registration.update().then(look, () => {});
}

/** Called once, from main.tsx. */
export async function watchForUpdates(): Promise<void> {
  if (!import.meta.env.PROD || IS_SIMULATION || !('serviceWorker' in navigator)) return;
  // After the page itself: on a first visit the download would compete with it.
  if (document.readyState !== 'complete') {
    await new Promise((r) => window.addEventListener('load', r, { once: true }));
  }
  let reg: ServiceWorkerRegistration;
  try {
    reg = await navigator.serviceWorker.register('/sw.js');
  } catch {
    return; // no worker here (a private window, say): every load comes from the network
  }
  registration = reg;
  // The first worker a device ever gets also takes control of the page. Any later
  // one means another tab took a new version, and the files this page runs on are
  // gone from the device: it reloads at its own next screen.
  let replaces = Boolean(reg.active);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (replaces) void newer();
    replaces = true;
  });
  // The browser looks for itself on every load, so a download may be under way, or
  // over, before anything here listens.
  const follow = () => {
    reg.installing?.addEventListener('statechange', () => void look());
    void look();
  };
  reg.addEventListener('updatefound', follow);
  follow();
  document.addEventListener('visibilitychange', check);
  document.addEventListener('input', () => { typed = true; }, true);
  setInterval(check, CHECK_EVERY_MS);
  person = watchPerson(() => takeOverHere?.());
}

/** May the page reload on its way to `pathname`? */
function canSwitch(pathname: string): boolean {
  if (!ready || !navigator.onLine || !oldEnough()) return false;
  if (version === null || alreadyTried(version)) return false;
  if (Date.now() - Number(sessionStorage.getItem(TRIED_AT) ?? 0) < AT_MOST_EVERY_MS) return false;
  // An order being placed is left alone, from the cart to "Order placed" — and
  // when the salesperson steps out of a handover to add something, because a
  // reload clears the customer's details already on the form.
  const form = loadHandoverFormSnapshot();
  return !/^\/(cart|handover)/.test(pathname) && !form?.name && !form?.phone;
}

/** Reloads on the new version. Returns only when it could not. */
async function switchVersion(saving: () => boolean): Promise<void> {
  const stop = Date.now() + GIVE_UP_MS;
  try { sessionStorage.setItem(TRIED_AT, String(Date.now())); } catch { return; } // no record, no reload
  while (saving()) {
    if (Date.now() > stop) return;
    await wait(100);
  }
  if (!(await Promise.race([saveCartNow(), wait(stop - Date.now())]))) return;
  if (version === null || !markTried(version)) return;
  await takeOver();
}

/** Hands the page to the waiting version and reloads. */
async function takeOver(): Promise<void> {
  const reload = () => window.location.reload();
  if (registration?.waiting) {
    navigator.serviceWorker.addEventListener('controllerchange', reload);
    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(reload, 3_000); // in case it never takes control
  } else {
    reload();
  }
  await new Promise(() => {}); // the page is going
}

/** For the root layout: true while the page changes over, instead of the next screen. */
export function useAutoUpdate(): boolean {
  const user = useAuth().user?.id;
  const { pathname, search } = useLocation();
  const goneBack = useNavigationType() === 'POP';
  const queries = useQueryClient();
  const [shown, setShown] = useState({ user, pathname, search });
  const [switching, setSwitching] = useState(false);

  // While rendering, not after: else the old version opens the next screen first.
  if (shown.user !== user || shown.pathname !== pathname || shown.search !== search) {
    setShown({ user, pathname, search });
    // Going back returns to a place in a list, which a reload would lose. Another
    // category or tab is still the same screen, with whatever was typed on it.
    const movedOn = !goneBack && (shown.pathname !== pathname || !typed);
    if (canSwitch(pathname) && (movedOn || shown.user !== user)) setSwitching(true);
  }

  useEffect(() => { typed = false; }, [user, pathname]);
  useEffect(() => { person?.newScreen(); }, [user, pathname]);
  useEffect(() => {
    takeOverHere = () => {
      if (canSwitch(pathname) && !queries.isMutating() && person && !person.busy()) setSwitching(true);
    };
    return () => { takeOverHere = null; };
  }, [pathname, queries]);
  useEffect(check, [user, pathname, search]);
  useEffect(() => {
    if (switching) void switchVersion(() => queries.isMutating() > 0).then(() => setSwitching(false));
  }, [switching, queries]);
  return switching;
}

const subscribe = (read: () => void) => { readers.add(read); return () => { readers.delete(read); }; };

/** True once a newer version is waiting on this device. */
export const useNewerVersion = (): boolean => useSyncExternalStore(subscribe, () => ready);

/** Goes up each time a screen's file is missing: "Later" pressed before it does not cover it. */
export const useMissingFiles = (): number => useSyncExternalStore(subscribe, () => missed);

/** Something here would be lost by "Refresh now": ask first. */
export const hasUnsaved = (): boolean => {
  const form = loadHandoverFormSnapshot();
  return Boolean(form?.name || form?.phone || person?.unsaved());
};

/** "Refresh now": the salesperson asked, so no waiting for a quiet moment. */
export async function refreshNow(): Promise<void> {
  // A cart that cannot be saved stays on screen; the bar stays too.
  cartNotSaved = false;
  tell();
  if (await Promise.race([saveCartNow(), wait(GIVE_UP_MS).then(() => false)])) await takeOver();
  cartNotSaved = true;
  tell();
}

export const useCartNotSaved = (): boolean => useSyncExternalStore(subscribe, () => cartNotSaved);

const RETRIED_KEY = '__chunkRetryAt';

/** A reload for a missing file, at most once a minute. */
function mayRetry(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RETRIED_KEY) ?? 0) <= 60_000) return false;
    sessionStorage.setItem(RETRIED_KEY, String(Date.now()));
    return true;
  } catch {
    return false; // no record, no reload
  }
}

/** The screen being opened has no file. The last one is already given up, so only a save on
 *  its way and the cart are waited for, and then the page reloads onto the new one. */
async function reloadOntoScreen(): Promise<void> {
  const stop = Date.now() + GIVE_UP_MS;
  while (person?.saving()) {
    if (Date.now() > stop) return;
    await wait(100);
  }
  const saved = await Promise.race([saveCartNow(), wait(stop - Date.now()).then(() => false)]);
  if (saved && mayRetry()) window.location.reload();
}

/** A file is missing. For the screen being opened: reload onto it. For one fetched inside a
 *  screen that stays open: reload unless that would lose something, and then offer it in the bar. */
export function reloadForMissingFile(event: Event): void {
  const opening = openingScreen();
  if (speculating() && !opening) return;
  missed += 1;
  ready = true;
  tell();
  // Not prevented: the screen fails, and ScreenError stands in until the reload.
  if (opening) { void reloadOntoScreen(); return; }
  if (hasUnsaved() || !mayRetry()) return;
  event.preventDefault(); // handled — don't rethrow into the app
  window.location.reload();
}
