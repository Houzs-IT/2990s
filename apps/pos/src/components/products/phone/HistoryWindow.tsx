import { Fragment, type ReactNode } from 'react';
import { todayMY } from '@2990s/shared';
import { PhoneButton } from '../../phone/PhoneButton';
import { dayInWords, shortDay } from '../../phone/days';
import { Window } from '../../phone/Window';
import styles from './HistoryWindow.module.css';

export interface HistoryDay {
  id: string;
  /** YYYY-MM-DD */
  day: string;
  changes: { what: ReactNode; was: ReactNode; now: ReactNode }[];
  /** Saved for a day that has not come. */
  waiting?: boolean;
  onCancel?: () => void;
}

/** "16 Jan", with the year when it is another one. */
const dayOf = (day: string): string => (day.slice(0, 4) === todayMY().slice(0, 4) ? shortDay(day) : dayInWords(day));

/** What changed on which day, the newest first. One that is still waiting can be cancelled. */
export function HistoryWindow({ days, loading, problem, onClose }: { days: readonly HistoryDay[]; loading?: boolean; problem?: string | null; onClose: () => void }) {
  return (
    <Window title="History" onClose={onClose}>
      <div className={styles.body}>
        {problem && <p role="alert">{problem}</p>}
        {!problem && days.length === 0 && <p>{loading ? 'Loading…' : 'Nothing has changed yet.'}</p>}
        {days.map((d) => (
          <Fragment key={d.id}>
            <h3>
              <span>{dayOf(d.day)}{d.waiting && <small>Not started yet</small>}</span>
              {d.waiting && d.onCancel && <PhoneButton look="burntText" onClick={d.onCancel}>Cancel</PhoneButton>}
            </h3>
            {d.changes.map((c, i) => (
              <div key={i}><span>{c.what}</span><span>{c.was} <span aria-hidden>→</span> <strong>{c.now}</strong></span></div>
            ))}
          </Fragment>
        ))}
      </div>
    </Window>
  );
}
