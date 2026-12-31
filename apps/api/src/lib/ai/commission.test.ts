import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PEOPLE, app, db, instead, seen, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);

// The orders are the simulation's (apps/pos/src/simulation/commission.ts); the scheme is ours, below.
// 16 Oct to 15 Nov is closed. Since then 2611-03 was cancelled, 2611-04 doubled and 2611-05 keyed late.
const ENOUGH = { sofaTier2Delta: 125, sofaTier3Delta: 250, bedframeTier2Delta: 125, bedframeTier3Delta: 250 };
const PRICES = [{ from: '2000-01-01', addonConfig: ENOUGH, fabrics: [{ id: 'EZ', sofaTier: 'PRICE_2', bedframeTier: 'PRICE_2' }, { id: 'CG', sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1' }], modelOverrides: [], compartmentOverrides: [], specialAddons: [] }];
const person = (id: string, staff_id: string, staff_name: string, more: object = {}) => ({
  id, staff_id, staff_name, staff_code: '', tier: 'sales', showroom_id: 'demo-venue', showroom_name: 'Demo Showroom', active: true, counts_toward_group: true, ...more,
});
const item = (id: string, ref: string, more: object = {}) => ({
  id, flag_type: 'fabric', ref, refs: [], label: ref, bonus_centi: 5_000, qty_tiers: [], counts_as_revenue: false, effective_from: null, active: true, created_at: id, ...more,
});
const was = (doc: string, staffId: string, goodsCenti: number, kpi = false) => ({ docNo: doc, staffId, goodsCenti, excludedCenti: kpi ? 12_500 : 0, kpiUnits: kpi ? { k2: 1 } : {} });
const paid = (staffId: string, staffName: string, goods: number, kpi = 0) => ({
  staffId, staffName, tier: 'sales', personalGoodsCenti: goods, personalRateBps: 100, personalCommissionCenti: goods / 100, overrideRateBps: 0, overrideCommissionCenti: 0, itemKpiCenti: kpi, totalCenti: goods / 100 + kpi,
  kpiDetail: [], countsTowardGroup: true, carried: null, orders: [], showroomId: 'demo-venue', showroomName: 'Demo Showroom', showroomGoodsCenti: 1_198_000, targetCenti: 3_000_000, showroomKpiHit: false,
  split: { serviceCenti: 0, kpiCenti: 0, totalCenti: goods, mismatch: false },
});
const scheme = () => ({
  hr_commission_config: [{
    id: 1, base_bps: 100, personal_kpi_threshold_centi: 10_000_000, personal_kpi_bonus_bps: 50, showroom_kpi_threshold_centi: 40_000_000, showroom_kpi_bonus_bps: 50,
    override_base_bps: 50, override_kpi_bonus_bps: 50, override_mode: 'showroom', updated_at: '2026-11-01T00:00:00Z',
  }],
  hr_salesperson_profiles: [
    person('p1', 'demo-sales', 'Demo Sales'), person('p2', 'demo-sales-2', 'Second Seller'),
    person('p3', 'demo-sales-3', 'Floor Lead', { showroom_id: 'demo-venue-atrium', showroom_name: 'Demo Mall Atrium', counts_toward_group: false }),
  ],
  hr_showroom_targets: [{ showroom_id: 'demo-venue', showroom_name: 'Demo Showroom', threshold_centi: 3_000_000, updated_by_name: 'Owner', updated_at: '2026-12-01T00:00:00Z' }],
  hr_item_kpi: [
    item('k1', 'CG', { effective_from: '2026-10-01' }),
    item('k2', 'EZ', { bonus_centi: 4_000, qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }] }),
    item('k3', 'KN01', { bonus_centi: 12_500, effective_from: '2026-10-01' }),
    item('k4', 'SOFA-FULL', { flag_type: 'special', label: 'Sofa Full Fabric', counts_as_revenue: true, active: false }),
  ],
  hr_override_levels: [] as Array<Record<string, unknown>>,
  hr_payout_periods: [{
    id: 'period-1', period_from: '2026-10-16', period_to: '2026-11-15', revision: 1, status: 'CLOSED', engine_version: 'v6', total_centi: 19_980, row_count: 2,
    rows_json: [paid('demo-sales', 'Demo Sales', 598_000), paid('demo-sales-2', 'Second Seller', 600_000, 8_000)], closed_by_name: 'Owner', closed_at: '2026-11-16T02:00:00Z',
    reopened_by_name: null, reopened_at: null, reopen_reason: null,
    orders_json: [was('SIM-C-2610-01', 'demo-sales', 299_000), was('SIM-C-2611-02', 'demo-sales-2', 312_500, true), was('SIM-C-2611-03', 'demo-sales', 299_000), was('SIM-C-2611-04', 'demo-sales-2', 312_500, true)],
  }],
  hr_kpi_order_credits: [] as Array<Record<string, unknown>>,
  hr_delivery_fee_deductions: [
    { so_doc_no: 'SIM-C-2611-10', amount_centi: 25_000, reason: 'Delivery fee not collected' }, { so_doc_no: 'SIM-C-2612-11', amount_centi: 12_500, reason: 'Only half the delivery fee was collected' },
  ],
});
beforeEach(async () => {
  vi.setSystemTime('2026-12-20T04:00:00Z');
  await start(scheme());
  instead['GET /upgrade-prices'] = () => ({ prices: PRICES, changes: [] });
  for (const table of ['hr_salesperson_profiles', 'hr_item_kpi', 'hr_override_levels', 'hr_payout_periods']) db.defaults[table] = () => ({ id: crypto.randomUUID() });
  Object.assign(db.unique, { hr_salesperson_profiles: 'staff_id', hr_override_levels: 'level' });
  PEOPLE.hr = { id: 4, name: 'Siti', position_name: 'HR Executive', permissions: ['scm.hr.read'], capabilities: { 'scm.sales.viewAll': true } };
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const OPEN = { period: '2026-12-01' };
const table = (name: string) => db.tables[name]!;
const config = () => table('hr_commission_config')[0]!;
/** Ask, check what is shown, say yes. */
const agree = async (who: Awaited<ReturnType<typeof app>>, tool: string, args: object): Promise<{ shown: string; done: string }> => { const ask = await who.propose(tool, args); return { shown: ask.shown, done: await ask.yes() }; };

describe('what a period pays', () => {
  it('works an open period out, with what changed since the last close and the fees not collected', async () => {
    const r = await (await app('hr')).look('commission_report', OPEN);
    expect(r).toMatchObject({
      from: '2026-11-16', to: '2026-12-15', state: 'Open: worked out just now.',
      // Sold: 4,480 - 250, 3,125 - 125 - 125 of fabric, 2,990. The three changes add 1,500.
      sold: { product_sales: 'RM 10,095', changed_after_a_close: '+RM 1,500, paid on here but not sold in this period', service_sales: 'RM 375', kpi_item_sales: 'RM 125', total: 'RM 10,595' },
      pays: { commission: 'RM 115.95', manager_override: 'RM 0', kpi_items: 'RM 40', total: 'RM 155.95', salespeople: 3 },
    });
    expect(r.showrooms.map((s: any) => [s.showroom, s.group_sales, s.group_target, s.target_reached])).toEqual([['Demo Showroom', 'RM 7,115', 'RM 30,000', 'No'], ['Demo Mall Atrium', 'RM 0', 'RM 400,000', 'No']]);
    const people = r.showrooms.flatMap((s: any) => s.salespeople);
    expect(people.map((p: any) => [p.name, p.product_sales, p.rate, p.commission, p.kpi_items_earned, p.total_pay])).toEqual([
      ['Demo Sales', 'RM 1,240', '1% (Tier 1)', 'RM 12.40', 'RM 0', 'RM 12.40'],
      ['Second Seller', 'RM 5,875', '1% (Tier 1)', 'RM 58.75', 'RM 40', 'RM 98.75'],
      ['Floor Lead', 'RM 4,480', '1% (Tier 1)', 'RM 44.80', 'RM 0', 'RM 44.80'],
    ]);
    expect(people[2].group_sales).toBe('Left out of the group total');
    expect(r.changes_since_the_last_close).toEqual([
      { order: 'SIM-C-2611-03', salesperson: 'Demo Sales', change: 'Taken back', product_sales: '-RM 2,990' },
      { order: 'SIM-C-2611-04', salesperson: 'Second Seller', change: 'Changed', product_sales: '+RM 3,125', kpi_upgrade_amount: '+RM 125' },
      { order: 'SIM-C-2611-05', salesperson: 'Floor Lead', change: 'Added', product_sales: '+RM 1,490' },
    ]);
    expect(r.delivery_fees_not_collected[0]).toEqual({ order: 'SIM-C-2611-10', date: '2026-11-20', salesperson: 'Demo Sales', product_sales_before: 'RM 4,480', taken_off: 'RM 250', product_sales_after: 'RM 4,230', why: 'Delivery fee not collected' });
    expect(r.warnings.join()).toContain('KN01');
    // Someone who may only read is not told about closing it.
    expect(r).not.toHaveProperty('can_be_closed');
  });

  it('pays a KPI credited to a named order, in the period of its credit date only', async () => {
    table('hr_kpi_order_credits').push({ so_doc_no: '2990-SO-2608-046', kpi_item_id: 'k1', staff_id: 'demo-sales', credited_on: '2026-11-25', reason: 'Upgraded on 2026-11-25' });
    const hr = await app('hr');
    expect((await hr.look('commission_report', OPEN)).pays).toMatchObject({ commission: 'RM 115.95', kpi_items: 'RM 90', total: 'RM 205.95' });
    const mine = await hr.look('commission_report', { ...OPEN, salesperson: 'Demo Sales' });
    expect(mine.orders).toContainEqual(expect.objectContaining({ order: '2990-SO-2608-046', kpi_only: 'Upgraded on 2026-11-25', product_sales: 'RM 0', pay: 'RM 50' }));
    expect((await hr.look('commission_report', { period: '2026-12-20' })).pays).toMatchObject({ kpi_items: 'RM 0' });
  });
  it('shows the orders and the KPI items behind one person', async () => {
    const boss = await app('boss');
    const r = await boss.look('commission_report', { ...OPEN, salesperson: 'second' });
    expect(r).toMatchObject({ can_be_closed: 'Yes', showroom: 'Demo Showroom', name: 'Second Seller', changed_after_a_close: '+RM 3,000, in product sales already', delivery_fee_taken_off: '-RM 125, off product sales already', total_sales: 'RM 3,125', total_pay: 'RM 98.75' });
    expect(r.orders).toEqual([
      { order: 'SIM-C-2612-11', date: '2026-12-02', product_sales: 'RM 2,875', service_sales: 'RM 125', kpi_item_sales: 'RM 125', total: 'RM 3,125', delivery_fee_taken_off: '-RM 125: Only half the delivery fee was collected', commission: 'RM 28.75', kpi_items_earned: 'RM 40', pay: 'RM 68.75' },
      { order: 'SIM-C-2611-04', date: '2026-11-14', after_a_close: 'Changed', product_sales: 'RM 3,000', service_sales: 'not known', kpi_item_sales: 'RM 125', total: 'not known', commission: 'RM 30', pay: 'RM 30' },
    ]);
    expect(r.kpi_items).toEqual([{ name: 'EZ', counted: 1, each: 'RM 40', total: 'RM 40', earned_on: ['SIM-C-2612-11'] }]);
    expect((await boss.look('commission_report', { ...OPEN, salesperson: 'nobody' })).refused).toMatch(/No salesperson of this period matches "nobody".*Demo Sales, Second Seller, Floor Lead/);
  });

  it('says what the group bonus, a manager and a quantity tier add', async () => {
    Object.assign(table('hr_showroom_targets')[0]!, { threshold_centi: 500_000 });
    Object.assign(table('hr_salesperson_profiles')[0]!, { tier: 'manager' });
    Object.assign(table('hr_item_kpi')[1]!, { qty_tiers: [{ aboveQty: 1, bonusCenti: 6_000 }] });
    // One more EZ order of Second Seller's, in the open period.
    const more = { doc_no: 'SIM-C-2611-02', so_date: '2026-11-25', salesperson_id: 'demo-sales-2', status: 'CONFIRMED', on_hold: false, mattress_sofa_sen: 312_500, bedframe_sen: 0, accessories_sen: 0, others_sen: 0, total_revenue_sen: 312_500 };
    table('hr_payout_periods').length = 0;
    instead['GET /mfg-sales-orders'] = () => ({ salesOrders: [more, { ...more, doc_no: 'SIM-C-2612-11', so_date: '2026-12-02' }, { ...more, doc_no: 'SIM-C-2611-04', on_hold: true }], total: 3 });
    const boss = await app('boss');
    const r = await boss.look('commission_report', OPEN);
    // 3,125 - 125 fabric, and 3,125 - 125 fee - 125 fabric: 5,875 for the group. The one on hold earns nothing.
    expect(r.showrooms[0]).toMatchObject({ group_sales: 'RM 5,875', target_reached: 'Yes' });
    expect(r.showrooms[0].salespeople).toMatchObject([
      { name: 'Demo Sales', level: 'Manager', rate: '1.5% (Tier 1, with 0.5% group bonus)', commission: 'RM 0', override: 'RM 58.75 (1% of the showroom)', total_pay: 'RM 58.75' },
      { name: 'Second Seller', commission: 'RM 88.13', kpi_items_earned: 'RM 120', total_pay: 'RM 208.13' },
    ]);
    const { kpi_items } = await boss.look('commission_report', { ...OPEN, salesperson: 'Second Seller' });
    expect(kpi_items).toEqual([{ name: 'EZ', counted: 2, each: 'RM 60', total: 'RM 120', tier: 'More than 1, so every one pays this and not RM 40', earned_on: ['SIM-C-2612-11', 'SIM-C-2611-02'] }]);
  });

  it('reads a closed period as it was approved, whatever has changed since', async () => {
    config().base_bps = 900;
    const boss = await app('boss');
    expect(await boss.look('commission_report', { period: '2026-11-01' })).toMatchObject({ from: '2026-10-16', state: 'Closed by Owner on 2026-11-16, revision 1. These are the figures that were approved.', pays: { commission: 'RM 119.80', kpi_items: 'RM 80', total: 'RM 199.80', salespeople: 2 } });
    expect(await boss.look('commission_payouts')).toMatchObject({ closed_periods: [{ from: '2026-10-16', to: '2026-11-15', total: 'RM 199.80', people: 2, closed_by: 'Owner', closed_on: '2026-11-16', revision: 1 }], closes_next: '2026-11-16 to 2026-12-15' });
    expect((await boss.look('commission_payouts', { period: '2026-10-20' })).paid[1]).toEqual({ name: 'Second Seller', showroom: 'Demo Showroom', product_sales: 'RM 6,000', rate: '1%', commission: 'RM 60', override: 'RM 0', kpi_items: 'RM 80', total: 'RM 140' });
    expect((await boss.look('commission_payouts', { period: '2026-12-01' })).refused).toMatch(/No closed commission period includes 2026-12-01/);
    expect(seen).toEqual([]);
  });

  it('takes the period today is in, or any dates', async () => {
    const boss = await app('boss');
    expect(await boss.look('commission_report')).toMatchObject({ from: '2026-12-16', to: '2027-01-15', can_be_closed: 'Not yet: periods are locked in order: the next one starts on 2026-11-16.', pays: { total: 'RM 0' } });
    // Any other dates carry nothing from a closed period: only the one after it does.
    const some = await boss.look('commission_report', { from: '2026-12-01', to: '2026-12-31' });
    expect(some.showrooms.flatMap((s: any) => s.salespeople).map((p: any) => p.total_pay)).toEqual(['RM 0', 'RM 68.75', 'RM 29.90']);
    expect(some).not.toHaveProperty('changes_since_the_last_close');
    expect((await boss.look('commission_report', { from: '2026-12-01' })).refused).toMatch(/both from and to/);
    expect((await boss.look('commission_report', { from: '2026-12-31', to: '2026-12-01' })).refused).toMatch(/after the last one/);
  });

  it('never tells a payout worked out on half of it', async () => {
    const boss = await app('boss');
    const why = async (who = boss) => (await who.look('commission_report', OPEN)).refused;
    instead['GET /upgrade-prices'] = () => ({ prices: [], changes: [] });
    expect(await why()).toMatch(/upgrade prices could not be read/);
    instead['GET /upgrade-prices'] = () => ({ prices: PRICES });
    instead['GET /mfg-sales-orders/lines-batch'] = () => ({ lines: {} });
    expect(await why()).toMatch(/The lines of \d order\(s\) could not be read: SIM-C-/);
    delete instead['GET /mfg-sales-orders/lines-batch'];
    const order = { doc_no: 'SIM-C-2611-10', so_date: '2026-11-20', salesperson_id: 'demo-sales', status: 'CONFIRMED', on_hold: false, total_revenue_sen: 448_000 };
    instead['GET /mfg-sales-orders'] = () => ({ salesOrders: [], total: 9 });
    expect(await why()).toMatch(/Not every order in this range could be read/);
    // Houzs leaves the amounts out for someone who may not see them, and the orders for someone who sees only their own.
    instead['GET /mfg-sales-orders'] = () => ({ salesOrders: [order], total: 1 });
    expect(await why()).toMatch(/does not show this account every order with its amounts/);
    PEOPLE.hr!.capabilities = { 'scm.sales.viewAll': false };
    const hr = await app('hr');
    expect(await why(hr)).toMatch(/does not show this account every order with its amounts/);
    expect((await hr.look('commission_report', { period: '2026-11-01' })).pays.total).toBe('RM 199.80');
    db.broken.add('hr_item_kpi');
    expect(await why()).toMatch(/Something went wrong here/);
  });
});

describe('closing a period', () => {
  it('freezes the next one: every payout, the total, and what each order put into it', async () => {
    const boss = await app('boss');
    const ask = await boss.propose('close_commission_period', {});
    expect(ask.shown).toContain('Close the commission period 2026-11-16 to 2026-12-15. Period: Open → Closed. Total to 3 salespeople: empty → RM 155.95.');
    expect(ask.shown).toContain('Demo Sales, Demo Showroom: empty → RM 12.40 (1% of RM 1,240: RM 12.40).');
    expect(ask.shown).toContain('Second Seller, Demo Showroom: empty → RM 98.75 (1% of RM 5,875: RM 58.75, KPI items RM 40).');
    expect(ask.shown).toContain('Floor Lead, Demo Mall Atrium: empty → RM 44.80 (1% of RM 4,480: RM 44.80).');
    expect(ask.shown).not.toContain('not over');
    expect(await ask.yes()).toMatch(/^Done\. Close the commission period/);
    const row = table('hr_payout_periods')[1]!;
    expect(row).toMatchObject({ period_from: '2026-11-16', period_to: '2026-12-15', revision: 1, status: 'CLOSED', total_centi: 15_595, row_count: 3, closed_by_name: 'Owner' });
    // As the POS stores it: each row with its showroom's figures, its split and its orders.
    expect((row.rows_json as any[])[1]).toMatchObject({
      staffId: 'demo-sales-2', personalGoodsCenti: 587_500, totalCenti: 9_875, showroomId: 'demo-venue', showroomGoodsCenti: 711_500, targetCenti: 3_000_000, showroomKpiHit: false,
      split: { serviceCenti: 12_500, kpiCenti: 12_500, totalCenti: 312_500, mismatch: false }, carried: { goodsCenti: 312_500, excludedCenti: 12_500 }, orders: [{ docNo: 'SIM-C-2612-11', deliveryFee: { centi: 12_500 } }, { docNo: 'SIM-C-2611-04', carried: 'changed' }],
    });
    // The next period pays any later change against these: the cancelled order at nothing, the others as they are now.
    expect((row.orders_json as any[]).map((o) => [o.docNo, o.staffId, o.goodsCenti, o.excludedCenti])).toEqual([
      ['SIM-C-2611-03', 'demo-sales', 0, 0], ['SIM-C-2611-04', 'demo-sales-2', 625_000, 25_000], ['SIM-C-2611-05', 'demo-sales-3', 149_000, 0],
      ['SIM-C-2611-10', 'demo-sales', 423_000, 0], ['SIM-C-2612-11', 'demo-sales-2', 300_000, 12_500], ['SIM-C-2612-12', 'demo-sales-3', 299_000, 0],
    ]);
    expect(await boss.look('commission_report', OPEN)).toMatchObject({ state: expect.stringMatching(/^Closed by Owner on 2026-12-20/), pays: { total: 'RM 155.95' }, changes_paid_from_earlier_closed_periods: [{ order: 'SIM-C-2611-03' }, {}, {}] });
    expect((await boss.look('commission_payouts')).closes_next).toBe('2026-12-16 to 2027-01-15');
    // Nothing has changed since, so the period after it carries nothing.
    expect((await boss.look('commission_report')).pays.total).toBe('RM 0');
    expect(await boss.refused('close_commission_period', OPEN)).toMatch(/2026-11-16 to 2026-12-15 is closed already/);
    expect(writes()).toEqual([]);
  });

  it('closes nothing the screen would not, and nothing that moved while the person was reading', async () => {
    const boss = await app('boss');
    expect(await boss.refused('close_commission_period', { period: '2027-01-20' })).toMatch(/2027-01-16 to 2027-02-15 cannot be closed yet: periods are locked in order: the next one starts on 2026-11-16/);
    const ask = await boss.propose('close_commission_period', {});
    config().base_bps = 200;
    expect(await ask.yes()).toMatch(/Nothing was changed\. Someone else changed this after it was shown/);
    expect(await (await boss.propose('close_commission_period', {})).no()).toMatch(/said no/);
    expect(table('hr_payout_periods')).toHaveLength(1);
    vi.setSystemTime('2026-12-10T04:00:00Z');
    expect((await boss.propose('close_commission_period', {})).shown).toContain('This period is not over: its last day is 2026-12-15.');
    table('hr_salesperson_profiles').forEach((p) => { p.active = false; });
    expect(await boss.refused('close_commission_period', {})).toMatch(/Nobody is on the commission scheme/);
    table('hr_payout_periods').length = 0;
    expect(await boss.refused('close_commission_period', {})).toMatch(/Say which one to close first/);
  });

  it('reopens the latest only, and keeps why', async () => {
    const boss = await app('boss');
    await agree(boss, 'close_commission_period', {});
    expect(await boss.refused('reopen_commission_period', { reason: 'Wrong rate', period: '2026-11-01' })).toMatch(/2026-10-16 to 2026-11-15 cannot be reopened: only the latest locked period can be unlocked/);
    const { shown } = await agree(boss, 'reopen_commission_period', { reason: 'Wrong rate' });
    expect(shown).toContain('Reopen the commission period 2026-11-16 to 2026-12-15. Period: Closed, RM 155.95 to 3 salespeople → Open. Why: empty → Wrong rate.');
    expect(table('hr_payout_periods')[1]).toMatchObject({ status: 'REOPENED', reopened_by_name: 'Owner', reopen_reason: 'Wrong rate' });
    expect(await boss.look('commission_payouts')).toMatchObject({ closes_next: '2026-11-16 to 2026-12-15', reopened: [{ from: '2026-11-16', total_then: 'RM 155.95', reopened_by: 'Owner', on: '2026-12-20', why: 'Wrong rate' }] });
    await agree(boss, 'close_commission_period', {});
    expect(table('hr_payout_periods')[2]).toMatchObject({ revision: 2, status: 'CLOSED' });
    table('hr_payout_periods').length = 0;
    expect(await boss.refused('reopen_commission_period', { reason: 'x' })).toMatch(/No commission period is closed/);
  });
});

describe('the scheme', () => {
  it('reads the rules by the names they have today', async () => {
    const r = await (await app('hr')).look('commission_rules');
    expect(r.rates).toEqual({ tier_1_rate: '1%', tier_2_target_own_product_sales: 'RM 100,000', tier_2_rate: '1.5%', group_target_for_a_showroom_without_its_own: 'RM 400,000', group_bonus_added_on_top: '0.5%' });
    expect(r.manager_override).toEqual({ mode: 'Showroom', rate: '0.5%', extra_once_the_group_target_is_met: '0.5%' });
    expect(r.showroom_targets).toEqual([{ showroom: 'Demo Mall Atrium', target: 'RM 400,000', set: 'The one for showrooms without their own' }, { showroom: 'Demo Showroom', target: 'RM 30,000', set: 'Its own' }]);
    expect(r.kpi_items[1]).toEqual({ name: 'EZ', type: 'Fabric series', covers: 'EZ · 12 colours', pays: 'RM 40 for each sofa set, more than 5: RM 50 each, more than 10: RM 60 each', starts_from: 'Every order, past ones too', also_counts_as_product_revenue: 'No', status: 'On' });
    expect(r.kpi_items[2]).toMatchObject({ name: 'KN01', problem: expect.stringMatching(/^Not in the fabric library, so it may be paying nothing/) });
    expect(r.kpi_items[3]).toMatchObject({ name: 'Sofa Full Fabric', type: 'Special add-on', also_counts_as_product_revenue: 'Yes', status: 'Off' });
    expect(r.salespeople.map((p: any) => [p.name, p.branch, p.group_sales, p.status])).toEqual([['Demo Sales', 'Demo Showroom', 'Counts', 'On'], ['Floor Lead', 'Demo Mall Atrium', 'Left out', 'On'], ['Second Seller', 'Demo Showroom', 'Counts', 'On']]);
    table('hr_salesperson_profiles')[0]!.showroom_id = 'old-showroom';
    expect((await (await app('boss')).look('commission_rules')).salespeople[0].problem).toMatch(/not in the list of venues any more/);
  });

  it('changes a rate as a person states it, and the rest stays', async () => {
    const boss = await app('boss');
    const { shown } = await agree(boss, 'edit_commission_rates', { tier_1_rate_percent: 0.5, group_target_rm: 350_000 });
    expect(shown).toBe('Edit the commission rates. Tier 1 rate (below the target): 1% → 0.5%. Group target (a showroom without its own): RM 400,000 → RM 350,000. Every open period moves with it. Closed ones stay as they are.');
    // Tier 2 is kept as what comes on top of tier 1, so for it to stay at 1.5% that has to move too.
    expect(config()).toMatchObject({ base_bps: 50, personal_kpi_bonus_bps: 100, personal_kpi_threshold_centi: 10_000_000, showroom_kpi_threshold_centi: 35_000_000, showroom_kpi_bonus_bps: 50, override_base_bps: 50, override_mode: 'showroom' });
    expect(await boss.refused('edit_commission_rates', { tier_2_rate_percent: 0.4 })).toMatch(/Tier 2 cannot be lower than Tier 1/);
    expect(await boss.refused('edit_commission_rates', { tier_1_rate_percent: 0.5 })).toMatch(/Nothing to change/);
  });

  it('moves the override to the reporting chain and back, with its levels', async () => {
    const boss = await app('boss');
    expect(await boss.refused('edit_commission_rates', { override_mode: 'Reporting chain' })).toMatch(/needs at least one level/);
    expect(await boss.refused('edit_commission_rates', { override_mode: 'Reporting chain', override_rate_percent: 1 })).toMatch(/give override_levels instead/);
    expect(await boss.refused('edit_commission_rates', { override_levels: [{ level: 1, rate_percent: 1 }, { level: 1, rate_percent: 2 }] })).toMatch(/in the list twice/);
    const { shown } = await agree(boss, 'edit_commission_rates', { override_mode: 'Reporting chain', override_levels: [{ level: 1, rate_percent: 0.5 }, { level: 2, rate_percent: 0.25 }] });
    expect(shown).toContain('Manager override: Showroom → Reporting chain. Override level 1 (direct reports): empty → 0.5%. Override level 2 (2 levels below): empty → 0.25%.');
    expect(shown).toContain('For now the reporting chain pays RM 0');
    expect(config().override_mode).toBe('chain');
    expect((await boss.look('commission_rules')).manager_override).toEqual({ mode: 'Reporting chain', levels: [{ level: 1, pays_on: 'direct reports', rate: '0.5%' }, { level: 2, pays_on: '2 levels below', rate: '0.25%' }] });
    expect((await boss.look('commission_report', OPEN)).warnings.join()).toContain('every chain override is RM 0');
    expect(await boss.refused('edit_commission_rates', { override_levels: [] })).toMatch(/needs at least one level/);
    await agree(boss, 'edit_commission_rates', { override_mode: 'Showroom', override_levels: [{ level: 1, rate_percent: 0.75 }] });
    expect(config().override_mode).toBe('showroom');
    expect(table('hr_override_levels').map((l) => [l.level, l.rate_bps])).toEqual([[1, 75]]);
  });

  it('gives a showroom a target of its own, or takes it away', async () => {
    const boss = await app('boss');
    expect((await agree(boss, 'set_showroom_target', { showroom: 'atrium', target_rm: 50_000.5 })).shown).toContain('Group target: RM 400,000, as for showrooms without their own → RM 50,000.50.');
    expect(table('hr_showroom_targets')[1]).toMatchObject({ showroom_id: 'demo-venue-atrium', showroom_name: 'Demo Mall Atrium', threshold_centi: 5_000_050, updated_by_name: 'Owner' });
    await agree(boss, 'set_showroom_target', { showroom: 'Demo Showroom', no_own_target: true });
    expect(table('hr_showroom_targets').map((t) => t.showroom_id)).toEqual(['demo-venue-atrium']);
    expect(await boss.refused('set_showroom_target', { showroom: 'Demo Showroom', no_own_target: true })).toMatch(/Nothing to change/);
    expect(await boss.refused('set_showroom_target', { showroom: 'Demo Showroom' })).toMatch(/One of the two/);
    expect(await boss.refused('set_showroom_target', { showroom: 'Penang', target_rm: 1 })).toMatch(/No showroom with a salesperson on the scheme matches "Penang"/);
  });

  it('puts people on the scheme, changes how, and takes them off', async () => {
    instead['GET /staff/pickable'] = () => ({ staff: [{ id: 'demo-sales', name: 'Demo Sales' }, { id: 's-9', name: 'Aina', staffCode: 'A9' }, { id: 's-10', name: 'Gone', active: false }] });
    const boss = await app('boss');
    expect(await boss.refused('set_commission_salesperson', { salesperson: 'Aina' })).toMatch(/Say which branch they earn under: Demo Showroom, Demo Mall Atrium/);
    expect(await boss.refused('set_commission_salesperson', { salesperson: 'Gone', branch: 'atrium' })).toMatch(/No salesperson matches "Gone"/);
    const { shown } = await agree(boss, 'set_commission_salesperson', { salesperson: 'Aina', branch: 'atrium', level: 'Manager' });
    expect(shown).toContain('Level: empty → Manager. Branch: empty → Demo Mall Atrium. Group sales: empty → Counts.');
    expect(table('hr_salesperson_profiles')[3]).toMatchObject({ staff_id: 's-9', staff_name: 'Aina', staff_code: '', tier: 'manager', showroom_id: 'demo-venue-atrium', showroom_name: 'Demo Mall Atrium', active: true, counts_toward_group: true });
    const moved = await agree(boss, 'set_commission_salesperson', { salesperson: 'Aina', branch: 'Demo Showroom', counts_toward_group: false, on: false });
    expect(moved.shown).toContain('Branch: Demo Mall Atrium → Demo Showroom. Group sales: Counts → Left out. Switched: On → Off. They stop earning');
    expect(table('hr_salesperson_profiles')[3]).toMatchObject({ tier: 'manager', showroom_id: 'demo-venue', active: false, counts_toward_group: false });
    expect(await boss.refused('set_commission_salesperson', { salesperson: 'Aina', level: 'Manager' })).toMatch(/Nothing to change/);
    expect((await agree(boss, 'remove_commission_salesperson', { salesperson: 'Aina' })).shown).toContain('Aina: Manager, Demo Showroom → empty.');
    expect(table('hr_salesperson_profiles').map((p) => p.staff_name)).toEqual(['Demo Sales', 'Second Seller', 'Floor Lead']);
  });

  it('adds a KPI item with the form\'s own checks', async () => {
    const boss = await app('boss');
    expect(await boss.refused('add_kpi_item', { type: 'Fabric series', item: 'EZ', amount_rm: 50 })).toMatch(/EZ already has an active rule/);
    expect(await boss.refused('add_kpi_item', { type: 'Category', item: 'Sofa', amount_rm: 0 })).toMatch(/RM 0 earns nothing/);
    expect(await boss.refused('add_kpi_item', { type: 'Category', item: 'Bedframe', amount_rm: 40, quantity_tiers: [{ more_than_orders: 5, amount_rm: 40 }] })).toMatch(/must pay more than the step below it/);
    expect(await boss.refused('add_kpi_item', { type: 'Category', item: 'Bedframe', amount_rm: 40, starts_from: '2026-12-01', every_order: true })).toMatch(/Not both/);
    const { shown } = await agree(boss, 'add_kpi_item', { type: 'Category', item: 'Bedframe', amount_rm: 40, quantity_tiers: [{ more_than_orders: 10, amount_rm: 60 }, { more_than_orders: 5, amount_rm: 50 }], also_counts_as_product_revenue: true });
    expect(shown).toContain('Add a KPI item for Bedframe. Category: empty → Bedframe. Pays: empty → RM 40 for each order, more than 5: RM 50 each, more than 10: RM 60 each. Starts from: empty → 2026-12-01. Also counts as product revenue: empty → Yes. For one salesperson in a period, 5 orders pay RM 200, 6 orders pay RM 300, 10 orders pay RM 500, 11 orders pay RM 660. Every open period');
    expect(table('hr_item_kpi')[4]).toMatchObject({ flag_type: 'category', ref: 'BEDFRAME', refs: ['BEDFRAME'], label: 'Bedframe', bonus_centi: 4_000, qty_tiers: [{ aboveQty: 5, bonusCenti: 5_000 }, { aboveQty: 10, bonusCenti: 6_000 }], counts_as_revenue: true, effective_from: '2026-12-01', active: true });
    await agree(boss, 'add_kpi_item', { type: 'Fabric series', item: 'NAPPA-HL', amount_rm: 25.5, every_order: true });
    expect(table('hr_item_kpi')[5]).toMatchObject({ flag_type: 'fabric', ref: 'LHL', refs: ['LHL'], label: 'NAPPA-HL', bonus_centi: 2_550, effective_from: null });
    instead['GET /fabric-library'] = () => new Response('{}', { status: 503 });
    expect(await boss.refused('add_kpi_item', { type: 'Fabric series', item: 'BF', amount_rm: 5 })).toMatch(/could not be read just now/);
  });

  it('edits a KPI item, switches it, and deletes it', async () => {
    const boss = await app('boss');
    const { shown } = await agree(boss, 'edit_kpi_item', { item: 'EZ', amount_rm: 45, quantity_tiers: [], starts_from: '2026-12-16' });
    expect(shown).toContain('Pays: RM 40 for each sofa set, more than 5: RM 50 each, more than 10: RM 60 each → RM 45 for each sofa set. Starts from: Every order, past ones too → 2026-12-16.');
    expect(table('hr_item_kpi')[1]).toMatchObject({ bonus_centi: 4_500, qty_tiers: [], effective_from: '2026-12-16', counts_as_revenue: false, active: true });
    expect(await boss.refused('edit_kpi_item', { item: 'EZ', amount_rm: 45 })).toMatch(/Nothing to change/);
    expect(await boss.refused('edit_kpi_item', { item: 'EZ', quantity_tiers: [{ more_than_orders: 5, amount_rm: 1 }] })).toMatch(/must pay more/);
    await agree(boss, 'edit_kpi_item', { item: 'EZ', on: false });
    expect(table('hr_item_kpi')[1]).toMatchObject({ bonus_centi: 4_500, active: false });

    // A second one for the same series, now that the first is off: then the name alone does not say which.
    await agree(boss, 'add_kpi_item', { type: 'Fabric series', item: 'EZ', amount_rm: 50 });
    expect(await boss.refused('edit_kpi_item', { item: 'EZ', on: true })).toMatch(/2 KPI items are called EZ\. Give the id of the one meant: k2 \(Fabric series, RM 45 for each sofa set, Off\); /);
    expect((await boss.propose('edit_kpi_item', { item: 'k2', on: true })).shown).toContain('EZ (RM 50 for each sofa set) is on as well and covers the same, so one sofa set would pay both.');
    expect((await agree(boss, 'delete_kpi_item', { item: 'k2' })).shown).toContain('Fabric series EZ: RM 45 for each sofa set, off → empty.');
    expect(table('hr_item_kpi').map((i) => i.id)).not.toContain('k2');
    expect(writes()).toEqual([]);
  });
});

it('is open to those who may see Commission, and changes only to those who may edit it', async () => {
  const [hr, sales, mkt] = await Promise.all(['hr', 'sales', 'mkt'].map(app));
  expect((await hr!.look('commission_payouts')).closed_periods).toHaveLength(1);
  for (const [tool, args] of Object.entries({
    close_commission_period: {}, reopen_commission_period: { reason: 'x' }, edit_commission_rates: { tier_1_rate_percent: 5 }, set_showroom_target: { showroom: 'Demo Showroom', target_rm: 1 },
    set_commission_salesperson: { salesperson: 'Demo Sales', on: false }, remove_commission_salesperson: { salesperson: 'Demo Sales' }, add_kpi_item: { type: 'Category', item: 'Sofa', amount_rm: 1 }, edit_kpi_item: { item: 'EZ', on: false }, delete_kpi_item: { item: 'EZ' },
  })) expect(await hr!.refused(tool, args), tool).toMatch(/Those who can edit Commission/);
  for (const who of [sales!, mkt!]) expect((await who.look('commission_report')).refused).toMatch(/Those who can open Commission/);
});
