// ----------------------------------------------------------------------------
// Static guards over packages/db/migrations (security audit 2026-12-15 and the
// independent review of #890).
//
// Runs in CI with `pnpm test` (node:test, no database needed). Each guard reads
// the migration files the way a reviewer would and fails if a class of hole
// the audit found is (re)introduced:
//
//   S2990-02 / S5  every SECURITY DEFINER function is not callable by anon:
//                  either an explicit REVOKE … FROM PUBLIC and anon, or it
//                  predates the catalog-wide sweep in 0233. Supabase grants
//                  EXECUTE to anon DIRECTLY, so revoking from PUBLIC alone is
//                  not enough — both must be named.
//   S2990-03       every table a migration creates has RLS enabled.
//   S2990-04 / M2  the money and stock tables are re-tiered; none is left
//                  writable by every staff member.
//   S2 (review)    sales-order tables delete at the back-office tier.
//   M1 (review)    views run as the caller (security_invoker) and anon has no
//                  privilege on them — including views created later.
//   M2 (review)    no policy created after the sweep uses USING (true).
//   S2990-06       table-level SELECT on staff is revoked (pin_hash hidden).
//
// The live database can still drift from the files; for that, run
// scripts/verify-security-migrations.mjs against local or staging.
// ----------------------------------------------------------------------------
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const stripComments = (s) => s.replace(/--[^\n]*/g, '');
const sql = files.map((f) => ({ f, s: stripComments(fs.readFileSync(path.join(DIR, f), 'utf8')) }));
const all = sql.map((x) => x.s).join('\n');

/** Index of the migration that sweeps every public function's EXECUTE away
 *  from PUBLIC and anon (0233). -1 if there is none. */
const FN_SWEEP = sql.findLastIndex(({ s }) =>
  /FROM\s+pg_proc[\s\S]*REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon/i.test(s));
/** Index of the migration that sets security_invoker on every view (0233). */
const VIEW_SWEEP = sql.findLastIndex(({ s }) =>
  /relkind\s*=\s*'v'[\s\S]*security_invoker\s*=\s*true[\s\S]*REVOKE ALL ON TABLE public\.%I FROM anon/i.test(s));
/** Index of the migration that narrows every remaining USING (true) (0233). */
const TRUE_SWEEP = sql.findLastIndex(({ s }) =>
  /qual\s*=\s*'true'\s+OR\s+with_check\s*=\s*'true'[\s\S]*ALTER POLICY/i.test(s));

/** (table, read, write[, delete]) tiers from every migration that enables RLS
 *  from a VALUES list (0230 / 0231). Later files win. */
const tiers = () => {
  const out = new Map();
  for (const { s } of sql) {
    if (!/ENABLE ROW LEVEL SECURITY/i.test(s) || !/\bVALUES\b/i.test(s)) continue;
    for (const m of s.matchAll(/\(\s*'(\w+)'\s*,\s*'(\w+)'\s*,\s*'(\w+)'\s*(?:,\s*'(\w+)'\s*)?\)/g)) {
      out.set(m[1].toLowerCase(), { read: m[2], write: m[3], del: m[4] ?? m[3] });
    }
  }
  return out;
};

test('S2990-02 / S5: no SECURITY DEFINER function is callable by anon', () => {
  assert.ok(FN_SWEEP >= 0, 'a migration must revoke EXECUTE on every public function from PUBLIC and anon');

  const definers = new Map(); // name -> index of the LAST file that (re)creates it
  const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\$(\w*)\$[\s\S]*?\$\3\$([\s\S]*?);/gi;
  sql.forEach(({ s }, i) => {
    for (const m of s.matchAll(fnRe)) {
      if (/SECURITY\s+DEFINER/i.test(m[2] + m[4]) && !/RETURNS\s+trigger/i.test(m[2])) {
        definers.set(m[1].toLowerCase(), i);
      }
    }
  });

  // name -> indexes of files that revoke it from BOTH PUBLIC and anon.
  const revokedFromBoth = new Map();
  const note = (name, i) => revokedFromBoth.set(name, [...(revokedFromBoth.get(name) ?? []), i]);
  sql.forEach(({ s }, i) => {
    const pub = new Set();
    const anon = new Set();
    for (const m of s.matchAll(/REVOKE[\s\S]*?ON\s+FUNCTION\s+(?:public\.)?"?(\w+)"?[^;]*?FROM\s+([^;]*);/gi)) {
      const name = m[1].toLowerCase();
      if (/\bPUBLIC\b/i.test(m[2])) pub.add(name);
      if (/\banon\b/i.test(m[2])) anon.add(name);
    }
    // Dynamic revokes over an ARRAY of signatures (0230 helpers).
    for (const m of s.matchAll(/ARRAY\[([^\]]*)\][\s\S]{0,400}?REVOKE ALL ON FUNCTION public\.%s FROM PUBLIC, anon/gi)) {
      for (const n of m[1].matchAll(/'(\w+)\(/g)) { pub.add(n[1].toLowerCase()); anon.add(n[1].toLowerCase()); }
    }
    for (const n of pub) if (anon.has(n)) note(n, i);
  });

  const open = [];
  for (const [name, createdAt] of definers) {
    const coveredBySweep = createdAt <= FN_SWEEP;
    const explicit = (revokedFromBoth.get(name) ?? []).some((i) => i >= createdAt);
    if (!coveredBySweep && !explicit) open.push(`${name} (${files[createdAt]})`);
  }
  assert.deepEqual(open, [], `SECURITY DEFINER functions still callable by anon: ${open.join(', ')}`);

  for (const f of ['pin_attempt_check', 'pin_attempt_fail', 'pin_attempt_reset', 'pin_attempt_consume', 'pin_attempt_unlock']) {
    assert.ok(definers.has(f), `${f} must exist`);
    assert.ok((revokedFromBoth.get(f) ?? []).length > 0, `${f} must be revoked from PUBLIC and anon explicitly`);
  }
});

test('S2990-03: every created table has RLS enabled by some migration', () => {
  const created = new Set();
  const dropped = new Set();
  const rls = new Set(tiers().keys());
  for (const m of all.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi)) created.add(m[1].toLowerCase());
  for (const m of all.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi)) dropped.add(m[1].toLowerCase());
  for (const m of all.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:"?public"?\.)?"?(\w+)"?\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi)) {
    rls.add(m[1].toLowerCase());
  }
  const missing = [...created].filter((t) => !rls.has(t) && !dropped.has(t)).sort();
  assert.deepEqual(missing, [], `tables without RLS: ${missing.join(', ')}`);
});

