import type { MouseEventHandler, ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './HeaderButton.module.css';

/** A round 44px button with only an icon, for a header. `to` makes it a link. */
export function HeaderButton({ label, icon, to, onClick, burnt, expanded, disabled }: {
  label: string;
  icon: ReactNode;
  to?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  burnt?: boolean;
  expanded?: boolean;
  disabled?: boolean;
}) {
  const className = `${styles.button} ${burnt ? styles.burnt : ''}`;
  return to ? (
    <Link to={to} className={className} aria-label={label} onClick={onClick}>{icon}</Link>
  ) : (
    <button type="button" className={className} aria-label={label} aria-expanded={expanded} disabled={disabled} onClick={onClick}>{icon}</button>
  );
}
