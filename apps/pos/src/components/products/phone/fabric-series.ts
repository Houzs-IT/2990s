// Products › Fabrics on a phone: the fabrics by series, and the Price 1-6 their sofas and bedframes sell at.
import { ORDINARY_SOFA_TIER, SOFA_PRICE_TIERS } from '@2990s/shared';
import { groupFabricSeries, type ColourRef, type SeriesRef } from '../../../lib/fabric-series-groups';
import type { FabricTrackingRow } from '../../../lib/products/fabric-queries';
import { FABRIC_USES, fabricLevel, SOFA_TIER_CODE, type FabricUse } from '../../../lib/sofa-price-tiers';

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

/** "P2", or "P3, P5" when they differ, and "Sofa P5 · Bed P2" when a bedframe sells at another
 *  price than a sofa. An ordinary series is all P2. */
export function fabricLevels(fabrics: readonly FabricTrackingRow[]): { words: string; ordinary: boolean } {
  const at = (use: FabricUse) => {
    const levels = new Set(fabrics.map((f) => fabricLevel(f, use)));
    return SOFA_PRICE_TIERS.filter((t) => levels.has(t)).map((t) => SOFA_TIER_CODE[t]).join(', ');
  };
  const same = fabrics.every((f) => fabricLevel(f, 'SOFA') === fabricLevel(f, 'BEDFRAME'));
  return {
    words: same ? at('SOFA') : `Sofa ${at('SOFA')} · Bed ${at('BEDFRAME')}`,
    ordinary: fabrics.every((f) => FABRIC_USES.every((use) => fabricLevel(f, use) === ORDINARY_SOFA_TIER)),
  };
}

/** The ids by what each has now: a choice made for all of them is put back group by group. */
export function idsBy<T extends { id: string }, V>(rows: readonly T[], valueOf: (row: T) => V): [value: V, ids: string[]][] {
  const groups = new Map<V, string[]>();
  for (const row of rows) groups.set(valueOf(row), [...(groups.get(valueOf(row)) ?? []), row.id]);
  return [...groups];
}
