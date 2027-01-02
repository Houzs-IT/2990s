// The Supabase REST edge answers a read with at most 1,000 rows and no error, and `.limit(5000)` does not lift that.
// Any list, sum or lookup written without paging therefore lost everything past row 1,000 without a word.
//
// This is the one place that closes it: a fetch for supabase-js that reads the rest of such an answer before the caller
// sees it. What the caller gets is every row it asked for, or an error. Nothing changes for a read under 1,000 rows, for
// a write, a count, a single row, or a read that asked for 1,000 rows or fewer.
//
// A page is only safe to continue in an order that decides every row, so each page is also sorted by the table's primary
// key (TABLE_KEYS). The same is added to reads that page by hand (`.range`) with no such order: rows with equal sort
// values could otherwise come twice or not at all between two pages.
import { TABLE_KEYS } from './table-keys';

/** Rows the REST edge gives in one answer. */
export const REST_PAGE = 1000;
/** Past this many rows a read is refused: an error, never a shorter list. */
export const MOST_ROWS = 200_000;
const AT_ONCE = 4;

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** `a.desc,ref(b).asc,c` -> the plain columns it sorts by. */
function sortedBy(order: string | null): string[] {
  return (order ?? '').split(/,(?![^(]*\))/).map((t) => t.trim().split('.')[0] ?? '').filter(Boolean);
}

/** The order with what is missing of the key added, or null when the order already decides every row. */
function wholeOrder(order: string | null, key: string): string | null {
  const have = new Set(sortedBy(order));
  const missing = key.split(',').filter((c) => !have.has(c));
  if (missing.length === 0) return null;
  return [...(order ? [order] : []), ...missing.map((c) => `${c}.asc`)].join(',');
}

/** "0-999/2500" -> 1000 rows of 2500; "*\/0" -> 0 rows. Without the header (a browser only shows the headers the server
 *  lets it) the rows are counted. Null when the answer is not a list. */
async function rowsIn(res: Response): Promise<{ rows: number; total: string } | null> {
  const m = /^(?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(res.headers.get('content-range') ?? '');
  if (!m) {
    const list: unknown = await res.clone().json().catch(() => null);
    return Array.isArray(list) ? { rows: list.length, total: '*' } : null;
  }
  const [, from, to, total] = Array.from<string | undefined>(m);
  return { rows: from === undefined ? 0 : Number(to) - Number(from) + 1, total: total ?? '*' };
}

function refused(message: string): Response {
  console.error(`[complete-reads] ${message}`);
  return new Response(JSON.stringify({ code: 'READ_INCOMPLETE', message, details: null, hint: null }), {
    status: 500, headers: { 'content-type': 'application/json' },
  });
}

const drop = (res: Response) => { void res.body?.cancel().catch(() => undefined); };

export function completeReads(send: Fetch, keys: Readonly<Record<string, string>> = TABLE_KEYS): Fetch {
  return async (input, init) => {
    const isRequest = typeof input === 'object' && 'url' in input;
    const method = (init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
    if (method !== 'GET') return send(input, init);
    const url = new URL(isRequest ? input.url : String(input));
    const at = url.pathname.indexOf('/rest/v1/');
    if (at < 0) return send(input, init);
    const headers = new Headers(init?.headers ?? (isRequest ? input.headers : undefined));
    // .single() asks for one object, .csv() for text: neither is a list.
    if (!/^(application\/json|\*\/\*)?$/.test(headers.get('accept') ?? '')) return send(input, init);

    const table = `${headers.get('accept-profile') ?? 'public'}.${decodeURIComponent(url.pathname.slice(at + '/rest/v1/'.length))}`;
    const order = url.searchParams.get('order');
    const start = Number(url.searchParams.get('offset') ?? 0);
    const wanted = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : Infinity;
    const rest: RequestInit = { ...init, method, headers };
    const ask = (params: Record<string, string>) => {
      const u = new URL(url);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      return send(u.toString(), rest);
    };

    const known = Object.hasOwn(keys, table) ? keys[table] : undefined;
    const steady = known ? wholeOrder(order, known) : null;
    let first: Response;
    let ordered = known !== undefined && steady === null;
    if (url.searchParams.has('offset') && steady) {
      first = await ask({ order: steady });
      ordered = first.ok;
      // The key list and the database disagree, or the read is grouped. Answer as before rather than break a page.
      if (first.status === 400) {
        drop(first);
        console.warn(`[complete-reads] ${table} cannot be sorted by ${steady}`);
        first = await send(input, init);
      }
    } else {
      first = await send(input, init);
    }
    const got = first.ok ? await rowsIn(first) : null;
    if (!got || got.rows < REST_PAGE || got.rows >= wanted) return first;

    // A full page, and the caller asked for more: read on until a page comes back short or the caller has enough.
    const sort = ordered ? (steady ?? order ?? '') : (steady ?? wholeOrder(order, known ?? 'id') ?? order ?? '');
    const page = (offset: number) => ask({
      order: sort, offset: String(offset), limit: String(Math.min(REST_PAGE, start + wanted - offset)),
    });
    const bodies: string[] = [];
    let rows = 0;
    if (ordered) { bodies.push(await first.text()); rows = got.rows; } else drop(first);
    for (let done = false; !done;) {
      if (rows >= MOST_ROWS) return refused(`${table}: more than ${MOST_ROWS} rows to read at once`);
      const offsets: number[] = [];
      for (let o = start + rows; offsets.length < (rows === 0 ? 1 : AT_ONCE) && o < start + wanted; o += REST_PAGE) offsets.push(o);
      const answers = await Promise.all(offsets.map(page));
      for (const res of answers) {
        if (done) { drop(res); continue; }
        // With a count asked for, a page that starts past the last row is refused as "range not satisfiable": the end.
        if (res.status === 416 && rows > 0) { drop(res); done = true; continue; }
        if (!res.ok) { for (const other of answers) if (other !== res) drop(other); return res; }
        const n = await rowsIn(res);
        if (!n) return refused(`${table}: a page was not a list`);
        bodies.push(await res.text());
        rows += n.rows;
        done = n.rows < REST_PAGE || rows >= wanted;
      }
    }
    const body = `[${bodies.map((b) => b.trim().slice(1, -1).trim()).filter(Boolean).join(',')}]`;
    return new Response(body, {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'content-range': `${start}-${start + rows - 1}/${got.total}` },
    });
  };
}
