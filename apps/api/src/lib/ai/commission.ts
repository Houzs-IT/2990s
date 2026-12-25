// OPEX › Commission, for the AI Connector.

import { z } from 'zod';
import { HR, Refusal, filled, pct, read, rm, seesCommission, type Tool } from './kit';

export const COMMISSION_TOOLS: Tool[] = [
  read({
    name: 'commission_rules', title: 'Read the commission rules', area: 'Commission', who: HR, may: seesCommission,
    about: 'The rates, targets, KPI items, override and who is on the scheme. Read only: an AI can never change commission.',
    args: {},
    run: async (k) => {
      const [{ config: c }, { targets }, { items }, { levels }, { profiles }] = await Promise.all([
        k.get<{ config: Record<string, unknown> }>('/commission/config'),
        k.get<{ targets: Array<Record<string, unknown>> }>('/commission/showroom-targets'),
        k.get<{ items: Array<Record<string, unknown> & { qtyTiers: Array<{ aboveQty: number; bonusCenti: number }> }> }>('/commission/item-kpi'),
        k.get<{ levels: Array<Record<string, unknown>> }>('/commission/override-levels'),
        k.get<{ profiles: Array<Record<string, unknown>> }>('/commission/profiles'),
      ]);
      const chain = c.overrideMode === 'chain';
      return {
        rates: {
          tier_1_rate: pct(c.baseBps), tier_2_target_own_product_sales: rm(c.personalKpiThresholdCenti), tier_2_extra_rate: pct(c.personalKpiBonusBps),
          group_target_for_a_showroom_without_its_own: rm(c.showroomKpiThresholdCenti), group_bonus_added_on_top: pct(c.showroomKpiBonusBps),
          ...(chain ? {} : { manager_override_rate: pct(c.overrideBaseBps), manager_override_extra_once_group_target_is_met: pct(c.overrideKpiBonusBps) }),
        },
        ...(chain ? { override_levels: levels.filter((l) => l.active).map((l) => filled({ level: l.level, rate: pct(l.rateBps), name: l.label })) } : {}),
        showroom_targets: targets.map((t) => ({ showroom: t.showroomName, target: rm(t.thresholdCenti) })),
        kpi_items: items.map((i) => filled({
          name: i.label || i.ref, pays_on: i.flagType, pays_per_order: rm(i.bonusCenti), more_when_above: i.qtyTiers.map((t) => `${t.aboveQty} orders: ${rm(t.bonusCenti)}`),
          also_counts_as_product_sales: i.countsAsRevenue, from: i.effectiveFrom, on: i.active ? 'On' : 'Off',
        })),
        salespeople: profiles.filter((p) => p.active).map((p) => ({ name: p.staffName, showroom: p.showroomName, tier: p.tier === 'manager' ? 'Manager' : 'Sales', counts_toward_group_sales: p.countsTowardGroup })),
      };
    },
  }),
  read({
    name: 'commission_payouts', title: 'Read closed payouts', area: 'Commission', who: HR, may: seesCommission,
    about: 'What each closed commission period paid, and to whom. A period still open is only on the Commission screen.',
    args: { period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('A date inside the period, YYYY-MM-DD, for what each person was paid. Leave out for the list of periods') },
    run: async (k, a) => {
      const { periods } = await k.get<{ periods: Array<{ from: string; to: string; status: string; totalCenti: number; rows: Array<Record<string, unknown>>; closedByName: string | null; closedAt: string | null }> }>('/commission/payout/periods');
      const closed = periods.filter((p) => p.status === 'CLOSED');
      const head = (p: (typeof closed)[number]) => filled({ from: p.from, to: p.to, total: rm(p.totalCenti), people: p.rows.length, closed_by: p.closedByName, closed_on: p.closedAt?.slice(0, 10) });
      if (!a.period) return { closed_periods: closed.map(head) };
      const p = closed.find((x) => x.from <= a.period! && a.period! <= x.to);
      if (!p) throw new Refusal(`No closed commission period includes ${a.period}.`);
      return {
        ...head(p),
        paid: p.rows.map((r) => ({
          name: r.staffName, showroom: r.showroomName, product_sales: rm(r.personalGoodsCenti), rate: pct(r.personalRateBps), commission: rm(r.personalCommissionCenti),
          override: rm(r.overrideCommissionCenti), kpi_items: rm(r.itemKpiCenti), total: rm(r.totalCenti),
        })),
      };
    },
  }),
];
