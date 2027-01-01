// The price list as a CSV file for Excel, out and back in: the tablet's "Export SKUs" and
// "Import prices", and the same two in the phone's "…" window (owner 2026-12-27: with every
// one of Price 1-6). Selling prices only: Houzs's cost never goes into it.
//
// One line for each SKU, and for a sofa module one for each seat size. Prices are in RM. A
// sofa and a bedframe have theirs under P1 to P6, everything else under "Price". The headers
// carry the leather, "P5 (FL)", because full leather was P4 until 2026-12-27: a file from then
// must never be read as half thick leather.
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS, bedframePriceAt, type SofaPriceTier } from '@2990s/shared';
import { byHeight } from '@2990s/shared/pos/sofa-combo-rule';
import { SOFA_TIER_SHORT, hasLevels } from '../sofa-price-tiers';
import type { MfgProductRow } from './mfg-products-queries';
import type { Product } from './products-list';
import { seatLabel, seatSizesOf } from './seat-sizes';
import { ownPrice, type SkuChange } from './sku-prices';

const [CODE, SEAT, PRICE, PWP] = ['Code', 'Seat size', 'Price', 'PWP price'];
const LEVELS = SOFA_PRICE_TIERS.map((tier) => ({ tier, price: SOFA_TIER_SHORT[tier], pwp: `PWP ${SOFA_TIER_SHORT[tier]}` }));
const PRICES = [PRICE, PWP, ...LEVELS.map((l) => l.price), ...LEVELS.map((l) => l.pwp)];
const COLUMNS = [CODE, 'Name', 'Category', 'Description', 'Model', 'Size', SEAT, ...PRICES, 'Unit (m³)', 'Status', 'Branding'];

/* ─────────────── out ─────────────── */

const inRm = (sen: number | null | undefined): string => (sen ? String(sen / 100) : '');
/** RFC 4180: quoted if it has a comma, a quote or a new line. */
const quoted = (value: unknown): string => { const s = value == null ? '' : String(value); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function linesOf(sku: MfgProductRow, product: Product): Record<string, unknown>[] {
  const about = {
    [CODE]: sku.code, Name: sku.name, Category: sku.category, Description: sku.description, Model: sku.base_model, Size: sku.size_label,
    'Unit (m³)': sku.unit_m3_milli / 1000, Status: sku.status, Branding: sku.branding,
  };
  if (product.category === 'SOFA') {
    const seats = seatSizesOf(product).map((s) => s.size);
    return (seats.length ? seats : ['']).map((seat) => ({ ...about, [SEAT]: seat, ...Object.fromEntries(LEVELS.map((l) => [l.price, inRm(ownPrice(sku, seat, l.tier))])) }));
  }
  const at = (tier: SofaPriceTier) => bedframePriceAt(sku, tier);
  if (hasLevels(product.category)) return [{ ...about, ...Object.fromEntries(LEVELS.flatMap((l) => [[l.price, inRm(at(l.tier).sellSen)], [l.pwp, inRm(at(l.tier).pwpSen)]])) }];
  return [{ ...about, [PRICE]: inRm(sku.sell_price_sen), [PWP]: inRm(sku.pwp_price_sen) }];
}

export function skusCsvFile(products: readonly Product[]): File {
  const lines = products.flatMap((p) => p.skus.flatMap((sku) => linesOf(sku, p)));
  const text = [COLUMNS, ...lines.map((line) => COLUMNS.map((c) => line[c]))].map((cells) => cells.map(quoted).join(',')).join('\r\n');
  // The mark at the start is what makes Excel read the names as UTF-8.
  return new File(['\uFEFF', text], `2990s-skus-${new Date().toISOString().slice(0, 10)}.csv`, { type: 'text/csv;charset=utf-8' });
}

export function exportSkusCsv(products: readonly Product[]): void {
  const file = skusCsvFile(products);
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  URL.revokeObjectURL(url);
}

/* ─────────────── and back in ─────────────── */

/** The cells of a CSV file. Excel writes ; between them where the computer uses a comma in numbers. */
export function csvCells(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const head = body.slice(0, body.search(/[\r\n]|$/));
  const between = [',', ';', '\t'].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [[]];
  let cell = '';
  let inQuotes = false;
  const endCell = () => { rows.at(-1)!.push(cell); cell = ''; };
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (inQuotes) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
    } else if (c === '"' && cell === '') inQuotes = true;
    else if (c === between) endCell();
    else if (c === '\n') { endCell(); rows.push([]); } else if (c !== '\r') cell += c;
  }
  endCell();
  return rows;
}

/** "4,990", "RM 4990.50" in sen; null = 0, which takes the price away. undefined = not a
 *  price, "4990,50" included: read as thousands it would be a hundred times as much. */
function senOf(typed: string): number | null | undefined {
  const rm = typed.replace(/^RM/i, '').trim();
  return /^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(rm) ? Math.round(Number(rm.replace(/,/g, '')) * 100) || null : undefined;
}

