/**
 * The lists behind the health report, sent to the Houzs IT Hub right after it
 * (POST /api/v1/sys/health/details). The hub drops anything its docs/system-api.md does
 * not name, and keeps only the newest message.
 *
 * Pure: everything here was already measured for the report, or last night. What this
 * system does not measure is said so ("not_measured") and is never shown as fine.
 */
import type { HealthFacts, HealthReport, HealthStatus } from './health-hub';
import type { StockCheck } from './health-stock-check';

export type DetailStatus = HealthStatus | 'not_measured';
type Row = { status?: DetailStatus } & Record<string, string | number | boolean | null | undefined>;
export interface DetailSection {
  status: DetailStatus;
  summary: string;
  read_at: string | null;
  total: number;
  rows: Row[];
}

const RANKS: Record<DetailStatus, number> = { off: 0, ok: 1, not_measured: 2, warning: 3, critical: 4 };
const worst = (rows: Row[]): DetailStatus =>
  rows.reduce<DetailStatus>((a, r) => (r.status && RANKS[r.status] > RANKS[a] ? r.status : a), 'off');

const notMeasured = (summary: string): DetailSection => ({ status: 'not_measured', summary, read_at: null, total: 0, rows: [] });

/** Two nights missed: what was found then says nothing about today. */
const STOCK_OLD_MS = 50 * 3_600_000;

/** The stock check as the report's own card, and as the words the other lists repeat. */
export function rateStockCheck(kept: StockCheck | null, time: string): { value: string; status: HealthStatus; summary: string } {
  if (!kept?.readAt) return { value: 'Not measured', status: 'warning', summary: 'Could not be checked yet. It runs once a night.' };
  if (Date.parse(time) - Date.parse(kept.readAt) > STOCK_OLD_MS) {
    return { value: 'Not measured', status: 'warning', summary: 'Could not be checked in the last two nights.' };
  }
  if (!kept.count) return { value: '0', status: 'ok', summary: 'Every posted document moved its stock. Checked once a night.' };
  const named = kept.issues.slice(0, 3).map((i) => `${i.docType} ${i.docNo}`).join(', ');
  const more = kept.count > 3 ? ` and ${kept.count - 3} more` : '';
  return { value: String(kept.count), status: 'warning', summary: `Posted, but no stock moved: ${named}${more}. Check the stock of each in the office app.`.slice(0, 200) };
}

function errorsSection(facts: HealthFacts, report: HealthReport): DetailSection {
  if (!facts.appErrors) return notMeasured('The errors could not be read this time');
  const PLACES = { api: 'Server', pos: 'POS', office: 'Office app' } as const;
  const rows = [
    ...facts.appErrors.latest.map((e) => ({
      kind: e.source === 'api' ? 'Request failed' : 'Error on the page',
      place: `${PLACES[e.source]}: ${e.path}`,
      message: [e.name, e.status && `answer ${e.status}`, e.version && `version ${e.version}`].filter(Boolean).join(', '),
      count: e.count,
      people: null,
      last_at: e.at,
    })),
    ...facts.problems.filter((p) => p.where === 'Payment slip upload').map((p) => ({ kind: 'Payment slip', place: 'Payment slip upload', message: p.what, count: 1, people: null, last_at: p.at })),
  ];
  const own = report.checks.find((c) => c.key === 'errors_24h');
  return {
    status: own && own.status !== 'off' ? own.status : 'not_measured',
    summary: rows.length
      ? `${own?.summary ?? ''}. One line for each hour and app, with the latest error of that hour`.slice(0, 300)
      : facts.slipFailures24h === null ? 'The payment slips could not be read this time' : 'No error in 24 hours',
    read_at: facts.time,
    total: rows.length,
    rows: rows.slice(0, 100),
  };
}

function databaseSection(facts: HealthFacts, report: HealthReport): DetailSection {
  const size = report.checks.find((c) => c.key === 'db_size');
  const speed = report.checks.find((c) => c.key === 'db_speed');
  const { capacity } = facts;
  const rows: Row[] = [
    { name: 'Answer time', status: speed?.status ?? 'not_measured', value: speed?.value ?? '', note: speed?.summary ?? '', read_at: facts.time },
    { name: 'Size and connections', status: capacity && size ? size.status : 'not_measured', value: capacity && size ? size.value : '', note: size?.summary ?? '', read_at: facts.time },
    { name: 'Memory, long questions and largest tables', status: 'not_measured', value: '', note: 'This system does not read them. They are in the Supabase dashboard.', read_at: null },
  ];
  return { status: worst(rows), summary: `Answers in ${speed?.value ?? '?'}, size ${capacity && size ? size.value : 'not read'}. Memory is not measured`, read_at: facts.time, total: rows.length, rows };
}

function checksSection(facts: HealthFacts): DetailSection {
  const { stockCheck: kept } = facts;
  const rated = rateStockCheck(kept, facts.time);
  const isRead = rated.value !== 'Not measured';
  const rows: Row[] = [
    { name: 'Stock moved for every posted document', status: isRead ? rated.status : 'not_measured', note: rated.summary, last_at: kept?.readAt ?? null },
    ...(isRead ? kept?.issues ?? [] : []).map((i) => ({ name: `${i.docType} ${i.docNo}`, status: 'warning' as const, note: `Status ${i.status}. Posted, but no stock moved.`, last_at: kept?.readAt ?? null })),
    { name: 'Copy of the database', status: 'not_measured', note: 'Supabase makes it. This system cannot see whether it worked.', last_at: null },
  ];
  return { status: worst(rows), summary: isRead && rated.status === 'ok' ? 'Stock check is good. The copy of the database is not measured' : rated.summary, read_at: facts.time, total: 2 + (isRead ? kept?.count ?? 0 : 0), rows };
}

export function buildHealthDetails(facts: HealthFacts, report: HealthReport): { time: string; sections: Record<string, DetailSection> } {
  return {
    time: facts.time,
    sections: {
      errors: errorsSection(facts, report),
      database: databaseSection(facts, report),
      backups: checksSection(facts),
      services: {
        status: 'not_measured',
        summary: 'Only file storage is measured',
        read_at: facts.time,
        total: 2,
        rows: [
          { name: 'File storage', status: facts.appErrors ? 'ok' : 'not_measured', value: facts.appErrors ? 'Answering' : '', note: facts.appErrors ? '' : 'Could not be read this time', last_at: facts.appErrors ? facts.time : null },
          { name: 'Houzs ERP, where the POS saves its orders', status: 'not_measured', value: '', note: 'See the Houzs ERP page here. This system does not ask it.', last_at: null },
        ],
      },
      jobs: notMeasured('This system does not record when its timed jobs run'),
      transfers: notMeasured('Customers and order changes copied to Houzs ERP are watched there, not here'),
      sign_ins: notMeasured('This system does not count failed sign-ins'),
    },
  };
}
