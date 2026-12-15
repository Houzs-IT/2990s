// ----------------------------------------------------------------------------
// staff-gate.ts — server-side role gates for routes that run on `supabaseAuth`.
//
// Security audit 2026-12-15 (S2990-04, S2990-05). Most of this API relied on RLS
// for authorisation, and for the money and cost tables there was none worth the
// name (no RLS at all, or `USING (true)`). The role tiers below are the ONE
// place the API names them; migrations 0230/0231 enforce the same tiers in the
// database, so a direct PostgREST call and an API call get the same answer.
//
// Tiers (StaffRole enum, packages/db/src/schema.ts):
//   POS selling roles  sales, sales_executive, outlet_manager, master_account
//                      — the Backend already confines them to the SO module
//                      (apps/backend/src/lib/auth.tsx POS_ONLY_ROLES). They
//                      never see cost or margin and never touch finance.
//   Back office        coordinator, showroom_lead, finance, admin,
//                      super_admin, sales_director — an explicit list, so an
//                      unknown role is treated as the most restricted.
//   Procurement        coordinator, showroom_lead, finance, admin, super_admin
//                      — writes POs, GRNs, PIs, stock transfers/takes.
//   Finance            finance, admin, super_admin — journal entries, payment
//                      vouchers, manual GL posting.
//   Stock adjust       coordinator, finance, admin, super_admin.
//
// The role is read with the CALLER's own client (RLS: staff_select_authenticated
// lets any active staff read staff rows), only `role, active`, so it never
// touches the hidden pin_hash column (0232).
// ----------------------------------------------------------------------------
import type { Context, MiddlewareHandler } from 'hono';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env, Variables } from '../env';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export const POS_SELLING_ROLES: ReadonlySet<string> = new Set([
  'sales', 'sales_executive', 'outlet_manager', 'master_account',
]);
export const PROCUREMENT_ROLES: ReadonlySet<string> = new Set([
  'coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin',
]);
export const FINANCE_ROLES: ReadonlySet<string> = new Set(['finance', 'admin', 'super_admin']);
export const STOCK_ADJUST_ROLES: ReadonlySet<string> = new Set([
  'coordinator', 'finance', 'admin', 'super_admin',
]);

/** Back office roles, listed explicitly so an unknown or future role fails
 *  CLOSED (review of #890, NIT) — it must be added here on purpose. */
export const BACK_OFFICE_ROLES: ReadonlySet<string> = new Set([
  'sales_director', 'coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin',
]);

/** Back office = one of BACK_OFFICE_ROLES (never a POS selling role). */
export const isBackOffice = (role: string | null | undefined): boolean =>
  !!role && BACK_OFFICE_ROLES.has(role);

/** May this role see cost price, cost totals and margin? (S2990-05) */
export const canSeeCost = isBackOffice;

export type RoleCheck = ReadonlySet<string> | ((role: string) => boolean);
const passes = (role: string, allowed: RoleCheck): boolean =>
  typeof allowed === 'function' ? allowed(role) : allowed.has(role);

/** The caller's active staff role, or null (no row, inactive, or lookup error). */
export async function callerRole(c: Ctx): Promise<string | null> {
  const userId = c.get('user')?.id;
  const sb = c.get('supabase');
  if (!userId || !sb) return null;
  try {
    const { data, error } = await sb
      .from('staff').select('role, active').eq('id', userId).maybeSingle();
    if (error || !data) return null;
    const row = data as { role?: unknown; active?: unknown };
    return row.active === true && typeof row.role === 'string' ? row.role : null;
  } catch {
    // Unknown is "not allowed": every caller of this treats null as the
    // most restricted answer.
    return null;
  }
}

/** Refuse unless the caller is active staff whose role passes `allowed`. */
export async function requireStaffRole(
  c: Ctx,
  allowed: RoleCheck,
  reason: string,
): Promise<{ ok: true; role: string } | { ok: false; res: Response }> {
  const role = await callerRole(c);
  if (!role) return { ok: false, res: c.json({ error: 'forbidden', reason: 'no_active_staff' }, 403) };
  if (!passes(role, allowed)) return { ok: false, res: c.json({ error: 'forbidden', reason }, 403) };
  return { ok: true, role };
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Router-level gate. `read` applies to GET/HEAD, `write` to everything else.
 *  Mount AFTER supabaseAuth. Pass `null` to leave a side ungated. */
export function staffRoleGate(
  read: RoleCheck | null,
  write: RoleCheck | null,
  reason: string,
): MiddlewareHandler<{ Bindings: Env; Variables: Variables }> {
  return async (c, next) => {
    const allowed = WRITE_METHODS.has(c.req.method) ? write : read;
    if (allowed) {
      const g = await requireStaffRole(c, allowed, reason);
      if (!g.ok) return g.res;
    }
    await next();
  };
}

/** Service-role client for SYSTEM postings (auto GL on SI/PI confirm, edit or
 *  cancel). Those run on behalf of a caller who has already passed the route's
 *  own role gate, but who is not themselves allowed to write the GL directly —
 *  0231 restricts journal_entries to the finance tier. Never hand this to a
 *  handler that has not gated its caller first. */
export const ledgerClient = (c: Ctx): SupabaseClient =>
  createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/** Service-role client for a write the route has ALREADY authorised that RLS
 *  reserves for a higher tier — e.g. removing a sales-order line for a seller
 *  (RLS: SO deletes are back office only, review of #890 S2). Same client as
 *  ledgerClient; the separate name says why it is used. */
export const systemClient = ledgerClient;

/** Return a copy of `row` without the named keys. */
export const omitKeys = <T extends Record<string, unknown>>(row: T, keys: readonly string[]): T => {
  const out: Record<string, unknown> = { ...row };
  for (const k of keys) delete out[k];
  return out as T;
};

/** A response key that carries cost or margin (unit_cost_centi, line_margin_centi,
 *  total_cost_centi, mattress_sofa_cost_centi, margin_pct_basis, unitCostCenti,
 *  cost_price_sen, …). Every such key in this API is cost-side — checked
 *  2026-12-15 across the SO / DO / SI / DR / consignment / report routes. */
export const isCostKey = (k: string): boolean => /cost|margin/i.test(k);

/** Deep copy of `v` with every cost/margin key removed. */
export const stripCostDeep = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(stripCostDeep);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!isCostKey(k)) out[k] = stripCostDeep(x);
    }
    return out;
  }
  return v;
};

/** Router middleware (mount AFTER supabaseAuth): for a caller who may not see
 *  cost (S2990-05), remove every cost/margin key from a JSON response. One
 *  choke point per router instead of one edit per handler, so a new handler
 *  that returns `select('*')` cannot reintroduce the leak. */
export const redactCostForSellers = (): MiddlewareHandler<{ Bindings: Env; Variables: Variables }> =>
  async (c, next) => {
    await next();
    if (!(c.res.headers.get('content-type') ?? '').includes('application/json')) return;
    if (!c.get('user')) return;
    if (canSeeCost(await callerRole(c))) return;
    let body: unknown;
    try { body = await c.res.clone().json(); } catch { return; }
    const { status } = c.res;
    const headers = new Headers(c.res.headers);
    headers.delete('content-length');
    // Drop the old response first so Hono's setter does not merge its headers
    // (including a stale content-length) back onto the redacted one.
    c.res = undefined as unknown as Response;
    c.res = new Response(JSON.stringify(stripCostDeep(body)), { status, headers });
  };
