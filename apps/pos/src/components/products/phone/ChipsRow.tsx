import type { ReactNode } from 'react';
import { Chip } from '../../phone/Chip';
import styles from './ChipsRow.module.css';

/** "Seat size  ✓ 24″  28″": where a price goes. At least one stays on. */
export function ChipsRow<T extends string>({ label, options, on, onChange, one, plain }: {
  label: string;
  options: readonly { value: T; label: ReactNode }[];
  on: readonly T[];
  onChange: (on: T[]) => void;
  /** Only one at a time. */
  one?: boolean;
  /** Without the tick, where most of them are on. */
  plain?: boolean;
}) {
  const toggle = (value: T) => {
    if (one) return onChange([value]);
    const next = options.map((o) => o.value).filter((v) => (v === value ? !on.includes(v) : on.includes(v)));
    if (next.length) onChange(next);
  };
  return (
    <div className={styles.row} role="group" aria-label={label}>
      <span>{label}</span>
      <div>{options.map((o) => <Chip key={o.value} tick={!plain} on={on.includes(o.value)} onClick={() => toggle(o.value)}>{o.label}</Chip>)}</div>
    </div>
  );
}
