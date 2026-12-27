// What changing the option lists saves: one at a time on a phone and through the AI Connector,
// any of them together on the tablet. Houzs keeps all the lists of Special Add-ons and Maintenance as ONE block, and a
// new version of it for every save. A version that waits for a later day carries every list as
// it was when it was made, and takes the place of whatever was changed in between. So a change
// goes into the version of its own day and into every one that waits after it, and nothing else
// in any of them moves (owner 2026-12-27).
import { maintEntryWithValue } from '../index';
import { entriesOf, entryName, listInfo, optionName, OPTION_LISTS, type OptionEntry, type OptionListKey } from './option-lists';
import type { MaintenanceConfig, MaintenanceHistoryRow, PricedOption } from './product-models';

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
  return [...laterSaves(versions, day, list, was, is, renamed && [renamed]), { effectiveFrom: day, config: is }];
}

/** What was changed in one list on `day`, for the versions that wait after it. */
export const laterSaves = (versions: ListVersions, day: string, list: OptionListKey, was: MaintenanceConfig, is: MaintenanceConfig, renamed?: readonly Renamed[]): ListSave[] =>
  later(versions, day, (theirs) => carry(list, was, is, theirs, renamed));

/** The last day first, and the day of the change after them all: when a save fails halfway,
 *  saving again finds what is still missing. */
const later = ({ waiting }: ListVersions, day: string, bring: (theirs: MaintenanceConfig) => MaintenanceConfig): ListSave[] =>
  waiting.filter((w) => w.day > day).reverse().flatMap((w) => {
    const config = bring(w.config);
    return config === w.config ? [] : [{ effectiveFrom: w.day, config }];
  });

/** What the tablet saves: its Edit opens all the lists as they are (`was`), and Save sends them
 *  for one day with whatever was changed in any of them (`is`). On that day it counts before what
 *  was waiting for it already. */
export function savesOfDraft(versions: ListVersions, day: string, was: MaintenanceConfig, is: MaintenanceConfig): ListSave[] {
  const lists = (Object.keys(OPTION_LISTS) as OptionListKey[]).map((list) => ({ list, renamed: renamesIn(list, was, is) }));
  const bring = (from: MaintenanceConfig, to: MaintenanceConfig, theirs: MaintenanceConfig, mine: boolean) =>
    lists.reduce((config, { list, renamed }) => carry(list, from, to, config, renamed, mine), theirs);
  const before = listsOn(versions, day);
  const after = bring(was, is, before, true);
  return after === before ? [] : [...later(versions, day, (theirs) => bring(before, after, theirs, false)), { effectiveFrom: day, config: after }];
}

/** Entries that were given another name where they stand. */
export function renamesIn(list: OptionListKey, was: MaintenanceConfig, is: MaintenanceConfig): Renamed[] {
  const [had, has] = [entriesOf(was, list), entriesOf(is, list)].map((entries) => entries.map((e) => entryName(e).trim())) as [string[], string[]];
  return had.flatMap((from, i) => {
    const to = has[i];
    return from && to && from !== to && !has.includes(from) && !had.includes(to) ? [{ from, to }] : [];
  });
}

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
  return same(back, before) ? { saves: later, drop: at.ids } : { saves: [...later, { effectiveFrom: day, config: back }], drop: [] };
}

/* ── bringing a change into another version ───────────────────────────────── */

/** What was changed in one list from `was` to `is`, made to `theirs` too, except where that has
 *  a change of its own. With `mine` this one counts there too. The same object back: nothing to
 *  bring. */
