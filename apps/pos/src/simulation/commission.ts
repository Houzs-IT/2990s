// Local-simulation stand-ins for 2990's /commission API — the OPEX ▸ Commission
// page, so its Setup tab (KPI items, quantity tiers) can be reviewed without a
// live system. Fictional data only. Never calls fetch. Open it as the director
// persona: localStorage['2990:simulation:persona'] = 'director'.
//
// The KPI rules are checked with the SAME qtyTiersError the API uses, so a
// ladder the simulation accepts is one production would accept.

import {
  COMMISSION_ENGINE_VERSION, MAX_KPI_QTY_TIERS, qtyTiersError, sortedQtyTiers, type KpiQtyTier,
} from '@2990s/shared/hr-commission';
import {
  baselinesOf, carryLandsOn, lockRangeError, unlockRangeError, type LockedPeriod, type OrderBaseline,
} from '@2990s/shared/hr-commission-carry';

const KEY = '2990:mobile-simulation:commission:v2';

type Row = Record<string, any>;
interface SimPeriod {
  id: string; from: string; to: string; revision: number; status: 'CLOSED' | 'REOPENED';
  totalCenti: number; rows: unknown[]; orders: OrderBaseline[];
  closedAt: string; reopenReason: string | null;
}
interface CommissionStore {
  items: Row[]; serial: number;
  profiles: Row[]; targets: Row[]; periods: SimPeriod[];
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});
const failure = (error: string, reason: string, status = 400) => json({ error, reason }, status);

const rule = (id: string, over: Row): Row => ({
  id, flagType: 'fabric', ref: '', refs: [], label: '', bonusCenti: 5_000, qtyTiers: [],
  countsAsRevenue: false, effectiveFrom: null, active: true, ...over,
});

/* A flat series rule, the owner's tiered example, a rule whose code no longer
   exists (as the KN rules after Houzs's 11-13 rename), and a switched-off
   "earns both" add-on — every state the Setup list draws. */
/* v5 (owner 2026-12-09): two showrooms, one with its own group target, one
   person switched out of group sales, and the 16 Oct – 15 Nov period closed.
   Since that close one of its orders was cancelled, one doubled, and one was
   keyed late — the three kinds of change the next period pays. */
const seed = (): CommissionStore => ({
  serial: 4,
  profiles: PROFILES.map((p) => ({ ...p })),
  targets: [{ showroomId: 'demo-venue', showroomName: 'Demo Showroom', thresholdCenti: 3_000_000, updatedByName: 'Director', updatedAt: '2026-12-01T00:00:00.000Z' }],
  periods: [{
    id: 'sim-period-1', from: '2026-10-16', to: '2026-11-15', revision: 1, status: 'CLOSED',
    totalCenti: 19_980, rows: CLOSED_ROWS, closedAt: '2026-11-16T02:00:00.000Z', reopenReason: null,
    orders: [
      { docNo: 'SIM-C-2610-01', staffId: 'demo-sales', goodsCenti: 299_000, excludedCenti: 0, kpiUnits: {} },
      { docNo: 'SIM-C-2611-02', staffId: 'demo-sales-2', goodsCenti: 312_500, excludedCenti: 12_500, kpiUnits: { 'sim-kpi-2': 1 } },
      { docNo: 'SIM-C-2611-03', staffId: 'demo-sales', goodsCenti: 299_000, excludedCenti: 0, kpiUnits: {} },
      { docNo: 'SIM-C-2611-04', staffId: 'demo-sales-2', goodsCenti: 312_500, excludedCenti: 12_500, kpiUnits: { 'sim-kpi-2': 1 } },
    ],
  }],
  items: [
    rule('sim-kpi-1', { ref: 'CG', label: 'CG', bonusCenti: 5_000, effectiveFrom: '2026-10-01' }),
    rule('sim-kpi-2', {
      ref: 'EZ', label: 'EZ', bonusCenti: 4_000,
      qtyTiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }],
    }),
    rule('sim-kpi-3', { ref: 'KN01', label: 'KN01', bonusCenti: 12_500, effectiveFrom: '2026-10-01' }),
    rule('sim-kpi-4', {
      flagType: 'special', ref: 'SOFA-FULL', label: 'Sofa Full Fabric', countsAsRevenue: true, active: false,
    }),
  ],
});

