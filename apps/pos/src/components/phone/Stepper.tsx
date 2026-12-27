import type { CSSProperties, ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import styles from './Stepper.module.css';

/** − and + around a number. The circles are 36px in a 44px touch area unless told otherwise. */
export function Stepper({ label, value, min = 0, max = Infinity, onChange, circle = 36, disabled, show }: {
  /** What is counted: "pillows". */
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
  circle?: 34 | 36 | 44;
  disabled?: boolean;
  /** What to write between the buttons, when it is not only the number. */
  show?: ReactNode;
}) {
  return (
    <span role="group" aria-label={label} className={styles.stepper} style={{ '--circle': `${circle}px` } as CSSProperties}>
      <button type="button" aria-label={`Fewer: ${label}`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>
        <span className={styles.minus}><Minus size={16} strokeWidth={1.75} /></span>
      </button>
      <span className={styles.value} aria-live="polite">{show ?? value}</span>
      <button type="button" aria-label={`More: ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
        <span className={styles.plus}><Plus size={16} strokeWidth={1.75} /></span>
      </button>
    </span>
  );
}
