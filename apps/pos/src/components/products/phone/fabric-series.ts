// Products › Fabrics on a phone: the fabrics by series, and the Price 1-4 their sofas sell at.
import { ORDINARY_SOFA_TIER } from '@2990s/shared';
import { groupFabricSeries, type ColourRef, type SeriesRef } from '../../../lib/fabric-series-groups';
import { fabricSofaTier, type FabricTrackingRow } from '../../../lib/products/fabric-queries';

export interface FabricSeries extends SeriesRef { fabrics: FabricTrackingRow[] }

const codeKey = (code: string) => code.trim().toUpperCase();

/** Every fabric once, under the series it is saved with; one without goes where the selling
 *  library (`library`, `colours`) has it, or stands by itself. */
export function fabricSeries(rows: readonly FabricTrackingRow[], library: readonly SeriesRef[], colours: readonly ColourRef[]): FabricSeries[] {
  const home = new Map(colours.map((c) => [codeKey(c.colourId), c.fabricId]));
  const label = new Map(library.map((f) => [f.id, f.label]));
  const refs = rows.map((r) => ({ fabricId: home.get(codeKey(r.fabric_code)) ?? r.fabric_code, colourId: r.fabric_code, label: '' }));
  const homes = [...new Set(refs.map((r) => r.fabricId))].map((id) => ({ id, label: label.get(id) ?? id }));
  const { series, coloursBySeries } = groupFabricSeries(homes, refs, [...rows]);
  const byCode = new Map(rows.map((r) => [r.fabric_code, r]));
  return series.map((s) => ({ ...s, fabrics: coloursBySeries.get(s.id)!.map((c) => byCode.get(c.colourId)!) }));
}

/** "EM-01 Pearl". The code by itself where the name does not have it. */
export function fabricName({ fabric_code: code, fabric_description: description }: Pick<FabricTrackingRow, 'fabric_code' | 'fabric_description'>): { name: string; code?: string } {
  const name = description?.trim() || code;
  return codeKey(name).includes(codeKey(code)) ? { name } : { name, code };
}

/** "P2", or "P3, P4" when they differ. An ordinary series is all P2. */
export function sofaTiers(fabrics: readonly FabricTrackingRow[]): { words: string; ordinary: boolean } {
  const tiers = [...new Set(fabrics.map(fabricSofaTier))].sort();
  return { words: tiers.map((t) => t.replace('PRICE_', 'P')).join(', '), ordinary: tiers.every((t) => t === ORDINARY_SOFA_TIER) };
}

/** The ids by what each has now: a choice made for all of them is put back group by group. */
export function idsBy<T extends { id: string }, V>(rows: readonly T[], valueOf: (row: T) => V): [value: V, ids: string[]][] {
  const groups = new Map<V, string[]>();
  for (const row of rows) groups.set(valueOf(row), [...(groups.get(valueOf(row)) ?? []), row.id]);
  return [...groups];
}
