// ----------------------------------------------------------------------------
// /commission — the commission SCHEME: rates, salespeople, KPI rules, override
// ladder, and the frozen record of a closed payout period.
//
// Loo 2026-08-31: "我要直接废除掉 Houzs 那边的 commission 机制，所有的
// commission 机制只会在 POS 这边去算". This is the storage half of that. The
// ARITHMETIC is `@2990s/shared/hr-commission`; the CALCULATION runs in the POS,
// which is the only place that can read both this config and the Houzs orders.
//
// ── WHY IT IS NOT THE EXISTING /hr ROUTE ────────────────────────────────────
// That one is bound to `supabaseAuth` end to end: it reads `c.get('user').id`
// and runs on the RLS-scoped client. Its caller is the Backend portal, which
// still works and which nobody has asked to change. Retrofitting a second
// identity into it would put the live payroll page one mistake away from a
// regression, for no benefit. This route is the module that survives; /hr is
// legacy and can be retired with the Backend.
//
// ── AUTHORIZATION ───────────────────────────────────────────────────────────
// The caller is a POS tablet holding a HOUZS session, so the gate is Houzs's own
// answer: the bearer is replayed to Houzs `/auth/me` and checked for
// `scm.hr.read` (any GET) or `scm.hr.manage` (every write) — the keys Loo chose,
// enforced by the system that issues them. See lib/houzs-identity.ts for why
// this is NOT the Origin gate campaign-promos uses: that one's own header says
// "do not build anything financially load-bearing on top of it", and a
// commission rate is exactly that.
//
// Everything runs on the SERVICE-ROLE client, because no RLS policy can see a
// Houzs identity. So `toWire` and the zod schemas are the only things between
// these tables and the internet — whitelist columns, never spread a row.
//
// ── STORED IN CENTI, RATES IN BPS ───────────────────────────────────────────
// Integers, both. This file does no arithmetic on either; it stores and returns.
// ----------------------------------------------------------------------------

import { Hono, type Context } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../lib/complete-client';
import { z } from 'zod';
import {
  COMMISSION_ENGINE_VERSION, MAX_KPI_QTY_TIERS, qtyTiersError, sortedQtyTiers, type KpiQtyTier,
} from '@2990s/shared/hr-commission';
import {
  baselinesOf, carryLandsOn, lockRangeError, unlockRangeError,
  type LockedPeriod, type OrderBaseline,
} from '@2990s/shared/hr-commission-carry';
import {
  HR_MANAGE, HR_READ, callerHas, callerOf, type HouzsCaller,
} from '../lib/houzs-identity';
import type { Env, Variables } from '../env';

export const commission = new Hono<{ Bindings: Env; Variables: Variables }>();

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

const admin = (c: Ctx): SupabaseClient =>
  createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const issues = (e: z.ZodError) => e.issues.map((i) => ({ path: i.path, message: i.message }));

/* Up here, not beside the payout routes that also use it: the item-KPI schemas
   below are built at module load and read it then. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Resolve + authorise in one step. Every handler starts with this. */
async function gate(
  c: Ctx,
  perm: string,
): Promise<{ ok: true; caller: HouzsCaller } | { ok: false; res: Response }> {
  const r = await callerOf(c);
  if (!r.ok) {
    return { ok: false, res: c.json({ error: 'unauthenticated', reason: r.reason }, r.status) };
  }
  if (!callerHas(r.caller, perm)) {
    return {
      ok: false,
      res: c.json({ error: 'forbidden', reason: `missing ${perm}` }, 403),
    };
  }
  return { ok: true, caller: r.caller };
}

const readBody = async (c: Ctx): Promise<{ ok: true; body: unknown } | { ok: false; res: Response }> => {
  try {
    return { ok: true, body: await c.req.json() };
  } catch {
    return { ok: false, res: c.json({ error: 'invalid_json' }, 400) };
  }
};

/* ── config ───────────────────────────────────────────────────────────────── */

const CONFIG_SELECT =
  'base_bps, personal_kpi_threshold_centi, personal_kpi_bonus_bps, ' +
  'showroom_kpi_threshold_centi, showroom_kpi_bonus_bps, ' +
  'override_base_bps, override_kpi_bonus_bps, override_mode, updated_at';

const configToWire = (r: Record<string, unknown>) => ({
  baseBps: Number(r.base_bps),
  personalKpiThresholdCenti: Number(r.personal_kpi_threshold_centi),
  personalKpiBonusBps: Number(r.personal_kpi_bonus_bps),
  showroomKpiThresholdCenti: Number(r.showroom_kpi_threshold_centi),
  showroomKpiBonusBps: Number(r.showroom_kpi_bonus_bps),
  overrideBaseBps: Number(r.override_base_bps),
  overrideKpiBonusBps: Number(r.override_kpi_bonus_bps),
  overrideMode: String(r.override_mode ?? 'showroom'),
  updatedAt: r.updated_at ? String(r.updated_at) : undefined,
});

