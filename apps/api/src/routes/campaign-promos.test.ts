import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env, Variables } from '../env';

/* S2990-01 (security audit 2026-12-15): these routes used to trust the Origin
   header, which anyone with curl can forge. They now require a Houzs session
   that Houzs's own /auth/me recognises, and campaign-admin rights for every
   write that changes what a voucher is worth. The gate is the ONLY door, so it
   gets pinned here first. */

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  rpcResult: null as unknown,
  rpcError: null as { message: string } | null,
  updateResult: null as Record<string, unknown> | null,
  updateError: null as { message: string } | null,
  lastRpc: null as { fn: string; args: Record<string, unknown> } | null,
  lastEq: [] as Array<[string, unknown]>,
  lastUpdate: null as Record<string, unknown> | null,
  statusRow: null as Record<string, unknown> | null,
  rpcCalls: 0,
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const obj: any = {};
      let cols = '';
      obj.select = (c?: string) => { cols = c ?? ''; return obj; };
      obj.order = () => obj;
      obj.limit = () => obj;
      obj.insert = () => obj;
      obj.update = (payload: Record<string, unknown>) => { state.lastUpdate = payload; return obj; };
      obj.eq = (col: string, val: unknown) => { state.lastEq.push([col, val]); return obj; };
      obj.maybeSingle = async () => (cols === 'status'
        ? { data: state.statusRow, error: null }
        : { data: state.updateResult, error: state.updateError });
      obj.then = (resolve: any) => resolve({ data: state.rows, error: null });
      return obj;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.lastRpc = { fn, args };
      state.rpcCalls += 1;
      return { data: state.rpcResult, error: state.rpcError };
    },
  }),
}));

import { campaignPromos } from './campaign-promos';

const ORIGIN = 'https://pos.2990shome.com';
const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  ALLOWED_ORIGINS: `${ORIGIN},https://erp.2990shome.com`,
  HOUZS_API_ROOT: 'https://houzs.test/api',
  HOUZS_COMPANY_ID: '2',
} as unknown as Env;

const app = () => {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.route('/campaign-promos', campaignPromos);
  return a;
};

/* Who Houzs /auth/me says the bearer belongs to. */
const ADMIN = { id: 1, name: 'Owner', permissions: ['*'], capabilities: {} };
const CONFIG_WRITER = { id: 2, name: 'Ops', permissions: [], capabilities: {}, scm_config_writer: true };
const DIRECTOR = { id: 3, name: 'Director', permissions: [], capabilities: { 'scm.sales.viewAll': true } };
const SALES = { id: 4, name: 'Tan Sales', permissions: ['scm.so.create'], capabilities: { 'scm.sales.viewAll': false } };
/* Houzs stub: /auth/me answers who the bearer is; /companies answers which
   companies that user holds a grant for (2990 = id 2 unless overridden). */
const meIs = (
  user: Record<string, unknown> | null,
  status = 200,
  companies: Array<{ id: number; code: string }> | 'down' = [{ id: 2, code: '2990' }],
) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).endsWith('/companies')) {
      if (companies === 'down') throw new Error('down');
      return new Response(JSON.stringify({ companies }), { status: 200 });
    }
    return new Response(JSON.stringify({ user }), { status });
  }));
};

