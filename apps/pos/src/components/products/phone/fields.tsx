// The kinds of field of the edit window (EditWindow.tsx). Amounts are whole RM, as every
// screen that uses them saves them, except BigField, which is in sen.
import { useId, useState, type ReactNode } from 'react';
import { ChevronRight, Minus, Plus } from 'lucide-react';
import { fmtMoney, todayMY } from '@2990s/shared';
import { MonthCalendar } from '../../handover/MonthCalendar';
import { shortDay } from '../../phone/days';
import { Segment } from '../../phone/Segment';
import type { TabOption } from '../../phone/tabKeys';
import { BigPrice } from './BigPrice';
import styles from './fields.module.css';

export const BigField = (props: Parameters<typeof BigPrice>[0]) => <div className={styles.big}><BigPrice {...props} /></div>;

/** A name, or `long` for more lines. */
export function TextField({ label, value, onChange, placeholder, long, hint }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  long?: boolean;
  hint?: ReactNode;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      {long
        ? <textarea rows={3} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** A number between − and +: a count, or an amount in RM. Tap the number to type it. */
export function NumberField({ label, value, onChange, money, plus, min = 0, max = 99999, step = 1, first }: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  money?: boolean;
  /** An extra charge: "+RM". */
  plus?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /** Where + goes from nothing. */
  first?: number;
}) {
  // While the field has the focus it shows what was typed: on the way to 300 there is a 3,
  // which a smallest number of 6 would turn into something else.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? fmtMoney(value);
  const set = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  const move = (next: number) => { setTyped(null); set(next); };
  return (
    <div className={styles.number} role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" className={styles.less} aria-label={`Less, ${label}`} disabled={value <= min} onClick={() => move(value - step)}><Minus size={18} strokeWidth={1.75} /></button>
      <label data-money={money && value ? '' : undefined}>
        {money && <span>{plus && value ? '+' : ''}RM</span>}
        <input
          data-big
          type="text"
          inputMode="numeric"
          aria-label={label}
          value={shown}
          style={{ width: `${Math.max(1, shown.length) + 0.4}ch` }}
          onFocus={(e) => { setTyped(shown.replace(/\D/g, '')); const field = e.currentTarget; requestAnimationFrame(() => field.select()); }}
          onBlur={() => setTyped(null)}
          onChange={(e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 6); setTyped(digits); set(Number(digits)); }}
        />
      </label>
      <button type="button" className={styles.more} aria-label={`More, ${label}`} disabled={value >= max} onClick={() => move(value ? value + step : first ?? value + step)}><Plus size={18} strokeWidth={1.75} /></button>
    </div>
  );
}

/** One out of a few: PWP / Promo, Per piece / Per floor / Once. */
export function ChoiceField<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <Segment tall label={label} options={options} value={value} onChange={onChange} />
    </div>
  );
}

/** Any number out of a list: the sizes that get a gift. */
export function ChipsField<T extends string>({ label, options, on, onChange, hint }: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  on: readonly T[];
  onChange: (on: T[]) => void;
  hint?: ReactNode;
}) {
  return (
    <div className={styles.field} role="group" aria-label={label}>
      <span>{label}</span>
      <div className={styles.pills}>
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={on.includes(o.value)}
            onClick={() => onChange(options.map((x) => x.value).filter((v) => (v === o.value ? !on.includes(v) : on.includes(v))))}
          >{o.label}</button>
        ))}
      </div>
      {hint && <small>{hint}</small>}
    </div>
  );
}

/** A box that opens something else: the products of a rule. */
export function OpenField({ label, value, empty = 'Choose', onOpen, hint }: { label: string; value: string; empty?: string; onOpen: () => void; hint?: ReactNode }) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <button type="button" className={styles.open} aria-label={`${label}: ${value || empty}`} onClick={onOpen}>
        <span data-empty={value ? undefined : ''}>{value || empty}</span>
        <ChevronRight size={18} strokeWidth={1.75} />
      </button>
      {hint && <small>{hint}</small>}
    </div>
  );
}

const dayAfter = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
/** Where a price may wait for its day: Today, Tomorrow, or one that was picked. */
export const startDays = () => { const today = todayMY(); return { today, tomorrow: dayAfter(today) }; };
export const dayName = (iso: string): string => { const { today, tomorrow } = startDays(); return iso === today ? 'Today' : iso === tomorrow ? 'Tomorrow' : shortDay(iso); };

/** The day a price starts, as YYYY-MM-DD: Today, Tomorrow or a day from the calendar. */
export function StartsField({ value, onChange, disabled, note }: {
  value: string;
  onChange: (day: string) => void;
  /** The start days could not be read: then it starts today. */
  disabled?: boolean;
  note?: ReactNode;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const { today, tomorrow } = startDays();
  return (
    <>
      <div className={styles.starts}>
        <label htmlFor={id}>Starts</label>
        <select
          id={id}
          disabled={disabled}
          value={picking ? 'pick' : value}
          onChange={(e) => {
            const day = e.target.value;
            setPicking(day === 'pick');
            if (day !== 'pick') onChange(day);
          }}
        >
          <option value={today}>Today</option>
          <option value={tomorrow}>Tomorrow</option>
          {value !== today && value !== tomorrow && <option value={value}>{shortDay(value)}</option>}
          <option value="pick">Pick a date</option>
        </select>
      </div>
      {picking && (
        <div className={styles.calendar}>
          <MonthCalendar card value={value} minDate={new Date(`${today}T00:00:00`)} onChange={(day) => { onChange(day); setPicking(false); }} />
        </div>
      )}
      {note && <p className={styles.note}>{note}</p>}
    </>
  );
}
