// ----------------------------------------------------------------------------
// OPEX › Commission, for the AI Connector: what a period pays, and the scheme it is paid by.
//
// An open period is worked out here as the POS works it out: the same reads, as this person,
// and the same arithmetic (@2990s/shared/pos/commission-report). A closed one is read back as
// it was approved, never worked out again. Closing one stores what the screen's button stores.
// ----------------------------------------------------------------------------

import { MAX_KPI_QTY_TIERS, kpiRefsOf, sortedQtyTiers, type HrFlagType } from '@2990s/shared/hr-commission';
import { lockRangeError, payoutPeriodContaining, unlockRangeError } from '@2990s/shared/hr-commission-carry';
import { SALES_VIEW_ALL_CAP } from '@2990s/shared/marketing-access';
import { modelOf } from '@2990s/shared/pos/catalogue';
import { configToTiers, effectiveRateBps, pctToBps, tiersError, tiersToConfigPatch, type CommissionTiers } from '@2990s/shared/pos/commission-format';
import { readCommissionRevenue, readOrderLines } from '@2990s/shared/pos/commission-orders';
import { carryRange, changedSinceLock, commissionReport, lineChunksOf, reportConfig, shortRead, type CommissionReport, type CommissionReportRow } from '@2990s/shared/pos/commission-report';
import type { RevenueSplit } from '@2990s/shared/pos/commission-revenue';
import { snapshotReport } from '@2990s/shared/pos/commission-snapshot';
import { KIND_LABEL, closeBody, deliveryFeeCenti, splitsOf, sumReport, type CommissionTotals } from '@2990s/shared/pos/commission-totals';
import type {
  CommissionConfigWire, CommissionKpiItem, CommissionOverrideLevel, CommissionProfile, DeliveryFeeDeduction, KpiOrderCredit, LockedState, PayoutPeriod, ShowroomTargetWire,
} from '@2990s/shared/pos/commission-wire';
import { draftFromRule, draftProblems, emptyDraft, newTierDraft, parseAmounts, previewRows, type KpiRuleDraft } from '@2990s/shared/pos/kpi-rule-form';
import { MISSING_WHERE, TYPE_LABEL, TYPE_ORDER, buildKpiTargetOptions, countOf, kpiCountedBy, ruleCovering, viewOf, type KpiCountedBy, type KpiRuleView, type KpiTargetOptions } from '@2990s/shared/pos/kpi-rule-targets';
import type { DatedUpgradePrices } from '@2990s/shared/pos/upgrade-price-days';
import { z } from 'zod';
import { fabrics, rowsOf, specialAddons } from './catalogue';
import {
  HR, HR_EDIT, Refusal, change, changed, day, dayOf, filled, mustChange, name, onOff, pct, pick, read, ringgit, rm, rmOr, runsCommission, same, seesCommission, sen, sent, today, words,
  type Call, type Kit, type Line, type Tool,
} from './kit';
import { venues, type Seller } from './lists';

/* ── reading the scheme ───────────────────────────────────────────────────── */

const configOf = async (k: Kit): Promise<CommissionConfigWire> => (await k.get<{ config: CommissionConfigWire }>('/commission/config')).config;
const profilesOf = async (k: Kit): Promise<CommissionProfile[]> => (await k.get<{ profiles: CommissionProfile[] }>('/commission/profiles')).profiles;
const itemsOf = async (k: Kit): Promise<CommissionKpiItem[]> => (await k.get<{ items: CommissionKpiItem[] }>('/commission/item-kpi')).items;
const levelsOf = async (k: Kit): Promise<CommissionOverrideLevel[]> => (await k.get<{ levels: CommissionOverrideLevel[] }>('/commission/override-levels')).levels;
const targetsOf = async (k: Kit): Promise<ShowroomTargetWire[]> => (await k.get<{ targets: ShowroomTargetWire[] }>('/commission/showroom-targets')).targets;
const periodsOf = async (k: Kit, range = ''): Promise<PayoutPeriod[]> => (await k.get<{ periods: PayoutPeriod[] }>(`/commission/payout/periods${range}`)).periods;
const creditsOf = async (k: Kit): Promise<KpiOrderCredit[]> => (await k.get<{ credits: KpiOrderCredit[] }>('/commission/kpi-order-credits')).credits;
const lockedOf = (k: Kit): Promise<LockedState> => k.get<LockedState>('/commission/payout/locked');
const closedOf = async (k: Kit, from: string, to: string): Promise<PayoutPeriod | null> => (await periodsOf(k, `?${new URLSearchParams({ from, to })}`)).find((p) => p.status === 'CLOSED') ?? null;

/** The products a KPI item can pay on: a deactivated Model's are not among them. */
const goodsOf = async (k: Kit) =>
  (await rowsOf(k)).filter((r) => modelOf(r)?.active !== false).map((r) => ({ code: r.code, name: r.name, category: r.category as string, modelId: r.model_id }));

/** What each upgrade cost, day by day. A company always has its fabric add-on amounts, so none at all is a failed read. */
async function upgradesOf(k: Kit): Promise<DatedUpgradePrices[]> {
  const { prices } = await k.houzs<{ prices?: DatedUpgradePrices[] }>('/upgrade-prices');
  if (!prices?.length) throw new Refusal('The upgrade prices could not be read, so this period cannot be worked out. Please try again.');
  return prices;
}

interface Naming { options: KpiTargetOptions; ready: Record<HrFlagType, boolean> }
/** All a KPI item can pay on, by the names staff use. A list that cannot be read is not `ready`: a rule then keeps the name it was saved with. */
async function namingOf(k: Kit): Promise<Naming> {
  const none = (): null => null;
  const [goods, cloth, extras] = await Promise.all([goodsOf(k).catch(none), fabrics(k).catch(none), specialAddons(k).catch(none)]);
  const on = <T extends { active: boolean; sortOrder: number }>(list: T[] = []): T[] => list.filter((x) => x.active).sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    options: buildKpiTargetOptions({ catalog: goods ?? [], library: on(cloth?.library), colours: on(cloth?.colours), savedNames: cloth?.names ?? [], specials: extras ?? [] }),
    ready: { product: !!goods, category: !!goods, fabric: !!cloth, special: !!extras },
  };
}

/* ── one period ───────────────────────────────────────────────────────────── */

/** `report`: a closed period's stored rows, else today's figures. */
interface Period { report: CommissionReport; splits: Map<string, RevenueSplit>; totals: CommissionTotals; closed: PayoutPeriod | null; warnings: string[] }

