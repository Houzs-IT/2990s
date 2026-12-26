import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import styles from './Chip.module.css';

/** A choice that is on or off. On: a white box with an orange line; `tint` is the light orange of 31 to 36. */
export function Chip({ on, onClick, children, tick, tint, disabled, label }: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  /** A small tick before the words while it is on. */
  tick?: boolean;
  tint?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} className={`${styles.chip} ${tint ? styles.tint : ''}`} disabled={disabled} onClick={onClick}>
      {tick && on && <Check size={14} strokeWidth={2} aria-hidden />}
      {children}
    </button>
  );
}
