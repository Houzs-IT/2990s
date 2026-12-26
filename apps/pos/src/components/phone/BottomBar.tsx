import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './BottomBar.module.css';

/** The bar that stays at the bottom of a page: a total at the left, the buttons at the right.
    It is put in the body, so a page that slides in cannot carry it along. */
export function BottomBar({ label, name, amount, white, children }: {
  /** For a screen reader: "Subtotal and next step". */
  label: string;
  /** The small words above the amount. */
  name?: ReactNode;
  /** In RM, already written the POS's way ("2,490"). */
  amount?: ReactNode;
  /** White, as on the Products screens, instead of paper. */
  white?: boolean;
  children: ReactNode;
}) {
  return createPortal(
    <div role="group" aria-label={label} className={`${styles.bar} ${white ? styles.white : ''}`}>
      {amount !== undefined && (
        <span className={styles.total}>
          <small>{name}</small>
          <strong><sup>RM</sup>{amount}</strong>
        </span>
      )}
      {children}
    </div>,
    document.body,
  );
}
