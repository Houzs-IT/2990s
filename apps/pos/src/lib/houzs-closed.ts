// The Houzs ERP closes now and then for an upgrade. While it does, this screen
// says so instead of failing button by button.
//
// Two steps, so that an order, its payments and its slip all go in: from
// startsAt the screen is covered as soon as no save is running, and the ERP
// itself refuses only from serverClosesAt (90 seconds later).

import { useEffect, useState } from 'react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { houzsApiRoot, IS_HOUZS } from './apiClient';
import { saveCartNow } from './cart-sync';
import { openedAgain } from './houzs-opens';
import { forgetRefusal, onRefusal } from './houzs-refused';
import { IS_SIMULATION } from './simulation-mode';

const ASK_EVERY_MS = 30_000;
const ASK_LIMIT_MS = 10_000;
/** Between the order and its slip no save runs for a moment. */
const SAVE_CHAIN_MS = 3_000;
/** How long "The system is open again" stays. */
const REOPENED_SHOWN_MS = 30_000;

export type PlannedTimes = { startsAt: number; endsAt: number | null };

export type HouzsStatus = {
  state: 'open' | 'soon' | 'closed';
  startsAt: number | null;
  serverClosesAt: number | null;
  expectedEndAt: number | null;
  note: string;
  /** A closing days ahead, or one that was announced and is off again. */
  planned: PlannedTimes | null;
  cancelled: PlannedTimes | null;
  /** How far this tablet's clock is behind the ERP's. */
  clockAhead: number;
};

const at = (value: unknown): number | null => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

const times = (value: unknown): PlannedTimes | null => {
  const said = (value ?? {}) as { startsAt?: unknown; expectedEndAt?: unknown };
  const startsAt = at(said.startsAt);
  return startsAt === null ? null : { startsAt, endsAt: at(said.expectedEndAt) };
};

/** Anything it does not understand is an error: the last answer stays. */
export async function askHouzs(): Promise<HouzsStatus> {
  const askedAt = Date.now();
  const res = await fetch(`${houzsApiRoot()}/system-upgrade`, { cache: 'no-store', signal: AbortSignal.timeout(ASK_LIMIT_MS) });
  const body = (await res.json()) as Record<string, unknown>;
  const { state } = body;
  if (!res.ok || (state !== 'open' && state !== 'soon' && state !== 'closed')) throw new Error('no maintenance status');
  const note = (body.note ?? {}) as { en?: unknown };
  return {
    state,
    startsAt: at(body.startsAt),
    serverClosesAt: at(body.serverClosesAt),
    expectedEndAt: at(body.expectedEndAt),
    note: typeof note.en === 'string' ? note.en : '',
    planned: times(body.planned),
    cancelled: times(body.cancelled),
    clockAhead: (at(body.now) ?? askedAt) - askedAt,
  };
}

/** Covered, or only warned? Once covered, only an answer of "open" uncovers. */
export function isCovered(status: HouzsStatus | undefined, now: number, was: boolean, quietSince: number | null): boolean {
  if (!status || status.state === 'open') return false;
  if (status.state === 'closed' || was) return true;
  const there = now + status.clockAhead;
  if (status.startsAt === null || there < status.startsAt) return false;
  if (status.serverClosesAt !== null && there >= status.serverClosesAt) return true;
  return quietSince !== null && now - quietSince >= SAVE_CHAIN_MS;
}

export function useHouzsClosed(): { status: HouzsStatus | undefined; covered: boolean; reopened: boolean; now: number } {
  const client = useQueryClient();
  const { data: status, refetch } = useQuery({
    queryKey: ['houzs-maintenance'],
    queryFn: askHouzs,
    enabled: IS_HOUZS && !IS_SIMULATION && houzsApiRoot() !== undefined,
    refetchInterval: ASK_EVERY_MS,
    refetchOnWindowFocus: 'always',
    retry: false,
    staleTime: 0,
  });
  useEffect(() => onRefusal(() => { void refetch(); }), [refetch]);
  const saving = useIsMutating() > 0;
  const [now, setNow] = useState(Date.now);
  const [covered, setCovered] = useState(false);
  const [reopened, setReopened] = useState(false);
  const [quietSince, setQuietSince] = useState<number | null>(Date.now);

  useEffect(() => { setQuietSince(saving ? null : Date.now()); }, [saving]);

  const announced = status !== undefined && (status.state !== 'open' || status.planned !== null || status.cancelled !== null);
  useEffect(() => {
    if (!announced) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(tick);
  }, [announced]);

  const next = isCovered(status, now, covered, quietSince);
  useEffect(() => {
    if (next === covered) return;
    setCovered(next);
    if (next) { setReopened(false); return; }
    setReopened(true);
    forgetRefusal();
    // Open again: the cart change that was refused, then everything on the screen.
    openedAgain();
    void saveCartNow().then(() => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'houzs-maintenance' }));
  }, [next, covered, client]);
  useEffect(() => {
    if (!reopened) return;
    const over = window.setTimeout(() => setReopened(false), REOPENED_SHOWN_MS);
    return () => window.clearTimeout(over);
  }, [reopened]);

  return { status, covered: next, reopened: reopened && !next, now };
}