const HIDDEN = 'Houzs does not show this account every order with its amounts, so it cannot work out what an open period pays. A closed period can still be read.';

async function periodOf(k: Kit, from: string, to: string): Promise<Period> {
  const [config, closed, locked] = await Promise.all([configOf(k), closedOf(k, from, to), lockedOf(k)]);
  const shown = (report: CommissionReport, splits: Map<string, RevenueSplit>): Period => {
    const totals = sumReport(report, splits);
    const apart = totals.mismatches
      ? [`The orders of ${totals.mismatches} of ${heads(totals.people)} do not match what their commission was worked out on, so their service, KPI item and total sales are not known. What they are paid is not affected.`] : [];
    return { report, splits, totals, closed, warnings: [...report.warnings, ...apart] };
  };
  if (closed) {
    const report = snapshotReport(closed, reportConfig(config));
    return shown(report, splitsOf(report, true, undefined));
  }

  // Someone who sees only their own orders would be told a payout that is too low, without a word.
  if (k.caller.capabilities[SALES_VIEW_ALL_CAP] === false) throw new Refusal(HIDDEN);
  const ordersOf = (a: string, b: string) =>
    readCommissionRevenue(k.houzs, async () => (await k.get<{ deductions: DeliveryFeeDeduction[] }>('/commission/delivery-fee-deductions')).deductions, a, b);
  const carry = carryRange(locked, from);
  const [profiles, items, levels, targets, credits, own, before] = await Promise.all([
    profilesOf(k), itemsOf(k), levelsOf(k), targetsOf(k), creditsOf(k), ordersOf(from, to), carry && ordersOf(carry.from, carry.to),
  ]);
  const short = shortRead(own, before);
  if (short) throw new Refusal(short.message);
  if (own.orders.length && own.orders.every((o) => !o.goodsKnown)) throw new Refusal(HIDDEN);

  const baselines = new Map((carry ? locked.baselines : []).map((b) => [b.docNo, b]));
  const changedOrders = changedSinceLock(before?.orders ?? [], baselines);
  const activeItems = items.filter((i) => i.active);
  // With no KPI item on, no line can pay or take anything off, so none is read.
  const chunks = activeItems.length ? lineChunksOf(own.orders, changedOrders) : [];
  const [lines, catalog, prices, naming] = await Promise.all([
    Promise.all(chunks.map((c) => readOrderLines(k.houzs, c))).catch((e: unknown) => { throw e instanceof Refusal ? e : new Refusal(e instanceof Error ? e.message : String(e)); }),
    chunks.length ? goodsOf(k) : [], chunks.length ? upgradesOf(k) : [], namingOf(k),
  ]);
  const report = commissionReport({
    from, to, config, profiles, activeItems, levels, targets, orders: own.orders, credits,
    locked: carry && { baselines, orders: before?.orders ?? [], changed: changedOrders },
    lines: new Map(lines.flat().map((o) => [o.docNo, o.lines])), catalog, prices, naming,
  });
  return shown(report, splitsOf(report, false, own.byStaff));
}

/* ── which period ─────────────────────────────────────────────────────────── */

const whichArgs = {
  period: day('A date inside the period. A period runs from the 16th to the 15th').optional(),
  from: day('Only for other dates than that: the first day, by order date').optional(), to: day('The last day, included').optional(),
};
interface Which { period?: string; from?: string; to?: string }
const wholeRange = (a: Which): { from: string; to: string } | null => {
  if (!a.from && !a.to) return null;
  if (!a.from || !a.to || a.period) throw new Refusal('Give one date inside the period, or both from and to.');
  if (a.to < a.from) throw new Refusal('The first day is after the last one, so there is nothing in between.');
  return { from: a.from, to: a.to };
};
/** The closed period a date is in, else the 16th to the 15th around it. */
const periodAround = (locked: LockedState, date: string): { from: string; to: string } =>
  locked.locks.find((l) => l.from <= date && date <= l.to) ?? payoutPeriodContaining(date);
/** Periods close one after another, so once one is closed the next is known. */
const nextToClose = (l: LockedState): { from: string; to: string } | null => (l.landsOn ? { from: l.landsOn, to: payoutPeriodContaining(l.landsOn).to } : null);

/* ── saying it ────────────────────────────────────────────────────────────── */

const LEVELS = { Sales: 'sales', Manager: 'manager' } as const;
const MODES = { Showroom: 'showroom', 'Reporting chain': 'chain' } as const;
const levelName = (t: string): string => (t === 'manager' ? 'Manager' : 'Sales');
const modeName = (m: string): string => (m === 'chain' ? 'Reporting chain' : 'Showroom');
const signed = (centi: number): string => `${centi < 0 ? '-' : '+'}${rm(Math.abs(centi))}`;
const orUnknown = (centi: number | null | undefined): string => rmOr(centi, 'not known');
const heads = (n: number): string => `${n} ${n === 1 ? 'salesperson' : 'salespeople'}`;
const counts = (yes: boolean): string => (yes ? 'Counts' : 'Left out');
const belowIt = (level: number): string => (level === 1 ? 'direct reports' : `${level} levels below`);
const OPEN_MOVES = 'Every open period moves with it. Closed ones stay as they are.';

