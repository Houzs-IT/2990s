import { useEffect, useRef } from 'react';
import { useAuth } from './auth';
import { useCart, type CartLine } from '../state/cart';
import { useHouzsOpens } from './houzs-opens';
import { API_URL, authedFetchRaw } from './apiClient';

const DEBOUNCE_MS = 800;

/** True when the server took it. */
async function flushCart(lines: CartLine[], sourceQuoteId: string | null): Promise<boolean> {
  if (!API_URL) return false;
  try {
    // authedFetchRaw sources the active target's token + X-Company-Id and throws
    // `not_authenticated` when signed out — the catch below swallows that so a
    // logged-out flush is a silent no-op, exactly as the old `!token → return`.
    const res = await authedFetchRaw('/pos-cart', {
      method: 'PUT',
      body: JSON.stringify({ lines, sourceQuoteId }),
    });
    return res.ok;
  } catch {
    // Transient — the next cart change PUTs the whole snapshot again.
    return false;
  }
}

let saveNow: (() => Promise<boolean>) | null = null;

/**
 * Saves any cart change the server does not have yet, without waiting for the
 * debounce. True when the page can reload and the cart comes back as it is now
 * (lib/app-update.ts asks before it reloads onto a new version).
 */
export const saveCartNow = (): Promise<boolean> =>
  saveNow ? saveNow() : Promise.resolve(useCart.getState().lines.length === 0);

/**
 * Syncs the in-memory cart store (state/cart.ts) with the DB (pos_carts) so a
 * salesperson's in-progress cart (a) follows them across devices and (b) never
 * bleeds to the next person on a shared tablet. Replaces the old localStorage
 * persistence. Pass the logged-in staff id (= auth.users.id), null when logged
 * out. On a staff change it clears the in-memory cart and re-hydrates from the
 * server, then writes changes back (debounced).
 *
 * The hydration gate (hydratedUserRef) is the safety-critical bit: after a page
 * refresh the store starts empty, so write-back must NOT fire until the GET has
 * restored the saved cart — otherwise the first change would PUT an empty cart
 * over the saved one. We also only enable write-back after a CLEAN load, so a
 * transient GET failure can't clobber the server cart either.
 */
export function useCartSync(userId: string | null): void {
  // The staff id whose cart is currently hydrated + safe to write back for.
  const hydratedUserRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The lines the server is known to hold: as loaded, or as last saved.
  const savedRef = useRef<CartLine[]>([]);

  // A cart that could not be loaded while the ERP was closed is loaded when it opens.
  const opens = useHouzsOpens();
  const opensRef = useRef(opens);

  // Hydrate on login / staff switch.
  useEffect(() => {
    // The ERP opened again, same person: a loaded cart stays, and so does one begun
    // here after the load failed.
    const samePerson = opensRef.current !== opens;
    opensRef.current = opens;
    if (samePerson && userId && (hydratedUserRef.current === userId || useCart.getState().lines.length > 0)) return;
    hydratedUserRef.current = null;       // block write-back until GET returns
    useCart.getState().clear();           // never show the previous person's cart

    if (!userId || !API_URL) return;

    let cancelled = false;
    void (async () => {
      try {
        // authedFetchRaw throws `not_authenticated` when signed out — that lands
        // in the catch below, leaving hydratedUserRef null (write-back stays
        // blocked), exactly as the old `!token → return` did.
        const res = await authedFetchRaw('/pos-cart');
        if (cancelled) return;
        if (!res.ok) throw new Error(`GET /pos-cart ${res.status}`);
        const body = (await res.json()) as { lines: CartLine[]; sourceQuoteId: string | null };
        if (cancelled) return;
        useCart.getState().restore(body.lines ?? [], body.sourceQuoteId ?? null);
        savedRef.current = useCart.getState().lines;
        hydratedUserRef.current = userId;   // enable write-back ONLY after a clean load
      } catch {
        // Leave write-back disabled so a transient failure can't overwrite the
        // saved server cart with the empty local one. A refresh retries.
      }
    })();

    return () => { cancelled = true; };
  }, [userId, opens]);

  // Write cart changes back to the server (debounced), once hydrated.
  useEffect(() => {
    if (!API_URL || !userId) return;
    // Saves on their way. saveNow lets them land first, so that an older cart
    // never arrives after the newer one it sends.
    let sending: Promise<unknown> = Promise.resolve();
    const send = () => {
      const { lines, sourceQuoteId } = useCart.getState();
      const sent = flushCart(lines, sourceQuoteId).then((ok) => {
        if (ok && hydratedUserRef.current === userId) savedRef.current = lines;
        return ok;
      });
      sending = Promise.all([sending, sent]);
      return sent;
    };
    const isSaved = () => {
      const { lines } = useCart.getState();
      return lines === savedRef.current || (lines.length === 0 && savedRef.current.length === 0);
    };
    saveNow = async () => {
      // Not loaded: writing would replace the saved cart with what little is here.
      if (hydratedUserRef.current !== userId) return useCart.getState().lines.length === 0;
      if (timerRef.current) clearTimeout(timerRef.current);
      await sending;
      while (!isSaved()) {
        // Someone else signed in meanwhile: this cart is no longer theirs to write.
        if (hydratedUserRef.current !== userId || !(await send())) return false;
      }
      return true;
    };
    const unsub = useCart.subscribe((state) => {
      if (hydratedUserRef.current !== userId) return;   // not yet hydrated for this user
      if (timerRef.current) clearTimeout(timerRef.current);
      // Terminal transition to an empty cart (order placed / quote saved → the
      // store calls clear()) persists IMMEDIATELY, not debounced: a logout or
      // staff switch within the debounce window must not drop the empty PUT and
      // leave the just-ordered lines on the server (stale-cart resurrection →
      // possible duplicate order). On logout this subscription is already torn
      // down before the hydrate effect's clear() runs, so the server cart is
      // preserved (it should follow the person) — this only fires for the
      // currently-active owner.
      if (state.lines.length === 0) {
        void send();
        return;
      }
      timerRef.current = setTimeout(() => {
        // Re-validate identity at FIRE time, not just at schedule time.
        if (hydratedUserRef.current !== userId) return;
        void send();
      }, DEBOUNCE_MS);
    });
    return () => {
      saveNow = null;
      unsub();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [userId]);
}

/** Mount once inside <AuthProvider> (see main.tsx). Renders nothing. */
export function CartSync(): null {
  const { user } = useAuth();
  useCartSync(user?.id ?? null);
  return null;
}
