// The one small bar saying a newer version is waiting. It never blocks the screen.

import { useEffect, useState } from 'react';
import { LATER_MS } from '@2990s/shared/quiet-moments';
import { hasUnsaved, refreshNow, useMissingFiles, useNewerVersion } from '../lib/app-update';
import styles from './NewVersionBar.module.css';

export function NewVersionBar() {
  const newer = useNewerVersion();
  const missed = useMissingFiles();
  /** "Later", and how many files were missing when it was pressed. */
  const [later, setLater] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (later === null) return;
    const back = window.setTimeout(() => setLater(null), LATER_MS);
    return () => window.clearTimeout(back);
  }, [later]);
  if (!newer || later === missed) return null;

  return (
    <div className={styles.bar} role="status" data-update-bar>
      <span className={styles.words}>
        {asking ? 'Leave without saving?' : 'A newer version is ready. It will load by itself when you are free.'}
      </span>
      {asking ? (
        <>
          <button type="button" className={styles.main} onClick={() => setAsking(false)}>Keep editing</button>
          <button type="button" className={styles.plain} onClick={() => void refreshNow()}>Discard and refresh</button>
        </>
      ) : (
        <>
          <button type="button" className={styles.main} onClick={() => (hasUnsaved() ? setAsking(true) : void refreshNow())}>Refresh now</button>
          <button type="button" className={styles.plain} onClick={() => setLater(missed)}>Later</button>
        </>
      )}
    </div>
  );
}
