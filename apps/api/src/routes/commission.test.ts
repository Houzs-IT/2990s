import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env, Variables } from '../env';

/* /commission/item-kpi since 0227 (owner 2026-11-15): quantity tiers, rules
   over several refs, and a start date set at creation. The route runs on the
   service-role client, so the schemas and qtyTiersError are the whole boundary
   between a typo and a payroll figure — pin what they refuse and what reaches
   the table. */

const state = vi.hoisted(() => ({
  maybe: null as Record<string, unknown> | null,
  single: null as Record<string, unknown> | null,
  list: [] as Record<string, unknown>[],
  /** A table's own rows, where a route reads two; the others answer `list`. */
  byTable: {} as Record<string, Record<string, unknown>[]>,
  error: null as { message: string; code?: string } | null,
  inserted: null as Record<string, unknown> | null,
  updated: null as Record<string, unknown> | null,
  selects: [] as string[],
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const obj: any = {};
      obj.select = (cols: string) => { state.selects.push(cols); return obj; };
      for (const m of ['order', 'eq', 'limit', 'delete']) obj[m] = () => obj;
      obj.insert = (p: Record<string, unknown>) => { state.inserted = p; return obj; };
      obj.update = (p: Record<string, unknown>) => { state.updated = p; return obj; };
      obj.upsert = (p: Record<string, unknown>) => { state.inserted = p; return obj; };
      obj.single = async () => ({ data: state.single, error: state.error });
      obj.maybeSingle = async () => ({ data: state.maybe, error: state.error });
      obj.then = (resolve: any) => resolve({ data: state.byTable[table] ?? state.list, error: state.error });
      return obj;
    },
  }),
}));

import { commission } from './commission';

const env = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  HOUZS_API_ROOT: 'https://houzs.test/api',
  HOUZS_COMPANY_ID: '2',
} as unknown as Env;

const app = () => {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.route('/commission', commission);
  return a;
};

const MANAGER = { id: 9, name: 'Owner', permissions: ['scm.hr.read', 'scm.hr.manage'], capabilities: {} };
const READER = { id: 10, name: 'Reader', permissions: ['scm.hr.read'], capabilities: {} };
const meIs = (user: Record<string, unknown>) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user }), { status: 200 })));
};

const send = (method: string, path: string, body: unknown) =>
  app().request(`/commission${path}`, {
    method,
    headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, env);

/** The row the table hands back after a write. */
const STORED = {
  id: 'r1', flag_type: 'fabric', ref: 'MONZA', refs: ['MONZA-HL', 'MONZA-FL'], label: 'MONZA',
  bonus_centi: 4_000, qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }],
  counts_as_revenue: false, effective_from: '2026-11-01', active: true,
};

beforeEach(() => {
  state.maybe = null; state.single = STORED; state.list = []; state.byTable = {}; state.error = null;
  state.inserted = null; state.updated = null; state.selects = [];
  meIs(MANAGER);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('GET /item-kpi', () => {
  it('returns refs and tiers, whitelisted and in quantity order', async () => {
    meIs(READER);
    state.list = [{
      ...STORED,
      qty_tiers: [
        { aboveQty: 10, bonusCenti: 6_000, extra: 'dropped' },
        { aboveQty: 5, bonusCenti: 5_000 },
        { aboveQty: 0, bonusCenti: 1 }, // malformed — never reaches the engine
      ],
    }, {
      // a pre-0227 row as the table now holds it: the column defaults
      id: 'r2', flag_type: 'fabric', ref: 'D', refs: [], label: 'D', bonus_centi: 5_000, qty_tiers: [],
      counts_as_revenue: false, effective_from: null, active: true,
    }];
    const res = await app().request('/commission/item-kpi', { headers: { authorization: 'Bearer tok' } }, env);
    expect(res.status).toBe(200);
    const { items } = await res.json() as { items: Array<Record<string, unknown>> };
    expect(items[0]).toMatchObject({
      refs: ['MONZA-HL', 'MONZA-FL'],
      qtyTiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }],
      effectiveFrom: '2026-11-01',
    });
    expect(items[1]).toMatchObject({ ref: 'D', refs: [], qtyTiers: [], effectiveFrom: null });
    expect(state.selects[0]).toContain('qty_tiers');
    expect(state.selects[0]).toContain('refs');
  });
});

