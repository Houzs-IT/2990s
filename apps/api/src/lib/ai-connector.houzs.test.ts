import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, db, env, instead, seen, start } from '../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const person = () => db.tables.ai_connector_people![0]!;
const asked = (path: string): Array<{ token: string }> => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(path)).map(([, init]) => ({ token: new Headers(init?.headers).get('authorization')! }));
/** The page, as the POS asks for it. */
const page = async (who: string, path: string, method = 'GET', body?: unknown): Promise<any> => {
  const { aiConnector } = await import('../routes/ai-connector');
  const res = await aiConnector.request(path, { method, headers: { authorization: `Bearer ${who}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }, env);
  return { status: res.status, ...(await res.json() as object) };
};
const connected = (userId: number): void => {
  (db.tables.ai_connector_connections ??= []).push({ id: crypto.randomUUID(), user_id: userId, client_id: 'c', app: 'Claude', created_at: '2026-12-26T00:00:00Z', expires_at: '2030-01-01T00:00:00Z', last_used_at: null, ended_at: null, ended_by_name: null });
};

describe('an answer that comes twice', () => {
  it('is carried out once, and says how it went instead of asking for a second order', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('add_venue', { name: 'Setia City' });
    instead['POST /venues'] = () => ({ venue: {} });
    expect(await ask.yes()).toBe('Done. Add the venue Setia City.');
    expect(await ask.yes()).toBe('This was done already, once: Add the venue Setia City. Do not propose it again.');
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);

    const no = await boss.propose('add_venue', { name: 'Setia Walk' });
    await no.no();
    expect(await no.yes()).toMatch(/^Nothing is waiting under that id.*the person said no.*Propose it again if it is still wanted/);
  });

  it('says so when it is not certain that it was saved', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('add_venue', { name: 'Setia City' });
    instead['POST /venues'] = () => Response.json({ error: 'idempotency_in_flight', message: 'This request is already being processed.' }, { status: 409 });
    expect(await ask.yes()).toMatch(/^Something went wrong part way, so this one may or may not have been changed\. Look it up/);
    expect(await ask.yes()).toMatch(/^This was tried already: Add the venue Setia City\. Something went wrong part way.*Look it up before trying again/);
    // One that was cut off without a last line.
    const row = db.tables.ai_connector_calls!.find((r) => r.status === 'failed')!;
    Object.assign(row, { status: 'running', note: null, decided_at: new Date(Date.now() - 6 * 60_000).toISOString() });
    expect(await ask.yes()).toMatch(/how it ended was not written down.*Look it up first/);
  });
});

describe('the session Houzs gives the connector', () => {
  it('is asked for when someone with an app opens the POS, and kept where the row alone opens nothing', async () => {
    connected(1);
    await page('boss', '/me');
    expect(asked('/pos/connector-login')).toEqual([{ token: 'Bearer boss' }]);
    const kept = String(person().houzs_key);
    expect(kept.length).toBeGreaterThan(20);
    expect(kept).not.toContain('ai-boss');
    // Another person's row is no use: the lock is for this one.
    const { openLock } = await import('./ai-connector');
    expect(await openLock(env, 1, kept)).toBe('ai-boss');
    expect(await openLock(env, 2, kept)).toBeNull();
    // Once is enough.
    await page('boss', '/me');
    expect(asked('/pos/connector-login')).toHaveLength(1);
  });

  it('is not asked for without an app, or for someone who is switched off', async () => {
    await page('boss', '/me');
    connected(3);
    db.tables.ai_connector_settings![0]!.default_level = 'off';
    await page('sales', '/me');
    expect(asked('/pos/connector-login')).toEqual([]);
  });

  it('ends over there when the last app is disconnected, or the person is switched off', async () => {
    connected(1);
    await page('boss', '/me');
    await page('boss', `/apps/${db.tables.ai_connector_connections![0]!.id}/disconnect`, 'POST', {});
    expect(person().houzs_key).toBeNull();
    expect(asked('/auth/logout')).toEqual([{ token: 'Bearer ai-boss' }]);

    const sales = await app('sales');
    await sales.look('see_cart');
    await page('boss', '/people/3', 'PUT', { name: 'Tan', level: 'off' });
    expect(db.tables.ai_connector_people!.find((p) => p.user_id === 3)).toMatchObject({ level: 'off', houzs_key: null });
    expect(asked('/auth/logout').at(-1)).toEqual({ token: 'Bearer ai-sales' });
    expect((await sales.look('see_cart')).refused).toMatch(/not allowed to use the AI Connector/);
  });

  it('tells the person to open the POS when there is none', async () => {
    const boss = await app('boss');
    person().houzs_key = null;
    expect((await boss.look('see_cart')).refused).toMatch(/^Please open the POS \(pos\.2990shome\.com\)/);
    expect(seen).toEqual([]);
  });

  it('takes their apps with it when Houzs ends it, so a changed password also shuts out an app a colleague connected', async () => {
    const boss = await app('boss');
    connected(1);
    instead['GET /pos-cart'] = () => Response.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
    expect((await boss.look('see_cart')).refused).toMatch(/^Houzs ended the sign-in this app works through.*connect this app again/);
    expect(person()).toMatchObject({ houzs_key: null, facts: null });
    expect(db.tables.ai_connector_connections![0]).toMatchObject({ ended_at: expect.any(String), ended_by_name: 'Houzs' });
    expect(db.tables.ai_connector_calls!.at(-1)).toMatchObject({ tool: 'disconnect', what: 'their sign-in in Houzs ended' });
    // Opening the POS does not bring them back: the app has to be allowed again.
    const links = asked('/pos/connector-login').length;
    expect((await page('boss', '/me')).apps).toEqual([]);
    expect(asked('/pos/connector-login')).toHaveLength(links);
    expect(person().houzs_key).toBeNull();
  });

  it('shows a manager who is allowed, and nothing of anyone\'s session', async () => {
    await app('sales');
    const { people } = await page('boss', '/people');
    expect(people.find((p: { userId: number }) => p.userId === 3)).toEqual({ userId: 3, name: 'Tan', title: 'Sales Executive', level: null, setByName: null, setAt: null, vouchedAt: expect.any(String), manager: false });
  });

  it('asks Houzs again who they are after ten minutes, so a permission taken away is gone here too', async () => {
    const { PEOPLE } = await import('../../test/connector');
    const boss = await app('boss');
    expect((await boss.look('move_order_back', { order: 'DEMO-SO-0000' })).refused).toMatch(/has no processing date/);
    const was = PEOPLE.boss!;
    try {
      PEOPLE.boss = { ...was, position_name: 'Sales Executive', permissions: [], capabilities: { 'org.sales.staff': true } };
      // Not yet: what Houzs said holds for ten minutes.
      expect((await boss.look('move_order_back', { order: 'DEMO-SO-0000' })).refused).toMatch(/has no processing date/);
      person().facts_at = new Date(Date.now() - 11 * 60_000).toISOString();
      expect((await boss.look('move_order_back', { order: 'DEMO-SO-0000' })).refused).toMatch(/cannot open that part of the POS/);
    } finally { PEOPLE.boss = was; }
  });
});
