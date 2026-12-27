import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { HeaderButton } from './HeaderButton';
import styles from './PhoneHeader.module.css';

/**
 * The header of a Products page on a phone: back arrow, title, up to three buttons, under
 * the phone's top edge. The sales pages have theirs in Topbar (cart and menu).
 */
export function PhoneHeader({ title, sub, back, backLabel = 'Back', picture, children, below }: {
  title: string;
  /** A small line under the title. */
  sub?: ReactNode;
  /** Where the arrow goes, or what it does. */
  back: string | (() => void);
  backLabel?: string;
  /** 56 x 42, before the title. */
  picture?: ReactNode;
  /** <HeaderButton>s, or one text button (className from `phoneHeaderPill`). */
  children?: ReactNode;
  /** A second row that stays with the header: tabs, a search field. */
  below?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.row}>
        <HeaderButton
          label={backLabel}
          icon={<ArrowLeft size={20} strokeWidth={1.75} />}
          {...(typeof back === 'string' ? { to: back } : { onClick: back })}
        />
        {picture && <span className={styles.picture}>{picture}</span>}
        <div className={styles.titles}>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {children}
      </div>
      {below}
    </header>
  );
}

export const phoneHeaderPill = styles.pill!;