commission.get('/config', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_commission_config').select(CONFIG_SELECT).eq('id', 1).maybeSingle();
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  /* A missing config row is an ERROR, never a zeroed default. RM 0 is a
     legitimate commission (sold nothing); it must not also be how this module
     says "I do not know what the rates are". */
  if (!data) {
    return c.json(
      { error: 'config_missing', reason: 'No commission rate settings exist yet.' },
      409,
    );
  }
  return c.json({ config: configToWire(data as unknown as Record<string, unknown>) });
});

const configPatchSchema = z.object({
  baseBps: z.number().int().nonnegative().optional(),
  personalKpiThresholdCenti: z.number().int().nonnegative().optional(),
  personalKpiBonusBps: z.number().int().nonnegative().optional(),
  showroomKpiThresholdCenti: z.number().int().nonnegative().optional(),
  showroomKpiBonusBps: z.number().int().nonnegative().optional(),
  overrideBaseBps: z.number().int().nonnegative().optional(),
  overrideKpiBonusBps: z.number().int().nonnegative().optional(),
  overrideMode: z.enum(['showroom', 'chain']).optional(),
});

commission.patch('/config', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = configPatchSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const sb = admin(c);

  /* Switching TO chain mode with no ladder configured would hand every manager
     a RM 0 override and look exactly like a correct answer. Refuse at the door,
     so the config can never be left in a state the report cannot honour. */
  if (parsed.data.overrideMode === 'chain') {
    const { data, error } = await sb
      .from('hr_override_levels').select('id').eq('active', true).limit(1);
    if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
    if (!data || data.length === 0) {
      return c.json({
        error: 'no_override_levels',
        reason: 'Reporting-chain mode needs at least one override level configured, otherwise every manager would earn RM 0 override. Add the levels first, then switch the mode.',
      }, 409);
    }
  }

  const d = parsed.data;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.baseBps !== undefined) patch.base_bps = d.baseBps;
  if (d.personalKpiThresholdCenti !== undefined) patch.personal_kpi_threshold_centi = d.personalKpiThresholdCenti;
  if (d.personalKpiBonusBps !== undefined) patch.personal_kpi_bonus_bps = d.personalKpiBonusBps;
  if (d.showroomKpiThresholdCenti !== undefined) patch.showroom_kpi_threshold_centi = d.showroomKpiThresholdCenti;
  if (d.showroomKpiBonusBps !== undefined) patch.showroom_kpi_bonus_bps = d.showroomKpiBonusBps;
  if (d.overrideBaseBps !== undefined) patch.override_base_bps = d.overrideBaseBps;
  if (d.overrideKpiBonusBps !== undefined) patch.override_kpi_bonus_bps = d.overrideKpiBonusBps;
  if (d.overrideMode !== undefined) patch.override_mode = d.overrideMode;

  const { data, error } = await sb
    .from('hr_commission_config').update(patch).eq('id', 1).select(CONFIG_SELECT).maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'config_missing' }, 409);
  return c.json({ config: configToWire(data as unknown as Record<string, unknown>) });
});

/* ── salespeople on the scheme ────────────────────────────────────────────── */
/* staff_id and showroom_id hold HOUZS ids and carry NO foreign key — those rows
   live in another database (migration 0215). The names are snapshotted on write
   because there is nothing to join to, and because a payslip should keep saying
   what it said when it was approved. */

const PROFILE_SELECT =
  'id, staff_id, staff_name, staff_code, tier, showroom_id, showroom_name, active, counts_toward_group';

const profileToWire = (r: Record<string, unknown>) => ({
  id: String(r.id),
  staffId: String(r.staff_id),
  staffName: String(r.staff_name ?? ''),
  staffCode: String(r.staff_code ?? ''),
  tier: String(r.tier),
  showroomId: String(r.showroom_id),
  showroomName: String(r.showroom_name ?? ''),
  active: Boolean(r.active),
  // 0228. NOT NULL DEFAULT true; only an explicit false switches a person out.
  countsTowardGroup: r.counts_toward_group !== false,
});

commission.get('/profiles', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_salesperson_profiles').select(PROFILE_SELECT).order('staff_name');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ profiles: ((data ?? []) as unknown as Record<string, unknown>[]).map(profileToWire) });
});

const profileCreateSchema = z.object({
  staffId: z.string().min(1),
  staffName: z.string().default(''),
  staffCode: z.string().default(''),
  tier: z.enum(['sales', 'manager']).default('sales'),
  showroomId: z.string().min(1),
  showroomName: z.string().default(''),
  active: z.boolean().default(true),
  countsTowardGroup: z.boolean().default(true),
});

