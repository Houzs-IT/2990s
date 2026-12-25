// The AI Connector's tools, worked end to end in tests: the POS's own simulation of Houzs
// (apps/pos/src/simulation) stands in for Houzs, and memory-db for our database. A test file says
//   vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

import { vi } from 'vitest';
import type { Env } from '../src/env';
import type { Connection } from '../src/lib/ai-connector';
import { posAiSessionAllows } from './houzs-pos-ai';
import { memoryDb } from './memory-db';

export const db = memoryDb();
export const supabase = { createClient: () => db.client() };

const files = new Map<string, { data: Uint8Array; type: string; name: string }>();
const bucket = {
  head: async (key: string) => (files.has(key) ? {} : null),
  get: async (key: string) => { const f = files.get(key); return f && { httpMetadata: { contentType: f.type }, customMetadata: { name: f.name }, arrayBuffer: async () => f.data.slice().buffer }; },
  put: async (key: string, data: Uint8Array, o: { httpMetadata?: { contentType?: string }; customMetadata?: { name?: string } } = {}) => { files.set(key, { data, type: o.httpMetadata?.contentType ?? '', name: o.customMetadata?.name ?? '' }); },
};
export const env = {
  SUPABASE_URL: 'https://t.co', SUPABASE_SERVICE_ROLE_KEY: 'k', HOUZS_API_ROOT: 'https://h.test/api', HOUZS_COMPANY_ID: '2',
  POS_PORTAL_URL: 'https://pos.test', ALLOWED_ORIGINS: 'https://pos.test', READ_ONLY_MODE: 'false', SO_ITEM_PHOTOS: bucket,
} as unknown as Env;

/** Who Houzs knows, by the session token of their POS. */
export const PEOPLE: Record<string, Record<string, unknown>> = {
  boss: { id: 1, name: 'Owner', position_name: 'Owner', permissions: ['*'], capabilities: {} },
  mkt: { id: 2, name: 'Mei', position_name: 'Sales Marketing', permissions: [], capabilities: { 'org.sales.staff': true, 'org.director': false } },
  sales: { id: 3, name: 'Tan', position_name: 'Sales Executive', permissions: [], capabilities: { 'org.sales.staff': true } },
};

export interface Seen { method: string; path: string; body: unknown; headers: Headers }
/** Everything the tools asked of Houzs, in order. */
export const seen: Seen[] = [];
export const writes = (): Seen[] => seen.filter((s) => s.method !== 'GET');
type Answer = (body: any, url: URL) => unknown;
/** Answers that stand in front of the simulation: "PATCH /venues/1" → its body, or a Response. */
export let instead: Record<string, Answer> = {};

interface Simulation { handleSimulationRequest: (url: string, init?: RequestInit) => Promise<Response>; resetSimulation: () => void; getSimulationSnapshot: () => any }
let simulation: Simulation;
/** Whom the simulation takes itself to be answering: it asks its browser. */
const PERSONA: Record<string, string> = { boss: 'director', mkt: 'marketing' };
let persona = 'director';

const houzs = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
  const who = PEOPLE[token.replace(/^ai-/, '')];
  if (url.pathname === '/api/auth/me') return who ? Response.json({ user: { ...who, session_origin: token.startsWith('ai-') ? 'pos_ai' : 'pos' } }) : Response.json({}, { status: 401 });
  if (url.pathname === '/api/pos/connector-login') return who ? Response.json({ token: `ai-${token}` }) : Response.json({}, { status: 401 });
  if (url.pathname === '/api/auth/logout') return Response.json({ ok: true });
  if (!who || !token.startsWith('ai-')) return Response.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!posAiSessionAllows(method, url.pathname)) return Response.json({ error: `Houzs keeps ${method} ${url.pathname} shut`, code: 'pos_ai_session_scope' }, { status: 403 });
  const path = url.pathname.replace(/^\/api\/scm/, '').replace(/^\/api/, '~');
  const raw = init.body;
  const body = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw;
  seen.push({ method, path: `${path}${url.search}`, body, headers });
  const mine = instead[`${method} ${path}`] ?? instead[`${method} ${path}${url.search}`];
  if (mine) { const out = mine(body, url); return out instanceof Response ? out : Response.json(out); }
  persona = PERSONA[token.replace(/^ai-/, '')] ?? 'sales';
  return simulation.handleSimulationRequest(url.toString(), init);
};