/** "1.5% (Tier 2)", "2% (Tier 2, with 0.5% group bonus)". A closed period kept the rate alone. */
function rateOf(r: CommissionReportRow, p: Period): string {
  if (p.closed) return pct(r.personalRateBps);
  const c = p.report.config;
  const second = r.personalGoodsCenti >= c.personalKpiThresholdCenti;
  const group = r.personalRateBps - effectiveRateBps(configToTiers(c), { personalHit: second, showroomHit: false });
  return `${pct(r.personalRateBps)} (Tier ${second ? 2 : 1}${group ? `, with ${pct(group)} group bonus` : ''})`;
}
function personOf(r: CommissionReportRow, p: Period): Record<string, unknown> {
  const s = p.splits.get(r.staffId);
  const after = r.carried ? r.carried.goodsCenti - r.carried.excludedCenti : 0;
  const fee = deliveryFeeCenti(r);
  return filled({
    name: r.staffName || r.staffId, level: levelName(r.tier), group_sales: r.countsTowardGroup ? '' : 'Left out of the group total',
    product_sales: rm(r.personalGoodsCenti), changed_after_a_close: after ? `${signed(after)}, in product sales already` : '', delivery_fee_taken_off: fee ? `${signed(-fee)}, off product sales already` : '',
    service_sales: orUnknown(s?.serviceCenti), kpi_item_sales: orUnknown(s?.kpiCenti), total_sales: orUnknown(s?.totalCenti),
    rate: rateOf(r, p), commission: rm(r.personalCommissionCenti),
    override: r.overrideCommissionCenti || r.tier === 'manager' ? `${rm(r.overrideCommissionCenti)}${r.overrideRateBps ? ` (${pct(r.overrideRateBps)} of the showroom)` : ''}` : '',
    kpi_items_earned: rm(r.itemKpiCenti), total_pay: rm(r.totalCenti),
  });
}
/** The orders and the KPI items behind one person's line. */
const behindOf = (r: CommissionReportRow): Record<string, unknown> => filled({
  orders: r.orders.map((o) => filled({
    order: o.docNo, date: o.soDate, after_a_close: o.carried && KIND_LABEL[o.carried], kpi_only: o.kpiCredit,
    product_sales: rm(o.productsCenti), service_sales: orUnknown(o.serviceCenti), kpi_item_sales: o.kpiItemCenti ? rm(o.kpiItemCenti) : '', total: orUnknown(o.totalCenti),
    delivery_fee_taken_off: o.deliveryFee ? `${signed(-o.deliveryFee.centi)}: ${o.deliveryFee.reason}` : '',
    commission: rm(o.commissionCenti), kpi_items_earned: o.kpiEarnedCenti ? rm(o.kpiEarnedCenti) : '', pay: rm(o.commissionCenti + o.kpiEarnedCenti),
  })),
  kpi_items: r.kpiDetail.map((d) => filled({
    name: d.label, counted: d.qty, each: rm(d.bonusCenti), total: rm(d.lineCenti),
    tier: d.tier ? `More than ${d.tier.aboveQty}, so every one pays this and not ${rm(d.tier.baseBonusCenti)}` : '',
    earned_on: d.orders.map((o) => (o.qty === 1 ? o.docNo : `${o.docNo} (${o.qty})`)),
  })),
  override_levels: (r.overrideDetail ?? []).map((d) => ({ level: d.level, sales: rm(d.goodsCenti), rate: pct(d.rateBps), pays: rm(d.commissionCenti) })),
});

const yesNo = (yes: boolean): string => (yes ? 'Yes' : 'No');
type Pays = Pick<CommissionKpiItem, 'bonusCenti' | 'qtyTiers' | 'effectiveFrom' | 'countsAsRevenue'>;
const paysFor = (i: Pick<Pays, 'bonusCenti' | 'qtyTiers'>, by: KpiCountedBy): string =>
  [`${rm(i.bonusCenti)} for each ${by}`, ...sortedQtyTiers(i.qtyTiers).map((t) => `more than ${t.aboveQty}: ${rm(t.bonusCenti)} each`)].join(', ');
const startsFrom = (i: Pick<Pays, 'effectiveFrom'>): string => i.effectiveFrom ?? 'Every order, past ones too';
const paysLines = (was: Pays | null, now: Pays, by: KpiCountedBy): Line[] => [
  { what: 'Pays', from: was ? paysFor(was, by) : '', to: paysFor(now, by) }, { what: 'Starts from', from: was ? startsFrom(was) : '', to: startsFrom(now) },
  { what: 'Also counts as product revenue', from: was ? yesNo(was.countsAsRevenue) : '', to: yesNo(now.countsAsRevenue) },
];
/** What passing a tier does, as the form's own example shows it: every one then pays the higher amount. */
const example = ({ bonusCenti, qtyTiers }: Pays, by: KpiCountedBy): string =>
  (qtyTiers.length ? `For one salesperson in a period, ${previewRows(bonusCenti, qtyTiers).map((x) => `${countOf(x.qty, by)} ${x.qty === 1 ? 'pays' : 'pay'} ${rm(x.totalCenti)}`).join(', ')}. ` : '');
const troubleWith = (type: HrFlagType, v: KpiRuleView): string =>
  (v.state === 'missing' ? `${MISSING_WHERE[type]}, so it may be paying nothing. Add it again as it is called now, then delete this one.` : v.state === 'partial' ? `No longer offered: ${v.missing.join(', ')}` : '');

/** The KPI item meant. Two can have one name, such as an old one that is off: then by its id. */
function pickItem(items: CommissionKpiItem[], { options, ready }: Naming, asked: string): { item: CommissionKpiItem; called: string } {
  const all = items.map((item) => ({ item, called: viewOf(item, options, ready).name }));
  const twins = all.filter((x) => same(x.called, asked));
  if (twins.length > 1) {
    throw new Refusal(`${twins.length} KPI items are called ${twins[0]!.called}. Give the id of the one meant: ${twins.map(({ item: i }) => `${i.id} (${TYPE_LABEL[i.flagType]}, ${paysFor(i, kpiCountedBy(i, options))}, ${onOff(i.active)})`).join('; ')}.`);
  }
  return pick(all, asked, (x) => [x.called, x.item.id, x.item.label, ...kpiRefsOf(x.item)], 'KPI item');
}
/** What stops the form's Save button. */
const mustHold = (draft: KpiRuleDraft, items: CommissionKpiItem[], { options, ready }: Naming, editingId?: string): void => {
  const wrong = Object.values(draftProblems(draft, { mode: editingId ? 'edit' : 'create', rules: items, editingId, nameOf: (r) => viewOf(r, options, ready).name }));
  if (wrong.length) throw new Refusal(wrong.join(' '));
};

/** The showrooms that salespeople are registered under. */
const roomsOf = (profiles: CommissionProfile[]): Array<{ id: string; name: string }> =>
  [...new Set(profiles.map((p) => p.showroomId))].map((id) => ({ id, name: profiles.find((p) => p.showroomId === id)!.showroomName || id })).sort((a, b) => a.name.localeCompare(b.name));
/** What the Salesperson list of the form offers, those on the scheme already included. */
const staffOf = async (k: Kit): Promise<Seller[]> => ((await k.houzs<{ staff?: Seller[] }>('/staff/pickable')).staff ?? []).filter((s) => s.active !== false);

/* ── arguments ────────────────────────────────────────────────────────────── */

