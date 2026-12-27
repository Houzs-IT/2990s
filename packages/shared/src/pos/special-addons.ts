// What a Special Add-on costs on a line, by its chosen options and, on a sofa, by the
// compartments it is built of. The POS shows it in components/SpecialAddonsPicker.tsx.

import { normalizeCompartmentCode, specialAddonBaseSellingSen } from '../index';
import type { SpecialAddonRow } from './catalogue';

// Selection item: id = special_addons.code; choices[i] = chosen option-group
// label for optionGroups[i] (''=none); surcharge (RM) = base + Σ chosen extras.
export type SpecialSel = { id: string; label: string; surcharge: number; choices?: string[] };

export const senToRm = (sen: number): number => Math.round(sen) / 100;

/** A sofa build's compartment codes (canonical) — what Houzs reads off the
 *  line's cells to price an add-on by compartment. */
export const sofaBuildCompartments = (cells: ReadonlyArray<{ moduleId?: string | null }> | null | undefined): string[] =>
  (cells ?? []).map((c) => normalizeCompartmentCode(String(c.moduleId ?? ''))).filter(Boolean);

/** RM surcharge for one add-on given its chosen per-group choice labels. On a
 *  sofa, `buildCompartments` (canonical codes) picks a compartment price the
 *  way the server does (specialAddonBaseSellingSen); null = no build. */
export const specialSelSurchargeRM = (
  addon: SpecialAddonRow,
  choices: string[],
  buildCompartments: readonly string[] | null,
): number => {
  let sen = specialAddonBaseSellingSen(addon, buildCompartments);
  addon.optionGroups.forEach((g, i) => {
    const label = choices[i];
    const hit = label ? g.choices.find((c) => c.label === label) : undefined;
    if (hit) sen += hit.extraSen;
  });
  return senToRm(sen);
};

/** Sum of every selected add-on's RM surcharge — add onto the line total. */
export const specialSelsSurcharge = (sels: SpecialSel[]): number =>
  sels.reduce((acc, s) => acc + s.surcharge, 0);

/** The same sum re-priced for the sofa's CURRENT compartments. A selection's
 *  stored surcharge is a snapshot from when it was ticked, so a sofa whose
 *  layout changed since must re-read it; an add-on no longer on offer keeps it. */
export const specialSelsSurchargeFor = (
  sels: SpecialSel[],
  addons: SpecialAddonRow[],
  buildCompartments: readonly string[] | null,
): number =>
  sels.reduce((acc, s) => {
    const addon = addons.find((a) => a.code === s.id);
    return acc + (addon ? specialSelSurchargeRM(addon, s.choices ?? [], buildCompartments) : s.surcharge);
  }, 0);
