// ----------------------------------------------------------------------------
// What every tool of the AI Connector is made of (owner 2026-12-25). The tools are in
// the files beside this one, one file to a part of the POS; ../ai-tools.ts lists them.
//
// ── ONE SET OF RULES ────────────────────────────────────────────────────────
// A tool never touches a table a screen writes. It calls the route the screen's own
// button calls, as the person who connected the app, so that route's permission check,
// validation, version check and price check hold for the AI too:
//   · `Kit.get` and a `Call`        2990's own API (Marketing, stories, commission, vouchers)
//   · `Kit.houzs`, `to: 'houzs'`    Houzs, where orders, products and prices are
// `may` is who the POS itself opens that screen to. It is not only for show: some routes
// let in more people than the screen does, and /campaign-promos asks nobody who they are.
//
// ── CHANGES ─────────────────────────────────────────────────────────────────
// A change tool changes nothing. It returns a `Plan`: what would change, before and
// after, and the saves that would do it. Every word that would change has to be in
// `lines`: they are what the person agrees to. ../ai-run.ts asks the person, works the
// plan out again at their yes, and saves only if the lines are still the same.
// ----------------------------------------------------------------------------

import type { SupabaseClient } from '@supabase/supabase-js';
import { isMarketingMember } from '@2990s/shared/marketing-access';
import { z } from 'zod';
import type { Env } from '../../env';
import { HR_MANAGE, HR_READ, SO_DATE_OFF, callerHas, type HouzsCaller } from '../houzs-identity';

/** Why something cannot be done, in words for the person. `code` and `detail`: as the route itself put it. */
export class Refusal extends Error {
  constructor(message: string, readonly code?: string, readonly detail: Record<string, unknown> = {}) { super(message); }
}

/** A picture to look at. */
export interface Picture { name: string; type: string; data: Uint8Array<ArrayBuffer> }
/** A photo, a document or a video the person sent for their app (./files.ts). It is read when it is wanted, and a video a part at a time: whole, it is too large to hold. */
export interface SentFile { name: string; type: string; size: number; read: (from?: number, length?: number) => Promise<Uint8Array<ArrayBuffer>> }

export interface Kit {
  env: Env; sb: SupabaseClient; caller: HouzsCaller;
  /** The address people reach this API at. */
  site: string;
  /** Look something up in 2990's own API, as this person. */
  get: <T>(path: string) => Promise<T>;
  /** Look something up in Houzs, as this person: `/venues` is its /api/scm/venues, `~/pos/sales-stats` its /api/pos/sales-stats. */
  houzs: <T>(path: string) => Promise<T>;
  /** The photo behind an address there. */
  picture: (path: string, from?: 'houzs') => Promise<Picture>;
  file: (id: string) => Promise<SentFile>;
}

/** One thing that changes: what it is, and its words before and after ('' = empty). */
export interface Line { what: string; from: string; to: string }
/** One save. `to: 'houzs'`: there, with the path written as for `Kit.houzs`. A body that is not a plain object goes as it is. */
export interface Call { to?: 'houzs'; method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; body?: unknown; headers?: Record<string, string> }
/** For a change whose saves need what an earlier one gave back. */
export interface Doing {
  /** This change's own id: a save that takes a key against being made twice takes this. */
  id: string;
  send: <T>(call: Call) => Promise<T>;
  /** Say that a part is saved, so that the person is told if a later part is refused. */
  did: (part: string) => void;
}
export interface Plan {
  title: string; lines: Line[]; note?: string;
  /** Saves that stand by themselves, made one after the other; `lines` has one for each, in the same order, when there are several. */
  calls?: Call[];
  /** Or the work itself. What it returns is told to the person after "Done". */
  run?: (d: Doing) => Promise<string | void>;
}

export const AREAS = [
  'My orders', 'Selling', 'Prices', 'Product options', 'Promotions and vouchers', 'Products and stories', 'Showrooms and launches', 'Sales figures',
  'Commission', 'Order form lists', 'IT Support', 'Photos and files',
] as const;
export type Area = (typeof AREAS)[number];