function carry(list: OptionListKey, was: MaintenanceConfig, is: MaintenanceConfig, theirs: MaintenanceConfig, renamed: readonly Renamed[] = [], mine = false): MaintenanceConfig {
  const key = wordsKey(list);
  if (same(is[list], was[list]) && (!key || same(is[key], was[key]))) return theirs;
  const before = renamed.reduce((config, r) => renameOption(config, list, r), was);
  const into = renamed.reduce((config, r) => renameOption(config, list, r), theirs);
  const [had, has, have] = [byName(before, list), byName(is, list), byName(into, list)];
  // What either side took out stays out.
  const ours = [...has.keys()].filter((n) => have.has(n) || !had.has(n));
  const own = [...have.keys()].filter((n) => has.has(n) || !had.has(n));
  const sameOrder = same([...had.keys()].filter((n) => have.has(n)), [...have.keys()].filter((n) => had.has(n)));
  const entries = same(into[list], before[list]) ? entriesOf(is, list) : (sameOrder ? woven(ours, own) : woven(own, ours)).map((name) => {
    const [old, now, entry] = [had.get(name), has.get(name), have.get(name)];
    if (!entry) return now!;
    if (!now || (!old && !mine)) return entry;
    return entryOf(list, carryFields(old ? fieldsOf(old) : {}, fieldsOf(now), fieldsOf(entry), mine));
  });
  const next = { ...into, [list]: orNone([...entries], theirs[list]) };
  if (key) {
    // Where the change keeps them under a new name too, each version has its own there.
    const kept = renamed.filter(({ to }) => is[key]?.[to] && !was[key]?.[to]);
    const wordsIn = (config: MaintenanceConfig) => kept.reduce<Record<string, Fields>>((all, { from, to }) => (all[from] && !all[to] ? { ...all, [to]: all[from] } : all), { ...config[key] });
    const [wordsBefore, words] = [wordsIn(was), wordsIn(theirs)];
    for (const name of new Set([...Object.keys(wordsBefore), ...Object.keys(is[key] ?? {})])) {
      const said = carryFields(wordsBefore[name] ?? {}, is[key]?.[name] ?? {}, words[name] ?? {}, mine);
      if (Object.keys(said).length) words[name] = said; else delete words[name];
    }
    Object.assign(next, { [key]: orNone(words, theirs[key]) });
  }
  return same(next, theirs) ? theirs : next;
}

function carryFields(was: Fields, is: Fields, theirs: Fields, mine: boolean): Fields {
  const next = { ...theirs };
  for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (is[key] === was[key] || (!mine && theirs[key] !== was[key])) continue;
    if (is[key] === undefined) delete next[key]; else next[key] = is[key];
  }
  return next;
}
/** Not where the old name is not there, or the new one already is: Houzs renames a compartment itself. */
export const renameOption = (config: MaintenanceConfig, list: OptionListKey, { from, to }: Renamed): MaintenanceConfig => {
  const names = byName(config, list);
  return names.has(from) && !names.has(to)
    ? { ...config, [list]: entriesOf(config, list).map((e) => (entryName(e) === from ? maintEntryWithValue(e, to) : e)) } : config;
};
/** The first names in their order, and each one that only `others` has after the one it follows there. */
function woven(names: readonly string[], others: readonly string[]): string[] {
  const all = [...names];
  others.forEach((name, i) => { if (!all.includes(name)) all.splice(i ? all.indexOf(others[i - 1]!) + 1 : 0, 0, name); });
  return all;
}
const fieldsOf = (entry: OptionEntry): Fields => (typeof entry === 'string' ? { value: entry } : { ...entry });
/** Without a price, an entry is only its name for as long as it is on. */
const entryOf = (list: OptionListKey, fields: Fields): OptionEntry => (listInfo(list).priced || Object.keys(fields).length > 1 ? fields : fields.value) as OptionEntry;
const byName = (config: MaintenanceConfig, list: OptionListKey) => new Map(entriesOf(config, list).map((e) => [entryName(e), e]));
/** A version that had no such list, and gets nothing in it, stays without. */
const orNone = <T extends object>(value: T, had: unknown): T | undefined => (had || Object.keys(value).length ? value : undefined);

/** The database gives the keys of an object back in another order. */
const inOrder = (value: unknown): unknown => (Array.isArray(value) ? value.map(inOrder)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, inOrder(v)])) : value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));
