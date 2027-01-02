// Fails when a new read can lose rows past the 1,000 the Supabase REST edge gives in one answer.
//   node scripts/check-reads-past-1000.mjs
//
// Three ways back to that bug, each refused:
//   a client made without complete-reads.ts;
//   `.limit(1000)` or more written for "all of them", which cuts the list and tells nobody;
//   a table or view whose key is not in table-keys.ts, so a read past 1,000 rows of it can only end in an error.
// BASELINE is what stood there when the check was written. It may only shrink.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export { tableKeysFile } from '../packages/db/scripts/gen-table-keys.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TREES = ['apps', 'packages'];
// Written by packages/db/scripts/gen-table-keys.mjs: run it when a table is added.
const KEYS = 'packages/shared/src/table-keys.ts';
const CLIENTS = ['apps/api/src/lib/complete-client.ts', 'apps/backend/src/lib/supabase.ts', 'apps/pos/src/lib/supabase.ts'];
export const BASELINE = [];

/** What is wrong in one file, as `rule what` lines. `tables` is every table and view with a known key. */
export function findingsIn(source, tables) {
  // 'image/*' is not the start of a comment.
  const s = source.replace(/(^|[\s;,(){}[\]])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const out = [];
  const lib = /import\s*(?!type\b)\{([^}]*)\}\s*from\s*['"]@supabase\/supabase-js['"]/g;
  for (const m of s.matchAll(lib)) if (m[1].split(',').some((n) => /^createClient\b/.test(n.trim()))) out.push('client createClient');
  if (/import\(\s*['"]@supabase\/supabase-js['"]/.test(s)) out.push('client import()');
  const named = new Map([...s.matchAll(/\bconst\s+(\w+)\s*=\s*(\d[\d_]*)\s*;/g)].map((m) => [m[1], m[2]]));
  for (const m of s.matchAll(/\.limit\(\s*(\w+)\s*[),]/g)) {
    const n = named.get(m[1]) ?? m[1];
    if (Number(n.replace(/_/g, '')) >= 1000) out.push(`limit ${m[1]}`);
  }
  for (const m of s.matchAll(/(?<!storage\s*)\.from\(\s*['"]([a-z]\w*)['"]\s*\)/g)) if (!tables.has(m[1])) out.push(`table ${m[1]}`);
  return out;
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|check|d)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** Every finding that is not in the baseline, and every baseline line that no longer stands. */
export function compare(found, baseline) {
  const left = [...baseline];
  const fresh = found.filter((f) => { const i = left.indexOf(f); if (i < 0) return true; left.splice(i, 1); return false; });
  return { fresh, gone: left };
}

export function check() {
  const tables = new Set([...readFileSync(path.join(ROOT, KEYS), 'utf8').matchAll(/'\w+\.(\w+)':/g)].map((m) => m[1]));
  const all = TREES.flatMap((t) => files(path.join(ROOT, t)));
  if (all.length < 50) throw new Error(`only ${all.length} files found: nothing was checked`);
  const found = all.flatMap((p) => {
    const name = path.relative(ROOT, p).split(path.sep).join('/');
    const source = readFileSync(p, 'utf8');
    const made = CLIENTS.includes(name);
    // The one line everything rests on: a client that is allowed here hands its reads to the complete reader.
    const bare = made && !/^(?!\s*\/\/).*\bcompleteReads\(/m.test(source) ? ['client without completeReads'] : [];
    return [...bare, ...findingsIn(source, tables).filter((f) => !(made && f.startsWith('client')))].map((f) => `${name}: ${f}`);
  });
  return { files: all.length, found, ...compare(found, BASELINE) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = check();
  console.log(`${r.files} files read, ${r.found.length} known places`);
  for (const f of r.fresh) console.error(`NEW   ${f}`);
  for (const f of r.gone) console.error(`FIXED ${f}  (take it out of BASELINE)`);
  process.exit(r.fresh.length || r.gone.length ? 1 : 0);
}
