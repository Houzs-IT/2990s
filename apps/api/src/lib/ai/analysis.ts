// ----------------------------------------------------------------------------
// Marketing › Sales analysis, for the AI Connector: the same three views, worked out by the
// screen's own rules (@2990s/shared/pos/sales-model) from the sold lines Houzs sends. Houzs
// says who may see them, and sends the margin to its finance tier only.
// ----------------------------------------------------------------------------

import { datasetFromWire, type WireLine } from '@2990s/shared/pos/sales-lines';
import {
  NO_CRITERIA, ROSTER_PAGE, SA_AGES, SA_CATS, SA_GENDERS, SA_RACES, customersView, isoToDay, overviewView, presets, productView, rangeLabel,
  type Criteria, type SaCat, type SalesDataset, type SalesFilter,
} from '@2990s/shared/pos/sales-model';
import { z } from 'zod';
import { MARKETING, Refusal, day, filled, opensMarketing, pick, read, today, words, type Kit, type Tool } from './kit';

async function soldLines(k: Kit, withTests: boolean): Promise<SalesDataset> {
  try {
    return datasetFromWire((await k.houzs<{ lines?: WireLine[] }>(`/sales-analysis/lines${withTests ? '?includeTest=true' : ''}`)).lines ?? []);
  } catch (e) {
    // It has deleted a route the POS reads before. Say so, rather than "no sales".
    if (e instanceof Refusal && /does not have that|not found/i.test(e.message)) throw new Refusal('Houzs ERP no longer sends the sales figures this reads. Please report it to IT.');
    throw e;
  }
}

const PERIODS = ['Last 7 days', 'This month', 'Last month', 'Last 3 months', 'Year to date', 'All time'] as const;
/** The days asked for, or all there are, as the screen opens. */
function periodOf(ds: SalesDataset, a: { period?: string; from?: string; to?: string }): { d0: number; d1: number } {
  if (a.period && (a.from || a.to)) throw new Refusal('Say a period, or from and to. Not both.');
  if (a.period) { const [, d0, d1] = presets(ds).find(([label]) => label === a.period)!; return { d0, d1 }; }
  const [d0, d1] = [a.from ? isoToDay(a.from)! : ds.d0, a.to ? isoToDay(a.to)! : ds.d1];
  if (d0 > d1) throw new Refusal('The first day is after the last one.');
  return { d0, d1 };
}

const CATEGORY = { Sofa: 'Sofa', Mattress: 'Mattress', Bedframe: 'Bed frame', Accessory: 'Accessory' } as const satisfies Record<string, SaCat>;
const AGE = { '18-24': '18–24', '25-34': '25–34', '35-44': '35–44', '45-54': '45–54', '55+': '55+' } as const satisfies Record<string, (typeof SA_AGES)[number]>;
const BY = { Race: 'race', Age: 'age', Gender: 'gender', State: 'state' } as const;
const SORT = { Latest: 'recent', 'Spent most': 'spend' } as const;
const keysOf = <T extends object>(o: T): [string, ...string[]] => Object.keys(o) as [string, ...string[]];

/** The change since the period before, without the screen's arrows. */
const plain = (t: string): string => t.replace('▲ ', '+').replace('▼ ', '-').replace(/−/g, '-');
const months = (t: { tip: string }): string => t.tip.replace(' · ', ': ').replace(' units', '');

