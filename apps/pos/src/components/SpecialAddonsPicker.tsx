import { ChevronDown } from 'lucide-react';
import { fmtRM, specialAddonBaseSellingSen } from '@2990s/shared';
import { senToRm, specialSelSurchargeRM, type SpecialSel } from '@2990s/shared/pos/special-addons';
import type { SpecialAddonRow } from '../lib/queries';
import styles from './BedframeOptions.module.css';

// Reusable Special Add-ons picker (migration 0134) — chips + per-group choice
// pickers — shared by the sofa + mattress configurators. (BedframeOptions keeps
// its own inline copy of this logic since it's already live; same shapes.)
// What an add-on costs is @2990s/shared/pos/special-addons.
export { sofaBuildCompartments, specialSelSurchargeRM, specialSelsSurcharge, specialSelsSurchargeFor, type SpecialSel } from '@2990s/shared/pos/special-addons';

const defaultChoices = (addon: SpecialAddonRow): string[] =>
  addon.optionGroups.map((g) => (g.required && g.choices[0] ? g.choices[0].label : ''));

export interface SpecialAddonsPickerProps {
  /** Already filtered to the Model's allowed_options.specials ∩ category ∩ active. */
  addons: SpecialAddonRow[];
  value: SpecialSel[];
  onChange: (next: SpecialSel[]) => void;
  title?: string;
  /** The sofa's compartment codes, so an add-on priced by compartment shows
   *  this sofa's price. Omit off a sofa. */
  buildCompartments?: readonly string[] | null;
}

export const SpecialAddonsPicker = ({ addons, value, onChange, title = 'Special Add-ons', buildCompartments = null }: SpecialAddonsPickerProps) => {
  if (addons.length === 0) return null;

  const toggle = (addon: SpecialAddonRow) => {
    const has = value.some((s) => s.id === addon.code);
    if (has) {
      onChange(value.filter((s) => s.id !== addon.code));
      return;
    }
    const choices = defaultChoices(addon);
    onChange([...value, { id: addon.code, label: addon.label, choices, surcharge: specialSelSurchargeRM(addon, choices, buildCompartments) }]);
  };
  const changeChoice = (addon: SpecialAddonRow, groupIdx: number, label: string) => {
    onChange(value.map((s) => {
      if (s.id !== addon.code) return s;
      const choices = [...(s.choices ?? [])];
      choices[groupIdx] = label;
      return { ...s, choices, surcharge: specialSelSurchargeRM(addon, choices, buildCompartments) };
    }));
  };

  return (
    <section className={styles.specialsBlock}>
      <header className={styles.head}>
        <span className={styles.eyebrow}>{title}</span>
        <span className={styles.opt}>Optional</span>
      </header>
      <div className={styles.chipRow}>
        {addons.map((addon) => {
          const on = value.some((s) => s.id === addon.code);
          const baseRm = senToRm(specialAddonBaseSellingSen(addon, buildCompartments));
          return (
            <button
              key={addon.code}
              type="button"
              aria-pressed={on}
              className={`${styles.chip} ${on ? styles.chipOn : ''}`}
              onClick={() => toggle(addon)}
            >
              <span className={styles.chipVal}>{addon.label}</span>
              {baseRm !== 0 && <span className={styles.chipMeta}>{baseRm > 0 ? '+' : '−'}{fmtRM(Math.abs(baseRm))}</span>}
            </button>
          );
        })}
      </div>
      {/* Follow-up choice pickers for ticked add-ons that have option_groups. */}
      {value.map((sel) => {
        const addon = addons.find((a) => a.code === sel.id);
        if (!addon || addon.optionGroups.length === 0) return null;
        return addon.optionGroups.map((g, gi) => (
          <div className={styles.row} key={`${sel.id}-${gi}`} style={{ marginTop: 'var(--space-2)' }}>
            <span className={styles.rowLabel}>
              {addon.label} · {g.label} {g.required && <span className={styles.req}>Required</span>}
            </span>
            <div className={styles.selectWrap}>
              <select
                className={styles.select}
                value={(sel.choices ?? [])[gi] ?? ''}
                onChange={(e) => changeChoice(addon, gi, e.target.value)}
                aria-label={`${addon.label} ${g.label}`}
              >
                {!g.required && <option value="">None</option>}
                {g.choices.map((c) => (
                  <option key={c.label} value={c.label}>
                    {c.label}{c.extraSen !== 0 ? ` · ${c.extraSen > 0 ? '+' : '−'}${fmtRM(Math.abs(senToRm(c.extraSen)))}` : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className={styles.chevron} size={16} strokeWidth={1.75} aria-hidden />
            </div>
          </div>
        ));
      })}
    </section>
  );
};
