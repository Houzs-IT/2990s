// What a screen was told the last time, kept on this device (owner 2026-12-27). The POS
// opens with it at once and changes to the new answer as that comes in, about a second later.
//
//  · Kept as the server sent it. What a screen makes of it is worked out each time, so a new
//    version of the POS never meets what an older one had made.
//  · Only the shop's lists: products, Models, categories, stories. Never a customer, an order,
//    the staff or their permissions. A list that says more than the shelf does (SKU Master's
//    has costs) is `mine`: kept for whoever is signed in, gone when they sign out.
//  · To look at, not to save from: whatever sends back what it shows, or pays by it, waits for
//    the new answer (isLastAnswer).
//  · A new version of the POS may read a field that an answer from before it does not have. A screen
//    that fails on one starts again without them (LastAnswerGuard).
//  · It is in the browser's Cache storage, which index.html empties when the app comes up blank.

import { Component, type ReactNode } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { authedFetch } from './apiClient';
import { getHouzsStaffId, lastAnswersOf } from './houzsSession';
import { IS_SIMULATION } from './simulation-mode';

const SHOP = 'pos-last-answers';
const KEPT_AT = 'x-kept-at';
const TOO_OLD_MS = 7 * 24 * 60 * 60_000;
/** Written down once the screen has had its turn. */
const KEEP_AFTER_MS = 2_000;

/** The times of the ones now on the screen. Not "before the POS was opened": a device's clock can be set back. */
const shown = new Set<number>();

/** Is this still what we were told the last time? Ask it with the query's `dataUpdatedAt`. */
export const isLastAnswer = (updatedAt: number | undefined): boolean => shown.has(updatedAt ?? 0);

export type Ask = <T>(path: string) => Promise<T>;
/** Asks for one path, and hands over the answer as it was sent. */
type AskServer = <T>(path: string, asSent: (text: string) => void) => Promise<T>;

interface Asked { client: QueryClient; queryKey: readonly unknown[] }
interface From {
  mine?: boolean;
  /** Another server than Houzs: a name for it, and how it is asked. */
  server?: { name: string; ask: AskServer };
}

const HOUZS = { name: 'houzs', ask: ((path, asSent) => authedFetch(path, undefined, undefined, asSent)) as AskServer };

/** The store an answer belongs in, or null where nothing may be kept. */
const storeFor = (mine: boolean | undefined): string | null => {
  if (IS_SIMULATION || !('caches' in globalThis)) return null;
  if (!mine) return SHOP;
  const staff = getHouzsStaffId();
  return staff ? lastAnswersOf(staff) : null;
};

/** The same answer comes in twice a minute while a screen is open: written down once. */
const written = new Map<string, string>();

/** A screen has failed on one: none is shown again until the POS is opened afresh. */
let failed = false;

function keep(url: string, text: string, mine: boolean | undefined): void {
  const store = storeFor(mine);
  if (!store || written.get(url) === text) return;
  written.set(url, text);
  setTimeout(() => {
    // Someone else has signed in since, or nobody is.
    if (storeFor(mine) !== store) return;
    const answer = new Response(text, { headers: { 'content-type': 'application/json', [KEPT_AT]: String(Date.now()) } });
    caches.open(store).then((c) => c.put(url, answer)).catch(() => { /* no room, or not allowed here: the next opening waits, as it always did */ });
  }, KEEP_AFTER_MS);
}

/**
 * For useQuery, in place of `queryFn`. `read` gets what it needs through `ask`, and makes of it
 * what the screen shows:
 *
 *   useQuery({ queryKey: ['x'], ...withLastAnswer(async (ask) => (await ask<{ x: X[] }>('/x')).x) })
 */
export function withLastAnswer<T>(read: (ask: Ask) => Promise<T>, { mine, server = HOUZS }: From = {}) {
  const urlOf = (path: string) => `/last-answer/${server.name}${path}`;
  const queryFn = () => read((path) => server.ask(path, (text) => keep(urlOf(path), text, mine)));

  const showLast = async ({ client, queryKey }: Asked) => {
    const store = storeFor(mine);
    if (!store) return;
    let at = Date.now() - 60_000;
    const data = await read(async <A>(path: string): Promise<A> => {
      const kept = await caches.match(urlOf(path), { cacheName: store });
      const keptAt = Number(kept?.headers.get(KEPT_AT));
      if (!kept || !(Date.now() - keptAt < TOO_OLD_MS)) throw new Error('nothing kept');
      at = Math.min(at, keptAt);
      return (await kept.json()) as A;
    });
    // The new answer may have been the quicker one.
    if (failed || client.getQueryData(queryKey) !== undefined) return;
    shown.add(at);
    client.setQueryData(queryKey, data, { updatedAt: at });
  };

  const persister = (_: unknown, asked: Asked): Promise<T> => {
    if (asked.client.getQueryData(asked.queryKey) === undefined) showLast(asked).catch(() => { /* nothing kept: wait for the answer */ });
    return queryFn();
  };
  return { queryFn, persister };
}

/**
 * Around the screens. One that fails while it shows a last answer most likely fails on that: they are
 * all forgotten, and it starts again as if nothing had been kept. Any other failure goes on to the router.
 */
export class LastAnswerGuard extends Component<{ client: QueryClient; children: ReactNode }, { error?: unknown }> {
  override state: { error?: unknown } = {};
  static getDerivedStateFromError(error: unknown) { return { error }; }

  old() { return this.props.client.getQueryCache().findAll({ predicate: (q) => isLastAnswer(q.state.dataUpdatedAt) }); }

  override componentDidCatch() {
    const old = this.old();
    if (!old.length) return;
    failed = true;
    written.clear();
    for (const store of [storeFor(false), storeFor(true)]) if (store) caches.delete(store).catch(() => {});
    for (const q of old) q.reset();
    this.setState({ error: undefined });
  }

  override render() {
    if (this.state.error === undefined) return this.props.children;
    if (this.old().length) return null;
    throw this.state.error;
  }
}
