// What changed in one option list on which day, for the History window of a phone.
import type { MaintenanceConfig, MaintenanceHistoryRow } from '../../../lib/products/mfg-products-queries';
import { versionsOf } from '../../../lib/products/option-list-changes';
import { entriesOf, entryName, optionName, optionValues, sizeWords, type OptionListKey } from '../../../lib/products/option-lists';
import { writeSen } from './BigPrice';
import type { HistoryDay } from './HistoryWindow';

/** What changed in one list on which day, the newest first. */
export function historyOf(rows: readonly MaintenanceHistoryRow[], list: OptionListKey): HistoryDay[] {
  const versions = versionsOf(rows);
  return versions.flatMap((v, i) => {
    const before = versions[i - 1]?.config;
    const changes = before ? differences(list, before, v.config) : [];
    return changes.length ? [{ id: v.day, day: v.day, waiting: v.waiting, changes }] : [];
  }).reverse();
}

const WORDS = [['label', 'name'], ['dimensions', 'size'], ['description', 'description']] as const;

function differences(list: OptionListKey, before: MaintenanceConfig, after: MaintenanceConfig): HistoryDay['changes'] {
  const [had, has] = [entriesOf(before, list).map(entryName), entriesOf(after, list).map(entryName)];
  const line = (what: string, was: string, now: string) => ({ what, was: was || '–', now: now || '–' });
  const renamed = new Set<string>();
  const kept = has.flatMap((name, i) => {
    const called = optionName(list, name);
    const now = optionValues(after, list, name)!;
    // In the same place with another name: it was renamed.
    const old = had.includes(name) ? name : had[i] !== undefined && !has.includes(had[i]) ? had[i] : undefined;
    if (old === undefined) return [line(called, '', now.sellingPriceSen ? writeSen(now.sellingPriceSen) : 'Added')];
    if (old !== name) renamed.add(old);
    const was = optionValues(before, list, old)!;
    return [
      ...(old !== name ? [line('Name', optionName(list, old), called)] : []),
      ...(was.sellingPriceSen !== now.sellingPriceSen ? [line(called, writeSen(was.sellingPriceSen ?? 0), writeSen(now.sellingPriceSen ?? 0))] : []),
      ...(was.active !== now.active ? [line(called, was.active ? 'On' : 'Off', now.active ? 'On' : 'Off')] : []),
      ...WORDS.filter(([field]) => was[field] !== now[field]).map(([field, word]) => line(`${called}, ${word}`, sizeWords(was[field]), sizeWords(now[field]))),
    ];
  });
  const gone = had.filter((name) => !has.includes(name) && !renamed.has(name)).map((name) => {
    const { sellingPriceSen } = optionValues(before, list, name)!;
    return line(optionName(list, name), sellingPriceSen ? writeSen(sellingPriceSen) : '', 'Removed');
  });
  return [...kept, ...gone];
}