describe('POST /item-kpi', () => {
  const NEW = {
    flagType: 'fabric', ref: 'MONZA', refs: ['MONZA-HL', 'MONZA-FL', 'MONZA-HL'], label: 'MONZA',
    bonusCenti: 4_000, effectiveFrom: '2026-11-01',
    qtyTiers: [{ aboveQty: 10, bonusCenti: 6_000 }, { aboveQty: 5, bonusCenti: 5_000 }],
  };

  it('stores the series refs de-duplicated, the tiers in order and the start date', async () => {
    const res = await send('POST', '/item-kpi', NEW);
    expect(res.status).toBe(201);
    expect(state.inserted).toMatchObject({
      flag_type: 'fabric', ref: 'MONZA', refs: ['MONZA-HL', 'MONZA-FL'],
      bonus_centi: 4_000, effective_from: '2026-11-01', counts_as_revenue: false,
      qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }],
    });
  });

  it('a rule with no tiers, refs or date stores the pre-0227 shape', async () => {
    const res = await send('POST', '/item-kpi', { flagType: 'special', ref: 'Latex Seat', bonusCenti: 5_000 });
    expect(res.status).toBe(201);
    expect(state.inserted).toMatchObject({ refs: [], qty_tiers: [], effective_from: null });
  });

  it('refuses a step that pays less than the one below it — and writes nothing', async () => {
    const res = await send('POST', '/item-kpi', { ...NEW, qtyTiers: [{ aboveQty: 5, bonusCenti: 500 }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'invalid_tiers', reason: expect.stringMatching(/must pay more/) });
    expect(state.inserted).toBeNull();
  });

  it('refuses two steps at one quantity', async () => {
    const res = await send('POST', '/item-kpi', {
      ...NEW, qtyTiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 5, bonusCenti: 6_000 }],
    });
    expect(res.status).toBe(400);
    expect(state.inserted).toBeNull();
  });

  it('refuses a malformed step and a malformed date at the schema', async () => {
    expect((await send('POST', '/item-kpi', { ...NEW, qtyTiers: [{ aboveQty: 0, bonusCenti: 5_000 }] })).status).toBe(400);
    expect((await send('POST', '/item-kpi', { ...NEW, qtyTiers: [{ aboveQty: 2.5, bonusCenti: 5_000 }] })).status).toBe(400);
    expect((await send('POST', '/item-kpi', { ...NEW, effectiveFrom: '1/11/2026' })).status).toBe(400);
    expect(state.inserted).toBeNull();
  });

  it('is a manager-only write', async () => {
    meIs(READER);
    const res = await send('POST', '/item-kpi', NEW);
    expect(res.status).toBe(403);
    expect(state.inserted).toBeNull();
  });
});