const percent = (about: string) => z.number().min(0).max(100).describe(`${about}, in percent, e.g. 1.5`);
const target = (about: string) => ringgit(about, 1_000_000_000);
/** What a KPI item is counted by (owner 2026-12-31). */
const SETS_HINT = 'On a sofa a KPI item pays for each sofa set that carries it: the pieces of one sofa are one set, and two sofas on one order are two. On anything else it pays once for the order. Sofa orders dated before 2026-12-16 still pay once for the order.';
const itemArg = name('The KPI item, by its name in commission_rules');
const tiersArg = z.array(z.object({
  more_than_orders: z.number().int().min(1).max(100_000).describe('More than this many sofa sets, or orders if it is not on a sofa'), amount_rm: ringgit('What every one then pays, in RM'),
}).strict()).max(MAX_KPI_QTY_TIERS);
const everyArg = z.boolean().optional().describe('true: no start date, so orders of every open period count');
const bothArg = z.boolean().optional().describe('true: what it covers earns the percentage as well, and counts toward the targets. Otherwise the amount is paid instead of the percentage');
const draftWith = (d: KpiRuleDraft, a: { amount_rm?: number; quantity_tiers?: Array<{ more_than_orders: number; amount_rm: number }>; starts_from?: string; every_order?: boolean; also_counts_as_product_revenue?: boolean }): KpiRuleDraft => {
  if (a.starts_from && a.every_order) throw new Refusal('Give a start date, or every_order. Not both.');
  return {
    ...d, bonusRm: a.amount_rm === undefined ? d.bonusRm : String(a.amount_rm), tiers: a.quantity_tiers?.map((t) => newTierDraft(String(t.more_than_orders), String(t.amount_rm))) ?? d.tiers,
    effectiveFrom: a.every_order ? '' : a.starts_from ?? d.effectiveFrom, countsAsRevenue: a.also_counts_as_product_revenue ?? d.countsAsRevenue,
  };
};
const saved = (d: KpiRuleDraft): Pays => ({ ...parseAmounts(d), countsAsRevenue: d.countsAsRevenue, effectiveFrom: d.effectiveFrom || null });

/* ── the tools ────────────────────────────────────────────────────────────── */