commission.post('/profiles', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = profileCreateSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const { data, error } = await admin(c)
    .from('hr_salesperson_profiles')
    .insert({
      staff_id: d.staffId, staff_name: d.staffName, staff_code: d.staffCode,
      tier: d.tier, showroom_id: d.showroomId, showroom_name: d.showroomName,
      active: d.active, counts_toward_group: d.countsTowardGroup,
    })
    .select(PROFILE_SELECT).single();
  if (error) {
    if (error.code === '23505') {
      return c.json({ error: 'duplicate_staff', reason: 'this salesperson is already on the scheme — edit their row instead' }, 409);
    }
    return c.json({ error: 'create_failed', reason: error.message }, 500);
  }
  return c.json({ profile: profileToWire(data as unknown as Record<string, unknown>) }, 201);
});

const profilePatchSchema = z.object({
  tier: z.enum(['sales', 'manager']).optional(),
  showroomId: z.string().min(1).optional(),
  showroomName: z.string().optional(),
  active: z.boolean().optional(),
  countsTowardGroup: z.boolean().optional(),
});

commission.patch('/profiles/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = profilePatchSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.tier !== undefined) patch.tier = d.tier;
  if (d.showroomId !== undefined) patch.showroom_id = d.showroomId;
  if (d.showroomName !== undefined) patch.showroom_name = d.showroomName;
  if (d.active !== undefined) patch.active = d.active;
  if (d.countsTowardGroup !== undefined) patch.counts_toward_group = d.countsTowardGroup;
  const { data, error } = await admin(c)
    .from('hr_salesperson_profiles').update(patch).eq('id', c.req.param('id'))
    .select(PROFILE_SELECT).maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_found' }, 404);
  return c.json({ profile: profileToWire(data as unknown as Record<string, unknown>) });
});

commission.delete('/profiles/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const { error } = await admin(c)
    .from('hr_salesperson_profiles').delete().eq('id', c.req.param('id'));
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── group target per showroom (0228, owner 2026-12-09 「A 每间自己设」) ──────
   A showroom with no row here is judged on the scheme target in the config. */

const TARGET_SELECT = 'showroom_id, showroom_name, threshold_centi, updated_by_name, updated_at';

const targetToWire = (r: Record<string, unknown>) => ({
  showroomId: String(r.showroom_id),
  showroomName: String(r.showroom_name ?? ''),
  thresholdCenti: Number(r.threshold_centi),
  updatedByName: r.updated_by_name ? String(r.updated_by_name) : null,
  updatedAt: r.updated_at ? String(r.updated_at) : null,
});

commission.get('/showroom-targets', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_showroom_targets').select(TARGET_SELECT).order('showroom_name');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ targets: ((data ?? []) as unknown as Record<string, unknown>[]).map(targetToWire) });
});

const targetPutSchema = z.object({
  showroomName: z.string().default(''),
  thresholdCenti: z.number().int().nonnegative(),
});

commission.put('/showroom-targets/:showroomId', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = targetPutSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const { data, error } = await admin(c)
    .from('hr_showroom_targets')
    .upsert({
      showroom_id: c.req.param('showroomId'),
      showroom_name: d.showroomName,
      threshold_centi: d.thresholdCenti,
      updated_by_name: g.caller.name || g.caller.email,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'showroom_id' })
    .select(TARGET_SELECT).single();
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ target: targetToWire(data as unknown as Record<string, unknown>) });
});

/** Back to the scheme target. */
commission.delete('/showroom-targets/:showroomId', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const { error } = await admin(c)
    .from('hr_showroom_targets').delete().eq('showroom_id', c.req.param('showroomId'));
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── delivery fees not collected (0235, owner's list 2026-12-23) ─────────────
   Taken off the order's product sales by the report; the order itself does not
   change. Read-only here: the list was confirmed order by order, and a row
   changes by migration, not by a click. */

const deductionToWire = (r: Record<string, unknown>) => ({
  docNo: String(r.so_doc_no),
  amountCenti: Number(r.amount_centi),
  reason: String(r.reason ?? ''),
});

commission.get('/delivery-fee-deductions', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_delivery_fee_deductions').select('so_doc_no, amount_centi, reason').order('so_doc_no');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ deductions: ((data ?? []) as unknown as Record<string, unknown>[]).map(deductionToWire) });
});

/** The orders of a close that owe a delivery fee deduction its rows do not show.
 *  An older copy of the report (a cached tablet, the ERP's own copy of this tab)
 *  does not know the list, and closing from it would lock undeducted figures. */
const missingDeductions = (rows: unknown[], owed: ReadonlySet<string>): string[] =>
  rows.flatMap((row) => {
    const orders = (row as { orders?: unknown } | null)?.orders;
    return Array.isArray(orders) ? orders : [];
  }).filter((o: { docNo?: unknown; carried?: unknown; deliveryFee?: unknown }) =>
    !o.carried && owed.has(String(o.docNo)) && !o.deliveryFee,
  ).map((o: { docNo?: unknown }) => String(o.docNo));

/** 0239 — an item KPI credited to one named order its rule does not reach. */
const CREDIT_SELECT = 'so_doc_no, kpi_item_id, staff_id, credited_on, reason';
const creditToWire = (r: Record<string, unknown>) => ({
  docNo: String(r.so_doc_no),
  kpiItemId: String(r.kpi_item_id),
  staffId: String(r.staff_id),
  creditedOn: String(r.credited_on ?? '').slice(0, 10),
  reason: String(r.reason ?? ''),
});

commission.get('/kpi-order-credits', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c).from('hr_kpi_order_credits').select(CREDIT_SELECT).order('so_doc_no');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ credits: ((data ?? []) as unknown as Record<string, unknown>[]).map(creditToWire) });
});

