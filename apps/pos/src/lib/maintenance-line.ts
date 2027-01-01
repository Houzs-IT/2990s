// The line about a closing that is days ahead, or was cancelled. Staff only.

import { spoken } from './maintenance-words';
import type { HouzsStatus } from './houzs-closed';

const SEEN = 'pos.maintenanceSeen';
const HOUR_MS = 60 * 60_000;

/** Not for someone signing in, and not on a page a customer reads or a paper. */
const NOT_HERE = /^\/(login|set-password|story|product-story|print)(\/|$)/;

export type MaintenanceLine = { kind: 'planned' | 'cancelled'; key: string; startsAt: number; endsAt: number | null };
type Seen = { key: string; at: number };
let hiddenHere: Seen | null = null;

function lastSeen(): Seen | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN) ?? 'null') as Partial<Seen> | null;
    return typeof raw?.key === 'string' && typeof raw.at === 'number' ? { key: raw.key, at: raw.at } : hiddenHere;
  } catch {
    return hiddenHere;
  }
}

/** OK was pressed. A new time is a new key, so it shows again. */
export function lineSeen(line: MaintenanceLine, now: number): void {
  const seen: Seen = { key: line.key, at: now };
  try {
    localStorage.setItem(SEEN, JSON.stringify(seen));
  } catch {
    hiddenHere = seen;
  }
}

function hidden(line: MaintenanceLine, now: number): boolean {
  const seen = lastSeen();
  if (seen?.key !== line.key) return false;
  if (line.kind === 'cancelled') return true;
  const hourBefore = line.startsAt - HOUR_MS;
  return spoken(seen.at).day === spoken(now).day && !(now >= hourBefore && seen.at < hourBefore);
}

export function maintenanceLine(status: HouzsStatus, now: number, path: string, signedIn: boolean): MaintenanceLine | null {
  if (status.state !== 'open' || !signedIn || NOT_HERE.test(path)) return null;
  const said = status.planned ?? status.cancelled;
  if (!said || said.startsAt <= now) return null;
  const kind = status.planned ? 'planned' : 'cancelled';
  const line: MaintenanceLine = { kind, key: `${kind}:${said.startsAt}:${said.endsAt ?? ''}`, ...said };
  return hidden(line, now) ? null : line;
}
