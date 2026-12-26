import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MonthCalendar } from '../../handover/MonthCalendar';
import { shortDay } from '../../phone/days';
import { ChipsRow } from './ChipsRow';
import { startDays } from './fields';
import styles from './Combos.module.css';

/** The day a combo's price starts (YYYY-MM-DD): Today, Tomorrow or one from the calendar. */
export function ComboStarts({ value, onChange, note }: { value: string; onChange: (day: string) => void; note?: ReactNode }) {
  const { today, tomorrow } = startDays();
  const [picking, setPicking] = useState(false);
  const calendar = useRef<HTMLDivElement>(null);
  // It opens at the end of the window, below what is on the screen.
  useEffect(() => { if (picking) calendar.current?.scrollIntoView?.({ block: 'nearest' }); }, [picking]);
  const picked = value !== today && value !== tomorrow;
  return (
    <>
      <ChipsRow
        one
        label="Starts"
        options={[{ value: today, label: 'Today' }, { value: tomorrow, label: 'Tomorrow' }, { value: 'pick', label: picked ? shortDay(value) : 'Pick a date' }]}
        on={[picking || picked ? 'pick' : value]}
        onChange={([day = today]) => {
          setPicking(day === 'pick' && !picking);
          if (day !== 'pick') onChange(day);
        }}
      />
      {picking && (
        <div ref={calendar} className={styles.calendar}>
          <MonthCalendar card value={value} minDate={new Date(`${today}T00:00:00`)} onChange={(day) => { onChange(day); setPicking(false); }} />
        </div>
      )}
      {note && <p className={styles.startNote}>{note}</p>}
    </>
  );
}

/** " from tomorrow", " from 1 Jan"; '' for today. */
export const fromWords = (day: string): string => {
  const { today, tomorrow } = startDays();
  return day === today ? '' : ` from ${day === tomorrow ? 'tomorrow' : shortDay(day)}`;
};