export const COMMISSION_TOOLS: Tool[] = [
  read({
    name: 'commission_report', title: 'See what commission pays', area: 'Commission', who: HR, may: seesCommission,
    about: 'What one commission period pays: the total, each showroom against its target, and each salesperson\'s sales, rate, override, KPI items and pay. Name one salesperson to see the orders behind theirs.',
    hint: 'The period today is in, if none is given. An open period is worked out from today\'s rates and orders, so it still moves; a closed one is as it was approved.',
    args: { ...whichArgs, salesperson: words(200, 'Only this person, with their orders').optional() },
    run: async (k, a) => {
      const locked = await lockedOf(k);
      const { from, to } = wholeRange(a) ?? periodAround(locked, a.period ?? today());
      const p = await periodOf(k, from, to);
      const { report, totals: t, closed } = p;
      const rows = report.showrooms.flatMap((s) => s.rows.map((r) => ({ r, room: s.showroomName })));
      const blocked = lockRangeError(locked.locks, from, to);
      const head = {
        from, to, state: closed ? `Closed${closed.closedByName ? ` by ${closed.closedByName}` : ''}${closed.closedAt ? ` on ${dayOf(closed.closedAt)}` : ''}, revision ${closed.revision}. These are the figures that were approved.` : 'Open: worked out just now.',
        ...(closed || !runsCommission(k.caller) ? {} : { can_be_closed: blocked ? `Not yet: ${blocked}.` : t.people ? 'Yes' : 'No: nobody is on the scheme.' }),
      };
      if (a.salesperson) {
        const { r, room } = pick(rows, a.salesperson, (x) => [x.r.staffName, x.r.staffId], 'salesperson of this period');
        return { ...head, showroom: room, ...personOf(r, p), ...behindOf(r), ...(p.warnings.length ? { warnings: p.warnings } : {}) };
      }
      const nameOf = new Map(rows.map(({ r }) => [r.staffId, r.staffName || r.staffId]));
      const fees = rows.flatMap(({ r }) => r.orders.flatMap((o) => (o.deliveryFee ? [{ o, fee: o.deliveryFee, who: r.staffName || r.staffId }] : []))).sort((x, y) => x.o.docNo.localeCompare(y.o.docNo));
      return filled({
        ...head,
        sold: filled({
          product_sales: rm(t.productsCenti), changed_after_a_close: t.carriedCenti ? `${signed(t.carriedCenti)}, paid on here but not sold in this period` : '',
          service_sales: orUnknown(t.splitComplete ? t.serviceCenti : null), kpi_item_sales: orUnknown(t.splitComplete ? t.kpiRevenueCenti : null), total: orUnknown(t.totalComplete ? t.totalRevenueCenti : null),
        }),
        pays: { commission: rm(t.commissionCenti), manager_override: rm(t.overrideCenti), kpi_items: rm(t.kpiEarnedCenti), total: rm(t.payoutCenti), salespeople: t.people },
        showrooms: report.showrooms.map((s) => ({
          showroom: s.showroomName, group_sales: rm(s.showroomGoodsCenti), group_target: rm(s.targetCenti), target_reached: yesNo(s.showroomKpiHit), salespeople: s.rows.map((r) => personOf(r, p)),
        })),
        [closed ? 'changes_paid_from_earlier_closed_periods' : 'changes_since_the_last_close']: (report.carry?.changes ?? []).map((c) => filled({
          order: c.docNo, salesperson: nameOf.get(c.staffId) ?? 'Someone not on the scheme', change: KIND_LABEL[c.kind], product_sales: c.goodsCenti ? signed(c.goodsCenti) : '',
          kpi_upgrade_amount: c.excludedCenti ? signed(c.excludedCenti) : '', kpi_items: Object.values(c.kpiUnits).reduce((n, q) => n + q, 0) || '',
        })),
        delivery_fees_not_collected: fees.map(({ o, fee, who }) => ({
          order: o.docNo, date: o.soDate, salesperson: who, product_sales_before: rm(o.productsCenti + fee.centi), taken_off: rm(fee.centi), product_sales_after: rm(o.productsCenti), why: fee.reason,
        })),
        ...(t.people ? {} : { note: 'Nobody is on the commission scheme yet. Add everyone who should earn with set_commission_salesperson first.' }),
        warnings: p.warnings,
      });
    },
  }),
  read({
    name: 'commission_payouts', title: 'See closed payouts', area: 'Commission', who: HR, may: seesCommission,
    about: 'The commission periods closed so far, what each paid and to whom, those reopened and why, and which one closes next.',
    hint: 'commission_report has a whole period, closed or open.',
    args: { period: day('A date inside a closed period, for what each person was paid. Leave it out for the list').optional() },
    run: async (k, a) => {
      const [all, locked] = await Promise.all([periodsOf(k), lockedOf(k)]);
      const closed = all.filter((p) => p.status === 'CLOSED');
      const head = (p: PayoutPeriod) => filled({ from: p.from, to: p.to, total: rm(p.totalCenti), people: p.rowCount, closed_by: p.closedByName, closed_on: dayOf(p.closedAt), revision: p.revision });
      if (!a.period) {
        const next = nextToClose(locked);
        return filled({
          closed_periods: closed.map(head), closes_next: next ? `${next.from} to ${next.to}` : 'None has been closed yet, so any period can be the first.',
          reopened: all.filter((p) => p.status === 'REOPENED').map((p) => filled({ from: p.from, to: p.to, total_then: rm(p.totalCenti), revision: p.revision, reopened_by: p.reopenedByName, on: dayOf(p.reopenedAt), why: p.reopenReason })),
        });
      }
      const p = closed.find((x) => x.from <= a.period! && a.period! <= x.to);
      if (!p) throw new Refusal(`No closed commission period includes ${a.period}. commission_report works out an open one.`);
      return {
        ...head(p),
        paid: (p.rows as Array<CommissionReportRow & { showroomName?: string }>).map((r) => ({
          name: r.staffName, showroom: r.showroomName, product_sales: rm(r.personalGoodsCenti), rate: pct(r.personalRateBps), commission: rm(r.personalCommissionCenti),
          override: rm(r.overrideCommissionCenti), kpi_items: rm(r.itemKpiCenti), total: rm(r.totalCenti),
        })),
      };
    },
  }),
  read({
    name: 'commission_rules', title: 'Read the commission rules', area: 'Commission', who: HR, may: seesCommission,
    about: 'The scheme: the rates, each showroom\'s target, the manager override, the KPI items, and who is on it.',
    hint: SETS_HINT,
    args: {},
    run: async (k) => {
      const [config, targets, items, levels, profiles, naming, places] = await Promise.all([
        configOf(k), targetsOf(k), itemsOf(k), levelsOf(k), profilesOf(k), namingOf(k), venues(k).catch(() => null),
      ]);
      const t = configToTiers(config);
      return {
        rates: {
          tier_1_rate: pct(t.tier1Bps), tier_2_target_own_product_sales: rm(t.tier2ThresholdCenti), tier_2_rate: pct(t.tier2Bps),
          group_target_for_a_showroom_without_its_own: rm(t.showroomThresholdCenti), group_bonus_added_on_top: pct(t.showroomBonusBps),
        },
        manager_override: config.overrideMode === 'chain'
          ? { mode: modeName('chain'), levels: levels.map((l) => filled({ level: l.level, pays_on: belowIt(l.level), rate: pct(l.rateBps), name: l.label, off: l.active ? '' : 'Off' })) }
          : { mode: modeName('showroom'), rate: pct(t.overrideBaseBps), extra_once_the_group_target_is_met: pct(t.overrideBonusBps) },
        showroom_targets: roomsOf(profiles).map((r) => {
          const own = targets.find((x) => x.showroomId === r.id);
          return { showroom: r.name, target: rm(own?.thresholdCenti ?? t.showroomThresholdCenti), set: own ? 'Its own' : 'The one for showrooms without their own' };
        }),
        kpi_items: TYPE_ORDER.flatMap((type) => items.filter((i) => i.flagType === type)
          .map((i) => ({ i, v: viewOf(i, naming.options, naming.ready) }))
          .sort((a, b) => Number(b.i.active) - Number(a.i.active) || a.v.name.localeCompare(b.v.name, undefined, { numeric: true }))
          .map(({ i, v }) => filled({
            name: v.name, type: TYPE_LABEL[type], covers: v.detail, pays: paysFor(i, kpiCountedBy(i, naming.options)), starts_from: startsFrom(i), also_counts_as_product_revenue: yesNo(i.countsAsRevenue), status: onOff(i.active), problem: troubleWith(type, v),
          }))),
        salespeople: profiles.map((p) => filled({
          name: p.staffName || p.staffId, level: levelName(p.tier), branch: p.showroomName, group_sales: counts(p.countsTowardGroup), status: onOff(p.active),
          problem: places && !places.some((v) => v.id === p.showroomId) ? 'This branch is not in the list of venues any more. Choose it again.' : '',
        })),
      };
    },
  }),

  change({
    name: 'close_commission_period', title: 'Close a commission period', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Approves and freezes what a period pays each salesperson. Periods close one after another: with no dates given, the next one.',
    hint: 'Look at commission_report first. After this, a change to one of its orders is paid in the next period.',
    args: whichArgs,
    plan: async (k, a) => {
      const locked = await lockedOf(k);
      const range = wholeRange(a) ?? (a.period ? periodAround(locked, a.period) : nextToClose(locked));
      if (!range) throw new Refusal('No period has been closed yet. Say which one to close first, by a date inside it.');
      const { from, to } = range;
      if (locked.locks.some((l) => l.from === from && l.to === to)) throw new Refusal(`${from} to ${to} is closed already. To close it again, reopen it first.`);
      const blocked = lockRangeError(locked.locks, from, to);
      if (blocked) throw new Refusal(`${from} to ${to} cannot be closed yet: ${blocked}.`);
      const p = await periodOf(k, from, to);
      if (!p.totals.people) throw new Refusal('Nobody is on the commission scheme, so there is nothing to close.');
      const parts = (r: CommissionReportRow): string => [
        r.personalCommissionCenti ? `${pct(r.personalRateBps)} of ${rm(r.personalGoodsCenti)}: ${rm(r.personalCommissionCenti)}` : '',
        r.overrideCommissionCenti ? `override ${rm(r.overrideCommissionCenti)}` : '', r.itemKpiCenti ? `KPI items ${rm(r.itemKpiCenti)}` : '',
      ].filter(Boolean).join(', ');
      return {
        title: `Close the commission period ${from} to ${to}`,
        lines: [
          { what: 'Period', from: 'Open', to: 'Closed' }, { what: `Total to ${heads(p.totals.people)}`, from: '', to: rm(p.totals.payoutCenti) },
          ...p.report.showrooms.flatMap((s) => s.rows.map((r) => ({ what: `${r.staffName || r.staffId}, ${s.showroomName}`, from: '', to: `${rm(r.totalCenti)}${parts(r) ? ` (${parts(r)})` : ''}` }))),
        ],
        note: [
          to >= today() ? `This period is not over: its last day is ${to}. What is sold in it after this is paid in the next one.` : '',
          'The figures stay as they are now, whatever is changed later.', ...p.warnings,
        ].filter(Boolean).join(' '),
        calls: [{ method: 'POST', path: '/commission/payout/close', body: closeBody(p.report, p.splits) }],
      };
    },
  }),
  change({
    name: 'reopen_commission_period', title: 'Reopen a commission period', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Undoes the closing of the latest closed period, so that its figures can move again.',
    args: { reason: words(500, 'Why. It is kept with the period').min(1), period: day('A date inside it. Only the latest closed one can be reopened').optional() },
    plan: async (k, a) => {
      const { locks } = await lockedOf(k);
      const p = a.period ? locks.find((l) => l.from <= a.period! && a.period! <= l.to) : locks.at(-1);
      if (!p) throw new Refusal(a.period ? `No closed commission period includes ${a.period}.` : 'No commission period is closed.');
      const blocked = unlockRangeError(locks, p.from, p.to);
      if (blocked) throw new Refusal(`${p.from} to ${p.to} cannot be reopened: ${blocked}.`);
      const row = await closedOf(k, p.from, p.to);
      return {
        title: `Reopen the commission period ${p.from} to ${p.to}`,
        lines: [{ what: 'Period', from: `Closed${row ? `, ${rm(row.totalCenti)} to ${heads(row.rowCount)}` : ''}`, to: 'Open' }, { what: 'Why', from: '', to: a.reason }],
        note: 'What it pays is worked out from the rates and orders of the day again, until it is closed again.',
        calls: [{ method: 'POST', path: '/commission/payout/reopen', body: { from: p.from, to: p.to, reason: a.reason } }],
      };
    },
  }),

  change({
    name: 'edit_commission_rates', title: 'Edit the commission rates', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Changes the two rates and the sales target between them, the group target and bonus, or the manager override. Only what is given changes.',
    hint: 'Give the rate a person earns at each tier, not the difference. A showroom\'s own target is set with set_showroom_target.',
    args: {
      tier_1_rate_percent: percent('What a salesperson earns below the target').optional(), tier_2_rate_percent: percent('What they earn at or above it, on all of their product sales').optional(),
      tier_2_target_rm: target('The product sales of their own that bring the second rate').optional(),
      group_target_rm: target('The group sales a showroom without a target of its own has to reach').optional(), group_bonus_percent: percent('Added to everyone\'s rate once their showroom reaches its target').optional(),
      override_mode: z.enum(['Showroom', 'Reporting chain']).optional().describe('What a manager earns on others\' sales: on the whole showroom, or on those who report to them, level by level'),
      override_rate_percent: percent('Showroom only: the manager\'s rate').optional(), override_extra_percent: percent('Showroom only: added once the group target is reached').optional(),
      override_levels: z.array(z.object({ level: z.number().int().min(1).max(20), rate_percent: percent('Its rate') }).strict()).max(20).optional()
        .describe('Reporting chain only: every level with its rate, as the list should end up. Level 1 is direct reports'),
    },
    plan: async (k, a) => {
      const [config, levels] = await Promise.all([configOf(k), levelsOf(k)]);
      const was = configToTiers(config);
      const asked = (given: number | undefined, as: (n: number) => number, already: number): number => (given === undefined ? already : as(given));
      const now: CommissionTiers = {
        tier1Bps: asked(a.tier_1_rate_percent, pctToBps, was.tier1Bps), tier2ThresholdCenti: asked(a.tier_2_target_rm, sen, was.tier2ThresholdCenti), tier2Bps: asked(a.tier_2_rate_percent, pctToBps, was.tier2Bps),
        showroomThresholdCenti: asked(a.group_target_rm, sen, was.showroomThresholdCenti), showroomBonusBps: asked(a.group_bonus_percent, pctToBps, was.showroomBonusBps),
        overrideBaseBps: asked(a.override_rate_percent, pctToBps, was.overrideBaseBps), overrideBonusBps: asked(a.override_extra_percent, pctToBps, was.overrideBonusBps),
      };
      const wrong = tiersError(now);
      if (wrong) throw new Refusal(wrong);
      const mode = a.override_mode ? MODES[a.override_mode] : config.overrideMode;
      if (mode === 'chain' && (a.override_rate_percent !== undefined || a.override_extra_percent !== undefined)) throw new Refusal('With the reporting chain each level has a rate of its own: give override_levels instead.');
      const ladder = a.override_levels?.map((l) => ({ level: l.level, rateBps: pctToBps(l.rate_percent) }));
      if (ladder && new Set(ladder.map((l) => l.level)).size !== ladder.length) throw new Refusal('A level is in the list twice. Give each one once.');
      if (mode === 'chain' && !(ladder ?? levels.filter((l) => l.active)).length) throw new Refusal('The reporting chain needs at least one level with a rate, or every manager would earn RM 0. Give override_levels.');

      const kept = (level: number) => levels.find((l) => l.level === level);
      const moving = (ladder ?? []).filter((l) => { const had = kept(l.level); return !had?.active || had.rateBps !== l.rateBps; });
      const going = ladder ? levels.filter((l) => !ladder.some((x) => x.level === l.level)) : [];
      const levelLine = (level: number, from: string, to: string): Line => ({ what: `Override level ${level} (${belowIt(level)})`, from, to });
      const own = changed([
        { what: 'Tier 1 rate (below the target)', from: pct(was.tier1Bps), to: pct(now.tier1Bps) }, { what: 'Tier 2 target (own product sales)', from: rm(was.tier2ThresholdCenti), to: rm(now.tier2ThresholdCenti) },
        { what: 'Tier 2 rate (at or above it)', from: pct(was.tier2Bps), to: pct(now.tier2Bps) }, { what: 'Group target (a showroom without its own)', from: rm(was.showroomThresholdCenti), to: rm(now.showroomThresholdCenti) },
        { what: 'Group bonus (added on top)', from: pct(was.showroomBonusBps), to: pct(now.showroomBonusBps) }, { what: 'Manager override', from: modeName(config.overrideMode), to: modeName(mode) },
        { what: 'Override rate', from: pct(was.overrideBaseBps), to: pct(now.overrideBaseBps) }, { what: 'Override extra once the group target is met', from: pct(was.overrideBonusBps), to: pct(now.overrideBonusBps) },
      ]);
      const lines = mustChange([
        ...own, ...moving.map((l) => { const had = kept(l.level); return levelLine(l.level, had?.active ? pct(had.rateBps) : '', pct(l.rateBps)); }), ...going.map((l) => levelLine(l.level, pct(l.rateBps), '')),
      ]);
      // The chain is refused while no level is set, so new levels are saved before the rates and old ones go after.
      const saves: Array<{ said: string; call: Call }> = [];
      for (const l of moving) {
        const had = kept(l.level);
        saves.push({
          said: `level ${l.level}`,
          call: had ? { method: 'PATCH', path: `/commission/override-levels/${had.id}`, body: { rateBps: l.rateBps, ...(had.active ? {} : { active: true }) } } : { method: 'POST', path: '/commission/override-levels', body: l },
        });
      }
      if (own.length) saves.push({ said: 'the rates', call: { method: 'PATCH', path: '/commission/config', body: { ...tiersToConfigPatch(now), overrideMode: mode } } });
      for (const l of going) saves.push({ said: `level ${l.level} taken off`, call: { method: 'DELETE', path: `/commission/override-levels/${l.id}` } });
      return {
        title: 'Edit the commission rates', lines,
        note: [OPEN_MOVES, mode === 'chain' ? 'For now the reporting chain pays RM 0: who reports to whom is in Houzs ERP, and Commission does not read it yet.' : ladder ? 'The levels pay only once the override is set to Reporting chain.' : ''].filter(Boolean).join(' '),
        run: async (d) => { for (const s of saves) { await d.send(s.call); d.did(s.said); } },
      };
    },
  }),
  change({
    name: 'set_showroom_target', title: 'Set a showroom\'s group target', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Gives a showroom a group sales target of its own, or puts it back on the one for showrooms without their own.',
    args: { showroom: name('A showroom that salespeople earn under'), target_rm: target('Its own target').optional(), no_own_target: z.boolean().optional().describe('true: back to the target for showrooms without their own') },
    plan: async (k, a) => {
      if ((a.target_rm === undefined) === !a.no_own_target) throw new Refusal('Give target_rm, or no_own_target. One of the two.');
      const [config, targets, profiles] = await Promise.all([configOf(k), targetsOf(k), profilesOf(k)]);
      const room = pick(roomsOf(profiles), a.showroom, (r) => [r.name], 'showroom with a salesperson on the scheme');
      const own = targets.find((t) => t.showroomId === room.id);
      const shared = `${rm(config.showroomKpiThresholdCenti)}, as for showrooms without their own`;
      const path = `/commission/showroom-targets/${encodeURIComponent(room.id)}`;
      const thresholdCenti = sen(a.target_rm ?? 0);
      return {
        title: `Set the group target of ${room.name}`, note: OPEN_MOVES,
        lines: mustChange([{ what: 'Group target', from: own ? rm(own.thresholdCenti) : shared, to: a.no_own_target ? shared : rm(thresholdCenti) }]),
        calls: [a.no_own_target ? { method: 'DELETE', path } : { method: 'PUT', path, body: { showroomName: room.name, thresholdCenti } }],
      };
    },
  }),
  change({
    name: 'set_commission_salesperson', title: 'Add or edit a salesperson on the commission scheme', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Adds a salesperson to the scheme, or changes their level, branch, whether their sales count toward the group, or switches them on or off.',
    hint: 'Only people on the scheme earn, and only their sales count toward a showroom\'s target.',
    args: {
      salesperson: name('The salesperson'), level: z.enum(['Sales', 'Manager']).optional().describe('A manager also earns the override. Sales if left out for someone new'),
      branch: words(200, 'The venue they earn under. Needed for someone new').optional(), counts_toward_group: z.boolean().optional().describe('false: their sales stay out of their showroom\'s group total'),
      on: z.boolean().optional().describe('false: they stop earning, and stay in the list'),
    },
    plan: async (k, a) => {
      const [profiles, staff, places] = await Promise.all([profilesOf(k), staffOf(k), venues(k)]);
      const people = [
        ...profiles.map((p) => ({ id: p.staffId, name: p.staffName || p.staffId, code: p.staffCode, was: p as CommissionProfile | null })),
        ...staff.filter((s) => !profiles.some((p) => p.staffId === s.id)).map((s) => ({ id: s.id, name: s.name, code: s.staffCode, was: null })),
      ];
      const who = pick(people, a.salesperson, (x) => [x.name, x.code], 'salesperson');
      const branch = a.branch ? pick(places, a.branch, (v) => [v.name], 'venue') : null;
      const { was } = who;
      if (!was) {
        if (a.on === false) throw new Refusal(`${who.name} is not on the commission scheme.`);
        if (!branch) throw new Refusal(`${who.name} is not on the commission scheme yet. Say which branch they earn under: ${places.map((v) => v.name).join(', ')}.`);
        const tier = LEVELS[a.level ?? 'Sales'];
        return {
          title: `Put ${who.name} on the commission scheme`,
          lines: [{ what: 'Level', from: '', to: levelName(tier) }, { what: 'Branch', from: '', to: branch.name }, { what: 'Group sales', from: '', to: counts(a.counts_toward_group !== false) }],
          note: 'They earn on every order of theirs in the open period, not only from today.',
          calls: [{ method: 'POST', path: '/commission/profiles', body: { staffId: who.id, staffName: who.name, staffCode: '', tier, showroomId: branch.id, showroomName: branch.name, ...(a.counts_toward_group === false ? { countsTowardGroup: false } : {}) } }],
        };
      }
      const now = { tier: a.level ? LEVELS[a.level] : was.tier, group: a.counts_toward_group ?? was.countsTowardGroup, active: a.on ?? was.active };
      const moved = !!branch && branch.id !== was.showroomId;
      return {
        title: `Edit ${who.name} on the commission scheme`,
        lines: mustChange([
          { what: 'Level', from: levelName(was.tier), to: levelName(now.tier) }, ...(moved ? [{ what: 'Branch', from: was.showroomName === branch.name ? `${was.showroomName} (no longer in the list of venues)` : was.showroomName, to: branch.name }] : []),
          { what: 'Group sales', from: counts(was.countsTowardGroup), to: counts(now.group) }, { what: 'Switched', from: onOff(was.active), to: onOff(now.active) },
        ]),
        note: `${was.active && !now.active ? 'They stop earning, and their sales stop counting toward their showroom\'s target. ' : ''}${OPEN_MOVES}`,
        calls: [{
          method: 'PATCH', path: `/commission/profiles/${was.id}`,
          body: sent({
            tier: now.tier === was.tier ? undefined : now.tier, showroomId: moved ? branch.id : undefined, showroomName: moved ? branch.name : undefined,
            countsTowardGroup: now.group === was.countsTowardGroup ? undefined : now.group, active: now.active === was.active ? undefined : now.active,
          }),
        }],
      };
    },
  }),
  change({
    name: 'remove_commission_salesperson', title: 'Take someone off the commission scheme', area: 'Commission', who: HR_EDIT, may: runsCommission, removes: true,
    about: 'Takes a salesperson off the scheme for good. To stop them earning and keep them in the list, switch them off with set_commission_salesperson.',
    args: { salesperson: name('The salesperson') },
    plan: async (k, a) => {
      const p = pick(await profilesOf(k), a.salesperson, (x) => [x.staffName || x.staffId, x.staffCode], 'salesperson on the scheme');
      return {
        title: `Take ${p.staffName || p.staffId} off the commission scheme`, lines: [{ what: p.staffName || p.staffId, from: `${levelName(p.tier)}, ${p.showroomName}`, to: '' }],
        note: `They stop earning, and their sales stop counting toward their showroom's target. ${OPEN_MOVES}`, calls: [{ method: 'DELETE', path: `/commission/profiles/${p.id}` }],
      };
    },
  }),

  change({
    name: 'add_kpi_item', title: 'Add a KPI item', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Pays a fixed amount for each sofa set that carries a fabric series or a special add-on, or for each order that sells a product or a category that is not a sofa.',
    hint: `${SETS_HINT} A fabric series pays on sofas only. On a product with a KPI item of its own, the one for its category does not pay.`,
    args: {
      type: z.enum(['Fabric series', 'Special add-on', 'Product', 'Category']), item: name('What it pays on, by its name, e.g. EMBRACE'), amount_rm: ringgit('What each sofa set pays, or each order if it is not on a sofa, in RM'),
      quantity_tiers: tiersArg.optional().describe('Pay more once a salesperson has more of them in the period: every one then pays the amount of the tier reached'),
      starts_from: day('Orders before this day neither pay it nor count. The 1st of this month if left out').optional(), every_order: everyArg, also_counts_as_product_revenue: bothArg,
    },
    plan: async (k, a) => {
      const flagType = TYPE_ORDER.find((t) => TYPE_LABEL[t] === a.type)!;
      const [items, naming] = await Promise.all([itemsOf(k), namingOf(k)]);
      if (!naming.ready[flagType]) throw new Refusal('What it could pay on could not be read just now. Please try again.');
      const t = pick(naming.options[flagType], a.item, (o) => [o.label, o.ref, ...o.refs], a.type.toLowerCase());
      const draft = draftWith({ ...emptyDraft(flagType), target: t }, a);
      mustHold(draft, items, naming);
      const body = saved(draft);
      const by = kpiCountedBy({ ...t }, naming.options);
      return {
        title: `Add a KPI item for ${t.label}`, lines: [{ what: a.type, from: '', to: t.detail ? `${t.label} (${t.detail})` : t.label }, ...paysLines(null, body, by)], note: `${example(body, by)}${OPEN_MOVES}`,
        calls: [{ method: 'POST', path: '/commission/item-kpi', body: { flagType, ref: t.ref, refs: t.refs, label: t.label, ...body } }],
      };
    },
  }),
  change({
    name: 'edit_kpi_item', title: 'Edit a KPI item', area: 'Commission', who: HR_EDIT, may: runsCommission,
    about: 'Changes what a KPI item pays, its quantity tiers, its start date or whether it counts as product sales too, or switches it on or off.',
    hint: `${SETS_HINT} What it pays on cannot be changed: add a new one, then delete this one.`,
    args: {
      item: itemArg, amount_rm: ringgit('What each sofa set pays, or each order if it is not on a sofa, in RM').optional(), quantity_tiers: tiersArg.optional().describe('Every tier, as the list should end up. An empty list takes them off'),
      starts_from: day('Orders before this day neither pay it nor count').optional(), every_order: everyArg, also_counts_as_product_revenue: bothArg, on: z.boolean().optional(),
    },
    plan: async (k, a) => {
      const [items, naming] = await Promise.all([itemsOf(k), namingOf(k)]);
      const { item: was, called } = pickItem(items, naming, a.item);
      const draft = draftWith(draftFromRule(was), a);
      const now = saved(draft);
      const by = kpiCountedBy(was, naming.options);
      const pays = changed(paysLines(was, now, by));
      if (pays.length) mustHold(draft, items, naming, was.id);
      const active = a.on ?? was.active;
      const twin = active && !was.active ? ruleCovering({ flagType: was.flagType, refs: kpiRefsOf(was) }, items, was.id) : null;
      return {
        title: `Edit the KPI item for ${called}`, lines: mustChange([...pays, { what: 'Switched', from: onOff(was.active), to: onOff(active) }]),
        note: `${twin ? `${viewOf(twin, naming.options, naming.ready).name} (${paysFor(twin, by)}) is on as well and covers the same, so one ${by} would pay both. ` : ''}${pays.length ? example(now, by) : ''}${OPEN_MOVES}`,
        calls: [{ method: 'PATCH', path: `/commission/item-kpi/${was.id}`, body: { ...(pays.length ? now : {}), ...(active === was.active ? {} : { active }) } }],
      };
    },
  }),
  change({
    name: 'delete_kpi_item', title: 'Delete a KPI item', area: 'Commission', who: HR_EDIT, may: runsCommission, removes: true,
    about: 'Takes a KPI item off the scheme for good. To stop it and keep it in the list, switch it off with edit_kpi_item.',
    args: { item: itemArg },
    plan: async (k, a) => {
      const [items, naming] = await Promise.all([itemsOf(k), namingOf(k)]);
      const { item, called } = pickItem(items, naming, a.item);
      return {
        title: `Delete the KPI item for ${called}`, lines: [{ what: `${TYPE_LABEL[item.flagType]} ${called}`, from: `${paysFor(item, kpiCountedBy(item, naming.options))}, ${onOff(item.active).toLowerCase()}`, to: '' }],
        note: 'Every open period stops paying it. Closed ones stay as they are.', calls: [{ method: 'DELETE', path: `/commission/item-kpi/${item.id}` }],
      };
    },
  }),
];
