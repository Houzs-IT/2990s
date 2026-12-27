import { useId, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { HeaderButton } from './HeaderButton';
import { useDialog } from './useDialog';
import styles from './Window.module.css';

/**
 * A window on a phone: slides up from the bottom, with its buttons fixed at the end while
 * the middle scrolls. It is open for as long as it is on the screen; `onClose` is the X, a
 * tap on the dim, Escape or Android's Back.
 */
export function Window({ title, sub, onClose, onBack, from, actions, footer, children }: {
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
  /** An arrow before the title: a second step inside the same window. */
  onBack?: () => void;
  /** Starts this far from the top of the screen. Left out: as tall as what is in it. */
  from?: 64 | 104;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <dialog
      {...useDialog(onClose)}
      className={`${styles.window} ${from ? styles.tall : ''}`}
      style={from ? { '--from': `${from}px` } as CSSProperties : undefined}
      aria-labelledby={id}
    >
      <header className={`${styles.head} ${onBack ? styles.withBack : ''}`}>
        {onBack && <HeaderButton label="Back" icon={<ArrowLeft size={20} strokeWidth={1.75} />} onClick={onBack} />}
        <div className={styles.titles}>
          <h2 id={id}>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {actions}
        <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
          <X size={18} strokeWidth={1.75} />
        </button>
      </header>
      <div className={`${styles.body} ${footer ? '' : styles.last}`}>{children}</div>
      {footer && <footer className={styles.foot}>{footer}</footer>}
    </dialog>
  );
}

/** Small and floating, just above the bar at the bottom, so the bar stays in sight. */
export function FloatingCard({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <dialog {...useDialog(onClose)} className={styles.card} aria-labelledby={id}>
      <header className={styles.cardHead}>
        <h2 id={id}>{title}</h2>
        <HeaderButton label="Close" icon={<X size={18} strokeWidth={1.75} />} onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