let memory: CommissionStore | undefined;
const load = (): CommissionStore => {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as CommissionStore) : seed();
  } catch { memory = seed(); }
  return memory;
};
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* storage full or blocked */ } };

export const resetCommissionSimulation = () => {
  memory = seed();
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
};

const CONFIG = {
  baseBps: 100, personalKpiThresholdCenti: 10_000_000, personalKpiBonusBps: 50,
  showroomKpiThresholdCenti: 40_000_000, showroomKpiBonusBps: 50,
  overrideBaseBps: 50, overrideKpiBonusBps: 50, overrideMode: 'showroom', updatedAt: '2026-11-01T00:00:00.000Z',
};
const PROFILES = [
  {
    id: 'sim-profile-1', staffId: 'demo-sales', staffName: 'Demo Sales', staffCode: 'DEMO',
    tier: 'sales', showroomId: 'demo-venue', showroomName: 'Demo Showroom', active: true, countsTowardGroup: true,
  },
  {
    id: 'sim-profile-2', staffId: 'demo-sales-2', staffName: 'Second Seller', staffCode: 'DEMO2',
    tier: 'sales', showroomId: 'demo-venue', showroomName: 'Demo Showroom', active: true, countsTowardGroup: true,
  },
  {
    id: 'sim-profile-3', staffId: 'demo-sales-3', staffName: 'Floor Lead', staffCode: 'DEMO3',
    tier: 'sales', showroomId: 'demo-venue-atrium', showroomName: 'Demo Mall Atrium', active: true, countsTowardGroup: false,
  },
];

/* What the 16 Oct – 15 Nov close stored, as the tab's close sends it
   (lib/commission-snapshot.ts): each row with its showroom's figures. */
const storedRow = (
  p: Row, goods: number, kpi: number, detail: Row[], room: { goods: number; target: number }, split: Row,
) => ({
  staffId: p.staffId, staffName: p.staffName, tier: p.tier,
  personalGoodsCenti: goods, personalRateBps: 100, personalCommissionCenti: goods / 100,
  overrideRateBps: 0, overrideCommissionCenti: 0, itemKpiCenti: kpi, totalCenti: goods / 100 + kpi,
  kpiDetail: detail, countsTowardGroup: p.countsTowardGroup, carried: null,
  showroomId: p.showroomId, showroomName: p.showroomName,
  showroomGoodsCenti: room.goods, targetCenti: room.target, showroomKpiHit: room.goods >= room.target,
  split,
});
const noOrders = { serviceCenti: null, kpiCenti: null, totalCenti: null, mismatch: false };
const CLOSED_ROWS = [
  storedRow(PROFILES[0]!, 598_000, 0, [], { goods: 1_198_000, target: 3_000_000 }, { serviceCenti: 0, kpiCenti: 0, totalCenti: 598_000, mismatch: false }),
  storedRow(PROFILES[1]!, 600_000, 8_000, [{
    label: 'EZ', qty: 2, bonusCenti: 4_000, lineCenti: 8_000, tier: null,
    orders: [{ docNo: 'SIM-C-2611-04', qty: 1, lineCenti: 4_000 }, { docNo: 'SIM-C-2611-02', qty: 1, lineCenti: 4_000 }],
  }], { goods: 1_198_000, target: 3_000_000 }, { serviceCenti: 0, kpiCenti: 25_000, totalCenti: 625_000, mismatch: false }),
  storedRow(PROFILES[2]!, 0, 0, [], { goods: 0, target: 40_000_000 }, noOrders),
];

