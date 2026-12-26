// What changing one option list saves. Houzs keeps all the lists of Special Add-ons and
// Maintenance as ONE block, and a new version of it for every save. A version that waits for
// a later day carries every list as it was when it was made, and takes the place of whatever
// was changed in between. So a change goes into the version of its own day and into every one
// that waits after it, and nothing else in any of them moves (owner 2026-12-27).
import { maintEntryWithValue } from '@2990s/shared';
import type { MaintenanceConfig, MaintenanceHistoryRow, PricedOption } from '../../../lib/products/mfg-products-queries';
import { writeSen } from './BigPrice';
import type { HistoryDay } from './HistoryWindow';
import { entriesOf, entryName, listInfo, optionName, optionValues, sizeWords, type OptionEntry, type OptionListKey } from './option-lists';

type Fields = Record<string, unknown>;

/* ── one change to one version ────────────────────────────────────────────── */

export interface OptionEdit {
  name?: string;
  /** null = no extra charge. */
  sellingPriceSen?: number | null;
  /** What is kept beside the list by its name: a size's label and dimensions, a compartment's description. */
  words?: Record<string, string>;
}

/** Where a list keeps those words. The two size lists share one place: K is the same King. */
const wordsKey = (list: OptionListKey) => (list === 'sofaCompartments' ? 'sofaCompartmentMeta' as const : listInfo(list).sized ? 'sizeLabels' as const : null);

const withWords = (config: MaintenanceConfig, list: OptionListKey, name: string, words: Record<string, string> | undefined): MaintenanceConfig => {
  const key = wordsKey(list);
  return key && words ? { ...config, [key]: { ...config[key], [name]: { ...config[key]?.[name], ...words } } } : config;
};
const withPrice = (entry: OptionEntry, sen: number | null): OptionEntry => {
  const { sellingPriceSen: _before, ...rest } = entry as PricedOption;
  return sen ? { ...rest, sellingPriceSen: sen } : rest;
};
const mustBeFree = (config: MaintenanceConfig, list: OptionListKey, name: string, except?: string) => {
  const taken = entriesOf(config, list).map(entryName).find((n) => n !== except && n.toUpperCase() === name.toUpperCase());
  if (taken) throw new Error(`${optionName(list, taken)} is already in the list.`);
};

export function editOption(config: MaintenanceConfig, list: OptionListKey, name: string, edit: OptionEdit): MaintenanceConfig {
  const entries = [...entriesOf(config, list)];
  const at = entries.findIndex((e) => entryName(e) === name);
  if (at < 0) throw new Error(`${optionName(list, name)} is no longer in the list. Someone else changed it.`);
  const to = edit.name ?? name;
  mustBeFree(config, list, to, name);
  const entry = maintEntryWithValue(entries[at]!, to);
  entries[at] = edit.sellingPriceSen === undefined ? entry : withPrice(entry, edit.sellingPriceSen);
  return withWords({ ...config, [list]: entries }, list, to, edit.words);
}

/** A new entry goes last: the order of a list is changed on the computer. */
export function addOption(config: MaintenanceConfig, list: OptionListKey, { name = '', sellingPriceSen = null, words }: OptionEdit): MaintenanceConfig {
  mustBeFree(config, list, name);
  const entry = listInfo(list).priced ? withPrice({ value: name, priceSen: 0 }, sellingPriceSen) : name;
  return withWords({ ...config, [list]: [...entriesOf(config, list), entry] }, list, name, words);
}

export const removeOption = (config: MaintenanceConfig, list: OptionListKey, name: string): MaintenanceConfig =>
  ({ ...config, [list]: entriesOf(config, list).filter((e) => entryName(e) !== name) });

/* ── the versions ─────────────────────────────────────────────────────────── */

export interface ListVersion {
  day: string;
  config: MaintenanceConfig;
  waiting: boolean;
  /** Every row saved for that day. The last one counts. */
  ids: string[];
}
export interface ListVersions { now: MaintenanceConfig; /** The first day first. */ waiting: readonly ListVersion[] }
export interface ListSave { effectiveFrom: string; config: MaintenanceConfig }
export interface Renamed { from: string; to: string }

export function versionsOf(rows: readonly MaintenanceHistoryRow[]): ListVersion[] {
  const days = new Map<string, ListVersion>();
  for (const r of [...rows].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt))) {
    days.set(r.effectiveFrom, { day: r.effectiveFrom, config: r.config, waiting: r.isPending, ids: [...(days.get(r.effectiveFrom)?.ids ?? []), r.id] });
  }
  return [...days.values()];
}

/** The lists as they will be on a day. */
export const listsOn = ({ now, waiting }: ListVersions, day: string): MaintenanceConfig => waiting.filter((w) => w.day <= day).at(-1)?.config ?? now;

