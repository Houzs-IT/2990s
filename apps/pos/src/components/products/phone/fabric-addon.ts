// The Fabric Add-on on a phone: the amounts A and B, and the level (None, A, B) of a series.
import type { DatedUpgradePrices } from '../../../lib/upgrade-prices';
import type { CompartmentFabricTierOverrideRow, FabricTierAddonConfigRow } from '../../../lib/queries';
import { LEVEL } from './addon-prices';

/** A sofa with a corner module can have amounts of its own: the compartment rule for CNR. */
export const CORNER = 'CNR';
export type AmountRow = 'Sofa' | 'Sofa with CNR' | 'Bedframe';
export interface Amounts { config: FabricTierAddonConfigRow; /** Left out: a corner costs what every sofa does. */ corner?: Pick<CompartmentFabricTierOverrideRow, 'tier2Delta' | 'tier3Delta'> }

/** Whole RM. `inherited`: the sofa's, not its own. */
export function amountsOf(row: AmountRow, { config, corner }: Amounts): { a: number; b: number; inherited: [boolean, boolean] } {
  if (row === 'Bedframe') return { a: config.bedframeTier2Delta, b: config.bedframeTier3Delta, inherited: [false, false] };
  const [a, b] = row === 'Sofa' ? [null, null] : [corner?.tier2Delta ?? null, corner?.tier3Delta ?? null];
  return { a: a ?? config.sofaTier2Delta, b: b ?? config.sofaTier3Delta, inherited: row === 'Sofa' ? [false, false] : [a === null, b === null] };
}

/** The amounts as they will be on a later day. */
export const amountsOn = (day: DatedUpgradePrices | undefined, live: Amounts): Amounts => (day
  ? { config: day.addonConfig ?? live.config, corner: day.compartmentOverrides.find((c) => c.compartmentId === CORNER) } : live);

export type LevelField = 'sofaTier' | 'bedframeTier';
export type Levels = Record<LevelField, string | null | undefined>;
const levels = (fabrics: readonly Levels[], field: LevelField) => [...new Set(fabrics.map((f) => f[field] ?? 'PRICE_1'))];

/** The level all fabrics of a series have. '' = they differ. */
export const levelNow = (fabrics: readonly Levels[], field: LevelField): string => { const [one, ...more] = levels(fabrics, field); return more.length ? '' : one ?? 'PRICE_1'; };
/** "–", "A", "B" or "Mixed". */
export const levelWords = (fabrics: readonly Levels[], field: LevelField): string => LEVEL[levelNow(fabrics, field)] ?? 'Mixed';
/** The highest level a series has: 1 is none. */
export const levelOf = (fabrics: readonly Levels[]): number => Math.max(...(['sofaTier', 'bedframeTier'] as const).flatMap((f) => levels(fabrics, f).map((t) => Number(t.slice(-1)))));
