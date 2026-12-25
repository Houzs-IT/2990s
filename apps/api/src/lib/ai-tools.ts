// ----------------------------------------------------------------------------
// What an AI app can do here: every tool, in the words both the AI and the POS's
// Tools list read (owner 2026-12-25).
//
// ── ONE SET OF RULES ────────────────────────────────────────────────────────
// A tool never touches a table a screen writes. It calls the same route the screen
// calls, as the person who connected the app (`act`), so that route's permission
// check, validation and version check hold for the AI too.
// `may` is who the POS itself opens that screen to. It is not only for show: some
// routes let in more people than the screen does, and /campaign-promos asks nobody
// who they are.
//
// ── CHANGES ─────────────────────────────────────────────────────────────────
// A change tool changes nothing. It returns a `Plan`: what would change, before and
// after, and the calls that would do it. Every word that would change has to be in
// `lines`: they are what the person agrees to. lib/ai-run.ts asks the person, works
// the plan out again at their yes, and makes its calls only if the lines are the same.
//
// ── WHAT IS LEFT OUT, ON PURPOSE ────────────────────────────────────────────
//   · Orders, customers, stock and prices: Houzs has the live ones, and its own AI
//     Connector reads them (company 2990). This database's copies stopped in July
//     2026, and a stale figure looks exactly like a true one.
//   · Deleting or removing anything, and photos.
//   · Switching a voucher campaign ON: that gives customers money off, so a person
//     does it on the Campaign Promos screen.
//   · Any change to commission.
// ----------------------------------------------------------------------------

import { Hono } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Env, Variables } from '../env';
import { campaignPromos } from '../routes/campaign-promos';
import { commission } from '../routes/commission';
import { isMarketingMember } from '@2990s/shared/marketing-access';
import { marketing } from '../routes/marketing';
import { contentSchema, productStories, type StoryContent } from '../routes/product-stories';
import { HR_READ, actingFor, callerHas, type HouzsCaller } from './houzs-identity';

/** Why something cannot be done, in words for the person. */
export class Refusal extends Error {}

const inside = new Hono<{ Bindings: Env; Variables: Variables }>()
  .route('/marketing', marketing).route('/product-stories', productStories)
  .route('/commission', commission).route('/campaign-promos', campaignPromos);