/** `change` is made to the version of `day`; the ones that wait after it get the same. */
export function savesOf(versions: ListVersions, day: string, list: OptionListKey, change: (config: MaintenanceConfig) => MaintenanceConfig, renamed?: Renamed): ListSave[] {
  const was = listsOn(versions, day);
  const is = change(was);
  return [...laterSaves(versions, day, list, was, is, renamed), { effectiveFrom: day, config: is }];
}

/** The last day first, and the day of the change after them all: when a save fails halfway,
 *  saving again finds what is still missing. */
export const laterSaves = (versions: ListVersions, day: string, list: OptionListKey, was: MaintenanceConfig, is: MaintenanceConfig, renamed?: Renamed): ListSave[] =>
  versions.waiting.filter((w) => w.day > day).reverse().flatMap((w) => {
    const config = carry(list, was, is, w.config, renamed);
    return config === w.config ? [] : [{ effectiveFrom: w.day, config }];
  });

/** Takes back what one list would change on a day. What the other lists change that day stays. */
export function stopOf(versions: ListVersions, day: string, list: OptionListKey): { saves: ListSave[]; /** The rows to delete, the one that counts last. */ drop: string[] } {
  const at = versions.waiting.find((w) => w.day === day);
  if (!at) throw new Error('This change has already started, or someone cancelled it.');
  const before = versions.waiting.filter((w) => w.day < day).at(-1)?.config ?? versions.now;
  const back = { ...at.config, [list]: before[list] };
  const key = wordsKey(list);
  if (key) {
    const words: Fields = { ...at.config[key] };
    for (const name of [...entriesOf(at.config, list), ...entriesOf(before, list)].map(entryName)) {
      const had = before[key]?.[name];
      if (had) words[name] = had; else delete words[name];
    }
    Object.assign(back, { [key]: orNone(words, before[key]) });
  }
  const later = laterSaves(versions, day, list, at.config, back);
  return sameLists(back, before) ? { saves: later, drop: at.ids } : { saves: [...later, { effectiveFrom: day, config: back }], drop: [] };
}

/* ── bringing a change into another version ───────────────────────────────── */

/** What was changed in one list from `was` to `is`, made to `theirs` too, except where that
 *  has a change of its own. The same object back: nothing to bring. */
function carry(list: OptionListKey, was: MaintenanceConfig, is: MaintenanceConfig, theirs: MaintenanceConfig, renamed?: Renamed): MaintenanceConfig {
  const names = byName(theirs, list);
  if (renamed) {
    if (!names.has(renamed.from) || names.has(renamed.to)) return theirs;
    const rename = (config: MaintenanceConfig) => editOption(config, list, renamed.from, { name: renamed.to });
    return carry(list, rename(was), is, rename(theirs));
  }
  const [had, has] = [byName(was, list), byName(is, list)];
  const entries = entriesOf(theirs, list).flatMap((entry): OptionEntry[] => {
    const [before, after] = [had.get(entryName(entry)), has.get(entryName(entry))];
    if (before && !after) return [];
    return [before && after && typeof entry !== 'string' ? carryFields(fieldsOf(before), fieldsOf(after), fieldsOf(entry)) as unknown as OptionEntry : entry];
  });
  const all = [...has.values()];
  all.forEach((entry, i) => {
    if (!had.has(entryName(entry)) && !names.has(entryName(entry))) entries.splice(i === all.length - 1 ? entries.length : i, 0, entry);
  });
  const next = { ...theirs, [list]: orNone(entries, theirs[list]) };
  const key = wordsKey(list);
  if (key) {
    const words: Record<string, Fields> = { ...theirs[key] };
    for (const name of new Set([...Object.keys(was[key] ?? {}), ...Object.keys(is[key] ?? {})])) {
      const said = carryFields(was[key]?.[name] ?? {}, is[key]?.[name] ?? {}, words[name] ?? {});
      if (Object.keys(said).length) words[name] = said; else delete words[name];
    }
    Object.assign(next, { [key]: orNone(words, theirs[key]) });
  }
  return sameLists(next, theirs) ? theirs : next;
}

function carryFields(was: Fields, is: Fields, theirs: Fields): Fields {
  const next = { ...theirs };
  for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (is[key] === was[key] || theirs[key] !== was[key]) continue;
    if (is[key] === undefined) delete next[key]; else next[key] = is[key];
  }
  return next;
}
const fieldsOf = (entry: OptionEntry): Fields => (typeof entry === 'string' ? { value: entry } : { ...entry });
const byName = (config: MaintenanceConfig, list: OptionListKey) => new Map(entriesOf(config, list).map((e) => [entryName(e), e]));
/** A version that had no such list, and gets nothing in it, stays without. */
const orNone = <T extends object>(value: T, had: unknown): T | undefined => (had || Object.keys(value).length ? value : undefined);

/** The database gives the keys of an object back in another order. */
const inOrder = (value: unknown): unknown => (Array.isArray(value) ? value.map(inOrder)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, inOrder(v)])) : value);
const sameLists = (a: MaintenanceConfig, b: MaintenanceConfig): boolean => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

/* ── History ──────────────────────────────────────────────────────────────── */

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