const row = () => ({ id: crypto.randomUUID(), at: new Date().toISOString(), created_at: new Date().toISOString() });
/** A clean start: the simulation as it ships, nobody connected. */
export async function start(tables: Record<string, Array<Record<string, unknown>>> = {}): Promise<void> {
  // By a name TypeScript does not follow: the POS is a browser app, with types of its own.
  const at = new URL('../../pos/src/simulation/api.ts', (import.meta as unknown as { url: string }).url).href;
  simulation ??= await import(/* @vite-ignore */ at) as Simulation;
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key === '2990:simulation:persona' ? persona : null), setItem: () => {}, removeItem: () => {} });
  simulation.resetSimulation();
  vi.stubGlobal('fetch', vi.fn(houzs));
  seen.length = 0;
  instead = {};
  files.clear();
  db.broken.clear();
  // Migration 0212's two functions: a voucher is taken from the stock, and given back.
  db.functions = {
    claim_campaign_promo: (a) => {
      const c = db.tables.campaign_promos?.find((x) => x.id === a.p_campaign_id && x.active === true && Number(x.stock_used) < Number(x.stock_total));
      if (!c) throw new Error('campaign_unavailable');
      c.stock_used = Number(c.stock_used) + 1;
      const taken = { id: crypto.randomUUID(), campaign_id: c.id, status: 'RESERVED', applied_centi: a.p_applied_centi, redeemed_by_name: a.p_redeemed_by_name, terms_snapshot: c.terms, created_at: new Date().toISOString() };
      (db.tables.campaign_promo_redemptions ??= []).push(taken);
      return taken;
    },
    release_campaign_promo: (a) => {
      const r = db.tables.campaign_promo_redemptions?.find((x) => x.id === a.p_redemption_id && x.status !== 'RELEASED');
      if (!r) return false;
      Object.assign(r, { status: 'RELEASED', release_reason: a.p_reason });
      const c = db.tables.campaign_promos!.find((x) => x.id === r.campaign_id)!;
      c.stock_used = Number(c.stock_used) - 1;
      return true;
    },
  };
  db.unique = { ai_connector_sign_ins: 'id', ai_connector_keys: 'hash' };
  db.defaults = {
    ai_connector_calls: () => ({ ...row(), what: '', note: null, ms: null, change: null, expires_at: null, decided_at: null }),
    ai_connector_people: () => ({ title: null, level: null, set_by_name: null, set_at: null, facts: null, facts_at: null, houzs_key: null, houzs_key_at: null }),
  };
  db.tables = { ai_connector_settings: [{ id: 1, paused: false, default_level: 'change', tools_off: [], updated_by_name: null, updated_at: '2026-12-25T00:00:00Z' }], ...tables };
}
export const orders = () => simulation.getSimulationSnapshot().orders as Array<{ salesOrder: any; items: any[]; payments: any[] }>;
export const snapshot = () => simulation.getSimulationSnapshot();
/** Ask the simulation itself, as a screen would, past the connector. */
export const screen = async (method: string, path: string, body?: unknown): Promise<any> => (await simulation.handleSimulationRequest(`https://h.test/api/scm${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json();

/** One person's app. */
export async function app(who: string) {
  const { callTool } = await import('../src/lib/ai-run');
  const { db: client, linkHouzs, vouch } = await import('../src/lib/ai-connector');
  const { resolveHouzsCaller } = await import('../src/lib/houzs-identity');
  const r = await resolveHouzsCaller(who, env.HOUZS_API_ROOT, env.HOUZS_COMPANY_ID);
  if (!r.ok) throw new Error(r.reason);
  const sb = client(env);
  await vouch(sb, r.caller);
  await linkHouzs(env, sb, r.caller.userId, who);
  const me: Connection = { id: crypto.randomUUID(), userId: r.caller.userId, app: 'Claude', createdAt: '', lastUsedAt: null };
  const call = async (name: string, args: object, how: { state?: string; answer?: 'yes' | 'no' } = {}) => {
    const reply = await callTool(env, me, name, args as Record<string, unknown>, { canAsk: true, site: 'https://api.test', ...how });
    if (!reply) throw new Error(`There is no tool called ${name}.`);
    return reply;
  };
  return {
    /** Look something up: what came back, or the refusal's words. */
    async look(name: string, args: object = {}): Promise<any> {
      const r = await call(name, args);
      if ('ask' in r) throw new Error(`${name} asked instead of answering: ${r.message}`);
      return r.isError ? { refused: r.text } : JSON.parse(r.text);
    },
    /** Ask for a change: the words the person would be shown, and what to do with their answer. */
    async propose(name: string, args: object): Promise<{ shown: string; yes: () => Promise<string>; no: () => Promise<string> }> {
      const r = await call(name, args);
      if (!('ask' in r)) throw new Error(`${name}: ${r.text}`);
      const then = async (answer: 'yes' | 'no') => { const done = await call(name, args, { state: r.ask, answer }); if ('ask' in done) throw new Error('asked twice'); return done.text; };
      return { shown: r.message, yes: () => then('yes'), no: () => then('no') };
    },
    /** A change that should not even be offered: why. */
    async refused(name: string, args: object): Promise<string> {
      const r = await call(name, args);
      if ('ask' in r) throw new Error(`${name} offered: ${r.message}`);
      if (!r.isError) throw new Error(`${name} answered: ${r.text}`);
      return r.text;
    },
    /** A photo the person sent through upload_link. */
    async file(type: 'image/jpeg' | 'application/pdf' = 'image/jpeg', name = 'slip.jpg'): Promise<string> {
      const id = crypto.randomUUID();
      await bucket.put(`ai-uploads/${me.userId}/${id}`, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), { httpMetadata: { contentType: type }, customMetadata: { name } });
      return id;
    },
  };
}
