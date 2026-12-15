#!/usr/bin/env node
/**
 * verify-security-migrations.mjs — prove 0229–0232 (security audit 2026-12-15)
 * do what they claim, against a LOCAL or STAGING Postgres that has them applied.
 *
 *   VERIFY_DATABASE_URL=postgres://… node packages/db/scripts/verify-security-migrations.mjs
 *
 * SAFE BY CONSTRUCTION
 *   · Everything runs inside ONE transaction that is always ROLLED BACK — the
 *     test staff rows it creates never commit, and nothing else is written.
 *   · It refuses to run against the production project ref.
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

const RLS_TABLES = {
  // table: [read tier, write tier]
  mfg_sales_orders: ['active', 'active'], mfg_sales_order_items: ['active', 'active'],
  so_amendments: ['active', 'active'], so_amendment_lines: ['active', 'active'], so_revisions: ['active', 'active'],
  delivery_orders: ['active', 'office'], delivery_order_items: ['active', 'office'],
  sales_invoices: ['active', 'office'], sales_invoice_items: ['active', 'office'],
  delivery_returns: ['active', 'office'], delivery_return_items: ['active', 'office'],
  consignment_orders: ['active', 'office'], consignment_order_items: ['active', 'office'],
  consignment_notes: ['active', 'office'], consignment_note_items: ['active', 'office'],
  mfg_products: ['active', 'office'], product_models: ['active', 'office'], product_dept_configs: ['active', 'office'],
  fabrics: ['active', 'office'], fabric_trackings: ['active', 'office'], maintenance_config_history: ['active', 'office'],
  sofa_combo_pricing: ['active', 'office'], sofa_quick_picks: ['active', 'office'],
  master_price_history: ['office', 'office'], supplier_material_bindings: ['office', 'office'],
  purchase_order_items: ['office', 'procure'], po_revisions: ['office', 'procure'],
  grns: ['office', 'procure'], grn_items: ['office', 'procure'],
  purchase_invoices: ['office', 'procure'], purchase_invoice_items: ['office', 'procure'],
  stock_transfers: ['office', 'procure'], stock_transfer_lines: ['office', 'procure'],
  stock_takes: ['office', 'procure'], stock_take_lines: ['office', 'procure'],
  // 0231
  accounts: ['office', 'finance'], journal_entries: ['office', 'finance'], journal_entry_lines: ['office', 'finance'],
  payment_vouchers: ['office', 'finance'], payment_voucher_lines: ['office', 'finance'],
  inventory_movements: ['active', 'office'],
};
const TIER = {
  active: () => true,
  office: (r) => !['sales', 'sales_executive', 'outlet_manager', 'master_account'].includes(r),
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

  // ── S2990-02: PIN RPCs are server-only, lockout is atomic ──────────────────
  console.log('S2990-02  pin_attempt_* (0229)');
  for (const fn of [
    `pin_attempt_reset('${staff.sales}')`,
    `pin_attempt_check('${staff.sales}', 5)`,
    `pin_attempt_fail('${staff.sales}', 60)`,
    `pin_attempt_consume('${staff.sales}', 5, 60)`,
  ]) {
    ok(denied(await as('anon', null, `SELECT * FROM ${fn}`)), `anon cannot call ${fn.split('(')[0]}`);
    ok(denied(await as('authenticated', staff.sales, `SELECT * FROM ${fn}`)), `authenticated cannot call ${fn.split('(')[0]}`);
  }
  try {
    await db.query('SAVEPOINT pin');
    await db.query('SET LOCAL ROLE service_role');
    const seen = [];
    for (let i = 0; i < 6; i++) {
      const { rows } = await db.query('SELECT * FROM pin_attempt_consume($1, 5, 60)', [staff.sales]);
      seen.push(rows[0]);
    }
    ok(seen.slice(0, 5).every((r) => r.allowed) && seen[4].remaining === 0, 'service_role: 5 attempts allowed, counting down to 0');
    ok(seen[5].allowed === false && seen[5].retry_after > 0, 'service_role: the 6th attempt is refused with a retry_after');
    await db.query('SELECT pin_attempt_reset($1)', [staff.sales]);
    const after = (await db.query('SELECT * FROM pin_attempt_consume($1, 5, 60)', [staff.sales])).rows[0];
    ok(after.allowed && after.remaining === 4, 'reset refunds the window');
    const unknown = (await db.query('SELECT * FROM pin_attempt_consume($1, 5, 60)', [crypto.randomUUID()])).rows[0];
    ok(unknown.allowed === true, 'an unknown staff id is not an error (generic 401 upstream)');
  } catch (e) {
    ok(false, `service_role lockout round-trip (${e.message})`);
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT pin');
  }

  // ── S2990-03 / -04: RLS on, tiers as documented ───────────────────────────
  console.log('S2990-03/04  RLS tiers (0230, 0231)');
  for (const [table, [rdTier, wrTier]] of Object.entries(RLS_TABLES)) {
    const exists = (await db.query('SELECT to_regclass($1) AS t', [`public.${table}`])).rows[0].t;
    if (!exists) { console.log(`  skip  ${table} (not in this database)`); continue; }
    const { rows: [meta] } = await db.query(
      `SELECT c.relrowsecurity AS rls,
              has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
              (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = $1
                 AND (p.qual = 'true' OR p.with_check = 'true')) AS open_policies
         FROM pg_class c WHERE c.oid = $2::regclass`,
      [table, `public.${table}`],
    );
    ok(meta.rls, `${table}: RLS enabled`);
    ok(!meta.anon_select, `${table}: anon has no SELECT`);
    ok(Number(meta.open_policies) === 0, `${table}: no USING (true) / WITH CHECK (true) policy left`);

    // INSERT … DEFAULT VALUES: RLS WITH CHECK runs before NOT NULL / FK checks,
    // so a refused role gets 42501 and an allowed one gets a constraint error
    // (or succeeds — rolled back either way).
    const wrong = [];
    for (const role of ROLES) {
      const r = await as('authenticated', staff[role], `INSERT INTO public.${table} DEFAULT VALUES`);
      const expectAllowed = TIER[wrTier](role);
      if (denied(r) === expectAllowed) wrong.push(`${role}:${denied(r) ? 'denied' : 'allowed'}`);
    }
    ok(wrong.length === 0, `${table}: writes limited to "${wrTier}"${wrong.length ? ` — wrong for ${wrong.join(', ')}` : ''}`);
    ok(denied(await as('authenticated', staff.inactive_admin, `INSERT INTO public.${table} DEFAULT VALUES`)),
      `${table}: an INACTIVE admin cannot write`);

    // Reads: the policy predicate itself, evaluated per role.
    const pol = (await db.query(
      `SELECT qual FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND cmd = 'SELECT'`, [table],
    )).rows.map((r) => r.qual);
    const wrongRead = [];
    for (const role of ROLES) {
      const r = await as('authenticated', staff[role], `SELECT ${pol[0] ?? 'false'} AS v`);
      if (Boolean(r.rows?.[0]?.v) !== TIER[rdTier](role)) wrongRead.push(role);
    }
    ok(pol.length === 1 && wrongRead.length === 0, `${table}: reads limited to "${rdTier}"${wrongRead.length ? ` — wrong for ${wrongRead.join(', ')}` : ''}`);
  }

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
