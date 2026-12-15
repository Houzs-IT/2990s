#!/usr/bin/env node
/**
 * verify-security-migrations.mjs — prove 0229–0233 (security audit 2026-12-15
 * and the review of #890) do what they claim, against a LOCAL or STAGING
 * Postgres that has them applied.
 *
 *   VERIFY_DATABASE_URL=postgres://… node packages/db/scripts/verify-security-migrations.mjs
 *   # a hosted Supabase project additionally needs:  VERIFY_TARGET=staging
 *
 * SAFE BY CONSTRUCTION
 *   · Everything runs inside ONE transaction that is always ROLLED BACK — the
 *     test staff rows it creates never commit, and nothing else is written.
 *   · It refuses the production project ref outright, and refuses ANY
 *     *.supabase.co / *.supabase.com / pooler host unless VERIFY_TARGET=staging
 *     says, on purpose, that the target is the staging project.
 *   · It needs a role that may SET ROLE anon / authenticated / service_role
 *     (the `postgres` user on Supabase, or a superuser locally).
 *
 * Exit code 0 = every check passed; 1 = at least one failed (each is printed).
 */
import pg from 'pg';
import crypto from 'node:crypto';

const PROD_REF = 'dolvxrchzbnqvahocwsu';
const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error('Set VERIFY_DATABASE_URL to a local or staging database.');
  process.exit(2);
}
if (url.includes(PROD_REF)) {
  console.error('Refusing to run against the production project. Use local or staging.');
  process.exit(2);
}
if (/supabase\.(co|com)\b|pooler\.supabase/i.test(url) && process.env.VERIFY_TARGET !== 'staging') {
  console.error('This is a hosted Supabase database. Set VERIFY_TARGET=staging if, and only if, it is the staging project.');
  process.exit(2);
}

// table: [read, write, delete] tiers (0230, 0231)
const RLS_TABLES = {
  mfg_sales_orders: ['active', 'active', 'office'], mfg_sales_order_items: ['active', 'active', 'office'],
  so_amendments: ['active', 'active', 'office'], so_amendment_lines: ['active', 'active', 'office'],
  so_revisions: ['active', 'active', 'office'],
  delivery_orders: ['active', 'office', 'office'], delivery_order_items: ['active', 'office', 'office'],
  sales_invoices: ['active', 'office', 'office'], sales_invoice_items: ['active', 'office', 'office'],
  delivery_returns: ['active', 'office', 'office'], delivery_return_items: ['active', 'office', 'office'],
  consignment_orders: ['active', 'office', 'office'], consignment_order_items: ['active', 'office', 'office'],
  consignment_notes: ['active', 'office', 'office'], consignment_note_items: ['active', 'office', 'office'],
  mfg_products: ['active', 'office', 'office'], product_models: ['active', 'office', 'office'],
  product_dept_configs: ['active', 'office', 'office'], fabrics: ['active', 'office', 'office'],
  fabric_trackings: ['active', 'office', 'office'], maintenance_config_history: ['active', 'office', 'office'],
  sofa_combo_pricing: ['active', 'office', 'office'], sofa_quick_picks: ['active', 'office', 'office'],
  master_price_history: ['office', 'office', 'office'], supplier_material_bindings: ['office', 'office', 'office'],
  purchase_order_items: ['office', 'procure', 'procure'], po_revisions: ['office', 'procure', 'procure'],
  grns: ['office', 'procure', 'procure'], grn_items: ['office', 'procure', 'procure'],
  purchase_invoices: ['office', 'procure', 'procure'], purchase_invoice_items: ['office', 'procure', 'procure'],
  stock_transfers: ['office', 'procure', 'procure'], stock_transfer_lines: ['office', 'procure', 'procure'],
  stock_takes: ['office', 'procure', 'procure'], stock_take_lines: ['office', 'procure', 'procure'],
  // 0231
  accounts: ['office', 'finance', 'finance'], journal_entries: ['office', 'finance', 'finance'],
  journal_entry_lines: ['office', 'finance', 'finance'], payment_vouchers: ['office', 'finance', 'finance'],
  payment_voucher_lines: ['office', 'finance', 'finance'], pv_allocations: ['office', 'finance', 'finance'],
  customer_credits: ['active', 'finance', 'finance'],
  inventory_movements: ['active', 'office', 'office'], inventory_lots: ['active', 'office', 'office'],
  inventory_lot_consumptions: ['office', 'office', 'office'],
  mfg_sales_order_payments: ['active', 'active', 'office'],
  delivery_order_payments: ['active', 'office', 'office'], sales_invoice_payments: ['active', 'office', 'office'],
  consignment_sales_order_payments: ['active', 'office', 'office'],
  consignment_delivery_order_payments: ['active', 'office', 'office'],
  consignment_sales_orders: ['active', 'office', 'office'], consignment_sales_order_items: ['active', 'office', 'office'],
  consignment_delivery_orders: ['active', 'office', 'office'], consignment_delivery_order_items: ['active', 'office', 'office'],
  consignment_delivery_returns: ['active', 'office', 'office'], consignment_delivery_return_items: ['active', 'office', 'office'],
  mfg_so_price_overrides: ['active', 'office', 'office'],
  purchase_returns: ['office', 'procure', 'procure'], purchase_return_items: ['office', 'procure', 'procure'],
  purchase_consignment_orders: ['office', 'procure', 'procure'], purchase_consignment_order_items: ['office', 'procure', 'procure'],
  purchase_consignment_receives: ['office', 'procure', 'procure'], purchase_consignment_receive_items: ['office', 'procure', 'procure'],
  purchase_consignment_returns: ['office', 'procure', 'procure'], purchase_consignment_return_items: ['office', 'procure', 'procure'],
};
const TIER = {
  active: () => true,
  office: (r) => ['sales_director', 'coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin'].includes(r),
  procure: (r) => ['coordinator', 'showroom_lead', 'finance', 'admin', 'super_admin'].includes(r),
  finance: (r) => ['finance', 'admin', 'super_admin'].includes(r),
};
const ROLES = ['sales', 'sales_executive', 'outlet_manager', 'master_account', 'sales_director',
  'showroom_lead', 'coordinator', 'finance', 'admin', 'super_admin'];

