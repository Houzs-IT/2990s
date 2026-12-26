// "King" and "6 ft · 183 × 190 cm" for a bedframe's or mattress's SKU.
import type { MaintenanceConfig, MfgProductRow } from './mfg-products-queries';
import { sizeLabel } from '@2990s/shared/pos/rule-targets';
import { resolveSizeInfo } from './size-info';

/** "183X190X31CM" as people write it: "183 × 190 × 31 cm". "6FT": "6 ft". */
const written = (text: string): string => text.trim()
  .replace(/(\d)\s*[x×]\s*(?=\d)/gi, '$1 × ')
  .replace(/(\d)\s*(cm|ft)\b/gi, (_, n: string, unit: string) => `${n} ${unit.toLowerCase()}`);

/** King, Queen… A size kept by its measurements only is called by them: "200 × 200". */
export function sizeNameOf(sku: Pick<MfgProductRow, 'size_code' | 'size_label'>, config?: Pick<MaintenanceConfig, 'sizeLabels'> | null): string {
  const code = sku.size_code?.trim() ?? '';
  const info = code ? resolveSizeInfo(code, config) : null;
  if (info && /^\d+\s*[x×]\s*\d+/i.test(info.label)) return written(info.label).replace(/ cm$/, '');
  return code && sizeLabel(code) !== code ? sizeLabel(code) : sku.size_label?.trim() || code;
}

/** Its measurements: a mattress says its thickness in its name. '' = not known. */
export function sizeMeasureOf(sku: Pick<MfgProductRow, 'size_code' | 'name'>, config?: Pick<MaintenanceConfig, 'sizeLabels'> | null): string {
  const named = /\d+\s*[x×]\s*\d+\s*[x×]\s*\d+\s*cm/i.exec(sku.name)?.[0];
  if (named) return written(named);
  const code = sku.size_code?.trim();
  if (!code) return '';
  const { label, dim } = resolveSizeInfo(code, config);
  return [label === code ? '' : label, dim].filter(Boolean).map(written).join(' · ');
}