/** Whether a close's rows show the order a credit pays (missingDeductions'
 *  reason: an older copy of the report does not know the list). */
const showsCredit = (rows: unknown[], docNo: string): boolean => rows.some((row) => {
  const detail = (row as { kpiDetail?: unknown } | null)?.kpiDetail;
  return Array.isArray(detail) && detail.some((k: { orders?: unknown }) =>
    Array.isArray(k?.orders) && k.orders.some((o: { docNo?: unknown }) => o?.docNo === docNo));
});

/* ── item KPI rules ───────────────────────────────────────────────────────── */

const ITEM_KPI_SELECT =
  'id, flag_type, ref, refs, label, bonus_centi, qty_tiers, counts_as_revenue, effective_from, active';

/** Stored tiers back out, whitelisted field by field. sortedQtyTiers drops a
 *  malformed step, so a row edited by hand cannot reach the engine broken. */
const tiersToWire = (raw: unknown): KpiQtyTier[] =>
  sortedQtyTiers(Array.isArray(raw)
    ? raw.map((t) => ({
        aboveQty: Number((t as Record<string, unknown>)?.aboveQty),
        bonusCenti: Number((t as Record<string, unknown>)?.bonusCenti),
      }))
    : []);

const itemKpiToWire = (r: Record<string, unknown>) => ({
  id: String(r.id),
  flagType: String(r.flag_type),
  ref: String(r.ref),
  /* 0227 — everything the rule pays on; [] = just `ref`. */
  refs: Array.isArray(r.refs) ? (r.refs as unknown[]).map(String).filter(Boolean) : [],
  label: String(r.label ?? ''),
  bonusCenti: Number(r.bonus_centi ?? 0),
  /* 0227 — quantity steps above bonusCenti; [] = flat. */
  qtyTiers: tiersToWire(r.qty_tiers),
  /* THE 2026-08-31 OPTION. False = the original rule (earn the fixed amount
     INSTEAD of the percentage on the flagged portion). True = earn both. */
  countsAsRevenue: Boolean(r.counts_as_revenue),
  /* 0226 — YYYY-MM-DD or null (= always applied). */
  effectiveFrom: (r.effective_from as string | null) ?? null,
  active: Boolean(r.active),
});

commission.get('/item-kpi', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_item_kpi').select(ITEM_KPI_SELECT).order('created_at');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ items: ((data ?? []) as unknown as Record<string, unknown>[]).map(itemKpiToWire) });
});

/* 2990-0075 (YH 2026-12-07, "B2: Houzs reads 2990"): the POS My orders tile is
   computed by Houzs /api/pos/sales-stats, which carves "KPI item sales revenue"
   out of goods. It must use THESE rules, the ones OPEX Commission pays on. Houzs
   calls this server to server, replaying the salesperson's own bearer, so the
   gate is "a signed-in Houzs member", not scm.hr.read — a salesperson has no HR
   permission. It therefore returns only what the carve-out needs: no bonus
   amounts, no tiers, no labels.
   `deliveryFeesNotCollected` (owner 2026-12-30: My orders must say what the
   Commission report says) goes in the same answer, so the tile still costs Houzs
   one call: what comes off which order's product sales, without the reason. */
commission.get('/item-kpi/tile', async (c) => {
  const r = await callerOf(c);
  if (!r.ok) return c.json({ error: 'unauthenticated', reason: r.reason }, r.status);
  const sb = admin(c);
  const [{ data, error }, fees] = await Promise.all([
    sb.from('hr_item_kpi').select('flag_type, ref, refs, counts_as_revenue, effective_from')
      .eq('active', true).order('created_at'),
    sb.from('hr_delivery_fee_deductions').select('so_doc_no, amount_centi').order('so_doc_no'),
  ]);
  const failed = error ?? fees.error;
  if (failed) return c.json({ error: 'fetch_failed', reason: failed.message }, 500);
  return c.json({
    rules: ((data ?? []) as unknown as Record<string, unknown>[]).map((k) => ({
      flagType: String(k.flag_type),
      refs: Array.isArray(k.refs) && k.refs.length > 0 ? (k.refs as unknown[]).map(String) : [String(k.ref)],
      countsAsRevenue: Boolean(k.counts_as_revenue),
      effectiveFrom: (k.effective_from as string | null) ?? null,
    })),
    deliveryFeesNotCollected: ((fees.data ?? []) as unknown as Record<string, unknown>[]).map((f) => ({
      docNo: String(f.so_doc_no),
      amountCenti: Number(f.amount_centi),
    })),
  });
});

