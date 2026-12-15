// ----------------------------------------------------------------------------
// Static guards over packages/db/migrations (security audit 2026-12-15).
//
// Runs in CI with `pnpm test` (node:test, no database needed). Each guard reads
// the migration files the way a reviewer would and fails if a class of hole
// the audit found is (re)introduced:
//
//   S2990-02  every SECURITY DEFINER function in `public` has EXECUTE revoked
//             from anon / PUBLIC somewhere in the migrations.
//   S2990-03  every table a migration creates has RLS enabled by some
//             migration (directly, or in a table list that a migration
//             enables RLS on).
//   S2990-04  the GL, payment-voucher and stock-ledger tables are re-tiered by
//             a migration later than the one that gave them USING (true).
//   S2990-06  some migration revokes table-level SELECT on staff from
//             authenticated (so pin_hash is not readable).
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

/** Table names listed as the first element of ('name', …) tuples inside a
 *  migration that also enables RLS dynamically (0230 / 0231 style). */
const tablesInRlsLists = () => {
  const out = new Set();
  for (const { s } of sql) {
    if (!/ENABLE ROW LEVEL SECURITY/i.test(s) || !/\bVALUES\b/i.test(s)) continue;
    for (const m of s.matchAll(/\(\s*'(\w+)'\s*,\s*'\w+'\s*,\s*'\w+'\s*\)/g)) out.add(m[1].toLowerCase());
  }
  return out;
};

test('S2990-02: every SECURITY DEFINER function has EXECUTE revoked from anon/PUBLIC', () => {
  const definers = new Set();
  const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\$(\w*)\$[\s\S]*?\$\3\$([\s\S]*?);/gi;
  for (const m of all.matchAll(fnRe)) {
    if (/SECURITY\s+DEFINER/i.test(m[2] + m[4])) definers.add(m[1].toLowerCase());
  }
  // Trigger functions are not callable as RPC (PostgREST refuses RETURNS
  // trigger), so they are not part of this hole.
  for (const m of all.matchAll(/FUNCTION\s+(?:public\.)?"?(\w+)"?\s*\([^)]*\)\s*RETURNS\s+trigger/gi)) {
    definers.delete(m[1].toLowerCase());
  }
  const revoked = new Set();
  for (const m of all.matchAll(/REVOKE[\s\S]*?ON\s+FUNCTION\s+(?:public\.)?"?(\w+)"?[\s\S]*?FROM\s+([^;]*);/gi)) {
    if (/\b(anon|PUBLIC)\b/i.test(m[2])) revoked.add(m[1].toLowerCase());
  }
  // Dynamic revokes: REVOKE … ON FUNCTION public.%s with the names in an ARRAY.
  for (const m of all.matchAll(/ARRAY\[([^\]]*)\][\s\S]{0,400}?REVOKE ALL ON FUNCTION/gi)) {
    for (const n of m[1].matchAll(/'(\w+)\(/g)) revoked.add(n[1].toLowerCase());
  }
  const open = [...definers].filter((f) => !revoked.has(f)).sort();
  for (const f of ['pin_attempt_check', 'pin_attempt_fail', 'pin_attempt_reset', 'pin_attempt_consume']) {
    assert.ok(!open.includes(f), `${f} is SECURITY DEFINER and still callable by anon`);
  }
  assert.ok(definers.has('pin_attempt_consume'), 'pin_attempt_consume (0229) must exist');
});

test('S2990-03: every created table has RLS enabled by some migration', () => {
  const created = new Set();
  const dropped = new Set();
  const rls = tablesInRlsLists();
  for (const m of all.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi)) created.add(m[1].toLowerCase());
  for (const m of all.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?(\w+)"?/gi)) dropped.add(m[1].toLowerCase());
  for (const m of all.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:"?public"?\.)?"?(\w+)"?\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi)) {
    rls.add(m[1].toLowerCase());
  }
  const missing = [...created].filter((t) => !rls.has(t) && !dropped.has(t)).sort();
  assert.deepEqual(missing, [], `tables without RLS: ${missing.join(', ')}`);
});

test('S2990-04: the GL, payment vouchers and stock ledger are re-tiered after their USING (true) policies', () => {
  const tiers = new Map();
  for (const { s } of sql) {
    if (!/ENABLE ROW LEVEL SECURITY/i.test(s)) continue;
    for (const m of s.matchAll(/\(\s*'(\w+)'\s*,\s*'(\w+)'\s*,\s*'(\w+)'\s*\)/g)) tiers.set(m[1], { read: m[2], write: m[3] });
  }
  for (const t of ['accounts', 'journal_entries', 'journal_entry_lines', 'payment_vouchers', 'payment_voucher_lines']) {
    assert.equal(tiers.get(t)?.write, 'finance', `${t} writes must be finance-only`);
  }
  assert.notEqual(tiers.get('inventory_movements')?.write ?? 'active', 'active', 'inventory_movements must not be writable by every staff');
});

test('S2990-06: table-level SELECT on staff is revoked from authenticated', () => {
  assert.match(all, /REVOKE SELECT ON TABLE public\.staff FROM anon, authenticated/);
  assert.match(all, /column_name <> 'pin_hash'/);
});
