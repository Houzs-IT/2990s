// ----------------------------------------------------------------------------
// The AI Connector's records (migration 0237, owner 2026-12-25): who may reach
// 2990's through Claude or ChatGPT, at what level, the apps connected, and the
// log of what they did. Read by routes/mcp.ts (the apps), routes/ai-connector.ts
// (the POS page) and lib/ai-run.ts (one call).
//
// ── LEVELS ──────────────────────────────────────────────────────────────────
//   off · read (look things up) · change (and make changes, each after a yes)
// A person's own level wins, then the default. Whoever manages the connector (the
// Houzs wildcard `*`: Owner and Super Admin) starts at `change`, so the owner is
// never locked out by a default that is there for everyone else.
//
// ── WHOSE PERMISSIONS ───────────────────────────────────────────────────────
// The person's, as Houzs last gave them. An AI app brings no Houzs session, and
// one is never kept here, so what Houzs says is written down (`vouch`) each time
// the person opens the POS, and holds for fourteen days. Someone who has left cannot
// sign in to the POS, so their AI app stops by itself within that time; switching
// them off on the page stops it at once.
//
// ── KEYS ────────────────────────────────────────────────────────────────────
// Stored as SHA-256 hashes. They open this connector only. An app swaps its refresh
// key for a new pair; the old one works ten minutes more, because an app can ask
// twice at once, or lose the first answer, and must not be signed out for it.
// ----------------------------------------------------------------------------

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { POS_MARKETING_CAP, SALES_VIEW_ALL_CAP } from '@2990s/shared/marketing-access';
import type { Env } from '../env';
import { HR_READ, type HouzsCaller } from './houzs-identity';

export const LEVELS = ['off', 'read', 'change'] as const;
export type Level = (typeof LEVELS)[number];

const DAY = 86_400_000;
const VOUCHED_FOR = 14 * DAY;
const ACCESS_FOR = 12 * 3_600_000;
const REFRESH_FOR = 90 * DAY;
const OLD_KEY_FOR = 10 * 60_000;
const SIGN_IN_FOR = 15 * 60_000;
const CODE_FOR = 5 * 60_000;

export const db = (env: Env): SupabaseClient =>
  createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

type Row = Record<string, unknown>;
/** A read that failed is an error, never "nothing there": this decides who gets in. */
const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
const iso = (ms: number): string => new Date(ms).toISOString();
const text = (v: unknown): string | null => (v == null ? null : String(v));

/* ── keys ─────────────────────────────────────────────────────────────────── */

const b64url = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async (s: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export const newKey = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const hashOf = async (s: string): Promise<string> => [...(await sha256(s))].map((x) => x.toString(16).padStart(2, '0')).join('');
/** PKCE S256. */
export const challengeOf = async (verifier: string): Promise<string> => b64url(await sha256(verifier));

/* ── settings and people ──────────────────────────────────────────────────── */

export interface Settings { paused: boolean; defaultLevel: Level; toolsOff: string[]; updatedAt: string | null; updatedByName: string | null }

export async function readSettings(sb: SupabaseClient): Promise<Settings> {
  const r = must(await sb.from('ai_connector_settings').select('paused, default_level, tools_off, updated_at, updated_by_name').eq('id', 1).maybeSingle()) as Row | null;
  if (!r) throw new Error('The AI Connector has no settings row (0237).');
  return {
    paused: r.paused === true, defaultLevel: r.default_level as Level, toolsOff: (r.tools_off as string[] | null) ?? [],
    updatedAt: text(r.updated_at), updatedByName: text(r.updated_by_name),
  };
}

export const saveSettings = async (sb: SupabaseClient, v: Partial<{ paused: boolean; default_level: Level }>, by: string): Promise<void> => {
  must(await sb.from('ai_connector_settings').update({ ...v, updated_by_name: by, updated_at: iso(Date.now()) }).eq('id', 1));
};

/** Switch one tool. Written only over the list it was read from, so two managers switching
 *  two tools at the same moment both get their way. */
export async function switchTool(sb: SupabaseClient, name: string, on: boolean, by: string): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    const { toolsOff, updatedAt } = await readSettings(sb);
    const rest = toolsOff.filter((n) => n !== name);
    const r = must(await sb.from('ai_connector_settings').update({
      // Never the same time twice: the time is how a change in between is noticed.
      tools_off: on ? rest : [...rest, name], updated_by_name: by, updated_at: iso(Math.max(Date.now(), Date.parse(updatedAt!) + 1)),
    }).eq('id', 1).eq('updated_at', updatedAt!).select('id').maybeSingle());
    if (r) return;
  }
  throw new Error('The tools were being changed by someone else.');
}