const AUTH = { origin: ORIGIN, authorization: 'Bearer houzs-token' };
const from = { headers: AUTH };
const post = (body: unknown) => ({
  method: 'POST',
  headers: { ...AUTH, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const patch = (body: unknown) => ({
  method: 'PATCH',
  headers: { ...AUTH, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  state.rows = [];
  state.rpcResult = null;
  state.rpcError = null;
  state.updateResult = null;
  state.updateError = null;
  state.lastRpc = null;
  state.lastEq = [];
  state.lastUpdate = null;
  state.statusRow = null;
  state.rpcCalls = 0;
  meIs(ADMIN);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('authentication — Origin is not a credential', () => {
  it('refuses an allow-listed Origin that carries no bearer (the live exploit)', async () => {
    const res = await app().request('/campaign-promos', { headers: { origin: ORIGIN } }, env);
    expect(res.status).toBe(401);
  });

  it('refuses a forged Origin with no bearer on every write', async () => {
    const forged = { origin: ORIGIN, 'content-type': 'application/json' };
    const calls: Array<[string, RequestInit]> = [
      ['/campaign-promos', { method: 'POST', headers: forged, body: JSON.stringify({ name: 'X', valueCenti: 99_999_900, stockTotal: 100_000, active: true }) }],
      ['/campaign-promos/c1', { method: 'PATCH', headers: forged, body: JSON.stringify({ valueCenti: 99_999_900 }) }],
      ['/campaign-promos/c1/claim', { method: 'POST', headers: forged, body: '{}' }],
      ['/campaign-promos/redemptions/r1/confirm', { method: 'POST', headers: forged, body: JSON.stringify({ soDocNo: 'SO-1' }) }],
      ['/campaign-promos/redemptions/r1/release', { method: 'POST', headers: forged, body: '{}' }],
      ['/campaign-promos/redemptions', { headers: forged }],
    ];
    for (const [path, init] of calls) {
      const res = await app().request(path, init, env);
      expect(res.status, path).toBe(401);
    }
    expect(state.rpcCalls).toBe(0);
    expect(state.lastUpdate).toBeNull();
  });

  it('refuses a bearer Houzs does not recognise', async () => {
    meIs(null, 401);
    const res = await app().request('/campaign-promos', from, env);
    expect(res.status).toBe(401);
  });

  it('answers 503, never a pass, when Houzs cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    const res = await app().request('/campaign-promos', from, env);
    expect(res.status).toBe(503);
  });

  it('refuses a valid Houzs session that has no grant for the 2990 company', async () => {
    meIs(ADMIN, 200, [{ id: 1, code: 'HOUZS' }]);
    const res = await app().request('/campaign-promos', from, env);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ reason: 'not_a_2990_member' });
    expect(state.rpcCalls).toBe(0);
  });

  it('answers 503, never a pass, when company membership cannot be confirmed', async () => {
    meIs(ADMIN, 200, 'down');
    const res = await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 1 }), env);
    expect(res.status).toBe(503);
    expect(state.rpcCalls).toBe(0);
  });

  it('works with a verified bearer and no Origin at all (Origin is not consulted)', async () => {
    const res = await app().request('/campaign-promos', { headers: { authorization: 'Bearer houzs-token' } }, env);
    expect(res.status).toBe(200);
  });
});

