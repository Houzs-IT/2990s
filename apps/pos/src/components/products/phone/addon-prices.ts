// How the extra charges of Special Add-ons and Fabric Add-on are written on a phone, and what
// changed in them when.
import { fmtMoney } from '@2990s/shared';
import type { DatedUpgradePrices, UpgradePriceChange } from '../../../lib/upgrade-prices';
import { writeRm, writeSen } from './BigPrice';
import type { HistoryDay } from './HistoryWindow';

/** "+RM 490", "Free", "−RM 100". */
export const extraCharge = (sen: number): string => (sen ? `${sen > 0 ? '+' : ''}${writeRm(sen)}` : 'Free');

/** The levels of the fabric add-on, as short as the drawings have them. */
export const LEVEL: Record<string, string> = { PRICE_1: '–', PRICE_2: 'A', PRICE_3: 'B' };

/* ── History ──────────────────────────────────────────────────────────────── */

interface Line { what: string; was: string; now: string }
export interface PriceDay extends HistoryDay {
  changes: Line[];
  /** What to cancel while it waits. */
  ids: string[];
}

type Say = (was: unknown, now: unknown) => Line[];
const one = (what: string, show: (value: unknown) => string): Say => (was, now) => [{ what, was: show(was), now: show(now) }];
/** null = no amount of its own. */
const inRm = (rm: unknown) => (rm === null || rm === undefined ? 'standard' : fmtMoney(Number(rm)));
const level = (tier: unknown) => LEVEL[String(tier ?? 'PRICE_1')] ?? String(tier);
const inSen = (sen: number | undefined) => (sen === undefined ? '–' : `${sen < 0 ? '−' : ''}${writeSen(Math.abs(sen))}`);

type Special = DatedUpgradePrices['specialAddons'][number];
const byCompartment = (rows: unknown) => new Map(((rows ?? []) as Special['compartmentPrices']).map((p) => [`with ${p.compartment}`, p.sellingPriceSen]));
const byChoice = (groups: unknown) => new Map(((groups ?? []) as Special['optionGroups']).flatMap((g) => g.choices.map((c) => [`${g.label} ${c.label}`, c.extraSen] as const)));
/** Only the compartments or choices that differ. */
const each = (item: string, read: (value: unknown) => Map<string, number>): Say => (was, now) => {
  const [had, has] = [read(was), read(now)];
  return [...new Set([...had.keys(), ...has.keys()])].filter((k) => had.get(k) !== has.get(k))
    .map((k) => ({ what: `${item}, ${k}`, was: inSen(had.get(k)), now: inSen(has.get(k)) }));
};

/** By the fields Houzs writes a change down with. `item` is a series, a Model or an add-on. */
const linesOf = (item: string): Record<string, Say> => ({
  sofaTier2Delta: one('Sofa, A', inRm),
  sofaTier3Delta: one('Sofa, B', inRm),
  bedframeTier2Delta: one('Bedframe, A', inRm),
  bedframeTier3Delta: one('Bedframe, B', inRm),
  tier2Delta: one(`${item}, A`, inRm),
  tier3Delta: one(`${item}, B`, inRm),
  sofaTier: one(`${item}, sofa`, level),
  bedframeTier: one(`${item}, bedframe`, level),
  sellingPriceSen: one(item, (sen) => inSen(Number(sen ?? 0))),
  compartmentPrices: each(item, byCompartment),
  optionGroups: each(item, byChoice),
});

/** What changed on which day, the newest first. What still waits stands item by item, each
 *  with its own Cancel. `changes` as Houzs gives them: the first day first. */
export function priceDays(changes: readonly UpgradePriceChange[], nameOf: (change: UpgradePriceChange) => string): PriceDay[] {
  const days = new Map<string, PriceDay>();
  for (const c of [...changes].reverse()) {
    const item = nameOf(c);
    const id = c.waiting ? `${c.startsOn} ${c.kind} ${item}` : c.startsOn;
    const day = days.get(id) ?? { id, day: c.startsOn, waiting: c.waiting, changes: [], ids: [] };
    days.set(id, day);
    day.ids.push(c.id);
    // A series can be several fabrics, which all changed alike.
    const said = new Set(day.changes.map((l) => JSON.stringify(l)));
    const say = linesOf(item);
    day.changes.push(...Object.keys(c.now).flatMap((k) => say[k]?.(c.was[k], c.now[k]) ?? []).filter((l) => !said.has(JSON.stringify(l))));
  }
  return [...days.values()];
}