export interface Person {
  userId: number; name: string; title: string | null; level: Level | null;
  setByName: string | null; setAt: string | null;
  /** The person as Houzs last vouched for them; null until they have used the POS since 0237. */
  caller: HouzsCaller | null; vouchedAt: string | null;
}
const PERSON = 'user_id, name, title, level, set_by_name, set_at, facts, facts_at';

const personOf = (r: Row): Person => {
  const f = r.facts as { permissions?: string[]; capabilities?: Record<string, boolean>; scmConfigWriter?: boolean } | null;
  return {
    userId: Number(r.user_id), name: String(r.name), title: text(r.title), level: (r.level as Level | null) ?? null,
    setByName: text(r.set_by_name), setAt: text(r.set_at), vouchedAt: text(r.facts_at),
    caller: f && {
      userId: Number(r.user_id), name: String(r.name), email: '', positionName: text(r.title),
      permissions: f.permissions ?? [], capabilities: f.capabilities ?? {}, scmConfigWriter: f.scmConfigWriter === true,
    },
  };
};

export const readPerson = async (sb: SupabaseClient, userId: number): Promise<Person | null> => {
  const r = must(await sb.from('ai_connector_people').select(PERSON).eq('user_id', userId).maybeSingle()) as Row | null;
  return r && personOf(r);
};
export const readPeople = async (sb: SupabaseClient): Promise<Person[]> =>
  ((must(await sb.from('ai_connector_people').select(PERSON).order('name')) ?? []) as Row[]).map(personOf);

/** Only what the routes behind the tools ask about. */
const KEPT_KEYS = ['*', HR_READ];
const KEPT_CAPS = [POS_MARKETING_CAP, SALES_VIEW_ALL_CAP, 'org.director', 'org.sales.staff'];

/** Write down what Houzs has just said about this person. Their level is not touched. */
export async function vouch(sb: SupabaseClient, caller: HouzsCaller): Promise<void> {
  must(await sb.from('ai_connector_people').upsert({
    user_id: caller.userId, name: caller.name || 'Staff', title: caller.positionName, facts_at: iso(Date.now()),
    facts: {
      permissions: caller.permissions.filter((p) => KEPT_KEYS.includes(p)),
      capabilities: Object.fromEntries(Object.entries(caller.capabilities).filter(([k]) => KEPT_CAPS.includes(k))),
      scmConfigWriter: caller.scmConfigWriter,
    },
  }, { onConflict: 'user_id' }));
}

export const setLevel = async (sb: SupabaseClient, userId: number, name: string, level: Level | null, by: string): Promise<void> => {
  must(await sb.from('ai_connector_people').upsert({ user_id: userId, name, level, set_by_name: by, set_at: iso(Date.now()) }, { onConflict: 'user_id' }));
};

/** May this person manage the connector: who is allowed, which tools are on, everyone's activity? */
export const isManager = (caller: HouzsCaller): boolean => caller.permissions.includes('*');

export const levelOf = (s: Settings, own: Level | null, caller: HouzsCaller): Level =>
  own ?? (isManager(caller) ? 'change' : s.defaultLevel);

/** What an AI app may do for this person right now, and if nothing, why, in words for them. */
export function standing(s: Settings, p: Person | null, now: number): { level: Level; caller: HouzsCaller; why: null } | { level: 'off'; why: string } {
  if (s.paused) return { level: 'off', why: 'The AI Connector is paused. Whoever manages it can switch it back on in the POS, under AI Connector.' };
  if (!p?.caller || !p.vouchedAt || now - Date.parse(p.vouchedAt) > VOUCHED_FOR) {
    return { level: 'off', why: 'Please open the POS (pos.2990shome.com) and sign in once, then ask again. For safety this is needed every 14 days.' };
  }
  const level = levelOf(s, p.level, p.caller);
  return level === 'off'
    ? { level, why: 'This account is not allowed to use the AI Connector. Whoever manages it can allow it in the POS, under AI Connector.' }
    : { level, caller: p.caller, why: null };
}

/* ── signing in ───────────────────────────────────────────────────────────── */

export interface SignIn { clientId: string; app: string; redirectUri: string; state: string | null; codeChallenge: string }

const seal = async (env: Env): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', new TextEncoder().encode(`ai-connector sign-in:${env.SUPABASE_SERVICE_ROLE_KEY}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const fromB64url = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0));

