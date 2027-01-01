import { useState, type ReactNode } from 'react';
import { PhoneButton } from '../../phone/PhoneButton';
import { Segment } from '../../phone/Segment';
import { Window } from '../../phone/Window';
import { isPriceClash } from '../../../lib/products/sku-prices';
import { serverWords } from '../../../lib/server-words';
import { BigPrice, writeRm, writeSen } from './BigPrice';
import styles from './PriceWindow.module.css';

export interface PriceField {
  id: string;
  /** "Price", "PWP price" */
  label: string;
  /** What is saved now in every place this save would write to, in sen; null = blank. The
   *  first is shown until something is typed: the place the window was opened at. */
  saved: readonly (number | null)[];
  /** Where − and + start while it is blank, in sen. */
  from?: number | null;
  /** The line under the number while it is blank: "No price yet". */
  whenBlank: string;
  /** The button that clears it: "Leave it blank". Left out: it cannot be cleared. */
  clear?: string;
  /** What to hold it against: "Normal price RM 1,690 · Saves RM 200". From what is in the
   *  window's own fields, where one is held against the other. */
  compare?: Compare | null | ((values: Readonly<Record<string, number | null>>) => Compare | null);
}
interface Compare { say: string; sen: number; below: string; above: string; same: string }

const percent = (part: number, whole: number) => Math.abs((part / whole) * 100).toFixed(Math.abs(part / whole) < 0.1 ? 1 : 0);

/**
 * The one window for every price of the Products screens: one amount, or two that belong
 * together. `children` are the chips that say where it goes. It closes itself after a save
 * and stays open, with the server's words, when one is refused.
 */
export function PriceWindow({ title, sub, fields, start, onSave, onClose, children }: {
  title: string;
  sub?: ReactNode;
  fields: readonly PriceField[];
  /** The field shown first. */
  start?: string;
  /** Only the fields that change, in sen (null = leave blank). */
  onSave: (values: Record<string, number | null>) => Promise<unknown>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [at, setAt] = useState(start ?? fields[0]!.id);
  const [typed, setTyped] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const field = fields.find((f) => f.id === at) ?? fields[0]!;
  const values = Object.fromEntries(fields.map((f) => [f.id, f.id in typed ? typed[f.id]! : f.saved[0] ?? null]));
  const put = (sen: number | null) => setTyped({ ...typed, [field.id]: sen });
  const sen = values[field.id] ?? null;
  const had = field.saved.filter((s): s is number => s !== null);
  const [low, high] = [Math.min(...had), Math.max(...had)];
  const one = had.length > 0 && low === high;

  const changes: Record<string, number | null> = {};
  let count = 0;
  for (const f of fields) {
    // The price in sight goes to every place that is ticked. The one on the other tab only
    // when it was typed: its places may each have a price of their own.
    if (f.id !== field.id && !(f.id in typed)) continue;
    const value = values[f.id] ?? null;
    const changed = f.saved.filter((s) => s !== value).length;
    if (changed) { changes[f.id] = value; count += changed; }
  }
  const only = Object.values(changes)[0] ?? null;

  const save = async () => {
    if (!count || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      await onSave(changes);
      onClose();
    } catch (error) {
      setProblem(`${serverWords(error)}${isPriceClash(error) ? ' Save again to use your price instead, or close this to keep that one.' : ''}`);
      setSaving(false);
    }
  };

  const moved = sen !== null && one ? sen - low : 0;
  const compare = typeof field.compare === 'function' ? field.compare(values) : field.compare;
  const gap = compare && sen !== null ? compare.sen - sen : 0;
  return (
    <Window
      title={title}
      sub={sub}
      onClose={onClose}
      footer={(
        <>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <PhoneButton wide disabled={!count || saving} onClick={() => void save()}>
            {saving ? 'Saving…' : !count ? 'Save' : count > 1 ? `Save ${count} prices` : only === null ? 'Save as blank' : `Save ${writeRm(only)}`}
          </PhoneButton>
          {field.clear && sen !== null && (
            <PhoneButton look="text" onClick={() => put(null)}>{field.clear}</PhoneButton>
          )}
        </>
      )}
    >
      {fields.length > 1 && (
        <div className={styles.which}>
          <Segment
            label="Which price"
            value={at}
            onChange={setAt}
            options={fields.map((f) => { const v = values[f.id] ?? null; return { value: f.id, label: f.label, sub: v === null ? '—' : writeRm(v) }; })}
          />
        </div>
      )}
      {/* A price field is a field of its own: what was typed in one never shows in the other. */}
      <BigPrice
        key={field.id}
        label={field.label}
        sen={sen}
        from={field.from ?? 0}
        onChange={(next) => put(next === 0 ? null : next)}
        onEnter={() => void save()}
      />
      <p className={styles.now} aria-live="polite">
        {sen === null || !had.length ? field.whenBlank
          : !one ? `Now RM ${writeSen(low)} to ${writeSen(high)}`
            : !moved ? `Now ${writeRm(low)}`
              : <>Was {writeRm(low)} · <strong>{moved > 0 ? '+' : ''}{writeRm(moved)}{low ? ` (${moved > 0 ? '+' : '−'}${percent(moved, low)}%)` : ''}</strong></>}
      </p>
      {compare && sen !== null && (
        <p className={`${styles.compare} ${gap < 0 ? styles.above : ''}`}>
          <span>{compare.say} {writeRm(compare.sen)}</span>
          <strong>{gap > 0 ? `${compare.below} ${writeRm(gap)}` : gap < 0 ? `${writeRm(-gap)} ${compare.above}` : compare.same}</strong>
        </p>
      )}
      {children}
    </Window>
  );
}