/** Do one thing through the route a screen uses, as this person. */
export async function act<T>(env: Env, caller: HouzsCaller, method: string, path: string, body?: unknown): Promise<T> {
  const req = new Request(`https://inside${path}`, {
    method,
    // campaign-promos knows its callers by their Origin, and by nothing else.
    headers: { origin: env.ALLOWED_ORIGINS.split(',')[0]!.trim(), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const res = await inside.fetch(actingFor(req, caller), env);
  const out = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
  const why = out.reason ?? out.error ?? `It could not be done (${res.status}).`;
  // A 5xx is not a no: a save may have gone through and only its answer been lost.
  if (res.status >= 500) throw new Error(why);
  if (!res.ok) throw new Refusal(why);
  return out as T;
}

export interface Kit { sb: SupabaseClient; caller: HouzsCaller; get: <T>(path: string) => Promise<T> }
/** One thing that changes: what it is, and its words before and after ('' = empty). */
export interface Line { what: string; from: string; to: string }
export interface Call { method: 'POST' | 'PUT' | 'PATCH'; path: string; body: Record<string, unknown> }
export interface Plan { title: string; lines: Line[]; calls: Call[]; note?: string }

export const AREAS = ['Products and stories', 'Showrooms', 'Voucher campaigns', 'Commission'] as const;
type Area = (typeof AREAS)[number];

interface Base { name: string; title: string; area: Area; about: string; hint?: string; who: string; may: (c: HouzsCaller) => boolean; args: z.ZodTypeAny }
export type Tool =
  | (Base & { kind: 'read'; run: (k: Kit, a: never) => Promise<unknown> })
  | (Base & { kind: 'change'; plan: (k: Kit, a: never) => Promise<Plan> });

const read = <S extends z.ZodRawShape>(t: Omit<Base, 'args'> & { args: S; run: (k: Kit, a: z.infer<z.ZodObject<S>>) => Promise<unknown> }): Tool =>
  ({ ...t, kind: 'read', args: z.object(t.args).strict() }) as unknown as Tool;
const change = <S extends z.ZodRawShape>(t: Omit<Base, 'args'> & { args: S; plan: (k: Kit, a: z.infer<z.ZodObject<S>>) => Promise<Plan> }): Tool =>
  ({ ...t, kind: 'change', args: z.object(t.args).strict() }) as unknown as Tool;

/* ── finding what a person means ──────────────────────────────────────────── */

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The one thing meant: by its whole name first, then by part of it. Never a guess between two. */
function pick<T>(list: T[], asked: string, names: (t: T) => string[], kind: string): T {
  const whole = list.filter((x) => names(x).some((n) => n && same(n, asked)));
  const found = whole.length ? whole : list.filter((x) => names(x).some((n) => n.toLowerCase().includes(asked.trim().toLowerCase())));
  if (found.length === 1) return found[0]!;
  const few = (xs: T[]) => xs.slice(0, 12).map((x) => names(x)[0]).join(', ');
  throw new Refusal(found.length ? `More than one ${kind} matches "${asked}": ${few(found)}. Say which one.` : `No ${kind} matches "${asked}".`);
}

const rm = (centi: unknown): string => `RM ${(Number(centi ?? 0) / 100).toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const pct = (bps: unknown): string => `${Number(bps ?? 0) / 100}%`;
/** Leave out what is blank. */
const filled = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length)));
/** Only what was asked to change. */
const sent = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const changed = (lines: Line[]): Line[] => lines.filter((l) => l.from !== l.to);

/* ── products and stories ─────────────────────────────────────────────────── */

/** The categories a story and a series are for, as the Product story screen has them. */
const CATEGORY: Record<string, string> = { SOFA: 'Sofa', MATTRESS: 'Mattress', BEDFRAME: 'Bedframe', DINING: 'Dining' };
interface Story { id: string; modelId: string; modelName: string; category: string; content: StoryContent; updatedAt: string; updatedByName: string | null }
interface SeriesInfo { series: number; name: string; description: string; tone: string; features: string; updatedAt: string; updatedByName: string | null }
interface Product { id: string; code: string; name: string; category: string; onPos: boolean; series: number; story: Story | null }
/** An item customers can see, as the POS counts it (its story-model.ts › isFilled). */
const isFilled = (i: StoryContent['items'][number]): boolean => !!(i.name.trim() && i.t.trim());

/** The products, the series and the stories, as far as the POS shows them to this person.
 *  What is not finished is Marketing's alone: a product not switched on in the POS, a draft,
 *  an item without its text, and what is written about a series. */
async function catalogue(k: Kit): Promise<{ products: Product[]; series: SeriesInfo[] }> {
  const [dir, s] = await Promise.all([
    k.sb.from('product_directory').select('model_id, code, name, category, active, on_pos, read_at'),
    k.get<{ stories: Story[]; series: SeriesInfo[]; seriesOf: Record<string, number> }>('/product-stories'),
  ]);
  if (dir.error) throw new Refusal('The product list could not be read. Please try again.');
  if (!dir.data?.length) throw new Refusal('The product list has not been read from Houzs yet. Open the Catalog in the POS once, then ask again.');
  const rows = dir.data as Array<{ model_id: string; code: string; name: string; category: string; active: boolean; on_pos: boolean; read_at: string }>;
  const newest = rows.reduce((m, r) => (r.read_at > m ? r.read_at : m), '');
  const all = opensMarketing(k.caller);
  const unsigned = { updatedAt: '', updatedByName: null };
  const readable = all ? s.stories : s.stories.filter((x) => !x.content.draft && x.content.items.some(isFilled))
    .map((x) => ({ ...x, ...unsigned, content: { ...x.content, items: x.content.items.filter(isFilled) } }));
  const stories = new Map(readable.map((x) => [x.modelId, x]));
  const product = (id: string, code: string, name: string, category: string, onPos: boolean): Product =>
    ({ id, code, name, category, onPos, series: s.seriesOf[id] ?? 0, story: stories.get(id) ?? null });
  const live = rows.filter((r) => r.read_at === newest && r.active && (all || r.on_pos) && CATEGORY[r.category])
    .map((r) => product(r.model_id, r.code, r.name, CATEGORY[r.category]!, r.on_pos));
  const ids = new Set(live.map((p) => p.id));
  // A story outlives its product's place on the list: Marketing can still reach its words.
  const kept = all ? readable.filter((x) => !ids.has(x.modelId)).map((x) => product(x.modelId, '', x.modelName, x.category, false)) : [];
  return {
    products: [...live, ...kept].sort((a, b) => a.name.localeCompare(b.name)),
    series: all ? s.series : s.series.map((x) => ({ ...x, ...unsigned, description: '', tone: '', features: '' })),
  };
}
const pickProduct = (list: Product[], asked: string): Product => pick(list, asked, (p) => [p.name, p.code, p.id], 'product');
const pickSeries = (list: SeriesInfo[], asked: string): SeriesInfo =>
  pick(list, asked, (s) => [s.name, s.name.replace(/^2990.?s\s+/i, ''), String(s.series)], 'series');
const nameOf = (list: SeriesInfo[], n: number): string => list.find((s) => s.series === n)?.name ?? 'Non-series';
const storyState = (p: Product): string =>
  (p.story?.content.draft ? 'Draft' : p.story?.content.items.some(isFilled) ? 'Ready for sales' : 'No info yet');

const productArg = z.string().trim().min(1).max(200).describe('The product: its name, code or id');
const seriesArg = z.string().trim().min(1).max(80).describe('The series, as get_series names it, e.g. Signature');
const VOICE = 'Customers read it, so write as 2990\'s does: warm, sincere and calm, in sentence case. No hype, no urgency, no emoji.';

/* ── showrooms ────────────────────────────────────────────────────────────── */

interface Display {
  id: string; venueId: string; type: string; name: string; code: string; isNew: boolean; fabric: string; colour: string; leg: string; seat: string; modules: string[];
  size: string; height: string; divan: string; gap: string; qty: number; lengthCm: number | null; widthCm: number | null; sofaCategory: string; sofaFunction: string;
  remarks: string; createdAt: string; createdByName: string | null;
}
interface Launch extends Omit<Display, 'name' | 'code' | 'isNew' | 'qty' | 'remarks' | 'createdByName'> {
  status: string; supplierCode: string; model: string; action: string; replaceId: string | null; by: string; photoAt: string | null;
}
interface Showroom { id: string; name: string; area: string }
interface Floor { showrooms: Showroom[]; displays: Display[]; requests: Launch[] }

const built = (d: Display | Launch): Record<string, unknown> => ({
  components: d.modules.join(' + '), fabric: d.fabric, colour: d.colour, leg: d.leg, seat: d.seat, size: d.size, height: d.height, divan: d.divan, gap: d.gap,
  length_x_width_cm: d.lengthCm && d.widthCm ? `${d.lengthCm} x ${d.widthCm}` : '', sofa_category: d.sofaCategory, sofa_function: d.sofaFunction,
});
const showroomArg = z.string().trim().min(1).max(80).optional().describe('Only this showroom. Leave out for all');
/** The showroom asked for, or none asked. */
const at = (f: Floor, asked: string | undefined): Showroom | null => (asked ? pick(f.showrooms, asked, (s) => [s.name, s.id], 'showroom') : null);

/* ── voucher campaigns ────────────────────────────────────────────────────── */

interface Campaign { id: string; name: string; valueCenti: number; stockTotal: number; stockUsed: number; remaining: number; minPurchaseQty: number; maxPerOrder: number; terms: string; active: boolean }
const campaigns = async (k: Kit): Promise<Campaign[]> => (await k.get<{ campaigns: Campaign[] }>('/campaign-promos')).campaigns;
const stockArg = z.number().int().min(0).max(1_000_000);

/* ── the tools ────────────────────────────────────────────────────────────── */

const anyone = (): boolean => true;
/** Who the POS opens Maintain to (its lib/houzs-perms.ts › useMaintainAccess). */
const opensMaintain = (c: HouzsCaller): boolean =>
  c.permissions.includes('*') || c.scmConfigWriter || (c.positionName ?? '').trim().toLowerCase() === 'sales director';
const opensMarketing = (c: HouzsCaller): boolean => isMarketingMember(c) || opensMaintain(c);
const EVERYONE = 'Everyone allowed';
const MARKETING = 'Marketing, and those who can open Maintain';
const MAINTAIN = 'Those who can open Maintain';
/** Open to everyone, but for one part of it. */
const but = (what: string, who: string): string => `${EVERYONE} (${what}: only ${who})`;
const HR = 'Those who can open Commission';

export const TOOLS: Tool[] = [
  read({
    name: 'list_products', title: 'Look up products', area: 'Products and stories', who: but('products not on the POS yet', MARKETING), may: anyone,
    about: 'The sofas, mattresses, bedframes and dining sets, each with its series and whether its story is written.',
    args: {
      search: z.string().trim().max(100).optional().describe('Part of a name or code'),
      category: z.enum(['Sofa', 'Mattress', 'Bedframe', 'Dining']).optional(),
      series: seriesArg.optional(),
      story: z.enum(['No info yet', 'Draft', 'Ready for sales']).optional().describe('Only products whose story is at this stage'),
    },
    run: async (k, a) => {
      const { products, series } = await catalogue(k);
      const of = a.series ? pickSeries(series, a.series).series : null;
      const q = a.search?.toLowerCase();
      const found = products.filter((p) => (!q || `${p.name} ${p.code}`.toLowerCase().includes(q)) && (!a.category || p.category === a.category)
        && (of === null || p.series === of) && (!a.story || storyState(p) === a.story));
      return { total: found.length, products: found.map((p) => filled({ name: p.name, code: p.code === p.name ? '' : p.code, category: p.category, on_the_pos: p.onPos ? 'Yes' : 'No', series: nameOf(series, p.series), story: storyState(p), id: p.id })) };
    },
  }),
  read({
    name: 'get_series', title: 'Read the series', area: 'Products and stories', who: but('the description, tone and features', MARKETING), may: anyone,
    about: 'The four series and the products in each, with the description, tone and features written for it.',
    args: {},
    run: async (k) => {
      const { products, series } = await catalogue(k);
      return { series: series.map((s) => filled({ name: s.name, description: s.description, tone: s.tone, features: s.features, products: products.filter((p) => p.series === s.series).map((p) => p.name), last_changed: s.updatedAt, last_changed_by: s.updatedByName })) };
    },
  }),
  read({
    name: 'get_story', title: 'Read a product story', area: 'Products and stories', who: but('drafts and unfinished items', MARKETING), may: anyone,
    about: 'One product\'s story: every item with its heading, short text and read more text.',
    args: { product: productArg },
    run: async (k, a) => {
      const { products, series } = await catalogue(k);
      const p = pickProduct(products, a.product);
      const c = p.story?.content;
      return filled({
        product: p.name, category: p.category, series: nameOf(series, p.series), story: storyState(p),
        items: c?.items.map((i) => filled({ item_name: i.name, heading: i.h, short_text: i.t, read_more_text: i.f, has_photo: !!(i.m ?? i.p1) })),
        // Only an Atelier design is shown at a price of its own.
        own_price: p.series === 3 && c?.price ? `RM ${c.price}` : '', customer_homes: c && (c.homesOn ? c.homes.filter((h) => h.ok && h.photo).length : 0),
        last_changed: p.story?.updatedAt, last_changed_by: p.story?.updatedByName,
      });
    },
  }),
  read({
    name: 'showroom_displays', title: 'See what is on display', area: 'Showrooms', who: MARKETING, may: opensMarketing,
    about: 'Every piece on the floor at each showroom: layout, fabric, colour, size, quantity and remarks.',
    args: {
      showroom: showroomArg,
      category: z.enum(['sofa', 'mattress', 'bedframe', 'accessory']).optional(),
      search: z.string().trim().max(100).optional().describe('Part of a name, code, fabric or colour'),
    },
    run: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const only = at(f, a.showroom);
      const q = a.search?.toLowerCase();
      const found = f.displays.filter((d) => (!only || d.venueId === only.id) && (!a.category || d.type === a.category)
        && (!q || `${d.name} ${d.code} ${d.fabric} ${d.colour}`.toLowerCase().includes(q)));
      return {
        total: found.length,
        showrooms: (only ? [only] : f.showrooms).map((s) => ({
          showroom: s.name, area: s.area,
          on_display: found.filter((d) => d.venueId === s.id).map((d) => filled({
            id: d.id, category: d.type, name: d.name, code: d.code, ...built(d), quantity: d.qty, new_product: d.isNew || '', remarks: d.remarks, since: d.createdAt.slice(0, 10), added_by: d.createdByName,
          })),
        })),
      };
    },
  }),
  read({
    name: 'launch_requests', title: 'See the launch board', area: 'Showrooms', who: MARKETING, may: opensMarketing,
    about: 'New products on their way to a showroom, and whether each one\'s information is complete.',
    args: { showroom: showroomArg, stage: z.enum(['Pending Info', 'Completed Info']).optional() },
    run: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const only = at(f, a.showroom);
      const stage = (r: Launch) => (r.status === 'completed' ? 'Completed Info' : 'Pending Info');
      const found = f.requests.filter((r) => (!only || r.venueId === only.id) && (!a.stage || stage(r) === a.stage));
      return {
        total: found.length,
        requests: found.map((r) => filled({
          model: r.model, supplier_code: r.supplierCode, category: r.type, stage: stage(r), showroom: f.showrooms.find((s) => s.id === r.venueId)?.name,
          takes_the_place_of: r.action === 'replace' ? f.displays.find((d) => d.id === r.replaceId)?.name ?? 'Not chosen yet' : '',
          ...built(r), has_photo: !!r.photoAt, asked_by: r.by, asked_on: r.createdAt.slice(0, 10),
        })),
      };
    },
  }),
  read({
    name: 'voucher_campaigns', title: 'See voucher campaigns', area: 'Voucher campaigns', who: but('campaigns that are off', 'those who can open Maintain'), may: anyone,
    about: 'Each campaign\'s value, stock left, minimum purchase and terms, and whether it is on.',
    args: {},
    run: async (k) => ({
      campaigns: (await campaigns(k)).filter((c) => c.active || opensMaintain(k.caller)).map((c) => filled({
        id: c.id, name: c.name, value: rm(c.valueCenti), on: c.active ? 'On' : 'Off', stock: c.stockTotal, used: c.stockUsed, left: c.remaining,
        minimum_items: c.minPurchaseQty, most_per_order: c.maxPerOrder, terms: c.terms,
      })),
    }),
  }),
  read({
    name: 'vouchers_used', title: 'See vouchers used', area: 'Voucher campaigns', who: MAINTAIN, may: opensMaintain,
    about: 'Which orders used a voucher, when, and through which sales person. Customer names are shortened.',
    hint: 'The newest 500 only. "Held" is a voucher taken for an order that never arrived; "given back" is one released to stock.',
    args: {
      campaign: z.string().trim().min(1).max(120).optional().describe('Only this campaign, by its name'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'),
    },
    run: async (k, a) => {
      const list = await campaigns(k);
      const only = a.campaign ? pick(list, a.campaign, (c) => [c.name, c.id], 'campaign') : null;
      const { redemptions } = await k.get<{ redemptions: Array<Record<string, unknown>> }>(`/campaign-promos/redemptions${only ? `?campaignId=${only.id}` : ''}`);
      const day = (r: Record<string, unknown>) => new Date(Date.parse(String(r.created_at)) + 8 * 3_600_000).toISOString().slice(0, 10);
      const state: Record<string, string> = { APPLIED: 'Used', RESERVED: 'Held', RELEASED: 'Given back' };
      const found = redemptions.filter((r) => (!a.from || day(r) >= a.from) && (!a.to || day(r) <= a.to));
      const used = found.filter((r) => r.status === 'APPLIED');
      return {
        used: used.length, value_used: rm(used.reduce((n, r) => n + Number(r.applied_centi ?? 0), 0)),
        vouchers: found.map((r) => filled({
          order: r.so_doc_no, campaign: list.find((c) => c.id === r.campaign_id)?.name, state: state[String(r.status)] ?? r.status, value: rm(r.applied_centi),
          sales_person: r.redeemed_by_name, customer: r.customer_name, date: day(r),
        })),
      };
    },
  }),
  read({
    name: 'commission_rules', title: 'Read the commission rules', area: 'Commission', who: HR, may: (c) => callerHas(c, HR_READ),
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
    name: 'commission_payouts', title: 'Read closed payouts', area: 'Commission', who: HR, may: (c) => callerHas(c, HR_READ),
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

  change({
    name: 'set_series', title: 'Put products in a series', area: 'Products and stories', who: MARKETING, may: opensMarketing,
    about: 'Moves one or more products into Signature, Beyond, Atelier or Non-series.',
    args: { products: z.array(productArg).min(1).max(30).describe('Up to 30 products'), series: seriesArg },
    plan: async (k, a) => {
      const { products, series } = await catalogue(k);
      const to = pickSeries(series, a.series);
      const moving = [...new Map(a.products.map((q) => pickProduct(products, q)).map((p) => [p.id, p])).values()].filter((p) => p.series !== to.series);
      if (!moving.length) throw new Refusal(`Nothing to change: already in ${to.name}.`);
      return {
        title: `Put ${moving.length === 1 ? moving[0]!.name : `${moving.length} products`} in ${to.name}`,
        lines: moving.map((p) => ({ what: p.name, from: nameOf(series, p.series), to: to.name })),
        note: moving.some((p) => p.story) ? 'A story shows the price of its series, so that changes with it.' : undefined,
        calls: moving.map((p) => ({ method: 'PUT', path: `/product-stories/models/${encodeURIComponent(p.id)}/series`, body: { modelName: p.name, series: to.series } })),
      };
    },
  }),
  change({
    name: 'edit_series', title: 'Change what a series says', area: 'Products and stories', who: MARKETING, may: opensMarketing,
    about: 'Rewrites a series\'s name, description, tone or features.',
    hint: `Send only what should change. A new name shows on the Catalog badge and every story in the series. ${VOICE}`,
    args: {
      series: seriesArg, name: z.string().trim().min(1).max(80).optional(), description: z.string().max(5000).optional(),
      tone: z.string().max(2000).optional(), features: z.string().max(2000).optional(),
    },
    plan: async (k, a) => {
      const s = pickSeries((await catalogue(k)).series, a.series);
      const next = { name: a.name ?? s.name, description: a.description ?? s.description, tone: a.tone ?? s.tone, features: a.features ?? s.features };
      const lines = changed([
        { what: 'Name', from: s.name, to: next.name }, { what: 'Description', from: s.description, to: next.description },
        { what: 'Tone', from: s.tone, to: next.tone }, { what: 'Features', from: s.features, to: next.features },
      ]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      return { title: `Change what ${s.name} says`, lines, calls: [{ method: 'PUT', path: `/product-stories/series/${s.series}`, body: { ...next, baseUpdatedAt: s.updatedAt } }] };
    },
  }),
  change({
    name: 'write_story', title: 'Write a product story', area: 'Products and stories', who: MARKETING, may: opensMarketing,
    about: 'Writes or rewrites the words of a product\'s story. A new story is saved as a draft, for Marketing to add photos and publish.',
    hint: `Read get_story first. An item with the same name is rewritten, a new name is added, and the rest stay. Send only the texts that change. Never invent a material, size, warranty or price: ask. ${VOICE}`,
    args: {
      product: productArg,
      items: z.array(z.object({
        item_name: z.string().trim().min(1).max(200).describe('For example Material, Seat, Warranty'),
        heading: z.string().max(200).optional().describe('One short line'),
        short_text: z.string().max(20_000).optional().describe('One or two sentences customers can read at a glance'),
        read_more_text: z.string().max(20_000).optional().describe('Opens when someone taps Read more'),
      }).strict()).min(1).max(20),
    },
    plan: async (k, a) => {
      const p = pickProduct((await catalogue(k)).products, a.product);
      const c: StoryContent = p.story?.content ?? contentSchema.parse({ draft: true });
      const items = [...c.items];
      const lines: Line[] = [];
      for (const w of a.items) {
        const i = items.findIndex((x) => same(x.name, w.item_name));
        const was = items[i] ?? { id: crypto.randomUUID(), name: w.item_name, h: '', t: '', f: '', two: false, b1: '', b2: '', m: null, p1: null, pics: [] };
        const now = { ...was, h: w.heading ?? was.h, t: w.short_text ?? was.t, f: w.read_more_text ?? was.f };
        const words = changed([
          { what: `${was.name}, heading`, from: was.h, to: now.h }, { what: `${was.name}, short text`, from: was.t, to: now.t }, { what: `${was.name}, read more text`, from: was.f, to: now.f },
        ]);
        if (i < 0 && !words.length) throw new Refusal(`There are no words for ${was.name} yet. Give it a heading or a text.`);
        lines.push(...words);
        if (i < 0) items.push(now); else items[i] = now;
      }
      if (!lines.length) throw new Refusal('Nothing to change: the story already says this.');
      const draft = { modelId: p.id, modelName: p.story?.modelName ?? p.name, category: p.category, content: { ...c, items } };
      return {
        title: `${p.story ? 'Change' : 'Write'} the story of ${p.name}`, lines,
        note: !p.story || c.draft ? 'It is a draft: customers do not see it until Marketing publishes it.' : 'This story is live: sales and customers see the new words at once.',
        calls: [p.story
          ? { method: 'PUT', path: `/product-stories/${p.story.id}`, body: { ...draft, baseUpdatedAt: p.story.updatedAt } }
          : { method: 'POST', path: '/product-stories', body: draft }],
      };
    },
  }),
  change({
    name: 'edit_display', title: 'Change a display\'s remarks or quantity', area: 'Showrooms', who: MARKETING, may: opensMarketing,
    about: 'Updates the remarks or the quantity of one piece on a showroom floor.',
    args: {
      display_id: z.string().uuid().describe('The id showroom_displays gives'),
      remarks: z.string().trim().max(1000).optional(), quantity: z.number().int().min(1).max(999).optional(),
    },
    plan: async (k, a) => {
      const f = await k.get<Floor>('/marketing/state');
      const d = f.displays.find((x) => x.id === a.display_id);
      if (!d) throw new Refusal('This piece is no longer on display.');
      const lines = changed([{ what: 'Remarks', from: d.remarks, to: a.remarks ?? d.remarks }, { what: 'Quantity', from: String(d.qty), to: String(a.quantity ?? d.qty) }]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      return {
        title: `Change ${d.name} on display at ${f.showrooms.find((s) => s.id === d.venueId)?.name ?? 'a showroom'}`, lines,
        calls: [{ method: 'PATCH', path: `/marketing/displays/${d.id}`, body: sent({ remarks: a.remarks, qty: a.quantity }) }],
      };
    },
  }),
  change({
    name: 'create_voucher', title: 'Create a voucher campaign', area: 'Voucher campaigns', who: MAINTAIN, may: opensMaintain,
    about: 'Sets up a new campaign, switched off. A person switches it on in Products, Campaign Promos.',
    args: {
      name: z.string().trim().min(1).max(120), value_rm: z.number().min(1).max(100_000).describe('What one voucher takes off, in RM'), stock: stockArg.min(1),
      minimum_items: z.number().int().min(0).max(100).optional().describe('Items an order needs to use it. 0 = none'),
      most_per_order: z.number().int().min(1).max(100).optional().describe('1 if left out'), terms: z.string().max(8000).optional(),
    },
    plan: async (k, a) => {
      if ((await campaigns(k)).some((c) => same(c.name, a.name))) throw new Refusal(`There is already a campaign called ${a.name}.`);
      const body = { name: a.name, valueCenti: Math.round(a.value_rm * 100), stockTotal: a.stock, minPurchaseQty: a.minimum_items ?? 0, maxPerOrder: a.most_per_order ?? 1, terms: a.terms ?? '', active: false };
      return {
        title: `Create the voucher campaign ${a.name}`, note: 'It is saved switched off. Someone has to switch it on in Products, Campaign Promos.',
        lines: changed([
          { what: 'Value', from: '', to: rm(body.valueCenti) }, { what: 'Stock', from: '', to: String(body.stockTotal) }, { what: 'Minimum items', from: '', to: String(body.minPurchaseQty) },
          { what: 'Most per order', from: '', to: String(body.maxPerOrder) }, { what: 'Terms', from: '', to: body.terms },
        ]),
        calls: [{ method: 'POST', path: '/campaign-promos', body }],
      };
    },
  }),
  change({
    name: 'edit_voucher', title: 'Edit a voucher campaign', area: 'Voucher campaigns', who: MAINTAIN, may: opensMaintain,
    about: 'Changes a campaign\'s name, stock, limits or terms, or switches it off. Never its value, and never on.',
    hint: 'stock is the total ever issued, used ones included: to add 20 to a campaign of 50, send 70.',
    args: {
      campaign: z.string().trim().min(1).max(120).describe('The campaign, by its name'), name: z.string().trim().min(1).max(120).optional(), stock: stockArg.optional(),
      minimum_items: z.number().int().min(0).max(100).optional(), most_per_order: z.number().int().min(1).max(100).optional(), terms: z.string().max(8000).optional(),
      switch_off: z.boolean().optional().describe('true switches it off'),
    },
    plan: async (k, a) => {
      const c = pick(await campaigns(k), a.campaign, (x) => [x.name, x.id], 'campaign');
      const lines = changed([
        { what: 'Name', from: c.name, to: a.name ?? c.name }, { what: 'Stock', from: String(c.stockTotal), to: String(a.stock ?? c.stockTotal) },
        { what: 'Minimum items', from: String(c.minPurchaseQty), to: String(a.minimum_items ?? c.minPurchaseQty) },
        { what: 'Most per order', from: String(c.maxPerOrder), to: String(a.most_per_order ?? c.maxPerOrder) },
        { what: 'Terms', from: c.terms, to: a.terms ?? c.terms }, { what: 'Campaign', from: c.active ? 'On' : 'Off', to: a.switch_off || !c.active ? 'Off' : 'On' },
      ]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      if (a.stock !== undefined && a.stock < c.stockUsed) throw new Refusal(`${c.stockUsed} have been used already, so the stock cannot be below that.`);
      return {
        title: `Edit the voucher campaign ${c.name}`, lines, note: c.active && !a.switch_off ? 'This campaign is on, so the change counts at once.' : undefined,
        calls: [{
          method: 'PATCH', path: `/campaign-promos/${c.id}`,
          body: sent({ name: a.name, stockTotal: a.stock, minPurchaseQty: a.minimum_items, maxPerOrder: a.most_per_order, terms: a.terms, active: a.switch_off ? false : undefined }),
        }],
      };
    },
  }),
];

/* ── telling an app about them ────────────────────────────────────────────── */

/** A tool's arguments as JSON Schema: the few zod shapes used above, no more. */
export function jsonSchema(t: z.ZodTypeAny): Record<string, unknown> {
  const about = t.description ? { description: t.description } : {};
  if (t instanceof z.ZodOptional) return { ...jsonSchema(t.unwrap() as z.ZodTypeAny), ...about };
  if (t instanceof z.ZodString) return { type: 'string', ...about };
  if (t instanceof z.ZodNumber) return { type: t.isInt ? 'integer' : 'number', ...(t.minValue === null ? {} : { minimum: t.minValue }), ...(t.maxValue === null ? {} : { maximum: t.maxValue }), ...about };
  if (t instanceof z.ZodBoolean) return { type: 'boolean', ...about };
  if (t instanceof z.ZodEnum) return { type: 'string', enum: t.options as unknown, ...about };
  if (t instanceof z.ZodArray) return { type: 'array', items: jsonSchema(t.element as z.ZodTypeAny), ...about };
  if (t instanceof z.ZodObject) {
    const shape = t.shape as Record<string, z.ZodTypeAny>;
    const required = Object.keys(shape).filter((k) => !shape[k]!.isOptional());
    return { type: 'object', properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, jsonSchema(v)])), ...(required.length ? { required } : {}), additionalProperties: false, ...about };
  }
  throw new Error('This argument type has no JSON Schema here.');
}
