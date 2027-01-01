// ----------------------------------------------------------------------------
// reconcile-ledger — read-only inventory-ledger integrity sweep.
//
// Inventory writes across the ERP are best-effort: a failed movement insert
// does NOT roll back the parent document (see every routes/*.ts post / resync
// helper — they accumulate movementErrors and return them rather than
// throwing). So a document can be POSTED / shipped / received while its stock
// movement silently never landed.
//
// This sweep flags every non-cancelled document that, in its current status,
// ALWAYS moves stock but has ZERO matching inventory_movements rows — a silent
// partial-write the operator can then re-post or investigate.
//
// Pure read-only. Every read is paged, because PostgREST hands back at most 1000 rows
// however large the .limit: a movement past the first 1000 would make a good document
// look wrong. A read that fails, or a table too large to read whole, throws, so the
// answer is never "all fine" from half the rows. Shared by:
//   • routes/inventory.ts       GET /reconcile   (operator-facing detail)
//   • routes/health.ts          GET /ledger      ("Inventory ledger integrity")
//   • lib/health-stock-check.ts once a night, for the health report to the IT Hub
//
// Match key = `${source_doc_type}::${source_doc_id}` where source_doc_id is the
// document HEADER's own id. The source_doc_type for each flow is the PRIMARY
// label the write path stamps on the FIRST movement of a fresh document (later
// resync deltas reuse 'STOCK_TRANSFER', but a document that moved stock at all
// always has at least its primary-label row, so matching on the primary label
// alone never false-flags a doc that did move).
// ----------------------------------------------------------------------------

import { paginateAll } from './paginate-all';

/** One flagged document — a posted/shipped doc with no matching movement. */
export type LedgerIssue = { docType: string; id: string; docNo: string; status: string };

/** Full reconcile result; same shape the /reconcile route has always returned. */
export type ReconcileResult = { asOf: string; issueCount: number; issues: LedgerIssue[] };

// Delivery-Order shipped states that mean the DO has deducted stock (OUT).
// Identical to consignment-notes' SHIPPED_STATES — a dispatched/in-transit/
// signed/delivered/invoiced doc has shipped, so it must have an OUT movement.
const DO_SHIPPED = ['DISPATCHED', 'IN_TRANSIT', 'SIGNED', 'DELIVERED', 'INVOICED'];

// A row from any document header read below: id + a doc-number col + status.
type DocRow = Record<string, string | null | undefined>;

/** paginateAll stops at 50 pages of 1000 and says nothing, so a full 50,000 is not trusted. */
const READ_MAX = 50_000;
const READ_LIMIT_MS = 5_000;

async function readAll(sb: any, table: string, columns: string, filter: (q: any) => any = (q) => q): Promise<DocRow[]> {
  const { data, error } = await paginateAll<DocRow>((from, to) =>
    filter(sb.from(table).select(columns)).order('id').range(from, to).abortSignal(AbortSignal.timeout(READ_LIMIT_MS)),
  );
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  if (rows.length >= READ_MAX) throw new Error(`${table} has too many rows to check`);
  return rows;
}

/**
 * Run the read-only ledger reconcile sweep against the supabase client.
 * `sb` is the public-schema supabase client downstream handlers read off
 * c.get('supabase') — the same one the inventory route uses.
 */
export async function reconcileLedger(sb: any): Promise<ReconcileResult> {
  // All movements, indexed by `${type}::${doc_id}` so the per-doc check is O(1).
  const hasMov = new Set<string>();
  for (const m of await readAll(sb, 'inventory_movements', 'source_doc_type, source_doc_id')) {
    if (m.source_doc_id) hasMov.add(`${m.source_doc_type}::${m.source_doc_id}`);
  }

  const issues: LedgerIssue[] = [];
  // flag(docType, movType, rows, numCol): a doc with id X but no `${movType}::X`
  // movement row is flagged. numCol is the header's human doc-number column.
  const flag = (docType: string, movType: string, rows: DocRow[], numCol: string) => {
    for (const r of rows) {
      const id = (r.id as string) ?? '';
      if (id && !hasMov.has(`${movType}::${id}`)) {
        issues.push({ docType, id, docNo: (r[numCol] as string) ?? id, status: (r.status as string) ?? '' });
      }
    }
  };

  const [
    grns, dos, prs, drs,
    transfers, csNotes, csReturns, pcReceives, pcReturns,
  ] = await Promise.all([
    // ── existing coverage (unchanged) ──────────────────────────────────────
    readAll(sb, 'grns', 'id, grn_number, status', (q) => q.eq('status', 'POSTED')),
    readAll(sb, 'delivery_orders', 'id, do_number, status', (q) => q.in('status', DO_SHIPPED)),
    readAll(sb, 'purchase_returns', 'id, return_number, status', (q) => q.neq('status', 'CANCELLED')),
    readAll(sb, 'delivery_returns', 'id, return_number, status', (q) => q.neq('status', 'CANCELLED')),
    // ── new coverage (all remaining stock-moving document types) ───────────
    // Stock Transfer: only ever POSTED or CANCELLED (DRAFT dropped in mig 0078);
    // a POSTED transfer with qty>0 lines always writes paired OUT/IN movements
    // labelled STOCK_TRANSFER on the header id.
    readAll(sb, 'stock_transfers', 'id, transfer_no, status', (q) => q.eq('status', 'POSTED')),
    // Consignment Note (dispatch, stock OUT): created directly at DISPATCHED and
    // only moves among DO_SHIPPED states or CANCELLED. The first ship-out writes
    // a CS_DO OUT on the header id (consignment_delivery_orders).
    readAll(sb, 'consignment_delivery_orders', 'id, do_number, status', (q) => q.in('status', DO_SHIPPED)),
    // Consignment Return (stock IN): posts immediately on create (no DRAFT);
    // first IN is labelled CS_DR on the header id.
    readAll(sb, 'consignment_delivery_returns', 'id, return_number, status', (q) => q.neq('status', 'CANCELLED')),
    // Purchase Consignment Receive (stock IN): posts immediately on create;
    // first IN labelled PC_RECEIVE on the header id.
    readAll(sb, 'purchase_consignment_receives', 'id, receive_number, status', (q) => q.neq('status', 'CANCELLED')),
    // Purchase Consignment Return (stock OUT): posts immediately on create;
    // first OUT labelled PC_RETURN on the header id.
    readAll(sb, 'purchase_consignment_returns', 'id, return_number, status', (q) => q.neq('status', 'CANCELLED')),
  ]);

  // EXCLUDED — Stock Take (stock_takes): a posted take with NO counted variance
  // legitimately writes ZERO movements, so flagging zero-movement takes would be
  // a guaranteed false positive. Intentionally not swept here.

  flag('GRN', 'GRN', grns, 'grn_number');
  flag('Delivery Order', 'DO', dos, 'do_number');
  flag('Purchase Return', 'PURCHASE_RETURN', prs, 'return_number');
  flag('Delivery Return', 'DR', drs, 'return_number');
  flag('Stock Transfer', 'STOCK_TRANSFER', transfers, 'transfer_no');
  flag('Consignment Note', 'CS_DO', csNotes, 'do_number');
  flag('Consignment Return', 'CS_DR', csReturns, 'return_number');
  flag('PC Receive', 'PC_RECEIVE', pcReceives, 'receive_number');
  flag('PC Return', 'PC_RETURN', pcReturns, 'return_number');

  return { asOf: new Date().toISOString(), issueCount: issues.length, issues };
}
