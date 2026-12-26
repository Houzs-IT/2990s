// Choosing the products of a delivery fee (screen 34) or of free items (35d). They may be of
// several kinds at once, unlike the sides of a PWP rule.
import { useState } from 'react';
import type { RuleTarget } from '@2990s/shared';
import { OpenField } from './fields';
import { KINDS, choices, kindLabel, targetWords, withChosen, type RuleThings } from './pwp-things';
import { thingsStep } from './ThingsStep';

/** The field, and the step of the edit window it opens. */
export function useTargets({ label, start, targets, onChange, things }: {
  label: string;
  /** The kind that is open while nothing is chosen. */
  start: (typeof KINDS)[number];
  targets: RuleTarget[];
  onChange: (targets: RuleTarget[]) => void;
  things: RuleThings;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { who, only } = targetWords(targets, things);
  // A target without a product (any sofa with a module) is not in these lists, and stays.
  const chosen = targets.filter((t) => t.modelId).map((t) => t.modelId);
  const of = (kind: string) => chosen.filter((id) => things.kindOf(id) === kind);

  const kinds = KINDS.map((id) => ({
    id,
    // The step counts only the kind that is open.
    label: id !== open && of(id).length ? `${kindLabel(id)} ${of(id).length}` : kindLabel(id),
    items: choices(things.products[id] ?? [], of(id)),
  }));
  return {
    field: <OpenField label={label} value={who} hint={only || undefined} onOpen={() => setOpen(chosen.length ? things.kindOf(chosen[0]!) : start)} />,
    step: open === null ? null : thingsStep({
      title: label,
      kinds,
      value: { kind: open, ids: of(open) },
      kind: open,
      onKind: setOpen,
      onChange: ({ kind, ids }) => onChange(withChosen(targets, kinds.find((k) => k.id === kind)!.items, ids)),
      onBack: () => setOpen(null),
    }),
  };
}
