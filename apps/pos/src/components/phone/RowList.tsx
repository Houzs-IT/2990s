import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import styles from './RowList.module.css';

/** The small burnt words above a list. */
export const ListTitle = ({ children }: { children: ReactNode }) => <h2 className={styles.title}>{children}</h2>;

/** Rows with lines between them: from edge to edge, or in a white card. */
export const RowList = ({ card, children }: { card?: boolean; children: ReactNode }) => (
  <div className={card ? styles.card : styles.list}>{children}</div>
);

/**
 * One row: picture, name with a small line under it, value at the right. It gets a chevron
 * when it opens something (`to` or `onClick`). A row that ends in a switch or a stepper has
 * it as `end`, and is not a button itself.
 */
export function Row({ picture, name, sub, value, muted, badge, end, to, onClick, label }: {
  picture?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  /** The value in grey instead of burnt. */
  muted?: boolean;
  /** A small light orange count. */
  badge?: ReactNode;
  end?: ReactNode;
  to?: string;
  onClick?: () => void;
  label?: string;
}) {
  const inside = (
    <>
      {picture}
      <span className={styles.name}>{name}{sub !== undefined && sub !== '' && <small>{sub}</small>}</span>
      {badge !== undefined && <span className={styles.badge}>{badge}</span>}
      {value !== undefined && <span className={`${styles.value} ${muted ? styles.muted : ''}`}>{value}</span>}
      {(to || onClick) && <ChevronRight size={18} strokeWidth={1.75} className={styles.chevron} aria-hidden />}
    </>
  );
  if (to) return <Link to={to} className={styles.row} aria-label={label}>{inside}</Link>;
  if (onClick && !end) return <button type="button" className={styles.row} aria-label={label} onClick={onClick}>{inside}</button>;
  return (
    <div className={styles.row}>
      {onClick ? <button type="button" className={styles.inner} aria-label={label} onClick={onClick}>{inside}</button> : inside}
      {end}
    </div>
  );
}