describe('PATCH /item-kpi/:id', () => {
  it('checks new tiers against the stored base', async () => {
    state.maybe = { bonus_centi: 4_000, qty_tiers: [] };
    const res = await send('PATCH', '/item-kpi/r1', { qtyTiers: [{ aboveQty: 5, bonusCenti: 3_000 }] });
    expect(res.status).toBe(400);
    expect(state.updated).toBeNull();
  });

  it('checks a new base against the stored tiers — raising it past a step is refused', async () => {
    state.maybe = { bonus_centi: 4_000, qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }] };
    const res = await send('PATCH', '/item-kpi/r1', { bonusCenti: 5_500 });
    expect(res.status).toBe(400);
    expect(state.updated).toBeNull();
  });

  it('saves tiers, the base and the start date together', async () => {
    state.maybe = { bonus_centi: 4_000, qty_tiers: [] };
    const res = await send('PATCH', '/item-kpi/r1', {
      bonusCenti: 4_500, effectiveFrom: null,
      qtyTiers: [{ aboveQty: 10, bonusCenti: 6_000 }, { aboveQty: 5, bonusCenti: 5_000 }],
    });
    expect(res.status).toBe(200);
    expect(state.updated).toMatchObject({
      bonus_centi: 4_500, effective_from: null,
      qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }],
    });
  });

  it('never re-aims a rule: ref and refs are not patchable', async () => {
    state.maybe = STORED;
    const res = await send('PATCH', '/item-kpi/r1', { active: false, ref: 'EM', refs: ['EM'] });
    expect(res.status).toBe(200);
    expect(state.updated).not.toHaveProperty('ref');
    expect(state.updated).not.toHaveProperty('refs');
    expect(state.updated).toMatchObject({ active: false });
  });

  it('404s an unknown rule before judging its tiers', async () => {
    state.maybe = null;
    const res = await send('PATCH', '/item-kpi/nope', { qtyTiers: [{ aboveQty: 5, bonusCenti: 5_000 }] });
    expect(res.status).toBe(404);
  });
});

describe('GET /item-kpi/tile (2990-0075)', () => {
  const SALES = { id: 11, name: 'Scarlett', permissions: ['scm.sales.read'], capabilities: {} };
  const get = () => app().request('/commission/item-kpi/tile', { headers: { authorization: 'Bearer tok' } }, env);

  it('lets a salesperson with no HR permission read the active rules, without amounts', async () => {
    meIs(SALES);
    state.list = [
      { flag_type: 'special', ref: 'Latex Seat', refs: [], counts_as_revenue: false, effective_from: null },
      STORED,
    ];
    state.byTable.hr_delivery_fee_deductions = [{ so_doc_no: '2990-SO-2612-089', amount_centi: 25_000, reason: 'dropped' }];
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      rules: [
        { flagType: 'special', refs: ['Latex Seat'], countsAsRevenue: false, effectiveFrom: null },
        { flagType: 'fabric', refs: ['MONZA-HL', 'MONZA-FL'], countsAsRevenue: false, effectiveFrom: '2026-11-01' },
      ],
      deliveryFeesNotCollected: [{ docNo: '2990-SO-2612-089', amountCenti: 25_000 }],
    });
    expect(state.selects.join()).not.toMatch(/bonus|tier|label|reason/);
  });

  it('refuses a caller Houzs does not recognise', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    expect((await get()).status).toBe(401);
  });
});

/* ── v5 (owner 2026-12-09) ────────────────────────────────────────────────── */

const lock = (from: string, to: string, extra: Record<string, unknown> = {}) => ({
  period_from: from, period_to: to, revision: 1, status: 'CLOSED', engine_version: 'v5', orders_json: [], ...extra,
});
const baseline = (docNo: string, staffId: string, goodsCenti: number) =>
  ({ docNo, staffId, goodsCenti, excludedCenti: 0, kpiUnits: {} });
const CLOSED_ROW = {
  id: 'p1', period_from: '2026-11-16', period_to: '2026-12-15', revision: 1, status: 'CLOSED',
  engine_version: 'v5', total_centi: 0, row_count: 0, rows_json: [],
};

describe('PATCH /profiles/:id — counts toward group sales', () => {
  it('switches a person out of the group total', async () => {
    state.maybe = { id: 'p', staff_id: 's', tier: 'sales', showroom_id: '107', active: true, counts_toward_group: false };
    const res = await send('PATCH', '/profiles/p', { countsTowardGroup: false });
    expect(res.status).toBe(200);
    expect(state.updated).toMatchObject({ counts_toward_group: false });
    expect(((await res.json()) as { profile: { countsTowardGroup: boolean } }).profile.countsTowardGroup).toBe(false);
  });
});

