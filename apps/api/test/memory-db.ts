// A small stand-in for supabase-js that keeps rows, for tests where one request has
// to see what an earlier one wrote. It knows only what those tests use: the filters
// below, one inner join written `parent!inner(…)`, and `alias:column->key`.

type Row = Record<string, unknown>;
export interface MemoryDb {
  tables: Record<string, Row[]>;
  /** What a new row of a table has when it is not given. */
  defaults: Record<string, () => Row>;
  /** A column no two rows of a table may share: a second insert fails as Postgres's would. */
  unique: Record<string, string>;
  /** Tables that fail: `table` for all of it, `table.insert` for one kind of work. */
  broken: Set<string>;
  /** The database's own functions a test needs, by name. One that throws is refused with what it says. */
  functions: Record<string, (args: Row) => unknown>;
  client: () => { from: (table: string) => unknown; rpc: (name: string, args: Row) => Promise<unknown> };
}

const copy = <T>(v: T): T => structuredClone(v);
/** An object as a jsonb column gives it back: its keys in Postgres's order, shorter ones first. */
const asJsonb = (v: unknown): unknown => (Array.isArray(v) ? v.map(asJsonb) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, asJsonb(x)])) : v);
/** A row as it arrives: sent as JSON, so what is undefined is not sent at all. */
const sent = (v: Row): Row => Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(v)) as Row).map(([k, x]) => [k, asJsonb(x)]));

export function memoryDb(): MemoryDb {
  const db: MemoryDb = { tables: {}, defaults: {}, unique: {}, broken: new Set(), functions: {}, client: () => ({ from, rpc }) };
  const rpc = async (name: string, args: Row) => {
    try { return { data: db.functions[name]!(copy(args)), error: null }; } catch (e) { return { data: null, error: { message: e instanceof Error ? e.message : String(e) } }; }
  };

  function from(table: string) {
    const all = () => (db.tables[table] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let work: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let values: Row[] = [];
    let conflict: string | null = null;
    let columns = '*';
    let returning = false;
    let countOnly = false;
    let sort: { by: string; up: boolean } | null = null;
    let most = Infinity;

    /** A row as the query sees it: with its parent joined on, when one is asked for. */
    const seen = (r: Row): Row | null => {
      const parent = /(\w+)!inner\(/.exec(columns)?.[1];
      if (!parent) return r;
      const p = (db.tables[parent] ?? []).find((x) => x.id === r.connection_id);
      return p ? { ...r, [parent]: p } : null;
    };
    const at = (r: Row, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Row | undefined)?.[k], r);
    const order = (a: unknown, b: unknown): number => (a === b ? 0 : (a as string) < (b as string) ? -1 : 1);
    const found = (): Row[] => all().filter((r) => { const s = seen(r); return s !== null && filters.every((f) => f(s)); });
    const shaped = (r: Row): Row => {
      const out = copy(seen(r)!);
      for (const [, as, col, key] of columns.matchAll(/(\w+):(\w+)->(\w+)/g)) out[as!] = (out[col!] as Row | null)?.[key!] ?? null;
      return out;
    };

    const run = (): { data: unknown; error: { message: string; code?: string } | null; count: number | null } => {
      if (db.broken.has(table) || db.broken.has(`${table}.${work}`)) return { data: null, error: { message: `${table} is down` }, count: null };
      // Postgres takes neither half of a character nor a NUL.
      if (/\\u(d[89a-f]|0000)/.test(JSON.stringify(values))) return { data: null, error: { message: 'invalid input syntax for type json', code: '22P02' }, count: null };
      let rows: Row[];
      if (work === 'insert') {
        rows = [];
        for (const v of values) {
          const had = conflict ? all().find((r) => r[conflict!] === v[conflict!]) : undefined;
          if (had) { Object.assign(had, sent(v)); rows.push(had); continue; }
          const row = { ...(db.defaults[table]?.() ?? {}), ...sent(v) };
          const only = db.unique[table];
          if (only && all().some((r) => r[only] === row[only])) return { data: null, error: { message: 'duplicate key', code: '23505' }, count: null };
          all().push(row);
          rows.push(row);
        }
      } else {
        rows = found();
        if (work === 'update') rows.forEach((r) => Object.assign(r, sent(values[0]!)));
        if (work === 'delete') db.tables[table] = all().filter((r) => !rows.includes(r));
      }
      if (sort) { const { by, up } = sort; rows = [...rows].sort((a, b) => (up ? 1 : -1) * order(a[by], b[by])); }
      const count = rows.length;
      return { data: countOnly || (work !== 'select' && !returning) ? null : rows.slice(0, most).map(shaped), error: null, count };
    };
    const one = (needed: boolean) => {
      const r = run();
      const list = (r.data ?? []) as Row[];
      if (r.error) return r;
      if (list.length > 1 || (needed && !list.length)) return { data: null, error: { message: `${list.length} rows, one was wanted`, code: 'PGRST116' }, count: null };
      return { ...r, data: list[0] ?? null };
    };

    const q = {
      select(cols = '*', opts: { head?: boolean } = {}) { columns = cols; returning = true; countOnly = opts.head === true; return q; },
      insert(v: Row | Row[]) { work = 'insert'; values = Array.isArray(v) ? v : [v]; return q; },
      upsert(v: Row | Row[], opts: { onConflict?: string } = {}) { conflict = opts.onConflict ?? 'id'; return q.insert(v); },
      update(v: Row) { work = 'update'; values = [v]; return q; },
      delete() { work = 'delete'; return q; },
      eq(k: string, v: unknown) { filters.push((r) => at(r, k) === v); return q; },
      is(k: string, v: unknown) { filters.push((r) => (at(r, k) ?? null) === v); return q; },
      gt(k: string, v: unknown) { filters.push((r) => at(r, k) != null && order(at(r, k), v) > 0); return q; },
      lt(k: string, v: unknown) { filters.push((r) => at(r, k) != null && order(at(r, k), v) < 0); return q; },
      in(k: string, v: unknown[]) { filters.push((r) => v.includes(at(r, k))); return q; },
      /** `a.eq.1,b.eq.2`: either of them. */
      or(any: string) { const ways = any.split(',').map((w) => w.split('.eq.')); filters.push((r) => ways.some(([k, v]) => String(at(r, k!)) === v)); return q; },
      order(by: string, opts: { ascending?: boolean } = {}) { sort ??= { by, up: opts.ascending !== false }; return q; },
      limit(n: number) { most = n; return q; },
      single: async () => one(true),
      maybeSingle: async () => one(false),
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    };
    return q;
  }
  return db;
}
