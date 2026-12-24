// New versions install themselves (owner 2026-12-25).
//
// A deploy used to wait behind a "A new version is ready · Refresh" toast. Now it
// downloads in the background and takes over as the salesperson goes to another
// screen, when the old one is being given up anyway.
//
// Taking over means reloading the page, and a reload drops whatever is only in
// memory: the cart change of the last moment, a save on its way, a customer's
// details on the handover form. It waits for those: canSwitch, switchVersion.
//
// The worker is registered here rather than by vite-plugin-pwa's client, which
// reloads EVERY open tab the moment one of them takes the new version, also a tab
// with a half-filled form.

import { useEffect, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { saveCartNow } from './cart-sync';
import { loadHandoverFormSnapshot } from './handover-helpers';
import { IS_SIMULATION } from './simulation-mode';

const CHECK_EVERY_MS = 5 * 60_000;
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

/** Is a newer version waiting? Without an active one this is a first visit. */
async function look(): Promise<void> {
  if (ready || !registration?.waiting || !registration.active) return;
  if (await isWhole().catch(() => false)) ready = true;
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
    if (replaces) ready = true;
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
}

/** May the page reload on its way to `pathname`? */
function canSwitch(pathname: string): boolean {
  if (!ready || !navigator.onLine) return false;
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
  sessionStorage.setItem(TRIED_AT, String(Date.now()));
  while (saving()) {
    if (Date.now() > stop) return;
    await wait(100);
  }
  if (!(await Promise.race([saveCartNow(), wait(stop - Date.now())]))) return;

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
  useEffect(check, [user, pathname, search]);
  useEffect(() => {
    if (switching) void switchVersion(() => queries.isMutating() > 0).then(() => setSwitching(false));
  }, [switching, queries]);
  return switching;
}