describe('authorization — only campaign admins change what a voucher is worth', () => {
  it('refuses a salesperson creating a campaign', async () => {
    meIs(SALES);
    const res = await app().request('/campaign-promos', post({ name: 'V', valueCenti: 50_000, stockTotal: 2 }), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'forbidden', reason: 'campaign_admin_only' });
  });

  it('refuses a salesperson editing a campaign value or stock', async () => {
    meIs(SALES);
    const res = await app().request('/campaign-promos/c1', patch({ valueCenti: 99_999_900, stockTotal: 100_000 }), env);
    expect(res.status).toBe(403);
    expect(state.lastUpdate).toBeNull();
  });

  it.each([['wildcard', ADMIN], ['config writer', CONFIG_WRITER], ['director', DIRECTOR]])(
    'lets a %s edit a campaign', async (_label, who) => {
      meIs(who);
      state.updateResult = { id: 'c1', name: 'V', value_centi: 50_000 };
      const res = await app().request('/campaign-promos/c1', patch({ valueCenti: 50_000 }), env);
      expect(res.status).toBe(200);
    },
  );

  it('lets a salesperson read campaigns and claim one (the cart path)', async () => {
    meIs(SALES);
    expect((await app().request('/campaign-promos?activeOnly=1', from, env)).status).toBe(200);
    state.rpcResult = { id: 'r1', applied_centi: 50_000, terms_snapshot: '' };
    expect((await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 50_000 }), env)).status).toBe(201);
  });

  it('stamps the verified Houzs name on a claim, not the one the client sent', async () => {
    meIs(SALES);
    state.rpcResult = { id: 'r1', applied_centi: 50_000, terms_snapshot: '' };
    await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 50_000, redeemedByName: 'Somebody Else' }), env);
    expect(state.lastRpc?.args.p_redeemed_by_name).toBe('Tan Sales');
  });

  it('derives redeemed_by from the verified session, never the request body', async () => {
    meIs(SALES);
    state.rpcResult = { id: 'r1', applied_centi: 50_000, terms_snapshot: '' };
    await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 50_000, redeemedBy: 'someone-elses-id' }), env);
    expect(state.lastRpc?.args.p_redeemed_by).toBe('houzs:4');
  });

  it('lets a salesperson release a still-RESERVED claim (the cart rollback)', async () => {
    meIs(SALES);
    state.statusRow = { status: 'RESERVED' };
    state.rpcResult = true;
    const res = await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'order failed' }), env);
    expect(res.status).toBe(200);
    expect(state.lastRpc?.fn).toBe('release_campaign_promo');
  });

  it('puts the RESERVED-only rule inside the release RPC for a salesperson (no read-then-act race)', async () => {
    meIs(SALES);
    state.rpcResult = true;
    await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'order failed' }), env);
    expect(state.lastRpc?.args.p_only_reserved).toBe(true);
    meIs(ADMIN);
    await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'admin' }), env);
    expect(state.lastRpc?.args.p_only_reserved).toBe(false);
  });

  it('refuses a salesperson releasing an APPLIED voucher (that returns spent stock)', async () => {
    meIs(SALES);
    state.statusRow = { status: 'APPLIED' };
    state.rpcResult = false; // the RPC refused: the row is not RESERVED
    const res = await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'x' }), env);
    expect(res.status).toBe(403);
    expect(state.lastRpc?.args.p_only_reserved).toBe(true);
  });
});

describe('GET /campaign-promos', () => {
  it('derives `remaining` so callers never do the subtraction themselves', async () => {
    state.rows = [{ id: 'c1', name: 'RM 500 Home Voucher', value_centi: 50_000, stock_total: 2, stock_used: 1 }];
    const res = await app().request('/campaign-promos', from, env);
    const body = (await res.json()) as { campaigns: Array<Record<string, unknown>> };
    expect(body.campaigns[0]).toMatchObject({ valueCenti: 50_000, stockTotal: 2, stockUsed: 1, remaining: 1 });
  });

  it('never leaks a column that is not on the whitelist', async () => {
    // service-role bypasses RLS, so toWire() is the only thing between this
    // table and the internet.
    state.rows = [{ id: 'c1', name: 'V', value_centi: 1, secret_internal_note: 'do not ship' }];
    const res = await app().request('/campaign-promos', from, env);
    const body = (await res.json()) as { campaigns: Array<Record<string, unknown>> };
    expect(body.campaigns[0]).not.toHaveProperty('secret_internal_note');
  });
});

describe('POST /campaign-promos', () => {
  it('rejects a zero or negative face value', async () => {
    const res = await app().request('/campaign-promos', post({ name: 'V', valueCenti: 0, stockTotal: 5 }), env);
    expect(res.status).toBe(422);
    expect((await res.json() as { error: string }).error).toBe('invalid_body');
  });

  it('rejects a nameless campaign', async () => {
    const res = await app().request('/campaign-promos', post({ name: '', valueCenti: 50_000, stockTotal: 2 }), env);
    expect(res.status).toBe(422);
  });
});

describe('PATCH /campaign-promos/:id', () => {
  it('reports a stock cut below what has already gone out as a conflict, not a crash', async () => {
    state.updateError = { message: 'new row violates check constraint "campaign_promos_stock_sane"' };
    const res = await app().request('/campaign-promos/c1', patch({ stockTotal: 1 }), env);
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('stock_below_used');
  });
});