interface Base {
  name: string; title: string; area: Area; about: string; hint?: string;
  who: string; may: (c: HouzsCaller) => boolean; args: z.ZodTypeAny;
  /** It takes something away, so an app that marks such tools can mark it. */
  removes?: true;
  /** A look-up that is only of use to someone who may change things. */
  forChanges?: true;
}
export type Tool =
  | (Base & { kind: 'read'; run: (k: Kit, a: never) => Promise<unknown> })
  | (Base & { kind: 'change'; plan: (k: Kit, a: never) => Promise<Plan> });

export const read = <S extends z.ZodRawShape>(t: Omit<Base, 'args'> & { args: S; run: (k: Kit, a: z.infer<z.ZodObject<S>>) => Promise<unknown> }): Tool =>
  ({ ...t, kind: 'read', args: z.object(t.args).strict() }) as unknown as Tool;
export const change = <S extends z.ZodRawShape>(t: Omit<Base, 'args'> & { args: S; plan: (k: Kit, a: z.infer<z.ZodObject<S>>) => Promise<Plan> }): Tool =>
  ({ ...t, kind: 'change', args: z.object(t.args).strict() }) as unknown as Tool;

/** What a look-up returns when there are pictures to look at as well as words. */
export class WithPictures { constructor(readonly found: Record<string, unknown>, readonly pictures: Picture[]) {} }

/* ── who ──────────────────────────────────────────────────────────────────── */

export const anyone = (): boolean => true;
/** Who the POS opens Maintain to (its lib/houzs-perms.ts › useMaintainAccess). */
export const opensMaintain = (c: HouzsCaller): boolean =>
  c.permissions.includes('*') || c.scmConfigWriter || (c.positionName ?? '').trim().toLowerCase() === 'sales director';
export const opensMarketing = (c: HouzsCaller): boolean => isMarketingMember(c) || opensMaintain(c);
/** The marketing account walks the whole handover, but the POS never lets it place the order. */
export const sells = (c: HouzsCaller): boolean => !isMarketingMember(c);
export const seesCommission = (c: HouzsCaller): boolean => callerHas(c, HR_READ);
export const runsCommission = (c: HouzsCaller): boolean => callerHas(c, HR_MANAGE);
export const movesBack = (c: HouzsCaller): boolean => callerHas(c, SO_DATE_OFF);

export const EVERYONE = 'Everyone allowed';
export const SELLERS = 'Everyone allowed, except the marketing account';
export const MARKETING = 'Marketing, and those who can open Maintain';
export const MAINTAIN = 'Those who can open Maintain';
export const HR = 'Those who can open Commission';
export const HR_EDIT = 'Those who can edit Commission';
export const MOVES_BACK = 'Owner, Super Admin, and those Houzs lets take a processing date off';
/** Open to everyone, but for one part of it. */
export const but = (what: string, who: string): string => `${EVERYONE} (${what}: only ${who})`;

/* ── finding what a person means ──────────────────────────────────────────── */

/** As names are compared: capitals, spaces and the several ways the lists write inches (11“, 13'') make no difference. */
const plain = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/''|[“”″]/g, '"');
export const same = (a: string, b: string): boolean => plain(a) === plain(b);

/** Is this part of that name? A number is that number, and never a part of another: 2 is not in 12". */
const partOf = (asked: string, n: string): boolean => {
  const [part, all] = [plain(asked), plain(n)];
  const number = /^(\d+(?:\.\d+)?)"?$/.exec(part)?.[1];
  return number ? new RegExp(`(^|[^\\d.])${number.replace('.', '\\.')}(?!\\.?\\d)`).test(all) : all.includes(part);
};

/** The one thing meant: by its name to the letter, by its name, then by part of it. Never a guess between two. */
export function pick<T>(list: T[], asked: string, names: (t: T) => Array<string | null | undefined>, kind: string): T {
  const named = (x: T): string[] => names(x).filter((n): n is string => !!n);
  const by = (is: (n: string) => boolean): T[] => list.filter((x) => named(x).some(is));
  const found = [(n: string) => n === asked, (n: string) => same(n, asked), (n: string) => partOf(asked, n)].map(by).find((some) => some.length) ?? [];
  if (found.length === 1) return found[0]!;
  const few = (xs: T[]) => [...new Set(xs.map((x) => named(x)[0]))].slice(0, 12).join(', ');
  if (found.length) throw new Refusal(`More than one ${kind} matches "${asked}": ${few(found)}. Say which one.`);
  throw new Refusal(`No ${kind} matches "${asked}".${list.length && list.length <= 30 ? ` There are: ${few(list)}.` : ''}`);
}