const FLAG_TYPES = ['product', 'category', 'fabric', 'special'] as const;

/* The shape of one step. Whether a LADDER is sound — ascending, each step
   paying more than the one below — is qtyTiersError's call, the same function
   the Setup form explains with, so the two can never disagree about a rule. */
const qtyTiersSchema = z.array(z.object({
  aboveQty: z.number().int().min(1).max(100_000),
  bonusCenti: z.number().int().positive(),
})).max(MAX_KPI_QTY_TIERS);

/* Start date — YYYY-MM-DD, or null for "every order ever". */
const effectiveFromSchema = z.string().regex(ISO_DATE).nullable();

const itemKpiCreateSchema = z.object({
  flagType: z.enum(FLAG_TYPES),
  ref: z.string().min(1),
  /* A named series over several library ids. Trimmed and de-duplicated below;
     [] = just `ref`. */
  refs: z.array(z.string().trim().min(1)).max(100).default([]),
  label: z.string().default(''),
  bonusCenti: z.number().int().nonnegative(),
  qtyTiers: qtyTiersSchema.default([]),
  countsAsRevenue: z.boolean().default(false),
  effectiveFrom: effectiveFromSchema.default(null),
  active: z.boolean().default(true),
});

const tiersRefusal = (c: Ctx, reason: string) =>
  c.json({ error: 'invalid_tiers', reason }, 400);

commission.post('/item-kpi', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = itemKpiCreateSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const tiersWrong = qtyTiersError(d.bonusCenti, d.qtyTiers);
  if (tiersWrong) return tiersRefusal(c, tiersWrong);
  const { data, error } = await admin(c)
    .from('hr_item_kpi')
    .insert({
      flag_type: d.flagType, ref: d.ref, refs: [...new Set(d.refs)], label: d.label,
      bonus_centi: d.bonusCenti, qty_tiers: sortedQtyTiers(d.qtyTiers),
      counts_as_revenue: d.countsAsRevenue, effective_from: d.effectiveFrom, active: d.active,
    })
    .select(ITEM_KPI_SELECT).single();
  if (error) return c.json({ error: 'create_failed', reason: error.message }, 500);
  return c.json({ item: itemKpiToWire(data as unknown as Record<string, unknown>) }, 201);
});

const itemKpiPatchSchema = z.object({
  label: z.string().optional(),
  bonusCenti: z.number().int().nonnegative().optional(),
  qtyTiers: qtyTiersSchema.optional(),
  countsAsRevenue: z.boolean().optional(),
  effectiveFrom: effectiveFromSchema.optional(),
  active: z.boolean().optional(),
});

/* `flagType`, `ref` and `refs` are deliberately not patchable: repointing a
   rule in place silently re-aims an existing bonus at a different product.
   Delete and re-add, so the change is visible as one. The amounts, the tiers
   and the start date ARE editable — like a rate, they move every open
   period's figures, which the Setup screen says. */
commission.patch('/item-kpi/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = itemKpiPatchSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const sb = admin(c);

  /* A ladder is judged against the base it sits on, so changing EITHER half
     re-checks the pair — a base raised above its first step would otherwise
     leave a rule where selling more pays less. */
  if (d.bonusCenti !== undefined || d.qtyTiers !== undefined) {
    const { data: cur, error: curErr } = await sb
      .from('hr_item_kpi').select('bonus_centi, qty_tiers').eq('id', c.req.param('id')).maybeSingle();
    if (curErr) return c.json({ error: 'fetch_failed', reason: curErr.message }, 500);
    if (!cur) return c.json({ error: 'not_found' }, 404);
    const row = cur as unknown as Record<string, unknown>;
    const tiersWrong = qtyTiersError(
      d.bonusCenti ?? Number(row.bonus_centi ?? 0),
      d.qtyTiers ?? tiersToWire(row.qty_tiers),
    );
    if (tiersWrong) return tiersRefusal(c, tiersWrong);
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.label !== undefined) patch.label = d.label;
  if (d.bonusCenti !== undefined) patch.bonus_centi = d.bonusCenti;
  if (d.qtyTiers !== undefined) patch.qty_tiers = sortedQtyTiers(d.qtyTiers);
  if (d.countsAsRevenue !== undefined) patch.counts_as_revenue = d.countsAsRevenue;
  if (d.effectiveFrom !== undefined) patch.effective_from = d.effectiveFrom;
  if (d.active !== undefined) patch.active = d.active;
  const { data, error } = await sb
    .from('hr_item_kpi').update(patch).eq('id', c.req.param('id'))
    .select(ITEM_KPI_SELECT).maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_found' }, 404);
  return c.json({ item: itemKpiToWire(data as unknown as Record<string, unknown>) });
});

