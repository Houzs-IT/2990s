// ----------------------------------------------------------------------------
// paginateAll — page through a PostgREST query so the default 1000-row cap can
// never silently truncate a result set.
//
// PostgREST (Supabase) returns at most `max-rows` (1000) rows per response. A
// `.limit(5000)` does NOT lift that ceiling — it only sets an upper bound; the
// server still hands back ≤1000 and the rest is dropped without an error. The
// only safe way to read the full set is to page with `.range(from, to)` and
// concatenate until a page comes back shorter than the page size.
//
// Usage — pass a factory that returns a fully-built query for a given window.
// Apply all filters/ordering INSIDE the factory so every page is consistent:
//
//   const { data, error } = await paginateAll((from, to) =>
//     sb.from('mfg_products').select('id, code').eq('status', 'ACTIVE')
//       .order('code').range(from, to),
//   );
//
// The factory's query must include `.range(from, to)` (callers wire it through
// so the builder type stays inferred). Returns the same `{ data, error }` shape
// as a single PostgREST call so existing error handling is unchanged.
//
// Ported from Houzs's backend/src/scm/lib/paginate-all.ts (2026-06-25 anchoring
// sync — Houzs was ahead here). See docs/THREE-ERP-ANCHORING.md.
// ----------------------------------------------------------------------------

const PAGE = 1000;
// Absolute ceiling so a runaway view can't loop forever (200 pages = 200k rows). Reaching it is an error, never a short
// answer: a list missing its last rows looks the same as a complete one.
const MAX_PAGES = 200;
const TOO_MANY_ROWS = { message: `more than ${MAX_PAGES * PAGE} rows to read at once` };

type PageResult<T> = { data: T[] | null; error: { message: string; code?: string } | null };

export async function paginateAll<T = Record<string, unknown>>(
  makeQuery: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<PageResult<T>> {
  const all: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await makeQuery(from, from + PAGE - 1);
    if (error) return { data: null, error };
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE) return { data: all, error: null }; // short page → last page
  }
  return { data: null, error: TOO_MANY_ROWS };
}

// chunkIn — split a code list into ≤size batches so a `.in(col, codes)` filter
// never builds a >1000-element IN list (PostgREST will reject / the URL blows
// the length limit). Run the query per chunk and merge the rows.
//
//   const rows = await chunkIn(codes, (batch) =>
//     sb.from('...').select('...').in('item_code', batch),
//   );
//
// Each chunk is also paginated, so a single chunk that returns >1000 rows
// (e.g. many lines per code) is read in full.
export async function chunkIn<T = Record<string, unknown>>(
  codes: string[],
  makeQuery: (batch: string[], from: number, to: number) => PromiseLike<PageResult<T>>,
  size = 200,
): Promise<{ data: T[]; error: { message: string; code?: string } | null }> {
  const merged: T[] = [];
  for (let i = 0; i < codes.length; i += size) {
    const batch = codes.slice(i, i + size);
    const { data, error } = await paginateAll<T>((from, to) => makeQuery(batch, from, to));
    if (error) return { data: merged, error };
    merged.push(...(data ?? []));
  }
  return { data: merged, error: null };
}

/** The rows of a paged read, or an error thrown: for a place that only takes `data`, where a failed page would read as
 *  "there are none" (or, from chunkIn, as the rows read so far). */
export function allRows<T>(read: { data: T[] | null; error: { message: string } | null }): { data: T[] } {
  if (read.error) throw new Error(`Not every row could be read: ${read.error.message}`);
  return { data: read.data ?? [] };
}
