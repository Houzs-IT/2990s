// Says that the Houzs ERP closes soon, or covers the screen while it is closed.
// The screen underneath stays as it is: nothing typed is lost, and nothing reloads.

import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useHouzsClosed } from '../lib/houzs-closed';
import styles from './MaintenanceNotice.module.css';

const time = (ms: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' }).format(ms);

function Cover({ note, endsAt, late, signedIn }: { note: string[]; endsAt: number | null; late: boolean; signedIn: boolean }) {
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
  return (
    <dialog ref={ref} className={styles.cover} aria-labelledby="maintenance-title">
      <div className={styles.card}>
        <h1 id="maintenance-title" tabIndex={-1}>Under maintenance<span lang="zh">系统维护中</span></h1>
        <p>We are upgrading the system. Please wait, it will open by itself.
          <span lang="zh">我们正在升级系统，请稍等，完成后会自动打开。</span></p>
        {note.map((line) => <p key={line} className={styles.note}>{line}</p>)}
        {endsAt !== null && (late ? (
          <p>It is taking a little longer than expected.<span lang="zh">比预计的时间久一点，请再等等。</span></p>
        ) : (
          <p>Expected to reopen around {time(endsAt)}.<span lang="zh">预计 {time(endsAt)} 左右重新开放。</span></p>
        ))}
        {signedIn && (
          <p className={styles.keep}>What you typed is still here. Please do not close this page.
            <span lang="zh">你打的内容还在，请不要关闭这个页面。</span></p>
        )}
      </div>
    </dialog>
  );
}

export function MaintenanceNotice() {
  const { status, covered, now } = useHouzsClosed();
  const { pathname } = useLocation();
  const [seen, setSeen] = useState<number | null>(null);
  // A customer's story link does not use the Houzs ERP.
  if (!status || status.state === 'open' || pathname.startsWith('/story/')) return null;
  if (covered) {
    const endsAt = status.expectedEndAt;
    return <Cover note={status.note} endsAt={endsAt} late={endsAt !== null && now + status.clockAhead > endsAt} signedIn={pathname !== '/login'} />;
  }
  if (status.startsAt === null) return null;
  const closes = time(status.startsAt);
  return (
    <div className={styles.bar} role="status">
      {seen === status.startsAt ? <span>Closes at {closes}</span> : (
        <>
          <span>This system closes for maintenance at {closes}. Please save your work now.
            <span lang="zh">系统将在 {closes} 开始维护，请现在先保存。</span></span>
          <button type="button" onClick={() => setSeen(status.startsAt)}>OK</button>
        </>
      )}
    </div>
  );
}