commission.delete('/item-kpi/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const { error } = await admin(c).from('hr_item_kpi').delete().eq('id', c.req.param('id'));
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── chain-mode override ladder ───────────────────────────────────────────── */

const LEVEL_SELECT = 'id, level, rate_bps, label, active';

const levelToWire = (r: Record<string, unknown>) => ({
  id: String(r.id),
  level: Number(r.level),
  rateBps: Number(r.rate_bps ?? 0),
  label: String(r.label ?? ''),
  active: Boolean(r.active),
});

commission.get('/override-levels', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_override_levels').select(LEVEL_SELECT).order('level');
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ levels: ((data ?? []) as unknown as Record<string, unknown>[]).map(levelToWire) });
});

const levelCreateSchema = z.object({
  level: z.number().int().min(1),
  rateBps: z.number().int().nonnegative(),
  label: z.string().default(''),
  active: z.boolean().default(true),
});

commission.post('/override-levels', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = levelCreateSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const { data, error } = await admin(c)
    .from('hr_override_levels')
    .insert({ level: d.level, rate_bps: d.rateBps, label: d.label, active: d.active })
    .select(LEVEL_SELECT).single();
  if (error) {
    // UNIQUE (level): two rows for level 2 would make "the level 2 rate"
    // ambiguous, i.e. a payout nobody can predict.
    if (error.code === '23505') {
      return c.json({ error: 'duplicate_level', reason: 'this level already has a rate — edit it instead' }, 409);
    }
    return c.json({ error: 'create_failed', reason: error.message }, 500);
  }
  return c.json({ level: levelToWire(data as unknown as Record<string, unknown>) }, 201);
});

/* `level` itself is NOT patchable — renumbering a rung in place silently
   repoints an existing rate at a different set of people. */
const levelPatchSchema = z.object({
  rateBps: z.number().int().nonnegative().optional(),
  label: z.string().optional(),
  active: z.boolean().optional(),
});

commission.patch('/override-levels/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = levelPatchSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.rateBps !== undefined) patch.rate_bps = d.rateBps;
  if (d.label !== undefined) patch.label = d.label;
  if (d.active !== undefined) patch.active = d.active;
  const { data, error } = await admin(c)
    .from('hr_override_levels').update(patch).eq('id', c.req.param('id'))
    .select(LEVEL_SELECT).maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_found' }, 404);
  return c.json({ level: levelToWire(data as unknown as Record<string, unknown>) });
});

commission.delete('/override-levels/:id', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const { error } = await admin(c).from('hr_override_levels').delete().eq('id', c.req.param('id'));
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

/* ── payout periods ───────────────────────────────────────────────────────── */
/* A period recomputes from CURRENT rates every time it is opened, so editing one
   rate silently rewrites every past payout. Closing a period stores the rows as
   they stood; the report then SERVES them instead of recomputing.
   ⚠️ rows_json is CLIENT-AUTHORED — the calculation runs in the POS, because
   that is the only place the Houzs orders can be read. What is frozen here is
   therefore a record of WHAT THE APPROVER WAS LOOKING AT, which is what a
   payout approval is. It is evidence, not an independent derivation. */

const PERIOD_SELECT =
  'id, period_from, period_to, revision, status, engine_version, total_centi, row_count, ' +
  'rows_json, closed_by_name, closed_at, reopened_by_name, reopened_at, reopen_reason';

const periodToWire = (r: Record<string, unknown>) => ({
  id: String(r.id),
  from: String(r.period_from),
  to: String(r.period_to),
  revision: Number(r.revision ?? 1),
  status: String(r.status),
  engineVersion: String(r.engine_version ?? ''),
  totalCenti: Number(r.total_centi ?? 0),
  rowCount: Number(r.row_count ?? 0),
  rows: Array.isArray(r.rows_json) ? r.rows_json : [],
  closedByName: r.closed_by_name ? String(r.closed_by_name) : null,
  closedAt: r.closed_at ? String(r.closed_at) : null,
  reopenedByName: r.reopened_by_name ? String(r.reopened_by_name) : null,
  reopenedAt: r.reopened_at ? String(r.reopened_at) : null,
  reopenReason: r.reopen_reason ? String(r.reopen_reason) : null,
});

commission.get('/payout/periods', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const from = c.req.query('from');
  const to = c.req.query('to');
  let q = admin(c).from('hr_payout_periods').select(PERIOD_SELECT)
    .order('period_from', { ascending: false }).limit(60);
  // Both bounds or neither — a half-specified range would silently widen.
  if (from && to && ISO_DATE.test(from) && ISO_DATE.test(to)) {
    q = q.eq('period_from', from).eq('period_to', to);
  }
  const { data, error } = await q;
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  return c.json({ periods: ((data ?? []) as unknown as Record<string, unknown>[]).map(periodToWire) });
});

