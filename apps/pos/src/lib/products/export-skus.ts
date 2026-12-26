// The price list as a CSV file, for the tablet's "Export SKUs" and the phone's "…" window.
import type { MfgProductRow } from './mfg-products-queries';

/* POS port: cost columns are kept OUT of the CSV. cost_price_sen was always
   dropped; post-0109 base_price_sen / price1_sen now mean COST too, so they
   are dropped as well — sales-side exports carry only the customer-facing
   SELLING price (sell_price_sen), never purchase cost. */
const CSV_COLUMNS = [
  'code', 'name', 'category', 'description', 'base_model', 'size_label',
  'sell_price_sen',
  'unit_m3_milli',
  'status', 'branding',
] as const;

export function skusCsvFile(rows: readonly MfgProductRow[]): File {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    const cells = CSV_COLUMNS.map((col) => {
      const v = (r as unknown as Record<string, unknown>)[col];
      if (v == null) return '';
      const s = String(v);
      // RFC4180: quote if contains comma, quote, or newline
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    });
    lines.push(cells.join(','));
  }
  return new File([lines.join('\n')], `2990s-skus-${new Date().toISOString().slice(0, 10)}.csv`, { type: 'text/csv;charset=utf-8' });
}

export function exportSkusCsv(rows: readonly MfgProductRow[]): void {
  const file = skusCsvFile(rows);
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  URL.revokeObjectURL(url);
}
