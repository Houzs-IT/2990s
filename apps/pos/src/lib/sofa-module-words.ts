// How the phone screens name a sofa module: the code without its hand ("1A", "LHF"), a few
// words about it ("One arm") and the tab it is under. Phones only (owner 2026-12-27).
import { classifySofaCompartment, normalizeCompartmentCode, parseCompartmentStructure } from '@2990s/shared';

export type Hand = 'LHF' | 'RHF';
export const MODULE_GROUPS = ['1-seater', '2-seater', 'Others'] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

/** "1A(P)(LHF)" is "1A(P)" for the left hand; "CNR" has no hand. */
export const splitHand = (code: string): { base: string; hand: Hand | null } => {
  const norm = normalizeCompartmentCode(code);
  const hand = norm.includes('(LHF)') ? 'LHF' : norm.includes('(RHF)') ? 'RHF' : null;
  return { base: hand ? norm.replace(`(${hand})`, '') : norm, hand };
};

/** Never more than three tabs: what is not a 1- or 2-seater is under Others. */
export const moduleGroup = (code: string): ModuleGroup => {
  const group = classifySofaCompartment(code);
  return group === '1-seater' || group === '2-seater' ? group : 'Others';
};

const MECHANISM = { P: 'Power recliner', R: 'Manual recliner', L: 'Power leg' };
const BY_BASE: Record<string, string> = {
  CNR: 'Corner', L: 'Chaise', STOOL: 'Stool', HEADREST: 'Headrest', CONSOLE: 'Console', CURVE: 'Curved base',
};
const BY_ENDING: [RegExp, string][] = [
  [/FT$/, 'Straight base'], [/NA$/, 'No arms'], [/\dS$/, 'Arms on both sides'], [/\dB$/, 'Wide arm'], [/\dA$/, 'One arm'],
];

/** "One arm", "Chaise", "Power recliner". `other` is for a code made in Maintenance that none of these fit. */
export const moduleNote = (code: string, other = ''): string => {
  const parts = parseCompartmentStructure(normalizeCompartmentCode(code));
  if (!parts) return other;
  if (parts.mechanism) return MECHANISM[parts.mechanism];
  return BY_BASE[parts.base] ?? BY_ENDING.find(([ending]) => ending.test(parts.base))?.[1] ?? other;
};