const db = new pg.Client({ connectionString: url });
let failures = 0;
const ok = (cond, msg) => {
  if (cond) console.log(`  ok    ${msg}`);
  else { failures += 1; console.log(`  FAIL  ${msg}`); }
};

/** Run `sql` as `pgRole` (and, for authenticated, as staff `uid`) inside a
 *  savepoint that is always rolled back. Returns { rows } or { code }. */
async function as(pgRole, uid, sql, params = []) {
  await db.query('SAVEPOINT s');
  try {
    await db.query(`SET LOCAL ROLE ${pgRole}`);
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
    const r = await db.query(sql, params);
    return { rows: r.rows };
  } catch (e) {
    return { code: e.code, message: e.message };
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT s');
  }
}
const denied = (r) => r.code === '42501'; // insufficient_privilege, incl. RLS WITH CHECK

await db.connect();
await db.query('BEGIN');
try {
  // ── fixtures (rolled back at the end) ──────────────────────────────────────
  const staff = {};
  for (const role of [...ROLES, 'inactive_admin']) {
    const id = crypto.randomUUID();
    staff[role] = id;
    await db.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [id, `${role}-${id.slice(0, 8)}@verify.invalid`]);
    await db.query(
      `INSERT INTO staff (id, staff_code, name, role, initials, color, active, pin_hash)
       VALUES ($1, $2, $3, $4, 'VF', '#000000', $5, '$2a$10$verifyverifyverifyverifyverifyverifyverifyverifyverif')`,
      [id, `VF-${id.slice(0, 6)}`, `Verify ${role}`, role === 'inactive_admin' ? 'admin' : role, role !== 'inactive_admin'],
    );
  }

  // ── S2990-02 / M3: PIN RPCs are server-only, lockout escalates ────────────
  console.log('S2990-02 / M3  pin_attempt_* (0229)');
  for (const fn of [
    `pin_attempt_reset('${staff.sales}')`,
    `pin_attempt_unlock('${staff.sales}')`,
    `pin_attempt_check('${staff.sales}', 5)`,
    `pin_attempt_fail('${staff.sales}', 60)`,
    `pin_attempt_consume('${staff.sales}', 5, 60, 15)`,
  ]) {
    ok(denied(await as('anon', null, `SELECT * FROM ${fn}`)), `anon cannot call ${fn.split('(')[0]}`);
    ok(denied(await as('authenticated', staff.sales, `SELECT * FROM ${fn}`)), `authenticated cannot call ${fn.split('(')[0]}`);
  }
  try {
    await db.query('SAVEPOINT pin');
    await db.query('SET LOCAL ROLE service_role');
    const consume = async () => (await db.query('SELECT * FROM pin_attempt_consume($1, 5, 60, 15)', [staff.sales])).rows[0];
    const expire = () => db.query(`RESET ROLE; UPDATE pos_pin_attempts SET reset_at = now() - interval '1 second' WHERE staff_id = '${staff.sales}'; SET LOCAL ROLE service_role`);
    const first = [];
    for (let i = 0; i < 6; i++) first.push(await consume());
    ok(first.slice(0, 5).every((r) => r.allowed) && first[4].remaining === 0, 'service_role: 5 attempts allowed, counting down to 0');
    ok(first[5].allowed === false && first[5].retry_after > 0 && !first[5].locked, 'the 6th attempt waits out the window');
    await expire();
    for (let i = 0; i < 5; i++) await consume();
    const second = await consume();
    ok(second.allowed === false && second.retry_after > first[5].retry_after, 'the next lockout is longer (escalating)');
    await expire();
    for (let i = 0; i < 5; i++) await consume();
    await expire();
    const hard = await consume();
    ok(hard.allowed === false && hard.locked === true, 'after 15 attempts in 24 h the staff member is hard-locked');
    await db.query('SELECT pin_attempt_reset($1)', [staff.sales]);
    ok((await consume()).locked === true, 'a correct PIN (reset) does not lift a hard lock');
    await db.query('SELECT pin_attempt_unlock($1)', [staff.sales]);
    const after = await consume();
    ok(after.allowed && after.remaining === 4, 'admin unlock lifts it');
    const unknown = (await db.query('SELECT * FROM pin_attempt_consume($1, 5, 60, 15)', [crypto.randomUUID()])).rows[0];
    ok(unknown.allowed === true, 'an unknown staff id is not an error (generic 401 upstream)');
  } catch (e) {
    ok(false, `service_role lockout round-trip (${e.message})`);
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT pin');
  }

  // ── S2990-03 / -04 / M2 / S2: RLS on, tiers as documented ─────────────────
  console.log('S2990-03/04, M2, S2  RLS tiers (0230, 0231)');
  for (const [table, [rdTier, wrTier, delTier]] of Object.entries(RLS_TABLES)) {
    const exists = (await db.query('SELECT to_regclass($1) AS t', [`public.${table}`])).rows[0].t;
    if (!exists) { console.log(`  skip  ${table} (not in this database)`); continue; }
    const { rows: [meta] } = await db.query(
      `SELECT c.relrowsecurity AS rls,
              has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
         FROM pg_class c WHERE c.oid = $1::regclass`,
      [`public.${table}`],
    );
    ok(meta.rls, `${table}: RLS enabled`);
    ok(!meta.anon_select, `${table}: anon has no SELECT`);

    // A real INSERT … DEFAULT VALUES: RLS WITH CHECK runs before NOT NULL / FK
    // checks, so a refused role gets 42501 and an allowed one a constraint
    // error (or success — rolled back either way).
    const wrong = [];
    for (const role of ROLES) {
      const r = await as('authenticated', staff[role], `INSERT INTO public.${table} DEFAULT VALUES`);
      if (denied(r) === TIER[wrTier](role)) wrong.push(`${role}:${denied(r) ? 'denied' : 'allowed'}`);
    }
    ok(wrong.length === 0, `${table}: inserts limited to "${wrTier}"${wrong.length ? ` — wrong for ${wrong.join(', ')}` : ''}`);
    ok(denied(await as('authenticated', staff.inactive_admin, `INSERT INTO public.${table} DEFAULT VALUES`)),
      `${table}: an INACTIVE admin cannot write`);

    // SELECT / UPDATE / DELETE: evaluate each policy predicate per role.
    for (const [cmd, tier] of [['SELECT', rdTier], ['UPDATE', wrTier], ['DELETE', delTier]]) {
      const pol = (await db.query(
        `SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND cmd = $2`, [table, cmd],
      )).rows.map((r) => r.qual);
      const wrongRole = [];
      for (const role of ROLES) {
        const r = await as('authenticated', staff[role], `SELECT ${pol[0] ?? 'false'} AS v`);
        if (Boolean(r.rows?.[0]?.v) !== TIER[tier](role)) wrongRole.push(role);
      }
      ok(pol.length === 1 && wrongRole.length === 0,
        `${table}: ${cmd} limited to "${tier}"${wrongRole.length ? ` — wrong for ${wrongRole.join(', ')}` : ''}`);
    }
  }

  // ── M2: nothing is left USING (true) ───────────────────────────────────────
  console.log('M2  remaining USING (true) (0233)');
  const open = (await db.query(
    `SELECT tablename || '.' || policyname AS p FROM pg_policies
      WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true')`,
  )).rows.map((r) => r.p);
  ok(open.length === 0, `no public policy is USING (true) / WITH CHECK (true)${open.length ? ` — ${open.join(', ')}` : ''}`);
  const anyTable = (await db.query(
    `SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND cmd = 'SELECT'
        AND qual LIKE '%sec_is_active_staff%' AND tablename = 'warehouses'`)).rows[0];
  if (anyTable) {
    const r = await as('authenticated', staff.inactive_admin, 'SELECT count(*)::int AS n FROM public.warehouses');
    ok(r.rows?.[0]?.n === 0, 'an INACTIVE admin reads nothing from a formerly USING (true) table (warehouses)');
  }

  // ── M1: views run as the caller, anon has none ─────────────────────────────
  console.log('M1  views (0233)');
  const views = (await db.query(
    `SELECT c.relname, COALESCE('security_invoker=true' = ANY(c.reloptions), false) AS invoker,
            has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
       FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'`)).rows;
  ok(views.every((v) => v.invoker), `every view is security_invoker (${views.length} views)${views.filter((v) => !v.invoker).map((v) => ` ${v.relname}`).join('')}`);
  ok(views.every((v) => !v.anon_select), `anon can SELECT no view${views.filter((v) => v.anon_select).map((v) => ` ${v.relname}`).join('')}`);
  if (views.some((v) => v.relname === 'v_gl_entries')) {
    const r = await as('authenticated', staff.sales, 'SELECT count(*)::int AS n FROM public.v_gl_entries');
    const direct = await as('authenticated', staff.sales, 'SELECT count(*)::int AS n FROM public.journal_entries');
    ok(r.rows?.[0]?.n === 0 && direct.rows?.[0]?.n === 0, 'a salesperson sees no GL through v_gl_entries (RLS applies through the view)');
  }

  // ── S5: anon can call no function in public ────────────────────────────────
  console.log('S5  functions (0233)');
  const anonFns = (await db.query(
    `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')`)).rows.map((r) => r.f);
  ok(anonFns.length === 0, `anon can EXECUTE no public function${anonFns.length ? ` — ${anonFns.slice(0, 10).join(', ')}` : ''}`);
  for (const fn of ['upsert_customer_by_name_phone', 'set_customer_demographics', 'rename_sofa_compartment', 'next_po_number']) {
    const exists = (await db.query(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = $1 AND pronamespace = 'public'::regnamespace`, [fn])).rows[0].n;
    if (!exists) continue;
    const still = (await db.query(
      `SELECT bool_or(has_function_privilege('authenticated', oid, 'EXECUTE')) AS v FROM pg_proc
        WHERE proname = $1 AND pronamespace = 'public'::regnamespace`, [fn])).rows[0].v;
    ok(still === true, `${fn}: still callable by authenticated (the API uses it)`);
  }

  // ── S4: campaign tables are service-role only ──────────────────────────────
  console.log('S4  campaign promos (0233)');
  for (const t of ['campaign_promos', 'campaign_promo_redemptions']) {
    const exists = (await db.query('SELECT to_regclass($1) AS t', [`public.${t}`])).rows[0].t;
    if (!exists) continue;
    ok(denied(await as('authenticated', staff.admin, `SELECT * FROM public.${t} LIMIT 1`)), `${t}: no signed-in user reads it directly`);
  }

  const rel = (await db.query(
    `SELECT pg_get_function_identity_arguments(oid) AS a FROM pg_proc WHERE proname = 'release_campaign_promo'`)).rows.map((r) => r.a);
  ok(!rel.some((a) => !/p_only_reserved/.test(a)), 'release_campaign_promo: only the 3-argument form remains');
  const anonDefaults = (await db.query(
    `SELECT d.defaclobjtype AS t FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
      WHERE n.nspname = 'public' AND d.defaclacl::text ~ '(^|[{,])anon='
        -- Only the migration role's (postgres) defaults: 0233 runs as it and
        -- can change nothing else. Hosted Supabase also has supabase_admin's,
        -- which a migration cannot alter.
        AND d.defaclrole = 'postgres'::regrole`)).rows.map((r) => r.t);
  ok(anonDefaults.length === 0, `no default grants to anon in public for postgres (found: ${anonDefaults.join(',') || 'none'})`);

  // ── S2990-06: pin_hash hidden ─────────────────────────────────────────────
  console.log('S2990-06  staff.pin_hash (0232)');
  ok(denied(await as('authenticated', staff.sales, 'SELECT pin_hash FROM staff')), 'a salesperson cannot select pin_hash');
  ok(denied(await as('authenticated', staff.admin, 'SELECT pin_hash FROM staff')), 'an admin cannot select pin_hash through PostgREST either');
  ok(denied(await as('authenticated', staff.sales, 'SELECT * FROM staff')), 'select * on staff is refused (it would include pin_hash)');
  ok(denied(await as('authenticated', staff.sales, `SELECT id FROM staff WHERE pin_hash LIKE '$2a$%'`)), 'cannot filter on pin_hash either');
  const named = await as('authenticated', staff.sales, 'SELECT id, name, role, active FROM staff');
  ok(Array.isArray(named.rows) && named.rows.length >= ROLES.length, 'named columns still readable (the app path)');
  const svc = await as('service_role', null, 'SELECT pin_hash FROM staff LIMIT 1');
  ok(Array.isArray(svc.rows), 'service_role still reads pin_hash (PIN login)');
} finally {
  await db.query('ROLLBACK');
  await db.end();
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