/* ── saying things ────────────────────────────────────────────────────────── */

/** An amount in sen. */
export const rm = (sen: unknown): string => { const n = Math.round(Number(sen ?? 0)); return `RM ${(n / 100).toLocaleString('en-MY', { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 })}`; };
/** An amount in sen, or none at all. */
export const rmOr = (sen: number | null | undefined, none: string): string => (sen == null ? none : rm(sen));
export const sen = (ringgit: number): number => Math.round(ringgit * 100);
/** An amount in RM. */
export const myr = (ringgit: unknown): string => rm(sen(Number(ringgit ?? 0)));
export const pct = (bps: unknown): string => `${Number(bps ?? 0) / 100}%`;
export const onOff = (v: unknown): string => (v ? 'On' : 'Off');
/** Leave out what is blank. */
export const filled = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length)));
/** Only what was asked to change. */
export const sent = <T extends Record<string, unknown>>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
export const changed = (lines: Line[]): Line[] => lines.filter((l) => l.from !== l.to);
export const NOTHING = 'Nothing to change: it already says this.';
/** The lines that change, or a refusal when none does. */
export const mustChange = (lines: Line[], otherwise = NOTHING): Line[] => {
  const some = changed(lines);
  if (!some.length) throw new Refusal(otherwise);
  return some;
};

/** Many small saves of one change, ten at a time. When one is refused, the ones made before it are counted. */
export async function inTens<T>(d: Doing, list: T[], what: string, save: (x: T) => Promise<unknown>): Promise<void> {
  let made = 0;
  for (let i = 0; i < list.length; i += 10) {
    const some = await Promise.allSettled(list.slice(i, i + 10).map(save));
    made += some.filter((x) => x.status === 'fulfilled').length;
    const bad = some.find((x) => x.status === 'rejected');
    if (!bad) continue;
    if (made) d.did(`${made} of ${list.length} ${what} are changed`);
    throw bad.reason;
  }
}

/** Today in Malaysia, YYYY-MM-DD. */
export const today = (): string => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
/** The Malaysian day of a moment. */
export const dayOf = (at: unknown): string => (at ? new Date(Date.parse(String(at)) + 8 * 3_600_000).toISOString().slice(0, 10) : '');

/* ── arguments many tools take ────────────────────────────────────────────── */

export const day = (about?: string) => z.string().date('write a real date, as YYYY-MM-DD').describe(about ? `${about}, YYYY-MM-DD` : 'YYYY-MM-DD');
export const words = (most: number, about?: string) => { const t = z.string().trim().max(most); return about ? t.describe(about) : t; };
export const name = (about: string, most = 200) => z.string().trim().min(1).max(most).describe(about);
/** A price as a person says it, in RM. */
export const ringgit = (about: string, most = 1_000_000) => z.number().min(0).max(most).describe(about);

/* ── telling an app about them ────────────────────────────────────────────── */

/** A tool's arguments as JSON Schema: the few zod shapes used here, no more. */
export function jsonSchema(t: z.ZodTypeAny): Record<string, unknown> {
  const about = t.description ? { description: t.description } : {};
  if (t instanceof z.ZodOptional) return { ...jsonSchema(t.unwrap() as z.ZodTypeAny), ...about };
  if (t instanceof z.ZodString) return { type: 'string', ...about };
  if (t instanceof z.ZodNumber) return { type: t.isInt ? 'integer' : 'number', ...(t.minValue === null ? {} : { minimum: t.minValue }), ...(t.maxValue === null ? {} : { maximum: t.maxValue }), ...about };
  if (t instanceof z.ZodBoolean) return { type: 'boolean', ...about };
  if (t instanceof z.ZodEnum) return { type: 'string', enum: t.options as unknown, ...about };
  if (t instanceof z.ZodArray) return { type: 'array', items: jsonSchema(t.element as z.ZodTypeAny), ...about };
  if (t instanceof z.ZodObject) {
    const shape = t.shape as Record<string, z.ZodTypeAny>;
    const required = Object.keys(shape).filter((k) => !shape[k]!.isOptional());
    return { type: 'object', properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, jsonSchema(v)])), ...(required.length ? { required } : {}), additionalProperties: false, ...about };
  }
  throw new Error('This argument type has no JSON Schema here.');
}