describe('PUT /showroom-targets/:showroomId', () => {
  it('stores a showroom its own target', async () => {
    state.single = { showroom_id: '107', showroom_name: 'PJ', threshold_centi: 30_000_000, updated_by_name: 'Owner' };
    const res = await send('PUT', '/showroom-targets/107', { showroomName: 'PJ', thresholdCenti: 30_000_000 });
    expect(res.status).toBe(200);
    expect(state.inserted).toMatchObject({ showroom_id: '107', threshold_centi: 30_000_000 });
  });

  it('refuses a negative or fractional target', async () => {
    expect((await send('PUT', '/showroom-targets/107', { thresholdCenti: -1 })).status).toBe(400);
    expect((await send('PUT', '/showroom-targets/107', { thresholdCenti: 1.5 })).status).toBe(400);
    expect(state.inserted).toBeNull();
  });

  it('is a manager-only write', async () => {
    meIs(READER);
    expect((await send('PUT', '/showroom-targets/107', { thresholdCenti: 1 })).status).toBe(403);
  });
});

describe('GET /payout/locked', () => {
  it('gives each order its latest recorded figures and the day the changes land', async () => {
    state.list = [
      lock('2026-10-16', '2026-11-15', { orders_json: [baseline('A', 's1', 100_000), baseline('B', 's1', 50_000)] }),
      lock('2026-11-16', '2026-12-15', { orders_json: [baseline('A', 's1', 120_000)] }),
    ];
    const body = await (await app().request('/commission/payout/locked', { headers: { authorization: 'Bearer tok' } }, env)).json() as {
      landsOn: string; readFrom: string; readTo: string; baselines: { docNo: string; goodsCenti: number }[];
    };
    expect(body.landsOn).toBe('2026-12-16');
    expect([body.readFrom, body.readTo]).toEqual(['2026-10-16', '2026-12-15']);
    expect(body.baselines.map((b) => [b.docNo, b.goodsCenti])).toEqual([['A', 120_000], ['B', 50_000]]);
  });

  it('a lock from before v5 fixes the order but carries nothing', async () => {
    state.list = [lock('2026-10-16', '2026-11-15', { engine_version: 'v4' })];
    const body = await (await app().request('/commission/payout/locked', { headers: { authorization: 'Bearer tok' } }, env)).json() as {
      landsOn: string; readFrom: string | null; baselines: unknown[];
    };
    expect(body.landsOn).toBe('2026-11-16');
    expect(body.readFrom).toBeNull();
    expect(body.baselines).toEqual([]);
  });

  it('a record it cannot read is an error, not "no orders"', async () => {
    state.list = [lock('2026-10-16', '2026-11-15', { orders_json: [{ docNo: 'A' }] })];
    const res = await app().request('/commission/payout/locked', { headers: { authorization: 'Bearer tok' } }, env);
    expect(res.status).toBe(500);
  });
});

describe('GET /delivery-fee-deductions', () => {
  it('lists what comes off which order, to a reader', async () => {
    meIs(READER);
    state.list = [{ so_doc_no: '2990-SO-2612-074', amount_centi: 25_000, reason: 'Delivery fee not collected', extra: 'dropped' }];
    const res = await app().request('/commission/delivery-fee-deductions', { headers: { authorization: 'Bearer tok' } }, env);
    expect(await res.json()).toEqual({ deductions: [{ docNo: '2990-SO-2612-074', amountCenti: 25_000, reason: 'Delivery fee not collected' }] });
  });
});