describe('POST /:id/claim', () => {
  it('returns the reservation and the terms in force at claim time', async () => {
    state.rpcResult = { id: 'r1', applied_centi: 50_000, terms_snapshot: 'T&C v3' };
    const res = await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 50_000 }), env);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ redemptionId: 'r1', appliedCenti: 50_000, termsSnapshot: 'T&C v3' });
    expect(state.lastRpc?.fn).toBe('claim_campaign_promo');
  });

  it('refuses with 409 when the campaign is sold out or inactive', async () => {
    // The DB function raises this when the atomic UPDATE matches no row —
    // callers MUST treat it as a refusal and not apply any discount.
    state.rpcError = { message: 'campaign_unavailable' };
    const res = await app().request('/campaign-promos/c1/claim', post({ appliedCenti: 50_000 }), env);
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('campaign_unavailable');
  });

  it('never sends a negative applied amount to the database', async () => {
    state.rpcResult = { id: 'r1', applied_centi: 0, terms_snapshot: '' };
    await app().request('/campaign-promos/c1/claim', post({ appliedCenti: -999 }), env);
    expect(state.lastRpc?.args.p_applied_centi).toBe(0);
  });
});

describe('POST /redemptions/:id/confirm', () => {
  it('requires the Houzs doc number', async () => {
    const res = await app().request('/campaign-promos/redemptions/r1/confirm', post({}), env);
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe('so_doc_no_required');
  });

  it('only promotes a RESERVED row, so a RELEASED claim cannot be resurrected', async () => {
    state.updateResult = { id: 'r1' };
    await app().request('/campaign-promos/redemptions/r1/confirm', post({ soDocNo: 'SO-2608-001' }), env);
    expect(state.lastEq).toContainEqual(['status', 'RESERVED']);
  });

  it('cannot move applied_centi — the cap is enforced once, at claim time', async () => {
    // claim_campaign_promo() clamps to the campaign's value_centi. If confirm
    // could rewrite the amount there would be a second, uncapped door, and no
    // campaign row in hand here to check against.
    state.updateResult = { id: 'r1' };
    await app().request(
      '/campaign-promos/redemptions/r1/confirm',
      post({ soDocNo: 'SO-2608-001', appliedCenti: 99_999_999 }),
      env,
    );
    expect(state.lastUpdate).not.toHaveProperty('applied_centi');
    expect(state.lastUpdate).toMatchObject({ status: 'APPLIED', so_doc_no: 'SO-2608-001' });
  });

  it('conflicts when the row was already confirmed or released', async () => {
    state.updateResult = null;
    const res = await app().request('/campaign-promos/redemptions/r1/confirm', post({ soDocNo: 'SO-2608-001' }), env);
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('not_reserved');
  });
});

describe('POST /redemptions/:id/release', () => {
  it('reports ok:false when the row was already released, so stock is not refunded twice', async () => {
    state.rpcResult = false;
    const res = await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'order failed' }), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false });
  });

  it('reports ok:true on a genuine release', async () => {
    state.rpcResult = true;
    const res = await app().request('/campaign-promos/redemptions/r1/release', post({ reason: 'cancelled' }), env);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('GET /redemptions', () => {
  it('masks the customer name and phone for every member who may read the ledger', async () => {
    state.rows = [
      { id: 'r1', customer_name: 'Tan Ah Kow', customer_phone: '+60 12-345 6789', so_doc_no: 'SO-2608-001' },
      { id: 'r2', customer_name: null, customer_phone: '' },
      { id: 'r3', customer_name: '陈大文', customer_phone: null },
    ];
    const res = await app().request('/campaign-promos/redemptions', from, env);
    const body = (await res.json()) as { redemptions: Record<string, unknown>[] };
    expect(body.redemptions[0]).toMatchObject({ customer_name: 'Tan A. K.', customer_phone: '•••6789', so_doc_no: 'SO-2608-001' });
    expect(body.redemptions[1]).toMatchObject({ customer_name: null, customer_phone: null });
    expect(body.redemptions[2]).toMatchObject({ customer_name: '陈…' }); // no spaces must not go out whole
  });
});
