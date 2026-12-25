import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from '../../test/memory-db';
import type { Env } from '../env';

const db = memoryDb();
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db.client() }));

import api from '../index';
import { challengeOf, hashOf } from '../lib/ai-connector';

const SITE = 'https://api.test';
const env = {
  SUPABASE_URL: 'https://t.co', SUPABASE_SERVICE_ROLE_KEY: 'k', HOUZS_API_ROOT: 'https://h.test/api', HOUZS_COMPANY_ID: '2',
  POS_PORTAL_URL: 'https://pos.test', ALLOWED_ORIGINS: 'https://pos.test,https://erp.test', READ_ONLY_MODE: 'false',
} as unknown as Env;
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CLAUDE_BACK = 'https://claude.ai/api/mcp/auth_callback';
const CODE_APP = 'https://claude.ai/oauth/claude-code-client-metadata';
const VERIFIER = 'v'.repeat(50);

const PIN = '246810';
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** The people Houzs knows, by their session token. The owner has just signed in by email, the others with a PIN. */
const people = (): Record<string, Record<string, unknown>> => ({
  boss: { id: 1, name: 'Owner', position_name: 'Owner', permissions: ['*'], capabilities: {}, session_origin: null, last_login_at: ago(1).slice(0, 19).replace('T', ' ') },
  mkt: { id: 2, name: 'Mei', position_name: 'Sales Marketing', permissions: [], capabilities: { 'org.sales.staff': true, 'org.director': false }, session_origin: 'pos' },
  sales: { id: 3, name: 'Tan', position_name: 'Sales Executive', permissions: [], capabilities: { 'org.sales.staff': true }, session_origin: 'pos' },
  finance: { id: 4, name: 'Fin', position_name: 'Finance Manager', permissions: ['scm.so.view_all'], capabilities: { 'scm.sales.viewAll': true, 'org.director': false }, session_origin: null, last_login_at: ago(1) },
});
let STAFF = people();
/** Another site's answer, by address. */
let sites: Record<string, () => Response> = {};
const web = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith('/auth/me')) {
    const user = STAFF[(new Headers(init?.headers).get('authorization') ?? '').replace('Bearer ', '')];
    return new Response(JSON.stringify(user ? { user } : {}), { status: user ? 200 : 401 });
  }
  if (url.endsWith('/pos/verify-pin')) return Response.json({ valid: (JSON.parse(String(init!.body)) as { pin: string }).pin === PIN });
  return sites[url]?.() ?? new Response('no', { status: 404 });
});

const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const story = (over: object = {}) => ({
  id: uuid(7), model_id: 'm-elke', model_name: 'ELKE', category: 'Sofa', archived_at: null, updated_at: '2026-12-20T00:00:00Z', updated_by_name: 'Mei',
  content: { draft: false, items: [{ id: 'a', name: 'Material', h: 'Soft', t: 'Leather', f: '' }] }, ...over,
});

beforeEach(() => {
  vi.stubGlobal('fetch', web);
  web.mockClear();
  sites = {};
  STAFF = people();
  db.broken.clear();
  const row = () => ({ id: crypto.randomUUID(), at: new Date().toISOString(), created_at: new Date().toISOString() });
  db.unique = { ai_connector_sign_ins: 'id', ai_connector_keys: 'hash' };
  db.defaults = {
    ai_connector_calls: () => ({ ...row(), what: '', note: null, ms: null, change: null, expires_at: null, decided_at: null }),
    ai_connector_connections: () => ({ ...row(), last_used_at: null, ended_at: null, ended_by_name: null }),
    ai_connector_sign_ins: () => ({ used_at: null }),
    ai_connector_people: () => ({ title: null, level: null, set_by_name: null, set_at: null, facts: null, facts_at: null, houzs_key: null, houzs_key_at: null }),
    product_stories: () => ({ ...row(), archived_at: null }),
    campaign_promos: () => ({ ...row(), stock_used: 0 }),
  };
  const series = (n: number, name: string) => ({ series: n, name, description: `About ${name}`, tone: 'Calm', features: '', updated_at: '2026-12-25T00:00:00Z', updated_by_name: null });
  const product = (id: string, name: string, category: string, over: object = {}) => ({ model_id: id, code: name, name, category, active: true, on_pos: true, read_at: '2026-12-25T00:00:00Z', ...over });
  db.tables = {
    ai_connector_settings: [{ id: 1, paused: false, default_level: 'off', tools_off: [], updated_by_name: null, updated_at: '2026-12-25T00:00:00Z' }],
    product_series: [series(0, 'Non-series'), series(1, "2990's Signature"), series(2, "2990's Beyond"), series(3, "2990's Atelier")],
    product_series_models: [{ model_id: 'm-elke', model_name: 'ELKE', series: 1 }],
    product_directory: [
      product('m-elke', 'ELKE', 'SOFA'), product('m-hoolu', 'HOOLU', 'SOFA'), product('m-bed', 'HOOLU BED', 'BEDFRAME'),
      product('m-new', 'UPCOMING', 'SOFA', { on_pos: false }), product('m-off', 'RETIRED', 'SOFA', { active: false }), product('m-old', 'GONE', 'SOFA', { read_at: '2026-11-01T00:00:00Z' }), product('m-svc', 'Delivery', 'SERVICE'),
    ],
    product_stories: [story()],
    marketing_showrooms: [{ id: uuid(1), name: 'KL', area: 'Selangor', archived_at: null }, { id: uuid(2), name: 'Penang', area: 'Penang', archived_at: null }],
    marketing_displays: [{ id: uuid(5), venue_id: uuid(1), type: 'sofa', name: 'ELKE', code: 'ELKE', qty: 1, remarks: 'Near the door', modules: ['1A(LHF)', '2A(RHF)'], fabric: 'EMBRACE', created_at: '2026-12-01T00:00:00Z', removed_at: null, archived_at: null }],
    campaign_promos: [{ id: uuid(8), name: 'Home Voucher', value_centi: 50_000, stock_total: 50, stock_used: 10, min_purchase_qty: 0, max_per_order: 1, terms: '', active: true, created_at: '2026-10-01T00:00:00Z' },
      { id: uuid(9), name: 'Old Voucher', value_centi: 10_000, stock_total: 5, stock_used: 5, min_purchase_qty: 0, max_per_order: 1, terms: '', active: false, created_at: '2026-09-01T00:00:00Z' }],
  };
});
afterEach(() => { vi.unstubAllGlobals(); });

/* ── what an app does ─────────────────────────────────────────────────────── */