/** What an app asks for, sealed into the link to the "Allow?" page. Anyone can ask, so
 *  nothing is written down until a member of staff answers. */
export async function sealSignIn(env: Env, s: SignIn): Promise<string> {
  // The last part only makes each link its own: allowSignIn gives one link one code.
  const body = b64url(new TextEncoder().encode(JSON.stringify([s.clientId, s.app, s.redirectUri, s.state, s.codeChallenge, Date.now() + SIGN_IN_FOR, newKey()])));
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await seal(env), new TextEncoder().encode(body))))}`;
}

/** Null when it was not sealed here, or its fifteen minutes are over. */
export async function openSignIn(env: Env, sealed: string): Promise<SignIn | null> {
  const [body, mark] = sealed.split('.');
  if (!body || !mark || !/^[\w-]+\.[\w-]{43}$/.test(sealed)) return null;
  if (!await crypto.subtle.verify('HMAC', await seal(env), fromB64url(mark), new TextEncoder().encode(body))) return null;
  const [clientId, app, redirectUri, state, codeChallenge, until] = JSON.parse(new TextDecoder().decode(fromB64url(body))) as [string, string, string, string | null, string, number];
  return Date.now() < until ? { clientId, app, redirectUri, state, codeChallenge } : null;
}

/** The person says yes: the code their app exchanges, or null when this link was already answered with one. */
export async function allowSignIn(sb: SupabaseClient, sealed: string, s: SignIn, userId: number): Promise<string | null> {
  const code = newKey();
  const now = Date.now();
  const { error } = await sb.from('ai_connector_sign_ins').insert({
    // Its own link is its key, so one link gives one code. What was sealed, not the seal: that can be spelled in more than one way.
    id: await hashOf(sealed.split('.')[0]!), client_id: s.clientId, app: s.app, redirect_uri: s.redirectUri, code_challenge: s.codeChallenge,
    user_id: userId, code_hash: await hashOf(code), expires_at: iso(now + CODE_FOR),
  });
  if (error?.code === '23505') return null;
  if (error) throw new Error(error.message);
  await sb.from('ai_connector_sign_ins').delete().lt('expires_at', iso(now - DAY));
  return code;
}

/** The app hands its code in. The first use takes it; there is no second. */
export async function takeCode(sb: SupabaseClient, code: string): Promise<(Omit<SignIn, 'state'> & { userId: number }) | null> {
  const now = iso(Date.now());
  const r = must(await sb.from('ai_connector_sign_ins').update({ used_at: now })
    .eq('code_hash', await hashOf(code)).is('used_at', null).gt('expires_at', now)
    .select('client_id, app, redirect_uri, code_challenge, user_id').maybeSingle()) as Row | null;
  return r && { clientId: String(r.client_id), app: String(r.app), redirectUri: String(r.redirect_uri), codeChallenge: String(r.code_challenge), userId: Number(r.user_id) };
}

/* ── connected apps ───────────────────────────────────────────────────────── */

export interface Connection { id: string; userId: number; app: string; createdAt: string; lastUsedAt: string | null }
export interface Keys { access: string; refresh: string; expiresIn: number }
const CONNECTION = 'id, user_id, app, created_at, last_used_at';
const connectionOf = (r: Row): Connection => ({
  id: String(r.id), userId: Number(r.user_id), app: String(r.app), createdAt: String(r.created_at), lastUsedAt: text(r.last_used_at),
});

/** A new pair for a connected app. */
async function giveKeys(sb: SupabaseClient, connectionId: string): Promise<Keys> {
  const access = newKey();
  const refresh = newKey();
  const now = Date.now();
  must(await sb.from('ai_connector_keys').insert([
    { hash: await hashOf(access), connection_id: connectionId, kind: 'access', expires_at: iso(now + ACCESS_FOR) },
    { hash: await hashOf(refresh), connection_id: connectionId, kind: 'refresh', expires_at: iso(now + REFRESH_FOR) },
  ]));
  return { access, refresh, expiresIn: ACCESS_FOR / 1000 };
}

export async function connect(sb: SupabaseClient, s: { userId: number; clientId: string; app: string }): Promise<{ keys: Keys; connection: Connection }> {
  const r = must(await sb.from('ai_connector_connections')
    .insert({ user_id: s.userId, client_id: s.clientId, app: s.app, expires_at: iso(Date.now() + REFRESH_FOR) }).select(CONNECTION).single()) as Row;
  const connection = connectionOf(r);
  return { keys: await giveKeys(sb, connection.id), connection };
}

/** The connected app a key belongs to: null once either has run out or been ended. */
async function opened(sb: SupabaseClient, key: string, kind: 'access' | 'refresh'): Promise<(Connection & { clientId: string }) | null> {
  const r = must(await sb.from('ai_connector_keys').select(`ai_connector_connections!inner(${CONNECTION}, client_id)`)
    .eq('hash', await hashOf(key)).eq('kind', kind).gt('expires_at', iso(Date.now()))
    .is('ai_connector_connections.ended_at', null).maybeSingle()) as unknown as { ai_connector_connections: Row } | null;
  return r && { ...connectionOf(r.ai_connector_connections), clientId: String(r.ai_connector_connections.client_id) };
}
export const findConnection = (sb: SupabaseClient, access: string): Promise<Connection | null> => opened(sb, access, 'access');

/** New keys for old. */
export async function renew(sb: SupabaseClient, refresh: string, clientId: string): Promise<Keys | null> {
  const c = await opened(sb, refresh, 'refresh');
  if (!c) await endIfSpent(sb, refresh);
  if (!c || c.clientId !== clientId) return null;
  const keys = await giveKeys(sb, c.id);
  const now = Date.now();
  const soon = iso(now + OLD_KEY_FOR);
  const [old, kept] = await Promise.all([
    sb.from('ai_connector_keys').update({ expires_at: soon }).eq('hash', await hashOf(refresh)).gt('expires_at', soon),
    sb.from('ai_connector_connections').update({ expires_at: iso(now + REFRESH_FOR) }).eq('id', c.id),
    // Access keys only: a spent refresh key is kept, to be known again if it comes back.
    sb.from('ai_connector_keys').delete().eq('kind', 'access').lt('expires_at', iso(now - DAY)),
  ]);
  must(old);
  must(kept);
  return keys;
}

/** A refresh key that was swapped long ago is used again: two holders, and one of them stole
 *  it. There is no telling which, so the app is cut off and the person connects it again.
 *  Where the whole connection has run out, the key is only as old as the rest. */
async function endIfSpent(sb: SupabaseClient, refresh: string): Promise<void> {
  const r = must(await sb.from('ai_connector_keys').select('connection_id, ai_connector_connections!inner(expires_at)')
    .eq('hash', await hashOf(refresh)).eq('kind', 'refresh').gt('ai_connector_connections.expires_at', iso(Date.now() + OLD_KEY_FOR)).maybeSingle()) as Row | null;
  const ended = r && await endConnection(sb, String(r.connection_id), 'a key used twice');
  if (ended) await logEvent(sb, ended, 'disconnect', 'an old key was used again');
}

/** When an app was last used, to within five minutes. */
export async function markUsed(sb: SupabaseClient, c: Connection): Promise<void> {
  if (c.lastUsedAt && Date.now() - Date.parse(c.lastUsedAt) < 5 * 60_000) return;
  must(await sb.from('ai_connector_connections').update({ last_used_at: iso(Date.now()) }).eq('id', c.id));
}

/** Every app connected now, or one person's. */
export async function readConnections(sb: SupabaseClient, userId?: number): Promise<Connection[]> {
  const q = sb.from('ai_connector_connections').select(CONNECTION).is('ended_at', null).gt('expires_at', iso(Date.now())).order('created_at', { ascending: false });
  return ((must(await (userId === undefined ? q : q.eq('user_id', userId))) ?? []) as Row[]).map(connectionOf);
}

/** Cut an app off at once: anyone's, or only this person's own. */
export async function endConnection(sb: SupabaseClient, id: string, by: string, ownerId?: number): Promise<Connection | null> {
  const q = sb.from('ai_connector_connections').update({ ended_at: iso(Date.now()), ended_by_name: by }).eq('id', id).is('ended_at', null);
  const r = must(await (ownerId === undefined ? q : q.eq('user_id', ownerId)).select(CONNECTION).maybeSingle()) as Row | null;
  return r && connectionOf(r);
}

/** A line in the log that is not a call: an app was connected, or cut off. */
export async function logEvent(sb: SupabaseClient, c: Connection, tool: 'connect' | 'disconnect', what: string): Promise<void> {
  const person = await readPerson(sb, c.userId);
  must(await sb.from('ai_connector_calls').insert({
    connection_id: c.id, user_id: c.userId, user_name: person?.name ?? 'Staff', app: c.app, tool, kind: 'read', what, status: 'done',
  }));
}