/* ── locks and what they recorded (v5, owner 2026-12-09) ────────────────────
   「当我确定完并锁定后，他们后续的改动只能 catch 在下个月」, his pick A: a change
   made after a lock counts as sales of the next open period. A lock records
   what each order put into the payout (orders_json); the next period pays the
   difference between that and the order today (@2990s/shared/hr-commission-carry).
   So locks go in order, and only the latest one can be undone. */

const baselineSchema = z.object({
  docNo: z.string().min(1),
  staffId: z.string().min(1),
  goodsCenti: z.number().int(),
  excludedCenti: z.number().int().nonnegative(),
  kpiUnits: z.record(z.string(), z.number().int()),
}).strict();

/** Locks taken before v5 recorded no orders. They still fix the lock order, but
 *  nothing is carried from them: a change to one of their orders would look like
 *  an order never paid, and be paid twice. */
const RECORDS_ORDERS = (engineVersion: unknown): boolean =>
  !['', 'v1', 'v2', 'v3', 'v4'].includes(String(engineVersion ?? ''));

type LockRow = { period_from: string; period_to: string; revision: number; status: string; engine_version: string };

/** Every lock that holds today, oldest first. */
const liveLocks = (rows: LockRow[]): LockRow[] =>
  rows.filter((r) => r.status === 'CLOSED')
    .sort((a, b) => String(a.period_to).localeCompare(String(b.period_to)));

const rangeOf = (r: Pick<LockRow, 'period_from' | 'period_to'>) =>
  ({ from: String(r.period_from), to: String(r.period_to) });

/** What the next open period compares orders with: each order's latest recorded
 *  figures, the period they land in, and the dates whose orders to re-read. */
commission.get('/payout/locked', async (c) => {
  const g = await gate(c, HR_READ);
  if (!g.ok) return g.res;
  const { data, error } = await admin(c)
    .from('hr_payout_periods')
    .select('period_from, period_to, revision, status, engine_version, orders_json')
    .eq('status', 'CLOSED')
    .order('period_to', { ascending: true });
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  const rows = liveLocks((data ?? []) as unknown as (LockRow & { orders_json: unknown })[]) as (LockRow & { orders_json: unknown })[];

  const recorded: LockedPeriod[] = [];
  for (const r of rows) {
    if (!RECORDS_ORDERS(r.engine_version)) continue;
    const parsed = z.array(baselineSchema).safeParse(r.orders_json);
    /* A record that cannot be read is an error, never "no orders": with no
       record every order of that period would be carried, and paid again. */
    if (!parsed.success) {
      return c.json({ error: 'lock_unreadable', reason: `the lock of ${r.period_from} to ${r.period_to} cannot be read` }, 500);
    }
    recorded.push({ ...rangeOf(r), orders: parsed.data as OrderBaseline[] });
  }

  return c.json({
    landsOn: carryLandsOn(rows.map(rangeOf)),
    locks: rows.map(rangeOf),
    /* The orders to re-read: every date the recording locks cover. They are
       consecutive (lockRangeError), so this is one range. */
    readFrom: recorded[0]?.from ?? null,
    readTo: recorded[recorded.length - 1]?.to ?? null,
    baselines: [...baselinesOf(recorded).values()],
  });
});

const closeSchema = z.object({
  from: z.string().regex(ISO_DATE),
  to: z.string().regex(ISO_DATE),
  totalCenti: z.number().int(),
  rows: z.array(z.unknown()),
  /* What each order put into this payout — this period's own orders and the
     older ones whose change it carried. Required: a v5 lock without it would
     make the next period pay every one of these orders again. */
  orders: z.array(baselineSchema),
});