/* The Houzs side of the Commission tab: the order list for a range and each
   order's lines. Fictional. A sofa in EZ (PRICE_2) fires the EZ rule above and
   carries the RM 125 add-on its exclusion takes off. */
const sofa = (qty: number) => ({ item_code: 'BOOQIT-1S', item_group: 'sofa', qty, total_sen: 312_500 * qty, variants: { fabricId: 'EZ' } });
const mattress = { item_code: 'AKKA-FIRM MATT (Q)', item_group: 'mattress', qty: 1, total_sen: 299_000, variants: {} };
const bedframe = { item_code: 'ARIA-(Q)', item_group: 'bedframe', qty: 1, total_sen: 149_000, variants: {} };
const order = (docNo: string, soDate: string, staffId: string, items: Row[], status = 'CONFIRMED') => {
  const sum = (group: string) => items.filter((i) => i.item_group === group).reduce((n, i) => n + i.total_sen, 0);
  const total = items.reduce((n, i) => n + i.total_sen, 0);
  return {
    header: {
      doc_no: docNo, so_date: soDate, salesperson_id: staffId, status, on_hold: false,
      mattress_sofa_sen: sum('sofa') + sum('mattress'), bedframe_sen: sum('bedframe'),
      accessories_sen: 0, others_sen: 0, total_revenue_sen: total,
    },
    items,
  };
};
const ORDERS = [
  // 16 Oct – 15 Nov, closed.
  order('SIM-C-2610-01', '2026-10-20', 'demo-sales', [mattress]),
  order('SIM-C-2611-02', '2026-11-02', 'demo-sales-2', [sofa(1)]),
  order('SIM-C-2611-03', '2026-11-10', 'demo-sales', [mattress], 'CANCELLED'), // cancelled after the close
  order('SIM-C-2611-04', '2026-11-14', 'demo-sales-2', [sofa(2)]), // a second sofa added after the close
  order('SIM-C-2611-05', '2026-11-15', 'demo-sales-3', [bedframe]), // keyed after the close
  // 16 Nov – 15 Dec, open.
  order('SIM-C-2611-10', '2026-11-20', 'demo-sales', [mattress, bedframe]),
  order('SIM-C-2612-11', '2026-12-02', 'demo-sales-2', [sofa(1)]),
  order('SIM-C-2612-12', '2026-12-05', 'demo-sales-3', [mattress]),
];

/* Delivery fees not collected, taken off these orders' product sales (0235). */
const DEDUCTIONS = [
  { docNo: 'SIM-C-2611-10', amountCenti: 25_000, reason: 'Delivery fee not collected' },
  { docNo: 'SIM-C-2612-11', amountCenti: 12_500, reason: 'Only half the delivery fee was collected' },
];

/* An August order upgraded to a KPI fabric in November (0239). */
const KPI_CREDITS = [{
  docNo: 'SIM-C-2608-46', kpiItemId: 'sim-kpi-1', staffId: 'demo-sales', creditedOn: '2026-11-25',
  reason: 'Upgraded to CG on 2026-11-25',
}];

/** GET /mfg-sales-orders (a range) and GET /mfg-sales-orders/:docNo/items for
 *  the demo commission orders. Null for anything else. */
export function commissionOrdersDispatch(path: string, method: string, params: URLSearchParams): Response | null {
  if (method !== 'GET') return null;
  if (path === '/mfg-sales-orders' && params.get('from') && params.get('to')) {
    const from = params.get('from')!;
    const to = params.get('to')!;
    const rows = ORDERS.filter((o) => o.header.so_date >= from && o.header.so_date <= to).map((o) => o.header);
    const page = Number(params.get('page') ?? 0);
    const size = Number(params.get('pageSize') ?? 100);
    return json({ salesOrders: rows.slice(page * size, page * size + size), total: rows.length });
  }
  const items = /^\/mfg-sales-orders\/(SIM-C-[^/]+)\/items$/.exec(path);
  if (items) {
    const o = ORDERS.find((x) => x.header.doc_no === decodeURIComponent(items[1]!));
    return o ? json({ items: o.items }) : failure('not_found', 'No such demo order.', 404);
  }
  return null;
}