describe('POST /payout/close — v5', () => {
  const body = (from: string, to: string, orders: unknown[] = [baseline('A', 's1', 100_000)]) =>
    ({ from, to, totalCenti: 1_000, rows: [], orders });

  it('records what each order put into the payout', async () => {
    state.list = [];
    state.single = CLOSED_ROW;
    const res = await send('POST', '/payout/close', body('2026-10-16', '2026-11-15'));
    expect(res.status).toBe(201);
    expect(state.inserted).toMatchObject({ engine_version: 'v6', revision: 1, orders_json: [baseline('A', 's1', 100_000)] });
  });

  /* 0235: a copy of the report that does not know the delivery fee deductions
     would lock undeducted figures. */
  it('refuses figures that leave out a delivery fee deduction, and takes them once they show it', async () => {
    const row = (order: object) => [{ staffId: 's1', orders: [{ docNo: 'A', carried: null, ...order }] }];
    state.list = [{ so_doc_no: 'A', amount_centi: 25_000 }];
    state.single = CLOSED_ROW;
    const without = await send('POST', '/payout/close', { ...body('2026-11-16', '2026-12-15'), rows: row({}) });
    expect(without.status).toBe(409);
    expect(await without.json()).toMatchObject({ error: 'delivery_fee_not_deducted' });
    expect(state.inserted).toBeNull();
    // A change carried from a closed period is a difference, not the order: it shows no deduction.
    expect((await send('POST', '/payout/close', { ...body('2026-11-16', '2026-12-15'), rows: row({ carried: 'changed' }) })).status).toBe(201);
    expect((await send('POST', '/payout/close', { ...body('2026-11-16', '2026-12-15'), rows: row({ deliveryFee: { centi: 25_000 } }) })).status).toBe(201);
  });

  /* 0239: the same for a KPI credited to one order. */
  it('refuses figures that leave out a KPI credit of the period, and takes them once they show it', async () => {
    state.list = [{ so_doc_no: 'OLD', kpi_item_id: 'k', staff_id: 's1', credited_on: '2026-11-25', reason: 'r' }];
    state.single = CLOSED_ROW;
    const without = await send('POST', '/payout/close', body('2026-11-16', '2026-12-15'));
    expect(without.status).toBe(409);
    expect(await without.json()).toMatchObject({ error: 'kpi_credit_missing' });
    const rows = [{ staffId: 's1', kpiDetail: [{ orders: [{ docNo: 'OLD' }] }] }];
    expect((await send('POST', '/payout/close', { ...body('2026-11-16', '2026-12-15'), rows })).status).toBe(201);
    expect((await send('POST', '/payout/close', body('2026-12-16', '2027-01-15'))).status).toBe(201);
  });

  it('locks in order: the next lock starts the day after the last', async () => {
    state.list = [lock('2026-10-16', '2026-11-15')];
    const res = await send('POST', '/payout/close', body('2026-11-20', '2026-12-15'));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { reason: string }).reason).toMatch(/2026-11-16/);
    expect(state.inserted).toBeNull();
  });

  it('a re-lock after an unlock is the next revision', async () => {
    state.list = [lock('2026-10-16', '2026-11-15', { status: 'REOPENED', revision: 2 })];
    state.single = CLOSED_ROW;
    expect((await send('POST', '/payout/close', body('2026-10-16', '2026-11-15'))).status).toBe(201);
    expect(state.inserted).toMatchObject({ revision: 3 });
  });

  it('refuses a lock without its order record, or with an order twice', async () => {
    state.list = [];
    expect((await send('POST', '/payout/close', { from: '2026-10-16', to: '2026-11-15', totalCenti: 0, rows: [] })).status).toBe(400);
    expect((await send('POST', '/payout/close', body('2026-10-16', '2026-11-15', [baseline('A', 's1', 1), baseline('A', 's2', 1)]))).status).toBe(400);
    expect(state.inserted).toBeNull();
  });
});

describe('POST /payout/reopen — v5', () => {
  it('only the latest lock can be undone', async () => {
    state.list = [lock('2026-10-16', '2026-11-15'), lock('2026-11-16', '2026-12-15')];
    const res = await send('POST', '/payout/reopen', { from: '2026-10-16', to: '2026-11-15', reason: 'fix' });
    expect(res.status).toBe(409);
    expect(state.updated).toBeNull();
  });

  it('the latest one can', async () => {
    state.list = [lock('2026-10-16', '2026-11-15'), lock('2026-11-16', '2026-12-15')];
    state.maybe = { ...CLOSED_ROW, status: 'REOPENED' };
    const res = await send('POST', '/payout/reopen', { from: '2026-11-16', to: '2026-12-15', reason: 'fix' });
    expect(res.status).toBe(200);
    expect(state.updated).toMatchObject({ status: 'REOPENED', reopen_reason: 'fix' });
  });
});
