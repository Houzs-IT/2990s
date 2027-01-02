// Says that the Houzs ERP closes, days ahead and shortly before, or covers the
// screen while it is closed. The screen underneath stays as it is: nothing typed
// is lost, and nothing reloads.

import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useHouzsClosed } from '../lib/houzs-closed';
import { pressRefused } from '../lib/houzs-refused';
import { getHouzsToken } from '../lib/houzsSession';
import { lineSeen, maintenanceLine } from '../lib/maintenance-line';
import { LOGO } from '../lib/maintenance-logo';
import { cancelledOn, clockTime, minutesLeft, plannedOn, WORDS } from '../lib/maintenance-words';
import styles from './MaintenanceNotice.module.css';

function Cover({ note, endsAt, now, signedIn }: { note: string; endsAt: number | null; now: number; signedIn: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const show = () => {
      if (dialog.open) return;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    };
    const stay = (e: Event) => e.preventDefault();
    const noEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') e.preventDefault(); };
    show();
    dialog.addEventListener('cancel', stay);
    dialog.addEventListener('close', show);
    dialog.addEventListener('keydown', noEscape);
    return () => {
      dialog.removeEventListener('cancel', stay);
      dialog.removeEventListener('close', show);
      dialog.removeEventListener('keydown', noEscape);
      dialog.close?.();
    };
  }, []);
  const back = endsAt !== null && endsAt > now ? clockTime(endsAt, now) : null;
  // The day on its own line, so that the time stays large and never breaks.
  const [clock, day] = (back ?? '').split(', ').reverse();
  return (
    <dialog ref={ref} className={styles.cover} aria-labelledby="maintenance-title">
      <div className={styles.name}><img src={LOGO} alt="" />{WORDS.name}</div>
      <div className={styles.main}>
        <h1 id="maintenance-title" tabIndex={-1}>{WORDS.title}</h1>
        {endsAt !== null && (
          <div className={styles.back}>
            {back ? <><div>{WORDS.back}</div>{day && <b>{day}</b>}<strong>{clock}</strong></> : WORDS.late}
          </div>
        )}
        {note && <p className={styles.note}>{note}</p>}
        <p>{WORDS.text}</p>
        {signedIn && <p className={styles.strong}>{WORDS.typed}</p>}
        {signedIn && pressRefused() && <p className={styles.strong}>{WORDS.refused}</p>}
      </div>
      <div />
    </dialog>
  );
}

function Bar({ strong, more, onOk }: { strong: string; more: string | null; onOk: (() => void) | null }) {
  return (
    <div className={styles.bar}>
      <div role="status"><strong>{strong}</strong>{more && <> <span>{more}</span></>}</div>
      {onOk && <button type="button" onClick={onOk}>OK</button>}
    </div>
  );
}

export function MaintenanceNotice() {
  const { status, covered, reopened, now } = useHouzsClosed();
  const { pathname } = useLocation();
  const [, setSeen] = useState(0);
  // A customer's story link does not use the Houzs ERP.
  if (!status || pathname.startsWith('/story/')) return null;
  const there = now + status.clockAhead;
  const signedIn = getHouzsToken() !== null;
  if (covered) return <Cover note={status.note} endsAt={status.expectedEndAt} now={there} signedIn={signedIn} />;
  if (reopened) return signedIn ? <Bar strong={WORDS.reopened} more={null} onOk={null} /> : null;
  if (status.state === 'soon' && status.startsAt !== null) {
    return (
      <div className={`${styles.bar} ${styles.soon}`} data-maintenance-soon>
        <div role="status"><strong>{WORDS.save}</strong> <span>Maintenance starts at {clockTime(status.startsAt, there)}.</span></div>
        <div className={styles.left}>{minutesLeft(status.startsAt - there)}</div>
      </div>
    );
  }
  const line = maintenanceLine(status, there, pathname, signedIn);
  if (!line) return null;
  const planned = line.kind === 'planned';
  return (
    <Bar
      strong={planned ? plannedOn(line.startsAt, line.endsAt) : cancelledOn(line.startsAt)}
      more={planned ? WORDS.prepare : WORDS.workOn}
      onOk={() => { lineSeen(line, there); setSeen(there); }}
    />
  );
}