/** One price that changes, to be looked at before anything is saved. */
export interface PriceMove { what: string; was: number | null; now: number | null; pwp?: true }
export interface PriceImport {
  /** One for each SKU, as they are saved. */
  changes: SkuChange[];
  moves: PriceMove[];
  /** The lines and prices that are left out, and why. */
  problems: string[];
}

/**
 * What a price list would change. Only prices are read: a blank cell stays as it is, and 0
 * takes the price away. It throws where the file is not one of these at all.
 */
export function readPriceList(text: string, products: readonly Product[], everySeat: readonly string[]): PriceImport {
  const [head = [], ...rows] = csvCells(text);
  const plain = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
  const names = head.map(plain);
  const at = new Map([CODE, SEAT, ...PRICES].map((c) => [c, names.indexOf(plain(c))]));
  if (at.get(CODE) === -1) throw new Error('This file has no Code column. Start from the file that Export gives you.');
  const strange = head.filter((h, i) => /^(PWP )?P\s?\d|PRICE/.test(names[i]!) && !PRICES.some((c) => plain(c) === names[i]));
  if (strange.length) throw new Error(`The column ${strange.map((h) => `“${h.trim()}”`).join(', ')} is not in today’s price list, so nothing was read. The levels are ${LEVELS.map((l) => l.price).join(', ')}. Export again and start from that file.`);
  if (!PRICES.some((c) => at.get(c) !== -1)) throw new Error('This file has no prices in it. Start from the file that Export gives you.');

  const skus = new Map(products.flatMap((p) => p.skus.map((sku) => [plain(sku.code), { sku, product: p }] as const)));
  const seatKey = (s: string) => plain(s).replace(/["″”]|INCH(ES)?$/g, '').trim();
  const changes = new Map<string, SkuChange>();
  const moves: PriceMove[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();

  rows.forEach((cells, i) => {
    const cell = (c: string) => (at.get(c) === -1 ? '' : cells[at.get(c)!] ?? '').trim();
    if (cells.every((c) => !c.trim())) return;
    const line = `Line ${i + 2}`;
    const typed = PRICES.filter((c) => cell(c) !== '');
    if (!cell(CODE)) { if (typed.length) problems.push(`${line} has no code.`); return; }
    const found = skus.get(plain(cell(CODE)));
    if (!found) { problems.push(`${line}: there is no SKU ${cell(CODE)}.`); return; }
    const { sku, product } = found;
    const sofa = product.category === 'SOFA';
    const seat = sofa ? [...new Set([...seatSizesOf(product).map((s) => s.size), ...everySeat])].sort(byHeight).find((s) => seatKey(s) === seatKey(cell(SEAT))) : '';
    if (seat === undefined) { if (typed.length) problems.push(`${line}: ${cell(SEAT) ? `there is no seat size ${cell(SEAT)}` : 'it needs a seat size'} for ${sku.code}.`); return; }
    const where = [sku.code, seat && seatLabel(seat)].filter(Boolean).join(' · ');
    if (seen.has(`${sku.id}|${seat}`)) { problems.push(`${line}: ${where} is in the file twice. Only the first line is read.`); return; }
    seen.add(`${sku.id}|${seat}`);

    const takes = sofa ? LEVELS.map((l) => l.price) : hasLevels(product.category) ? LEVELS.flatMap((l) => [l.price, l.pwp]) : [PRICE, PWP];
    for (const column of typed) {
      if (!takes.includes(column)) {
        problems.push(`${line}: ${where} takes no “${column}”. ${sofa ? 'A sofa’s prices go under P1 to P6, and its PWP prices are on its combos' : hasLevels(product.category) ? 'A bedframe’s prices go under P1 to P6' : 'It has one price, under “Price”'}.`);
        continue;
      }
      const now = senOf(cell(column));
      if (now === undefined) { problems.push(`${line}: “${cell(column)}” is not a price (${where}, ${column}).`); continue; }
      const level = LEVELS.find((l) => l.price === column || l.pwp === column);
      const pwp = column.startsWith('PWP');
      const tier = level?.tier ?? ORDINARY_SOFA_TIER;
      const saved = bedframePriceAt(sku, tier);
      const was = sofa ? ownPrice(sku, seat, tier) : (pwp ? saved.pwpSen : saved.sellSen) || null;
      if (now === was) continue;
      moves.push({ what: [where, level ? column : pwp ? 'PWP' : ''].filter(Boolean).join(' · '), was, now, ...(pwp ? { pwp } : {}) });
      const change = changes.get(sku.id) ?? { id: sku.id, name: sku.code, seen: sku };
      const amount = pwp ? { pwp: now } : { price: now };
      changes.set(sku.id, sofa ? { ...change, seats: [...(change.seats ?? []), { size: seat, tier, sen: now }] }
        : tier === ORDINARY_SOFA_TIER ? { ...change, ...amount }
          : { ...change, levels: [...(change.levels ?? []).filter((l) => l.tier !== tier), { ...change.levels?.find((l) => l.tier === tier), tier, ...amount }] });
    }
  });
  return { changes: [...changes.values()], moves, problems };
}
