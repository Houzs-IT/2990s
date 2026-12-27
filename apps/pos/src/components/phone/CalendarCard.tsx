import { useEffect, useRef } from 'react';
import { MonthCalendar } from '../handover/MonthCalendar';
import styles from './CalendarCard.module.css';

const atMidnight = (iso: string) => new Date(`${iso}T00:00:00`);

/**
 * A calendar that opens above a field. Put it next to the field, inside a box with
 * `position: relative`. A tap beside it or Escape closes it.
 */
export function CalendarCard({ label, value, min, max, marked, onPick, onClose }: {
  /** "Choose processing date" */
  label: string;
  /** Dates are YYYY-MM-DD; '' is none. */
  value: string;
  min: string;
  max?: string;
  /** Another day to show, with its words under the calendar. */
  marked?: { date: string; label: string };
  onPick: (date: string) => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView?.({ block: 'nearest' });
    return () => opener?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <button type="button" className={styles.dim} aria-label="Close the calendar" tabIndex={-1} onClick={onClose} />
      <div
        ref={card}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className={styles.card}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      >
        <MonthCalendar card value={value} minDate={atMidnight(min)} maxDate={max} marked={marked} onChange={onPick} />
      </div>
    </>
  );
}
