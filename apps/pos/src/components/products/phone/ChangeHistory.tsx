import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { shortDay } from '../../phone/days';
import { serverWords } from '../../../lib/server-words';
import { AskWindow } from './EditWindow';
import { HistoryWindow, type HistoryDay } from './HistoryWindow';
import styles from './ChangeHistory.module.css';

/** History, where a change that waits for its day can be cancelled. */
export function ChangeHistory<D extends HistoryDay>({ days, loading, error, readonly, stop, onClose }: {
  days: readonly D[];
  loading: boolean;
  error: unknown;
  readonly: boolean;
  stop: (day: D) => Promise<unknown>;
  onClose: () => void;
}) {
  const [stopping, setStopping] = useState<D | null>(null);
  return (
    <>
      <HistoryWindow
        days={days.map((d) => (d.waiting && !readonly ? { ...d, onCancel: () => setStopping(d) } : d))}
        loading={loading}
        problem={error ? `Could not be loaded. ${serverWords(error)}` : null}
        onClose={onClose}
      />
      {stopping && (
        <AskWindow title={`Stop the change on ${shortDay(stopping.day)}?`} yes="Stop the change" onYes={() => stop(stopping)} onClose={() => setStopping(null)}>
          {stopping.changes.map((c, i) => <p key={i}>{c.what}: {c.was} <span aria-hidden>→</span> {c.now}</p>)}
        </AskWindow>
      )}
    </>
  );
}

/** Above a list that changes by itself on a later day. */
export function WaitingNote({ days, onOpen }: { days: readonly HistoryDay[]; onOpen: () => void }) {
  const next = days.filter((d) => d.waiting).map((d) => d.day).sort()[0];
  return next ? (
    <button type="button" className={styles.waiting} onClick={onOpen}>
      <span>A change starts on {shortDay(next)}</span>
      <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
    </button>
  ) : null;
}