test('S2990-04 / M2: money and stock tables are re-tiered, none writable by every staff member', () => {
  const t = tiers();
  const finance = ['accounts', 'journal_entries', 'journal_entry_lines', 'payment_vouchers', 'payment_voucher_lines',
    'pv_allocations', 'customer_credits'];
  for (const name of finance) assert.equal(t.get(name)?.write, 'finance', `${name} writes must be finance-only`);

  const notOpen = ['inventory_movements', 'inventory_lots', 'inventory_lot_consumptions',
    'delivery_order_payments', 'sales_invoice_payments', 'consignment_sales_order_payments',
    'consignment_delivery_order_payments', 'consignment_sales_orders', 'consignment_sales_order_items',
    'consignment_delivery_orders', 'consignment_delivery_order_items', 'consignment_delivery_returns',
    'consignment_delivery_return_items', 'mfg_so_price_overrides', 'purchase_returns', 'purchase_return_items',
    'purchase_consignment_orders', 'purchase_consignment_order_items', 'purchase_consignment_receives',
    'purchase_consignment_receive_items', 'purchase_consignment_returns', 'purchase_consignment_return_items'];
  for (const name of notOpen) {
    const tier = t.get(name);
    assert.ok(tier, `${name} must be re-tiered (it had FOR ALL … USING (true))`);
    assert.notEqual(tier.write, 'active', `${name} must not be writable by every staff member`);
  }
  // Deposits are taken at SO create by sellers, but only back office deletes them.
  assert.equal(t.get('mfg_sales_order_payments')?.del, 'office');
});

test('S2 (review): sales-order tables delete at the back-office tier', () => {
  const t = tiers();
  for (const name of ['mfg_sales_orders', 'mfg_sales_order_items', 'so_amendments', 'so_amendment_lines', 'so_revisions']) {
    assert.equal(t.get(name)?.del, 'office', `${name}: DELETE must be office-only`);
  }
});

test('M1 (review): views run as the caller and are closed to anon', () => {
  assert.ok(VIEW_SWEEP >= 0, 'a migration must set security_invoker on every view and revoke anon');
  // Any view (re)created AFTER the sweep must carry security_invoker itself,
  // because CREATE OR REPLACE VIEW without it would reset the option.
  const late = [];
  sql.slice(VIEW_SWEEP + 1).forEach(({ f, s }) => {
    for (const m of s.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:public\.)?"?(\w+)"?([^;]*?)\bAS\b/gi)) {
      const named = new RegExp(`ALTER\\s+VIEW\\s+(?:public\\.)?"?${m[1]}"?\\s+SET\\s*\\(\\s*security_invoker`, 'i');
      if (!/security_invoker\s*=\s*(true|on)/i.test(m[2]) && !named.test(s)) late.push(`${m[1]} (${f})`);
    }
  });
  assert.deepEqual(late, [], `views without security_invoker: ${late.join(', ')}`);
});

test('M2 (review): no policy after the sweep is USING (true) / WITH CHECK (true)', () => {
  assert.ok(TRUE_SWEEP >= 0, 'a migration must narrow every remaining USING (true) policy');
  const late = [];
  sql.slice(TRUE_SWEEP + 1).forEach(({ f, s }) => {
    for (const m of s.matchAll(/CREATE\s+POLICY\s+"?(\w+)"?[^;]*?(USING|WITH\s+CHECK)\s*\(\s*true\s*\)/gi)) late.push(`${m[1]} (${f})`);
  });
  assert.deepEqual(late, [], `open policies: ${late.join(', ')}`);
});

test('S2990-06: table-level SELECT on staff is revoked from authenticated', () => {
  assert.match(all, /REVOKE SELECT ON TABLE public\.staff FROM anon, authenticated/);
  assert.match(all, /column_name <> 'pin_hash'/);
});