commission.post('/payout/close', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = closeSchema.safeParse(b.body);
  if (!parsed.success) return c.json({ error: 'validation_failed', issues: issues(parsed.error) }, 400);
  const d = parsed.data;
  if (d.to < d.from) return c.json({ error: 'invalid_range', reason: 'the To date is before the From date' }, 400);
  const docNos = new Set(d.orders.map((o) => o.docNo));
  if (docNos.size !== d.orders.length) {
    return c.json({ error: 'duplicate_order', reason: 'an order is listed twice in the lock' }, 400);
  }

  const sb = admin(c);
  const all = await sb.from('hr_payout_periods')
    .select('period_from, period_to, revision, status, engine_version')
    .order('period_to', { ascending: false });
  if (all.error) return c.json({ error: 'fetch_failed', reason: all.error.message }, 500);
  const periods = (all.data ?? []) as unknown as LockRow[];
  const locks = liveLocks(periods);
  if (locks.some((r) => r.period_from === d.from && r.period_to === d.to)) {
    return c.json({ error: 'already_closed', reason: 'this period is already closed — reopen it first' }, 409);
  }
  const outOfOrder = lockRangeError(locks.map(rangeOf), d.from, d.to);
  if (outOfOrder) return c.json({ error: 'out_of_order', reason: outOfOrder }, 409);

  const owed = await sb.from('hr_delivery_fee_deductions').select('so_doc_no');
  if (owed.error) return c.json({ error: 'fetch_failed', reason: owed.error.message }, 500);
  const undeducted = missingDeductions(d.rows, new Set(
    ((owed.data ?? []) as unknown as Record<string, unknown>[]).map((r) => String(r.so_doc_no)),
  ));
  if (undeducted.length > 0) {
    return c.json({
      error: 'delivery_fee_not_deducted',
      reason: `these figures leave out the delivery fee deduction of ${undeducted.join(', ')} — refresh the Commission page in the POS and close from there`,
    }, 409);
  }

  const credited = await sb.from('hr_kpi_order_credits').select(CREDIT_SELECT);
  if (credited.error) return c.json({ error: 'fetch_failed', reason: credited.error.message }, 500);
  const uncredited = ((credited.data ?? []) as unknown as Record<string, unknown>[]).map(creditToWire)
    .filter((k) => k.creditedOn >= d.from && k.creditedOn <= d.to && !showsCredit(d.rows, k.docNo))
    .map((k) => k.docNo);
  if (uncredited.length > 0) {
    return c.json({
      error: 'kpi_credit_missing',
      reason: `these figures leave out the KPI credit of ${uncredited.join(', ')} — refresh the Commission page in the POS and close from there`,
    }, 409);
  }

  /* Revision counts every closure this range has ever had, INCLUDING reopened
     ones, so a re-close after a reopen is visibly the second version rather
     than looking like the first. */
  const revision = periods
    .filter((r) => r.period_from === d.from && r.period_to === d.to)
    .reduce((m, r) => Math.max(m, Number(r.revision ?? 0)), 0) + 1;

  const { data, error } = await sb
    .from('hr_payout_periods')
    .insert({
      period_from: d.from, period_to: d.to, revision, status: 'CLOSED',
      engine_version: COMMISSION_ENGINE_VERSION,
      total_centi: d.totalCenti, row_count: d.rows.length, rows_json: d.rows,
      orders_json: d.orders,
      closed_by_name: g.caller.name || g.caller.email,
      closed_at: new Date().toISOString(),
    })
    .select(PERIOD_SELECT).single();
  if (error) {
    // The partial unique index: at most one CLOSED period per range.
    if (error.code === '23505') {
      return c.json({ error: 'already_closed', reason: 'this period is already closed — reopen it first' }, 409);
    }
    return c.json({ error: 'close_failed', reason: error.message }, 500);
  }
  return c.json({ closed: periodToWire(data as unknown as Record<string, unknown>) }, 201);
});

const reopenSchema = z.object({
  from: z.string().regex(ISO_DATE),
  to: z.string().regex(ISO_DATE),
  reason: z.string().min(1),
});

commission.post('/payout/reopen', async (c) => {
  const g = await gate(c, HR_MANAGE);
  if (!g.ok) return g.res;
  const b = await readBody(c);
  if (!b.ok) return b.res;
  const parsed = reopenSchema.safeParse(b.body);
  if (!parsed.success) {
    return c.json({
      error: 'validation_failed',
      reason: 'Reopening a closed period needs a stated reason — it is what later explains why an approved figure was allowed to move.',
      issues: issues(parsed.error),
    }, 400);
  }
  const d = parsed.data;
  const sb = admin(c);
  const live = await sb.from('hr_payout_periods')
    .select('period_from, period_to, revision, status, engine_version')
    .eq('status', 'CLOSED');
  if (live.error) return c.json({ error: 'fetch_failed', reason: live.error.message }, 500);
  /* Only the latest: the lock after it compared its orders with this one's
     record, so undoing this one under it would pay those changes twice. */
  const blocked = unlockRangeError(liveLocks((live.data ?? []) as unknown as LockRow[]).map(rangeOf), d.from, d.to);
  if (blocked) return c.json({ error: 'cannot_reopen', reason: blocked }, 409);

  /* The row is KEPT, flipped to REOPENED rather than deleted: it is the record
     that this range was once approved at these figures, and deleting it would
     erase the only evidence of the approval being undone. */
  const { data, error } = await sb
    .from('hr_payout_periods')
    .update({
      status: 'REOPENED',
      reopened_by_name: g.caller.name || g.caller.email,
      reopened_at: new Date().toISOString(),
      reopen_reason: d.reason,
    })
    .eq('period_from', d.from).eq('period_to', d.to).eq('status', 'CLOSED')
    .select(PERIOD_SELECT).maybeSingle();
  if (error) return c.json({ error: 'reopen_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_closed', reason: 'this period is not closed' }, 409);
  return c.json({ reopened: periodToWire(data as unknown as Record<string, unknown>) });
});