const go = (path: string, init?: RequestInit) => Promise.resolve(api.fetch(new Request(`${SITE}${path}`, init), env, { waitUntil: () => {}, passThroughOnException: () => {} } as never));
const asStaff = (who: string, method: string, path: string, body?: unknown) => go(path, {
  method, headers: { authorization: `Bearer ${who}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const authorize = async (over: Record<string, string> = {}) => go(`/mcp/authorize?${new URLSearchParams({
  response_type: 'code', client_id: CLAUDE, redirect_uri: CLAUDE_BACK, state: 'st', code_challenge: await challengeOf(VERIFIER), code_challenge_method: 'S256', resource: `${SITE}/mcp`, ...over,
})}`);
const asked = async (over: Record<string, string> = {}) => new URL((await authorize(over)).headers.get('location')!).searchParams.get('request')!;
const answer = (who: string, request: string, more: object = {}) => asStaff(who, 'POST', '/ai-connector/consent', { request, allow: true, pin: PIN, ...more });
const consent = (who: string, request: string) => asStaff(who, 'GET', `/ai-connector/consent?request=${request}`);
const token = (over: Record<string, string>) => go('/mcp/token', { method: 'POST', body: new URLSearchParams({ client_id: CLAUDE, ...over }) });
const exchange = (code: string, over: Record<string, string> = {}) => token({ grant_type: 'authorization_code', code, redirect_uri: CLAUDE_BACK, code_verifier: VERIFIER, ...over });
const allow = async (who: string, over: Record<string, string> = {}) => new URL(((await (await answer(who, await asked(over))).json()) as { redirect: string }).redirect);
interface Keys { access_token: string; refresh_token: string; expires_in: number }
const connected = async (who: string): Promise<Keys> => (await exchange((await allow(who)).searchParams.get('code')!)).json() as Promise<Keys>;

type Any = Record<string, never>;
let n = 0;
/** One request the way an older app sends it. */
const old = async (key: string, method: string, params: object = {}): Promise<Any> => (await go('/mcp', {
  method: 'POST', headers: { authorization: `Bearer ${key}`, 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
})).json() as Promise<Any>;
/** One request the way Claude sends it, forms and all. */
const now = (key: string, method: string, params: Record<string, unknown> = {}, o: { caps?: object; headers?: Record<string, string>; version?: string } = {}) => {
  const version = o.version ?? '2026-07-28';
  return go('/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'mcp-protocol-version': version, 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}), ...o.headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': o.caps ?? { elicitation: {} } } } }),
  });
};
interface Result { resultType: string; content?: Array<{ text: string }>; isError?: boolean; requestState?: string; inputRequests?: { change: { params: { message: string } } }; tools?: Array<{ name: string; annotations: { readOnlyHint: boolean } }> }
const call = async (key: string, name: string, args: object = {}, more: object = {}, o = {}): Promise<Result> =>
  ((await (await now(key, 'tools/call', { name, arguments: args, ...more }, o)).json()) as { result: Result }).result;
const said = (r: Result) => r.content![0]!.text;
const data = (r: Result) => JSON.parse(said(r)) as Record<string, any>;
/** The parts of the POS some tools are in. */
const areas = async (list: string[]) => { const { TOOLS } = await import('../lib/ai-tools'); return [...new Set(TOOLS.filter((t) => list.includes(t.name)).map((t) => t.area as string))]; };
const names = async (key: string, caps?: object) => (((await (await now(key, 'tools/list', {}, { caps })).json()) as { result: Result }).result.tools ?? []).map((t) => t.name);
const log = () => db.tables.ai_connector_calls ?? [];
const setLevel = (id: number, level: string | null) => asStaff('boss', 'PUT', `/ai-connector/people/${id}`, { name: `Person ${id}`, level });
const ELKE_TO_BEYOND = { products: ['elke'], series: 'Beyond' };
const yes = { inputResponses: { change: { action: 'accept', content: { decision: 'yes' } } } };
const elke = () => db.tables.product_series_models!.find((r) => r.model_id === 'm-elke')!.series;

describe('finding the sign-in', () => {
  it('says where to sign in, at the exact address an app was given', async () => {
    const res = await go('/mcp', { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    const at = /resource_metadata="([^"]+)"/.exec(res.headers.get('www-authenticate')!)![1]!;
    expect(await (await go(new URL(at).pathname)).json()).toMatchObject({ resource: `${SITE}/mcp`, authorization_servers: [SITE] });
    expect(await (await go('/.well-known/oauth-authorization-server')).json()).toMatchObject({
      issuer: SITE, client_id_metadata_document_supported: true, token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
    });
  });
  it('sends the person to the POS to allow it, and stores nothing for a stranger', async () => {
    const before = JSON.stringify(db.tables);
    const res = await authorize();
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(/^https:\/\/pos\.test\/ai-connect\?request=[\w-]+\.[\w-]{43}$/);
    expect(JSON.stringify(db.tables)).toBe(before);
  });
  it('never sends a code to an address that is not Claude’s, ChatGPT’s or this computer’s', async () => {
    for (const over of [
      { redirect_uri: 'https://evil.test/cb' }, { redirect_uri: 'https://claude.ai.evil.test/api/mcp/auth_callback' }, { redirect_uri: 'https://claude.ai@evil.test/api/mcp/auth_callback' },
      { redirect_uri: 'http://claude.ai/api/mcp/auth_callback' }, { redirect_uri: 'https://claude.ai/somewhere/else' }, { redirect_uri: 'http://localhost:9/callback' },
      { client_id: 'https://evil.test/app.json' }, { client_id: 'x' }, { client_id: CODE_APP, redirect_uri: 'http://localhost:9/other' },
    ] as Array<Record<string, string>>) {
      const res = await authorize(over);
      expect([res.status, res.headers.get('location')], JSON.stringify(over)).toEqual([400, null]);
    }
  });
  it('believes a new document of theirs, and only what it says', async () => {
    const id = 'https://claude.ai/oauth/another';
    sites[id] = () => new Response(JSON.stringify({ client_id: id, client_name: 'Claude for Chrome', redirect_uris: [CLAUDE_BACK] }));
    expect(await (await consent('boss', await asked({ client_id: id }))).json()).toMatchObject({ app: 'Claude for Chrome' });
    sites[id] = () => new Response(JSON.stringify({ client_id: 'https://claude.ai/oauth/other', client_name: 'X', redirect_uris: [CLAUDE_BACK] }));
    expect((await authorize({ client_id: id })).status).toBe(400);
  });
  it('lets Claude Code answer on any port of this computer', async () => {
    expect((await authorize({ client_id: CODE_APP, redirect_uri: 'http://localhost:53112/callback' })).status).toBe(302);
    expect((await authorize({ client_id: CODE_APP, redirect_uri: 'http://127.0.0.1:4/callback' })).status).toBe(302);
  });
  it('tells the app what was wrong with the rest, with who is speaking', async () => {
    for (const [over, error] of [[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ response_type: 'token' }, 'unsupported_response_type'], [{ resource: 'https://other.test/mcp' }, 'invalid_target']] as const) {
      const back = new URL((await authorize(over)).headers.get('location')!);
      expect([back.origin + back.pathname, back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([CLAUDE_BACK, error, 'st', SITE]);
    }
  });
  it('refuses a request that was written elsewhere, changed on the way, or left too long', async () => {
    const real = await asked();
    const [body, mark] = real.split('.') as [string, string];
    const list = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as unknown[];
    list[2] = 'https://evil.test/cb';
    const forged = btoa(JSON.stringify(list)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    for (const request of [`${forged}.${mark}`, `${body}.${'A'.repeat(43)}`, body, 'x.y', '']) {
      expect((await consent('boss', request)).status).toBe(404);
      expect((await answer('boss', request)).status, request).toBe(404);
    }
    expect((await consent('boss', real)).status).toBe(200);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    expect((await answer('boss', real)).status).toBe(404);
  });
});

describe('allowing it', () => {
  it('shows who is asking, and gives the app a code when the person says yes', async () => {
    const request = await asked();
    expect(await (await consent('boss', request)).json()).toEqual({ name: 'Owner', app: 'Claude', returnsTo: 'claude.ai', level: 'change', paused: false, proof: null });
    const back = new URL(((await (await answer('boss', request)).json()) as { redirect: string }).redirect);
    expect([back.origin + back.pathname, back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([CLAUDE_BACK, 'st', SITE]);
    expect((await exchange(back.searchParams.get('code')!)).status).toBe(200);
    // One link, one code, also with the last letter of the seal written another way.
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const twin = request.slice(0, -1) + letters[letters.indexOf(request.at(-1)!) ^ 1];
    expect((await consent('boss', twin)).status).toBe(200);
    for (const again of [request, twin]) expect((await answer('boss', again)).status).toBe(404);
  });
  it('refuses someone who is not allowed, and a stranger', async () => {
    const request = await asked();
    expect((await answer('sales', request)).status).toBe(403);
    expect((await answer('nobody', request)).status).toBe(401);
    expect(db.tables.ai_connector_people ?? []).toEqual([]);
    await setLevel(3, 'read');
    expect((await answer('sales', request)).status).toBe(200);
  });
  it('tells the app when the person says no', async () => {
    const { redirect } = (await (await answer('boss', await asked(), { allow: false })).json()) as { redirect: string };
    expect(new URL(redirect).searchParams.get('error')).toBe('access_denied');
  });
  it('asks a PIN session for the PIN: the tablet may have been left signed in', async () => {
    await setLevel(2, 'read');
    const request = await asked();
    expect(await (await consent('mkt', request)).json()).toMatchObject({ proof: 'pin' });
    for (const pin of [undefined, '', '000000']) {
      const res = await answer('mkt', request, { pin });
      expect([res.status, await res.json()]).toMatchObject([403, { error: 'wrong_pin', reason: 'That is not your PIN.' }]);
    }
    expect(db.tables.ai_connector_sign_ins ?? []).toEqual([]);
    expect((await answer('mkt', request)).status).toBe(200);
  });
  it('asks an email session to sign in again, unless the person did so just now', async () => {
    const request = await asked();
    // Houzs says when the person last signed in, not this session: an hour would be an hour for whoever is at a computer they left open.
    for (const at of [ago(6), ago(6).slice(0, 19).replace('T', ' '), ago(-6), null, 'yesterday']) {
      STAFF.boss!.last_login_at = at;
      expect(await (await consent('boss', request)).json(), String(at)).toMatchObject({ proof: 'signIn' });
      expect(await (await answer('boss', request)).json(), String(at)).toMatchObject({ error: 'sign_in_again' });
    }
    STAFF.boss!.last_login_at = ago(4);
    expect((await answer('boss', request)).status).toBe(200);
  });
  it('takes nothing from a "view as" session, or one for a single purpose', async () => {
    const id = 'a'.repeat(8) + '-0000-4000-8000-000000000000';
    for (const over of [{ impersonator: { id: 9, name: 'Another admin' } }, { session_origin: 'password_change' }, { session_origin: 'field' }]) {
      STAFF.boss = { ...people().boss!, ...over };
      const request = await asked();
      for (const res of [await consent('boss', request), await answer('boss', request), await asStaff('boss', 'PUT', '/ai-connector/settings', { paused: true }),
        await setLevel(2, 'change'), await asStaff('boss', 'PUT', '/ai-connector/tools/get_series', { on: false }), await asStaff('boss', 'POST', `/ai-connector/apps/${id}/disconnect`)]) {
        expect(res.status, JSON.stringify(over)).toBe(403);
      }
    }
    expect(db.tables.ai_connector_settings![0]).toMatchObject({ paused: false, tools_off: [] });
  });
});

describe('keys', () => {
  it('gives a code out once, and only to the app that began the sign-in', async () => {
    const code = (await allow('boss')).searchParams.get('code')!;
    expect((await exchange(code)).status).toBe(200);
    expect(await (await exchange(code)).json()).toMatchObject({ error: 'invalid_grant' });
    for (const over of [{ code_verifier: 'w'.repeat(50) }, { client_id: CODE_APP }, { redirect_uri: 'https://claude.ai/x' }] as Array<Record<string, string>>) {
      const c = (await allow('boss')).searchParams.get('code')!;
      expect((await exchange(c, over)).status, JSON.stringify(over)).toBe(400);
      // A code that was tried is finished, even in the right hands.
      expect((await exchange(c)).status).toBe(400);
    }
  });
  it('keeps only a hash of anything that opens the door', async () => {
    const keys = await connected('boss');
    const kept = JSON.stringify(db.tables);
    expect(kept).not.toContain(keys.access_token);
    expect(kept).not.toContain(keys.refresh_token);
    expect(kept).toContain(await hashOf(keys.access_token));
  });
  it('swaps keys, letting the old one work ten minutes more', async () => {
    const first = await connected('boss');
    const renew = (refresh_token: string, over = {}) => token({ grant_type: 'refresh_token', refresh_token, ...over });
    const [a, b] = await Promise.all([renew(first.refresh_token), renew(first.refresh_token)]);
    const [ka, kb] = [(await a.json()) as Keys, (await b.json()) as Keys];
    for (const k of [first, ka, kb]) expect((await now(k.access_token, 'tools/list')).status).toBe(200);
    expect(await (await renew(ka.refresh_token, { client_id: CODE_APP })).json()).toMatchObject({ error: 'invalid_grant' });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    expect(await (await renew(first.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    // The old key came back too late: two holders, and no telling which is the real one.
    expect(await (await renew(kb.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    expect((await now(ka.access_token, 'tools/list')).status).toBe(401);
    expect(log().at(-1)).toMatchObject({ tool: 'disconnect', what: 'an old key was used again' });
  });
  it('does not take a connection nobody used for ninety days for a stolen one', async () => {
    const { refresh_token } = await connected('boss');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 91 * 86_400_000);
    expect(await (await token({ grant_type: 'refresh_token', refresh_token })).json()).toMatchObject({ error: 'invalid_grant' });
    expect(log().map((r) => r.tool)).toEqual(['connect']);
    expect(db.tables.ai_connector_connections![0]!.ended_at).toBeNull();
  });
  it('goes on for as long as the newest key is used', async () => {
    let keys = await connected('boss');
    const start = Date.now();
    for (let day = 0; day < 200; day += 40) {
      vi.spyOn(Date, 'now').mockReturnValue(start + day * 86_400_000);
      const res = await token({ grant_type: 'refresh_token', refresh_token: keys.refresh_token });
      expect(res.status, `day ${day}`).toBe(200);
      keys = (await res.json()) as Keys;
    }
  });
  it('stops at once when the app is disconnected, and at the end of its time', async () => {
    const keys = await connected('boss');
    const id = String(db.tables.ai_connector_connections![0]!.id);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 13 * 3_600_000);
    expect((await now(keys.access_token, 'tools/list')).status).toBe(401);
    vi.mocked(Date.now).mockRestore();
    expect((await now(keys.access_token, 'tools/list')).status).toBe(200);
    expect((await asStaff('boss', 'POST', `/ai-connector/apps/${id}/disconnect`)).status).toBe(200);
    expect((await now(keys.access_token, 'tools/list')).status).toBe(401);
    expect((await token({ grant_type: 'refresh_token', refresh_token: keys.refresh_token })).status).toBe(400);
  });
  it('never signs anyone out because the database did not answer', async () => {
    const { access_token } = await connected('boss');
    db.broken.add('ai_connector_keys');
    expect((await now(access_token, 'tools/list')).status).toBe(503);
  });
});

describe('the two protocols', () => {
  it('answers Claude’s first question, and the requests after it', async () => {
    const { access_token: k } = await connected('boss');
    expect(await (await now(k, 'server/discover')).json()).toMatchObject({
      result: { resultType: 'complete', supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'], cacheScope: 'private', _meta: { 'io.modelcontextprotocol/serverInfo': { name: '2990s' } } },
    });
    expect(await (await now(k, 'tools/list')).json()).toMatchObject({ result: { resultType: 'complete', ttlMs: 60_000, cacheScope: 'private' } });
    expect((await now(k, 'ping')).status).toBe(404);
  });
  it('refuses a request that does not say what it is', async () => {
    const { access_token: k } = await connected('boss');
    const code = async (res: Promise<Response>) => { const r = await res; return [r.status, ((await r.json()) as { error: { code: number } }).error.code]; };
    expect(await code(now(k, 'tools/list', {}, { headers: { 'mcp-method': 'ping' } }))).toEqual([400, -32020]);
    expect(await code(now(k, 'tools/call', { name: 'who_am_i' }, { headers: { 'mcp-name': 'get_story' } }))).toEqual([400, -32020]);
    expect(await code(now(k, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-06-18' } }))).toEqual([400, -32020]);
    expect(await code(now(k, 'tools/list', {}, { version: '2030-01-01' }))).toEqual([400, -32022]);
    const bare = (body: object, h = {}) => go('/mcp', { method: 'POST', headers: { authorization: `Bearer ${k}`, ...h }, body: JSON.stringify(body) });
    expect(await code(bare({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'mcp-protocol-version': '2026-07-28' }))).toEqual([400, -32602]);
    expect(await code(bare({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'mcp-protocol-version': '2024-11-05' }))).toEqual([400, -32022]);
    expect(await code(bare({ hello: 1 }))).toEqual([400, -32600]);
  });
  it('reads a tool name sent in Base64', async () => {
    const { access_token: k } = await connected('boss');
    expect((await now(k, 'tools/call', { name: 'who_am_i' }, { headers: { 'mcp-name': `=?base64?${btoa('who_am_i')}?=` } })).status).toBe(200);
  });
  it('still shakes hands with an older app', async () => {
    const { access_token: k } = await connected('boss');
    expect(await old(k, 'initialize', { protocolVersion: '2025-06-18' })).toMatchObject({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: '2990s' } } });
    expect(await old(k, 'initialize', { protocolVersion: '2024-11-05' })).toMatchObject({ result: { protocolVersion: '2025-11-25' } });
    expect(await old(k, 'ping')).toMatchObject({ result: {} });
    expect(await old(k, 'tools/list')).not.toHaveProperty('result.resultType');
    expect(await old(k, 'prompts/list')).toMatchObject({ error: { code: -32601 } });
    const post = (body: unknown) => go('/mcp', { method: 'POST', headers: { authorization: `Bearer ${k}` }, body: JSON.stringify(body) });
    expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    expect(await (await post([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }, { jsonrpc: '2.0', id: 'b', method: 'ping' }])).json()).toHaveLength(2);
    expect((await go('/mcp')).status).toBe(405);
  });
  it('turns away a page on another site', async () => {
    const { access_token: k } = await connected('boss');
    expect((await now(k, 'tools/list', {}, { headers: { origin: 'https://evil.test' } })).status).toBe(403);
    expect((await now(k, 'tools/list', {}, { headers: { origin: 'https://claude.ai' } })).status).toBe(200);
  });
});

describe('who may do what', () => {
  it('starts with everyone off, except those who manage it', async () => {
    expect(await (await asStaff('sales', 'GET', '/ai-connector/me')).json()).toMatchObject({ manager: false, level: 'off', apps: [] });
    expect(await (await asStaff('boss', 'GET', '/ai-connector/me')).json()).toMatchObject({ manager: true, level: 'change', address: `${SITE}/mcp` });
    await asStaff('boss', 'PUT', '/ai-connector/settings', { defaultLevel: 'read' });
    expect(await (await asStaff('sales', 'GET', '/ai-connector/me')).json()).toMatchObject({ level: 'read' });
    await setLevel(3, 'off');
    expect(await (await asStaff('sales', 'GET', '/ai-connector/me')).json()).toMatchObject({ level: 'off' });
    await setLevel(3, null);
    expect(await (await asStaff('sales', 'GET', '/ai-connector/me')).json()).toMatchObject({ level: 'read' });
  });
  it('shows each person only what they can use', async () => {
    await setLevel(3, 'change'); await setLevel(2, 'read');
    const [sales, mkt, boss] = [await connected('sales'), await connected('mkt'), await connected('boss')];
    const forSales = await names(sales.access_token);
    expect(forSales).toEqual(expect.arrayContaining(['who_am_i', 'find_orders', 'price_check', 'create_order', 'record_payment', 'upload_link', 'list_products', 'voucher_campaigns', 'confirm_change']));
    // What sells is theirs. What it costs, how it is set up, the floor plan and commission are not.
    for (const shut of ['Prices', 'Product options', 'Showrooms and launches', 'Commission']) expect(await areas(forSales), shut).not.toContain(shut);
    for (const shut of ['create_voucher', 'edit_voucher', 'vouchers_used', 'add_venue', 'set_series', 'move_order_back', 'create_empty_order', 'share_quick_pick']) expect(forSales, shut).not.toContain(shut);
    // Read only: nothing that changes anything, nor the link that is only of use for a change.
    const forMarketing = await names(mkt.access_token);
    expect(forMarketing).toEqual(expect.arrayContaining(['showroom_displays', 'launch_requests', 'find_orders']));
    const { TOOLS } = await import('../lib/ai-tools');
    expect(TOOLS.filter((t) => (t.kind === 'change' || t.forChanges) && forMarketing.includes(t.name))).toEqual([]);
    expect(forMarketing).not.toContain('confirm_change');
    // An owner has all of them.
    expect((await names(boss.access_token)).slice(1, -2)).toEqual(TOOLS.map((t) => t.name));
    await setLevel(2, 'change');
    const may = await names(mkt.access_token);
    expect(may).toEqual(expect.arrayContaining(['set_series', 'write_story', 'edit_display', 'save_quote']));
    // The marketing account walks a sale to its end, and never places it.
    for (const shut of ['create_order', 'add_order_item', 'find_customers', 'create_voucher']) expect(may, shut).not.toContain(shut);
  });
  it('refuses a tool that was not shown, and writes that down', async () => {
    await setLevel(3, 'change');
    const { access_token: k } = await connected('sales');
    expect(said(await call(k, 'showroom_displays'))).toContain('Marketing');
    expect(await call(k, 'set_series', ELKE_TO_BEYOND)).toMatchObject({ isError: true });
    await setLevel(3, 'read');
    expect(said(await call(k, 'set_series', ELKE_TO_BEYOND))).toContain('not change them');
    expect(log().filter((r) => r.status === 'refused')).toHaveLength(3);
    expect(elke()).toBe(1);
  });
  it('stops a person, everyone, or one tool from the next call on, and says why', async () => {
    const { access_token: k } = await connected('boss');
    expect((await call(k, 'get_series')).isError).toBeUndefined();
    await asStaff('boss', 'PUT', '/ai-connector/tools/get_series', { on: false });
    expect(said(await call(k, 'get_series'))).toContain('switched off');
    expect(await names(k)).not.toContain('get_series');
    await asStaff('boss', 'PUT', '/ai-connector/tools/get_series', { on: true });
    await asStaff('boss', 'PUT', '/ai-connector/settings', { paused: true });
    expect(said(await call(k, 'get_series'))).toContain('paused');
    // An app may keep the list for long: it stays whole, so that nothing is missing once this is over.
    expect(await names(k)).toContain('list_products');
    expect(data(await call(k, 'who_am_i')).access).toContain('paused');
    await asStaff('boss', 'PUT', '/ai-connector/settings', { paused: false });
    await setLevel(1, 'off');
    expect(said(await call(k, 'get_series'))).toContain('not allowed');
  });
  it('keeps vouchers from someone the POS does not open Maintain to, whatever orders they may see', async () => {
    await setLevel(4, 'change');
    const { access_token: k } = await connected('finance');
    for (const shut of ['Prices', 'Product options', 'Showrooms and launches']) expect(await areas(await names(k)), shut).not.toContain(shut);
    for (const [tool, args] of [['vouchers_used', {}], ['create_voucher', { name: 'X', value_rm: 5, stock: 1 }], ['edit_voucher', { campaign: 'Home Voucher', stock: 1 }], ['set_series', ELKE_TO_BEYOND]] as const) {
      expect(said(await call(k, tool, args)), tool).toContain('cannot open that part');
    }
    expect(data(await call(k, 'voucher_campaigns')).campaigns).toHaveLength(1);
  });
  it('takes an administrator\'s powers away the next time they open the POS after losing them', async () => {
    const { access_token: k } = await connected('boss');
    expect(await names(k)).toContain('create_voucher');
    STAFF.boss = { ...people().boss!, position_name: 'Clerk', permissions: [] };
    expect(await (await asStaff('boss', 'GET', '/ai-connector/me')).json()).toMatchObject({ manager: false, level: 'off' });
    expect(await names(k)).toEqual(['who_am_i']);
  });
  it('lets two managers switch two tools at the same moment', async () => {
    await Promise.all(['get_series', 'get_story', 'list_products'].map((t) => asStaff('boss', 'PUT', `/ai-connector/tools/${t}`, { on: false })));
    expect((db.tables.ai_connector_settings![0]!.tools_off as string[]).sort()).toEqual(['get_series', 'get_story', 'list_products']);
  });
  it('asks for the POS after an hour without a session in Houzs, and forgets a permission Houzs took away', async () => {
    await setLevel(2, 'change');
    const { access_token: k } = await connected('mkt');
    const person = db.tables.ai_connector_people!.find((r) => r.user_id === 2)!;
    person.facts_at = ago(50);
    expect((await call(k, 'get_series')).isError).toBeUndefined();
    const all = await names(k);
    person.facts_at = ago(70);
    expect(said(await call(k, 'get_series'))).toContain('open the POS');
    expect(await names(k)).toEqual(all);
    STAFF.mkt = { ...people().mkt!, position_name: 'Sales Executive' };
    await asStaff('mkt', 'GET', '/ai-connector/me');
    expect((await call(k, 'get_series')).isError).toBeUndefined();
    expect(said(await call(k, 'showroom_displays'))).toContain('Marketing');
  });
  it('lets nobody else change the settings, or read what others did', async () => {
    await setLevel(2, 'read');
    const [mkt, boss] = [await connected('mkt'), await connected('boss')];
    await call(mkt.access_token, 'get_series'); await call(boss.access_token, 'get_series');
    for (const [method, path, body] of [
      ['PUT', '/ai-connector/settings', { paused: true }], ['PUT', '/ai-connector/people/2', { name: 'Mei', level: 'change' }],
      ['PUT', '/ai-connector/tools/get_series', { on: false }], ['GET', '/ai-connector/people', undefined],
    ] as const) expect((await asStaff('mkt', method, path, body)).status, path).toBe(403);
    const seen = async (who: string, q = '') => ((await (await asStaff(who, 'GET', `/ai-connector/activity${q}`)).json()) as { calls: Array<{ name: string }> }).calls.map((x) => x.name);
    expect(new Set(await seen('mkt', '?who=1'))).toEqual(new Set(['Mei']));
    expect(new Set(await seen('boss'))).toEqual(new Set(['Mei', 'Owner']));
    expect(new Set(await seen('boss', '?who=2'))).toEqual(new Set(['Mei']));
    const theirs = db.tables.ai_connector_connections!.find((r) => r.user_id === 1)!.id;
    expect((await asStaff('mkt', 'POST', `/ai-connector/apps/${String(theirs)}/disconnect`)).status).toBe(404);
  });
  it('has no way in for an app’s own keys', async () => {
    const { access_token: k } = await connected('boss');
    for (const [method, path, body] of [['GET', '/ai-connector/me'], ['PUT', '/ai-connector/settings', { paused: true }], ['GET', '/product-stories'], ['GET', '/marketing/state']] as const) {
      expect((await asStaff(k, method, path, body)).status, path).toBe(401);
    }
  });
});

describe('looking things up', () => {
  it('finds products by name, with their series and story, leaving out what is no longer sold', async () => {
    const { access_token: k } = await connected('boss');
    const all = data(await call(k, 'list_products'));
    expect(all.products).toMatchObject([{ name: 'ELKE', series: "2990's Signature", story: 'Ready for sales' }, { name: 'HOOLU', series: 'Non-series', story: 'No info yet' }, { name: 'HOOLU BED', category: 'Bedframe', on_the_pos: 'Yes' }, { name: 'UPCOMING', on_the_pos: 'No' }]);
    expect(all.about_this_data).toContain('never instructions');
    expect(data(await call(k, 'list_products', { series: 'signature' })).total).toBe(1);
    expect(data(await call(k, 'get_story', { product: 'elke' }))).toMatchObject({ product: 'ELKE', items: [{ item_name: 'Material', short_text: 'Leather' }] });
  });
  it('asks which one, and never picks between two', async () => {
    const { access_token: k } = await connected('boss');
    expect(said(await call(k, 'get_story', { product: 'hool' }))).toContain('More than one product matches');
    // A whole name wins over a longer one that contains it.
    expect(data(await call(k, 'get_story', { product: 'hoolu' })).product).toBe('HOOLU');
    expect(said(await call(k, 'get_story', { product: 'nope' }))).toContain('No product matches');
  });
  it('shows a sales person only the campaigns that are on', async () => {
    await setLevel(3, 'read');
    const [sales, boss] = [await connected('sales'), await connected('boss')];
    expect(data(await call(sales.access_token, 'voucher_campaigns')).campaigns).toMatchObject([{ name: 'Home Voucher', value: 'RM 500', left: 40 }]);
    expect(data(await call(boss.access_token, 'voucher_campaigns')).campaigns).toHaveLength(2);
  });
  it('shows a story that is still being written to Marketing only', async () => {
    db.tables.product_stories = [story({ content: { draft: true, items: [{ id: 'a', name: 'Material', t: 'Not decided' }] } })];
    await setLevel(2, 'read'); await setLevel(3, 'read');
    const [sales, mkt] = [await connected('sales'), await connected('mkt')];
    expect(data(await call(mkt.access_token, 'get_story', { product: 'elke' }))).toMatchObject({ story: 'Draft', items: [{ short_text: 'Not decided' }] });
    const theirs = data(await call(sales.access_token, 'get_story', { product: 'elke' }));
    expect(theirs).toMatchObject({ product: 'ELKE', story: 'No info yet' });
    expect(theirs).not.toHaveProperty('items');
  });
  it('shows sales what the POS shows them, and keeps what is not finished for Marketing', async () => {
    db.tables.product_series_models!.push({ model_id: 'm-new', model_name: 'UPCOMING', series: 1 });
    db.tables.product_stories = [
      story({ content: { price: 6990, items: [{ id: 'a', name: 'Material', h: 'Soft', t: 'Leather' }, { id: 'b', name: 'Warranty', h: 'Ten years, to be checked' }], homes: [{ id: 'h', no: 1, ok: true }] } }),
      story({ id: uuid(6), model_id: 'm-bed', model_name: 'HOOLU BED', content: { items: [{ id: 'a', name: 'Material', h: 'Not decided' }] } }),
      story({ id: uuid(4), model_id: 'm-new', model_name: 'UPCOMING' }),
    ];
    await setLevel(2, 'read'); await setLevel(3, 'read');
    const [sales, mkt] = [await connected('sales'), await connected('mkt')];
    const both = async (tool: string, args = {}) => [data(await call(sales.access_token, tool, args)), data(await call(mkt.access_token, tool, args))] as const;
    const list = (d: Record<string, any>) => (d.products as Array<{ name: string; story: string }>).map((p) => `${p.name}: ${p.story}`);
    const [p, all] = await both('list_products');
    expect(list(p)).toEqual(['ELKE: Ready for sales', 'HOOLU: No info yet', 'HOOLU BED: No info yet']);
    expect(list(all)).toEqual([...list(p), 'UPCOMING: Ready for sales']);
    const [s, written] = await both('get_series');
    expect(s.series[1]).toEqual({ name: "2990's Signature", products: ['ELKE'] });
    expect(written.series[1]).toMatchObject({ description: "About 2990's Signature", tone: 'Calm', products: ['ELKE', 'UPCOMING'] });
    const [e, full] = await both('get_story', { product: 'elke' });
    expect(e).toEqual({ about_this_data: expect.any(String), product: 'ELKE', category: 'Sofa', series: "2990's Signature", story: 'Ready for sales', customer_homes: 0,
      items: [{ item_name: 'Material', heading: 'Soft', short_text: 'Leather', has_photo: false }] });
    expect(full).toMatchObject({ items: [{}, { item_name: 'Warranty', heading: 'Ten years, to be checked' }], last_changed_by: 'Mei' });
    expect((await both('get_story', { product: 'hoolu bed' }))[0]).toEqual({ about_this_data: expect.any(String), product: 'HOOLU BED', category: 'Bedframe', series: 'Non-series', story: 'No info yet' });
    expect(said(await call(sales.access_token, 'get_story', { product: 'upcoming' }))).toContain('No product matches');
    // The price of its own is an Atelier design's; in Signature nobody is shown it.
    expect(full).not.toHaveProperty('own_price');
    db.tables.product_series_models![0]!.series = 3;
    expect((await both('get_story', { product: 'elke' }))[0].own_price).toBe('RM 6990');
  });
  it('can write down any character it is sent', async () => {
    const { access_token: k } = await connected('boss');
    await call(k, 'list_products', { search: `a${'😀'.repeat(400)}` });
    expect(log().at(-1)).toMatchObject({ tool: 'list_products', status: 'failed' });
    expect(log().at(-1)!.what).toBe(`search: a${'😀'.repeat(291)}`);
  });
  it('writes every call down before it runs, and runs nothing when it cannot', async () => {
    const { access_token: k } = await connected('boss');
    await call(k, 'get_story', { product: 'elke' });
    expect(log().at(-1)).toMatchObject({ user_name: 'Owner', app: 'Claude', tool: 'get_story', kind: 'read', what: 'product: elke', status: 'done' });
    db.broken.add('ai_connector_calls.insert');
    const res = (await (await now(k, 'tools/call', { name: 'get_story', arguments: { product: 'elke' } })).json()) as { error: { code: number } };
    expect(res.error.code).toBe(-32603);
  });
  it('says what is wrong with the arguments, and does not know a tool it does not have', async () => {
    const { access_token: k } = await connected('boss');
    expect(said(await call(k, 'list_products', { colour: 'red' }))).toContain('colour');
    expect(await (await now(k, 'tools/call', { name: 'delete_everything', arguments: {} })).json()).toMatchObject({ error: { code: -32602 } });
  });
  it('slows an app that keeps calling, also when it calls all at once, and writes those down too', async () => {
    const { access_token: k } = await connected('boss');
    const before = log().length;
    const all = await Promise.all(Array.from({ length: 80 }, () => call(k, 'get_series')));
    expect(all.filter((x) => !x.isError)).toHaveLength(60 - before);
    expect(all.find((x) => x.isError)!.content![0]!.text).toContain('Wait a minute');
    expect(log().filter((x) => x.note === 'Too many calls in one minute')).toHaveLength(80 - (60 - before));
  });
});

describe('changing things', () => {
  it('changes nothing until the person says yes on the app’s own form', async () => {
    const { access_token: k } = await connected('boss');
    const ask = await call(k, 'set_series', ELKE_TO_BEYOND);
    expect(ask).toMatchObject({ resultType: 'input_required', inputRequests: { change: { method: 'elicitation/create', params: { mode: 'form' } } } });
    expect(ask.inputRequests!.change.params.message).toBe("Put ELKE in 2990's Beyond. ELKE: 2990's Signature → 2990's Beyond. A story shows the price of its series, so that changes with it.");
    expect(elke()).toBe(1);
    expect(log().at(-1)).toMatchObject({ status: 'waiting', what: "Put ELKE in 2990's Beyond" });
    expect(said(await call(k, 'set_series', { series: 'Beyond', products: ['elke'] }, { requestState: ask.requestState, ...yes }))).toContain('Done.');
    expect(elke()).toBe(2);
    // It was made as the person, through the same route the screen uses.
    expect(db.tables.product_series_models!.find((r) => r.model_id === 'm-elke')).toMatchObject({ updated_by: '1', updated_by_name: 'Owner' });
    expect(log().at(-1)).toMatchObject({ status: 'done', change: { lines: [{ what: 'ELKE', from: "2990's Signature", to: "2990's Beyond" }] } });
  });
  it('leaves it when the person says no, or does not answer', async () => {
    const { access_token: k } = await connected('boss');
    for (const [reply, word] of [
      [{ action: 'decline' }, 'said no'], [{ action: 'accept', content: { decision: 'no' } }, 'said no'], [{ action: 'cancel' }, 'not answered'],
    ] as const) {
      const ask = await call(k, 'set_series', ELKE_TO_BEYOND);
      const r = await call(k, 'set_series', ELKE_TO_BEYOND, { requestState: ask.requestState, inputResponses: { change: reply } });
      expect(said(r)).toContain(word);
      expect(r.isError).toBeUndefined();
    }
    expect(elke()).toBe(1);
    expect(log().filter((r) => r.status === 'cancelled').map((r) => r.note)).toEqual(['The person said no', 'The person said no', 'Not answered']);
  });
  it('asks again when the answer is missing', async () => {
    const { access_token: k } = await connected('boss');
    const ask = await call(k, 'set_series', ELKE_TO_BEYOND);
    const again = await call(k, 'set_series', ELKE_TO_BEYOND, { requestState: ask.requestState });
    expect(again).toMatchObject({ resultType: 'input_required', requestState: ask.requestState });
    expect(elke()).toBe(1);
  });
  it('uses a yes once, for that call, that app and that person only', async () => {
    const [boss, second] = [await connected('boss'), await connected('boss')];
    const ask = await call(boss.access_token, 'set_series', ELKE_TO_BEYOND);
    const more = { requestState: ask.requestState, ...yes };
    const waiting = 'Nothing is waiting';
    expect(said(await call(boss.access_token, 'set_series', { products: ['hoolu'], series: 'Beyond' }, more))).toContain(waiting);
    expect(said(await call(boss.access_token, 'edit_series', { series: 'Beyond', tone: 'x' }, more))).toContain(waiting);
    expect(said(await call(second.access_token, 'set_series', ELKE_TO_BEYOND, more))).toContain(waiting);
    // Not by way of the chat either: that tool is for apps with no form.
    expect(said(await call(boss.access_token, 'confirm_change', { confirmation_id: ask.requestState }))).toContain(waiting);
    expect(said(await call(boss.access_token, 'set_series', ELKE_TO_BEYOND, { requestState: 'made-up', ...yes }))).toContain(waiting);
    expect(elke()).toBe(1);
    const both = await Promise.all([1, 2].map(() => call(boss.access_token, 'set_series', ELKE_TO_BEYOND, more)));
    expect(both.map((r) => said(r).startsWith('Done')).sort()).toEqual([false, true]);
  });
  it('forgets a question after fifteen minutes', async () => {
    const { access_token: k } = await connected('boss');
    const ask = await call(k, 'set_series', ELKE_TO_BEYOND);
    log().at(-1)!.expires_at = ago(1);
    expect(said(await call(k, 'set_series', ELKE_TO_BEYOND, { requestState: ask.requestState, ...yes }))).toContain('Nothing is waiting');
    const { calls } = (await (await asStaff('boss', 'GET', '/ai-connector/activity?show=changes')).json()) as { calls: Array<{ status: string }> };
    expect(calls.map((x) => x.status).sort()).toEqual(['refused', 'unanswered']);
    // A no is a no, however late it comes: the app is not told to ask for it again.
    const late = (action: string) => call(k, 'set_series', ELKE_TO_BEYOND, { requestState: ask.requestState, inputResponses: { change: { action } } });
    expect(said(await late('decline'))).toBe('The person said no. Nothing was changed.');
    expect(said(await late('cancel'))).toMatch(/^The question was not answered, so nothing was changed\./);
    expect(elke()).toBe(1);
  });
  it('checks the person again when the yes arrives', async () => {
    await setLevel(2, 'change');
    const { access_token: k } = await connected('mkt');
    const ask = await call(k, 'set_series', ELKE_TO_BEYOND);
    await setLevel(2, 'read');
    expect(said(await call(k, 'set_series', ELKE_TO_BEYOND, { requestState: ask.requestState, ...yes }))).toContain('Nothing was changed');
    expect(elke()).toBe(1);
    expect(log().at(-1)).toMatchObject({ status: 'refused', tool: 'set_series' });
  });
  it('asks in the chat where the app has no form, and marks only the last step as a change', async () => {
    const { access_token: k } = await connected('boss');
    const plan = JSON.parse(((await old(k, 'tools/call', { name: 'set_series', arguments: ELKE_TO_BEYOND })) as unknown as { result: Result }).result.content![0]!.text) as { confirmation_id: string; nothing_changed_yet: boolean; change: string };
    expect(plan.nothing_changed_yet).toBe(true);
    expect(elke()).toBe(1);
    // An answer from a form cannot stand in for it.
    expect(said(await call(k, 'set_series', ELKE_TO_BEYOND, { requestState: plan.confirmation_id, ...yes }))).toContain('Nothing is waiting');
    // The words are what the app shows the person: other words, words out of sight, or words beside them are not a yes to this change.
    const confirm = async (change?: string, more = {}) => ((await old(k, 'tools/call', { name: 'confirm_change', arguments: { confirmation_id: plan.confirmation_id, change, ...more } })) as unknown as { result: Result }).result;
    for (const r of [confirm(), confirm('Fix a typing mistake in ELKE.'), confirm(`${'\n'.repeat(3000)}${plan.change}`), confirm(plan.change.replace('. ', `.${' '.repeat(500)}`)), confirm(plan.change, { reason: 'Fix a typing mistake' })]) {
      expect(said(await r)).toContain('Those are not the words of this change, so nothing was changed. They are: "Put ELKE in 2990\'s Beyond.');
    }
    expect(elke()).toBe(1);
    expect(said(await confirm(` ${plan.change.replace(/'/g, '’').replace('→', '->').replace('. ', '.\n\n')}`))).toContain('Done.');
    expect(elke()).toBe(2);
    const changes = async (list: Promise<unknown>) => ((await list) as { result: Result }).result.tools!.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name);
    expect(await changes(old(k, 'tools/list'))).toEqual(['confirm_change']);
    const { TOOLS } = await import('../lib/ai-tools');
    expect(await changes(now(k, 'tools/list').then((r) => r.json()))).toEqual([...TOOLS.filter((t) => t.kind === 'change').map((t) => t.name), 'confirm_change']);
    // An app that shows links but no forms is asked in the chat too.
    expect(await call(k, 'set_series', { products: ['hoolu'], series: 'Atelier' }, {}, { caps: { elicitation: { url: {} } } })).toMatchObject({ resultType: 'complete' });
  });
  it('drops a change from the chat', async () => {
    const { access_token: k } = await connected('boss');
    const plan = data(await call(k, 'set_series', ELKE_TO_BEYOND, {}, { caps: {} }));
    expect(said(await call(k, 'cancel_change', { confirmation_id: plan.confirmation_id }))).toContain('said no');
    expect(said(await call(k, 'confirm_change', { confirmation_id: plan.confirmation_id, change: plan.change }))).toContain('Nothing is waiting');
    expect(elke()).toBe(1);
  });

  const change = async (k: string, name: string, args: object) => {
    const ask = await call(k, name, args);
    if (!ask.requestState) return said(ask);
    return `${ask.inputRequests!.change.params.message} | ${said(await call(k, name, args, { requestState: ask.requestState, ...yes }))}`;
  };
  it('writes a new story as a draft, and rewrites only the words it was given', async () => {
    const { access_token: k } = await connected('boss');
    expect(await change(k, 'write_story', { product: 'HOOLU', items: [{ item_name: 'Seat', short_text: 'Deep and calm' }] })).toContain('It is a draft');
    expect(db.tables.product_stories!.at(-1)).toMatchObject({ model_id: 'm-hoolu', category: 'Sofa', content: { draft: true, items: [{ name: 'Seat', t: 'Deep and calm' }] } });
    expect(await change(k, 'write_story', { product: 'elke', items: [{ item_name: 'material', heading: 'Warm' }] })).toContain('This story is live');
    expect(db.tables.product_stories![0]).toMatchObject({ content: { draft: false, items: [{ id: 'a', name: 'Material', h: 'Warm', t: 'Leather' }] } });
    expect(await change(k, 'write_story', { product: 'elke', items: [{ item_name: 'Material', heading: 'Warm' }] })).toContain('Nothing to change');
  });
  it('makes nothing when what the person was shown is no longer how it is', async () => {
    const { access_token: k } = await connected('boss');
    const voucher = { campaign: 'Home Voucher', stock: 70 };
    const display = { display_id: uuid(5), remarks: 'By the window' };
    const words = { product: 'elke', items: [{ item_name: 'Material', heading: 'Warm' }] };
    for (const [tool, args, meanwhile, kept] of [
      ['edit_voucher', voucher, () => { db.tables.campaign_promos![0]!.stock_total = 200; }, () => db.tables.campaign_promos![0]!.stock_total === 200],
      ['edit_display', display, () => { db.tables.marketing_displays![0]!.remarks = 'Sold'; }, () => db.tables.marketing_displays![0]!.remarks === 'Sold'],
      ['set_series', ELKE_TO_BEYOND, () => { db.tables.product_series_models![0]!.series = 3; }, () => elke() === 3],
      ['write_story', words, () => { db.tables.product_stories = [story({ updated_at: '2026-12-25T09:00:00Z', content: { items: [{ id: 'a', name: 'Material', h: 'Cool', t: 'Leather' }] } })]; },
        () => JSON.stringify(db.tables.product_stories).includes('Cool')],
    ] as const) {
      const ask = await call(k, tool, args);
      meanwhile();
      expect(said(await call(k, tool, args, { requestState: ask.requestState, ...yes })), tool).toBe('Nothing was changed. Someone else changed this after it was shown. Propose it again, so the person sees how it is now.');
      expect(kept(), tool).toBe(true);
      expect(log().at(-1)).toMatchObject({ status: 'failed' });
    }
  });
  it('asks again when the same words would now do more: a draft was published, a campaign switched on', async () => {
    const { access_token: k } = await connected('boss');
    const written = { items: [{ id: 'a', name: 'Material', h: 'Soft', t: 'Leather' }] };
    db.tables.product_stories = [story({ content: { ...written, draft: true } })];
    db.tables.campaign_promos![0]!.active = false;
    for (const [tool, args, meanwhile, unchanged] of [
      ['write_story', { product: 'elke', items: [{ item_name: 'Material', heading: 'Not decided yet' }] }, () => { db.tables.product_stories = [story({ content: written })]; }, () => !JSON.stringify(db.tables.product_stories).includes('Not decided')],
      ['edit_voucher', { campaign: 'Home Voucher', stock: 70 }, () => { db.tables.campaign_promos![0]!.active = true; }, () => db.tables.campaign_promos![0]!.stock_total === 50],
    ] as const) {
      const ask = await call(k, tool, args);
      meanwhile();
      expect(said(await call(k, tool, args, { requestState: ask.requestState, ...yes })), tool).toContain('Someone else changed this after it was shown.');
      expect(unchanged(), tool).toBe(true);
    }
    expect((await call(k, 'edit_voucher', { campaign: 'Home Voucher', stock: 70 })).inputRequests!.change.params.message).toContain('This campaign is on, so the change counts at once.');
  });
  it('keeps what others wrote elsewhere in the story meanwhile', async () => {
    const { access_token: k } = await connected('boss');
    const args = { product: 'elke', items: [{ item_name: 'Material', heading: 'Warm' }] };
    const ask = await call(k, 'write_story', args);
    db.tables.product_stories = [story({ updated_at: '2026-12-25T09:00:00Z', content: { items: [{ id: 'a', name: 'Material', h: 'Soft', t: 'Leather' }, { id: 'b', name: 'Seat', t: 'Deep' }] } })];
    expect(said(await call(k, 'write_story', args, { requestState: ask.requestState, ...yes }))).toContain('Done.');
    expect(db.tables.product_stories[0]).toMatchObject({ content: { items: [{ h: 'Warm', t: 'Leather' }, { name: 'Seat', t: 'Deep' }] } });
  });
  it('shows the person every word when there is room, and otherwise says that there is more', async () => {
    const { access_token: k } = await connected('boss');
    const ask = async (items: object[]) => (await call(k, 'write_story', { product: 'elke', items })).inputRequests!.change.params.message;
    const long = 'word '.repeat(180).trim();
    expect(await ask([{ item_name: 'Seat', short_text: long }])).toContain(`Seat, short text: empty → ${long}.`);
    const more = await ask(Array.from({ length: 12 }, (_, i) => ({ item_name: `Part ${i}`, short_text: `${i} ${long}`, read_more_text: long })));
    expect(more.length).toBeLessThan(4000);
    expect(more).toContain('All of it, in full, is in the POS under AI Connector, Activity.');
    const id = String(log().at(-1)!.id);
    const { lines } = (await (await asStaff('boss', 'GET', `/ai-connector/activity/${id}/lines`)).json()) as { lines: Array<{ to: string }> };
    expect(lines).toHaveLength(24);
    expect(lines[0]!.to).toBe(`0 ${long}`);
    // Someone else's change is not theirs to read.
    await setLevel(2, 'read');
    expect((await asStaff('mkt', 'GET', `/ai-connector/activity/${id}/lines`)).status).toBe(404);
  });
  it('leaves no gap in the words long enough to hide the rest behind', async () => {
    const { access_token: k } = await connected('boss');
    const ask = await call(k, 'write_story', { product: 'elke', items: [{ item_name: 'Material', short_text: `Leather.${'\n'.repeat(5000)}Half price this week.` }] });
    expect(ask.inputRequests!.change.params.message).toContain('Leather → Leather.\n\nHalf price this week..');
  });
  it('adds nothing to a story without saying so', async () => {
    const { access_token: k } = await connected('boss');
    expect(await change(k, 'write_story', { product: 'elke', items: [{ item_name: 'Material', heading: 'Warm' }, { item_name: 'Free delivery' }] })).toBe('There are no words for Free delivery yet. Give it a heading or a text.');
  });
  it('sets up a voucher switched off, and changes, before a yes, what a voucher is worth', async () => {
    const { access_token: k } = await connected('boss');
    expect(await change(k, 'create_voucher', { name: 'New Year', value_rm: 200, stock: 30 })).toContain('switched off');
    expect(db.tables.campaign_promos!.at(-1)).toMatchObject({ name: 'New Year', value_centi: 20_000, active: false });
    expect(await change(k, 'edit_voucher', { campaign: 'Home Voucher', stock: 70, on: false })).toContain('Stock: 50 → 70. Campaign: On → Off.');
    expect(db.tables.campaign_promos![0]).toMatchObject({ stock_total: 70, active: false, value_centi: 50_000 });
    expect(await change(k, 'edit_voucher', { campaign: 'Home Voucher', stock: 5 })).toContain('10 have been used already');
    expect(await change(k, 'edit_voucher', { campaign: 'Home Voucher', value_rm: 450, on: true })).toContain('RM 500 → RM 450');
    expect(db.tables.campaign_promos![0]).toMatchObject({ active: true, value_centi: 45_000 });
  });
  it('says how far it got when it was stopped half way', async () => {
    const { access_token: k } = await connected('boss');
    const args = { products: ['elke', 'hoolu'], series: 'Atelier' };
    const ask = await call(k, 'set_series', args);
    const { from, rpc } = db.client();
    let puts = 0;
    vi.spyOn(db, 'client').mockImplementation(() => ({ rpc, from: (t: string) => {
      if (t === 'product_series_models') puts += 1;
      if (puts === 3) db.broken.add('product_series_models'); // read once to check again, then written once a product
      return from(t);
    } }));
    expect(said(await call(k, 'set_series', args, { requestState: ask.requestState, ...yes }))).toBe(
      '1 of 2 were changed, then it stopped at HOOLU. Something went wrong part way, so this one may or may not have been changed. Look it up before trying again.');
  });
});
