// The Supabase REST edge gives at most 1,000 rows in one answer and says nothing about the rest (complete-reads.ts).
import { createClient as rawClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';
import { completeReads } from '@2990s/shared/complete-reads';
import { TABLE_KEYS } from '../../../../packages/shared/src/table-keys';
import { check, compare, findingsIn, tableKeysFile } from '../../../../scripts/check-reads-past-1000.mjs';

type Row = { id: number; day: string; sen: number };
const LEDGER: Row[] = Array.from({ length: 2500 }, (_, i) => ({ id: i + 1, day: `2026-01-0${1 + (i % 3)}`, sen: 100 }));

/** The edge over one table: sorts, windows and cuts at 1,000 as PostgREST does. `breakAt` fails the page that starts there. */
function edge(rows: Row[], breakAt = -1) {
  const asked: string[] = [];
  const send = async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    asked.push(url.search);
    const from = Number(url.searchParams.get('offset') ?? 0);
    if (from === breakAt) return new Response(JSON.stringify({ message: 'statement timeout' }), { status: 400 });
    const by = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map((o) => o.split('.')[0] as keyof Row);
    const sorted = [...rows].sort((a, b) => { for (const k of by) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1; return 0; });
    const page = sorted.slice(from, from + Math.min(1000, Number(url.searchParams.get('limit') ?? 1000)));
    return new Response(JSON.stringify(page), { headers: { 'content-range': page.length ? `${from}-${from + page.length - 1}/*` : '*/*' } });
  };
  return { send: send as typeof fetch, asked };
}
const client = (send: typeof fetch) => rawClient('http://edge.test', 'key', { global: { fetch: send }, auth: { persistSession: false, autoRefreshToken: false } });
const sum = (rows: Row[] | null) => (rows ?? []).reduce((s, r) => s + r.sen, 0);

describe('a read past 1,000 rows', () => {
  test('the library alone hands back the first 1,000 with no error; ours hands back every row once', async () => {
    const bare = await client(edge(LEDGER).send).from('ledger').select('*').order('day');
    expect([bare.error, sum(bare.data)]).toEqual([null, 100_000]);
    const ours = await client(completeReads(edge(LEDGER).send, { 'public.ledger': 'id' }) as typeof fetch).from('ledger').select('*').order('day');
    expect([ours.error, sum(ours.data)]).toEqual([null, 250_000]);
    expect(new Set(ours.data!.map((r) => r.id)).size).toBe(2500);
  });

  test('the same when the row count header is not shown to us', async () => {
    const { send } = edge(LEDGER);
    const bare = (async (i: RequestInfo | URL) => new Response(await (await send(i)).text())) as typeof fetch;
    const { data } = await client(completeReads(bare, { 'public.ledger': 'id' }) as typeof fetch).from('ledger').select('*');
    expect(data).toHaveLength(2500);
  });

  test('a page that cannot be read is an error, never the rows read so far', async () => {
    const { data, error } = await client(completeReads(edge(LEDGER, 1000).send, { 'public.ledger': 'id' }) as typeof fetch).from('ledger').select('*');
    expect(data).toBeNull();
    expect(error?.message).toBe('statement timeout');
  });

  test('a short list, and one that asked for 1,000 or fewer, is one request as before', async () => {
    for (const [rows, ask] of [[LEDGER.slice(0, 999), undefined], [LEDGER, 1000]] as const) {
      const e = edge(rows);
      const q = client(completeReads(e.send, { 'public.ledger': 'id' }) as typeof fetch).from('ledger').select('*');
      const { data } = await (ask ? q.limit(ask) : q);
      expect([data!.length, e.asked.length]).toEqual([Math.min(rows.length, 1000), 1]);
    }
  });
});

describe('the check that keeps it so (scripts/check-reads-past-1000.mjs)', () => {
  test('nothing new, and the list of known places only shrinks', () => {
    const r = check();
    expect({ fresh: r.fresh, gone: r.gone }).toEqual({ fresh: [], gone: [] });
  });

  test('a key in the list is the key the migrations give that table', () => {
    const now = new Map([...tableKeysFile().matchAll(/'([\w.]+)': '([\w,]+)'/g)].map((m) => [m[1], m[2]]));
    expect(now.size).toBeGreaterThan(50);
    const changed = Object.entries(TABLE_KEYS).filter(([name, key]) => now.has(name) && now.get(name) !== key);
    expect(changed, 'table-keys.ts is out of date. Run: node packages/db/scripts/gen-table-keys.mjs').toEqual([]);
  });

  test('its matchers see what they are for, and not what they are not', () => {
    const tables = new Set(['orders']);
    expect(findingsIn("import { createClient, type SupabaseClient } from '@supabase/supabase-js';", tables)).toEqual(['client createClient']);
    expect(findingsIn("import { createClient as make } from \"@supabase/supabase-js\";", tables)).toEqual(['client createClient']);
    expect(findingsIn("const { createClient } = await import('@supabase/supabase-js');", tables)).toEqual(['client import()']);
    expect(findingsIn("import type { SupabaseClient } from '@supabase/supabase-js';", tables)).toEqual([]);
    expect(findingsIn("const ALL = 5_000;\nsb.from('orders').select('id').limit(ALL); q.limit(1000); q.limit(999);", tables)).toEqual(['limit ALL', 'limit 1000']);
    expect(findingsIn("sb.from('orders'); sb\n  .from('new_thing').select('id'); sb.storage.from('photos'); // .from('said')", tables)).toEqual(['table new_thing']);
    expect(findingsIn("accept('image/*'); q.limit(2000); /* q.limit(3000) */", tables)).toEqual(['limit 2000']);
    expect(compare(['a', 'a', 'b'], ['a', 'c'])).toEqual({ fresh: ['a', 'b'], gone: ['c'] });
  });
});
