// How the phone names a sofa combo: "1A LHF + 1NA + L", by its modules.
import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { byHeight, pricedTiers, pricesAt } from '@2990s/shared/pos/sofa-combo-rule';
import { seatLabel } from '../../../lib/products/seat-sizes';
import type { SofaComboRule } from '../../../lib/products/sofa-combos-queries';
import { SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { splitHand } from '../../../lib/sofa-module-words';
import { shortDay } from '../../phone/days';
import { writeRm } from './BigPrice';
import { pricedHeights } from './ComboData';
import type { HistoryDay } from './HistoryWindow';

const slotWords = (slot: readonly string[]): string => {
  const hands = new Map<string, Set<string | null>>();
  for (const code of slot) { const { base, hand } = splitHand(code); hands.set(base, (hands.get(base) ?? new Set()).add(hand)); }
  return [...hands].map(([base, on]) => (on.size === 1 && !on.has(null) ? `${base} ${[...on][0]}` : base)).join(' / ');
};
/** A module whose either side will do is named without one: "1B + 2A + CNR". */
export const comboWords = (modules: readonly (readonly string[])[]): string => modules.map(slotWords).join(' + ');

const sorted = (slot: string): string => slot.split('/').map((c) => c.trim()).sort().join(' / ');
/** What someone called it. '' when its label only lists its modules, and accessories, again:
 *  the POS writes such a label itself. */
export function ownName({ label, modules }: Pick<SofaComboRule, 'label' | 'modules'>): string {
  const said = label?.trim() ?? '';
  const left = said.split('+').map((part) => part.trim()).filter(Boolean);
  for (const slot of modules) {
    const at = left.findIndex((part) => sorted(part) === sorted(slot.join('/')) || part === slotWords(slot));
    if (at < 0) return said;
    left.splice(at, 1);
  }
  return left.every((part) => /×\s*\d/.test(part)) ? '' : said;
}

/** "From 1 Jan" for a day to come. "Since 16 Dec", with the year when it was another one. */
export const sinceWords = (day: string, today: string): string =>
  (day > today ? `From ${shortDay(day)}` : `Since ${shortDay(day)}${day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`}`);

/** The day in Malaysia a moment was on. */
const dayOf = (moment: string): string => new Date(Date.parse(moment) + 8 * 3_600_000).toISOString().slice(0, 10);
const range = (all: readonly number[]): string => (all.length ? [...new Set([Math.min(...all), Math.max(...all)])].map(writeRm).join(' to ') : '–');

/** What changed on which day, the newest first, from a combo's versions. */
export function comboHistory(versions: readonly SofaComboRule[], today: string): HistoryDay[] {
  const all = [...versions].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt));
  const days = all.flatMap((version, i): HistoryDay[] => {
    const prices = (v: SofaComboRule | undefined, tier: SofaPriceTier, kind: 'selling' | 'pwp') => (v ? pricesAt(v, tier)[kind] ?? {} : {});
    if (version.deletedAt) {
      const had = pricedTiers(version).flatMap((t) => Object.values(prices(version, t, 'selling')).filter((sen) => sen != null));
      const day = dayOf(version.deletedAt);
      const started = version.effectiveFrom <= day;
      return [{ id: version.id, day, changes: [{ what: started ? 'Deleted' : `Prices for ${shortDay(version.effectiveFrom)}`, was: range(had), now: started ? '–' : 'taken back' }] }];
    }
    const waiting = version.effectiveFrom > today;
    const sameDay = (v: SofaComboRule) => waiting && v.effectiveFrom === version.effectiveFrom;
    // Saved more than once for a day to come: the last one counts.
    if (all.slice(0, i).some((v) => !v.deletedAt && sameDay(v))) return [];
    const before = all.slice(i + 1).find((v) => !v.deletedAt && !sameDay(v));
    const heights = [...new Set([...pricedHeights(version), ...(before ? pricedHeights(before) : [])])].sort(byHeight);
    const changes = SOFA_PRICE_TIERS.flatMap((tier) => (['selling', 'pwp'] as const).flatMap((kind) => heights.flatMap((h) => {
      const [was, now] = [prices(before, tier, kind)[h] ?? null, prices(version, tier, kind)[h] ?? null];
      if (was === now) return [];
      return [{ what: `${SOFA_TIER_NAME[tier]} · ${seatLabel(h)}${kind === 'pwp' ? ' · PWP' : ''}`, was: was === null ? '–' : writeRm(was), now: now === null ? 'blank' : writeRm(now) }];
    })));
    return changes.length || waiting ? [{ id: version.id, day: version.effectiveFrom, changes, waiting }] : [];
  });
  return days.sort((a, b) => b.day.localeCompare(a.day));
}
