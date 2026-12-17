// Modular › "Complete without arms" (owner 2026-12-12).
//
// Some sofas are made to stand without an arm at each end — Uborr is armless
// pieces and a chaise (1NA + 1NA + L) — and the Custom build refused them
// ("Resolve · Left end has no arm"). Switched on for a sofa Model, a group
// that fails ONLY the arm-at-each-end test can be ordered as built.
//
// Stored on the sofa Model as allowed_options.arms_optional = true; absent =
// each end needs an arm, as every sofa did. Houzs keeps the key as sent and
// never checks arms on an order.
//
// Not the same rule as 8210 (TANNAH): its 7FT…4FT bare bases are complete
// without arms by MODULE (`bare` in @2990s/shared SOFA_MODULES), whatever the
// Model's setting.
//
// It changes no price. analyzeSofa itself is untouched, so groupPrice's bundle
// gate — a preset bundle prices only on a properly closed sofa — reads the
// same here as in Houzs's copy, which re-prices the order; and the canvas
// never rewrites such a sofa into a bundle's breakdown (CustomBuilder).

import { isAccessoryModule, type Cell } from '@2990s/shared';
import type { AllowedOptions } from './products/product-models-queries';

/** Whether a sofa Model is complete without an arm at each end. */
export const readArmsOptional = (allowedOptions: unknown): boolean =>
  (allowedOptions as { arms_optional?: unknown } | null | undefined)?.arms_optional === true;

/** The draft with the setting on or off. Only `true` is stored. */
export function writeArmsOptional(options: AllowedOptions, on: boolean): AllowedOptions {
  const next = { ...options };
  if (on) next.arms_optional = true;
  else delete next.arms_optional;
  return next;
}

/** A sofa that fails the arm-at-each-end test is still complete on such a
 *  Model when it has a sofa piece (a console alone still needs a sofa beside
 *  it) and no arm collides with anything. */
export const completeWithoutArms = (analysis: {
  group: ReadonlyArray<Pick<Cell, 'moduleId'>>;
  violations: ReadonlyArray<unknown>;
}): boolean =>
  analysis.violations.length === 0 && analysis.group.some((c) => !isAccessoryModule(c.moduleId));