const periodWire = (p: SimPeriod) => ({
  id: p.id, from: p.from, to: p.to, revision: p.revision, status: p.status, engineVersion: COMMISSION_ENGINE_VERSION,
  totalCenti: p.totalCenti, rowCount: p.rows.length, rows: p.rows,
  closedByName: 'Director', closedAt: p.closedAt,
  reopenedByName: p.status === 'REOPENED' ? 'Director' : null, reopenedAt: null, reopenReason: p.reopenReason,
});
const liveLocks = (store: CommissionStore): LockedPeriod[] =>
  store.periods.filter((p) => p.status === 'CLOSED')
    .sort((a, b) => a.to.localeCompare(b.to))
    .map((p) => ({ from: p.from, to: p.to, orders: p.orders }));

const tiersOf = (raw: unknown): KpiQtyTier[] | null => {
  if (!Array.isArray(raw) || raw.length > MAX_KPI_QTY_TIERS) return null;
  return raw.map((t) => ({ aboveQty: Number(t?.aboveQty), bonusCenti: Number(t?.bonusCenti) }));
};

export function commissionDispatch(path: string, method: string, body: Row, params: URLSearchParams): Response | null {
  if (path !== '/commission' && !path.startsWith('/commission/')) return null;
  const sub = path.slice('/commission'.length) || '/';
  const store = load();

  if (sub === '/config' && method === 'GET') return json({ config: CONFIG });
  if (sub === '/profiles' && method === 'GET') return json({ profiles: store.profiles });
  if (sub === '/override-levels' && method === 'GET') return json({ levels: [] });
  if (sub === '/delivery-fee-deductions' && method === 'GET') return json({ deductions: DEDUCTIONS });
  if (sub === '/kpi-order-credits' && method === 'GET') return json({ credits: KPI_CREDITS });

  const profile = /^\/profiles\/([^/]+)$/.exec(sub);
  if (profile && method === 'PATCH') {
    const p = store.profiles.find((x) => x.id === profile[1]);
    if (!p) return failure('not_found', 'No such simulated salesperson.', 404);
    for (const k of ['tier', 'showroomId', 'showroomName', 'active', 'countsTowardGroup']) if (body[k] !== undefined) p[k] = body[k];
    save();
    return json({ profile: p });
  }

  if (sub === '/showroom-targets' && method === 'GET') return json({ targets: store.targets });
  const target = /^\/showroom-targets\/([^/]+)$/.exec(sub);
  if (target) {
    const id = decodeURIComponent(target[1]!);
    store.targets = store.targets.filter((t) => t.showroomId !== id);
    if (method === 'PUT') {
      const thresholdCenti = Number(body.thresholdCenti);
      if (!Number.isInteger(thresholdCenti) || thresholdCenti < 0) return failure('validation_failed', 'The simulated API expected a whole, non-negative amount.');
      const t = { showroomId: id, showroomName: body.showroomName ?? '', thresholdCenti, updatedByName: 'Director', updatedAt: new Date().toISOString() };
      store.targets.push(t);
      save();
      return json({ target: t });
    }
    save();
    return json({ ok: true });
  }

  if (sub === '/payout/periods' && method === 'GET') {
    const from = params.get('from');
    const to = params.get('to');
    return json({ periods: store.periods.filter((p) => !from || (p.from === from && p.to === to)).map(periodWire) });
  }
  if (sub === '/payout/locked' && method === 'GET') {
    const locks = liveLocks(store);
    return json({
      landsOn: carryLandsOn(locks),
      locks: locks.map(({ from, to }) => ({ from, to })),
      readFrom: locks[0]?.from ?? null,
      readTo: locks[locks.length - 1]?.to ?? null,
      baselines: [...baselinesOf(locks).values()],
    });
  }
  if (sub === '/payout/close' && method === 'POST') {
    const wrong = lockRangeError(liveLocks(store), String(body.from), String(body.to));
    if (wrong) return failure('out_of_order', wrong, 409);
    const revision = store.periods.filter((p) => p.from === body.from && p.to === body.to).length + 1;
    const p: SimPeriod = {
      id: `sim-period-${store.periods.length + 1}`, from: body.from, to: body.to, revision, status: 'CLOSED',
      totalCenti: Number(body.totalCenti ?? 0), rows: body.rows ?? [], orders: body.orders ?? [],
      closedAt: new Date().toISOString(), reopenReason: null,
    };
    store.periods.push(p);
    save();
    return json({ closed: periodWire(p) }, 201);
  }
  if (sub === '/payout/reopen' && method === 'POST') {
    const wrong = unlockRangeError(liveLocks(store), String(body.from), String(body.to));
    if (wrong) return failure('cannot_reopen', wrong, 409);
    const p = store.periods.find((x) => x.status === 'CLOSED' && x.from === body.from && x.to === body.to)!;
    Object.assign(p, { status: 'REOPENED', reopenReason: body.reason ?? '' });
    save();
    return json({ reopened: periodWire(p) });
  }

  if (sub === '/item-kpi' && method === 'GET') return json({ items: store.items });

  if (sub === '/item-kpi' && method === 'POST') {
    const tiers = tiersOf(body.qtyTiers ?? []);
    const bonusCenti = Number(body.bonusCenti);
    if (!body.ref || !Number.isInteger(bonusCenti) || bonusCenti < 0 || !tiers) {
      return failure('validation_failed', 'The simulated API expected a ref, an amount and a tier list.');
    }
    const wrong = qtyTiersError(bonusCenti, tiers);
    if (wrong) return failure('invalid_tiers', wrong);
    const item = rule(`sim-kpi-${++store.serial}`, {
      flagType: body.flagType, ref: body.ref, refs: [...new Set((body.refs ?? []) as string[])],
      label: body.label ?? '', bonusCenti, qtyTiers: sortedQtyTiers(tiers),
      countsAsRevenue: !!body.countsAsRevenue, effectiveFrom: body.effectiveFrom ?? null,
    });
    store.items.push(item);
    save();
    return json({ item }, 201);
  }

  const one = /^\/item-kpi\/([^/]+)$/.exec(sub);
  if (one) {
    const item = store.items.find((i) => i.id === one[1]);
    if (!item) return failure('not_found', 'No such simulated KPI item.', 404);
    if (method === 'DELETE') {
      store.items = store.items.filter((i) => i !== item);
      save();
      return json({ ok: true });
    }
    if (method === 'PATCH') {
      const tiers = body.qtyTiers === undefined ? item.qtyTiers as KpiQtyTier[] : tiersOf(body.qtyTiers);
      const bonusCenti = body.bonusCenti === undefined ? item.bonusCenti as number : Number(body.bonusCenti);
      if (!tiers) return failure('validation_failed', 'The simulated API expected a tier list.');
      const wrong = qtyTiersError(bonusCenti, tiers);
      if (wrong) return failure('invalid_tiers', wrong);
      Object.assign(item, {
        bonusCenti, qtyTiers: sortedQtyTiers(tiers),
        ...(body.countsAsRevenue === undefined ? {} : { countsAsRevenue: !!body.countsAsRevenue }),
        ...(body.effectiveFrom === undefined ? {} : { effectiveFrom: body.effectiveFrom }),
        ...(body.active === undefined ? {} : { active: !!body.active }),
      });
      save();
      return json({ item });
    }
  }
  return failure('simulation_route_missing', `${method} ${path} has not been implemented.`, 501);
}