function overview(ds: SalesDataset, f: SalesFilter, crit: Criteria, by: keyof typeof BY): Record<string, unknown> {
  const v = overviewView(ds, f, crit, BY[by]);
  return {
    who: v.cfLine, figures: Object.fromEntries(v.kpis.map((x) => [x.label, `${x.value} (${plain(x.sub)})`])), margin_note: v.marginNote ?? undefined,
    who_bought: Object.fromEntries(v.profile.map((c) => [c.title === 'Category' ? 'Category, by units' : `${c.title}, by orders`, c.rows.filter((r) => r.n > 0).map((r) => ({ [c.title.toLowerCase()]: r.label, count: r.n, share: r.share, points_since_the_period_before: plain(r.d) }))])),
    best_products: v.products.map((p) => filled({ rank: p.rank, product: p.name, category: p.cat, units: p.units, revenue: p.rev, share_of_revenue: p.share, margin: p.margin, against_all_customers: p.idx })),
    [`orders_of_each_category_by_${BY[by]}`]: v.heat.filter((h) => h.cells.some((c) => c.v !== '0%')).map((h) => ({ category: h.label, ...Object.fromEntries(v.heatCols.map((c, i) => [c, h.cells[i]!.v])) })),
  };
}
function byProduct(ds: SalesDataset, f: SalesFilter, category: SaCat, asked: string | undefined): Record<string, unknown> {
  const all = productView(ds, f, category, null);
  if (!all.models.length) return { category, note: `No ${category.toLowerCase()} was sold in this period.`, units_by_category: Object.fromEntries(all.catChips.map((c) => [c.label, c.count])) };
  const model = asked ? pick(all.models, asked, (m) => [m.name], `${category.toLowerCase()} sold in this period`).name : null;
  const { pm } = model ? productView(ds, f, category, model) : all;
  return {
    units_by_category: Object.fromEntries(all.catChips.map((c) => [c.label, c.count])), products: all.models.map((m) => ({ rank: m.rank, product: m.name, units: m.units, revenue: m.rev })),
    one_product: filled({
      product: pm.name, rank: pm.rank, best_seller: pm.line, figures: Object.fromEntries(pm.facts.map((x) => [x.label, x.value])),
      [pm.variantTitle.toLowerCase().replace(/\W+/g, '_')]: pm.variants.map((x) => filled({ is: x.label, compartments: x.mods.join(' + '), units: x.units, share: x.share })),
      [pm.trendTitle.toLowerCase().replace(/\W+/g, '_')]: pm.trend.map(months), units_by_showroom: Object.fromEntries(pm.showrooms.map((x) => [x.label, x.units])),
      who_buys_it: Object.fromEntries(pm.profile.map((p) => [p.title, p.rows.map((r) => filled({ is: r.label, orders: r.n, share: r.share, points_against_all_products: plain(r.vs) }))])), in_short: pm.whoLine,
    }),
  };
}
function customers(ds: SalesDataset, f: SalesFilter, crit: Criteria, by: keyof typeof BY, sort: keyof typeof SORT, everyone: boolean): Record<string, unknown> {
  const v = customersView(ds, f, crit, BY[by], SORT[sort], everyone);
  const figures = (x: { customers: number; rev: string; aov: string; margin: string }) => filled({ customers: x.customers, revenue: x.rev, average_order: x.aov, margin: x.margin });
  return {
    who: v.cfLine, [`spend_by_${BY[by]}`]: v.segments.map((x) => ({ [BY[by]]: x.label, ...figures(x) })), all: figures(v.segTotal), customers: v.total,
    ...(v.rows.length < v.total ? { listed: `The first ${ROSTER_PAGE}. everyone: true lists them all` } : {}),
    list: v.rows.map((r) => filled({ name: r.name, returning: r.returning ? 'Yes' : '', race: r.race, age: r.age, gender: r.gender, place: r.place, orders: r.orders, spent: r.spent, last_order: r.last })),
  };
}

export const ANALYSIS_TOOLS: Tool[] = [
  read({
    name: 'sales_analysis', title: 'See the sales analysis', area: 'Sales figures', who: MARKETING, may: opensMarketing,
    about: 'What was sold, and to whom: the figures of a period against the one before, the best products, one product with its layouts or sizes and its trend, or the customers and what they spent.',
    hint: 'It covers every order since the start unless a period is said. Give the person tables as they come; margin is there only for those Houzs shows it to.',
    args: {
      view: z.enum(['Overview', 'By product', 'Customers']).describe('The three views of the screen'),
      period: z.enum(PERIODS).optional(), from: day('Instead of a period: the first day').optional(), to: day('The last day').optional(),
      showroom: words(120, 'Only orders placed at this showroom').optional(), include_test_orders: z.boolean().optional(),
      age: z.enum(keysOf(AGE)).optional().describe('Overview and Customers: only customers of this age'), race: z.enum(SA_RACES).optional(), gender: z.enum(SA_GENDERS).optional(), state: words(80, 'Only customers in this state').optional(),
      by: z.enum(keysOf(BY)).optional().describe('Overview and Customers: split by this. Race if left out'),
      category: z.enum(keysOf(CATEGORY)).optional().describe('By product: this category. Sofa if left out'), product: words(200, 'By product: this one. The best seller if left out').optional(),
      sort: z.enum(keysOf(SORT)).optional().describe('Customers: Latest order first if left out'), everyone: z.boolean().optional().describe(`Customers: true lists them all, not the first ${ROSTER_PAGE}`),
    },
    run: async (k, a) => {
      const byOne = a.view === 'By product';
      if (byOne && (a.age || a.race || a.gender || a.state || a.by)) throw new Refusal('By product is not narrowed by customer: it says who buys the product. Use Overview or Customers for that.');
      if (!byOne && (a.category || a.product)) throw new Refusal('A category or a product goes with the view By product.');
      const ds = await soldLines(k, a.include_test_orders === true);
      const showroom = a.showroom ? pick(ds.showrooms, a.showroom, (s) => [s.label, s.id], 'showroom with orders') : null;
      const f: SalesFilter = { ...periodOf(ds, a), showroom: showroom?.id ?? 'all' };
      const crit: Criteria = {
        ...NO_CRITERIA, ...(a.age ? { age: AGE[a.age as keyof typeof AGE] } : {}), ...(a.race ? { race: a.race } : {}), ...(a.gender ? { gender: a.gender } : {}),
        ...(a.state ? { state: pick(ds.states, a.state, (x) => [x], 'state with orders') } : {}),
      };
      const by = (a.by ?? 'Race') as keyof typeof BY;
      return {
        today: today(), period: rangeLabel(f.d0, f.d1), showroom: showroom?.label ?? 'All showrooms',
        ...(a.view === 'Overview' ? overview(ds, f, crit, by) : byOne ? byProduct(ds, f, CATEGORY[(a.category ?? 'Sofa') as keyof typeof CATEGORY], a.product)
          : customers(ds, f, crit, by, (a.sort ?? 'Latest') as keyof typeof SORT, a.everyone === true)),
      };
    },
  }),
];
