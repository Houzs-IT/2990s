import { useCallback, useEffect, type ReactNode } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router';
import { PhoneButton } from './PhoneButton';
import { Window } from './Window';
import styles from './LeaveGuard.module.css';

/**
 * Asks before unsaved work on a page is lost: by the arrow, a tab or a link, the phone's Back.
 * A new version of the POS waits for it too, because that only comes with another screen
 * (lib/app-update.ts). As UnsavedConfigurationGuard does for a product being sold
 * (pages/Configurator.tsx).
 */
export function LeaveGuard({ when, saved, children }: {
  when: boolean;
  /** Set to true just before a page that has been saved is left. */
  saved?: { current: boolean };
  /** "What you changed on this order is not saved yet." */
  children: ReactNode;
}) {
  const blocker = useBlocker(() => when && !saved?.current);
  useBeforeUnload(useCallback((event) => {
    if (!when) return;
    event.preventDefault();
    event.returnValue = '';
  }, [when]));
  // Saved while it was asking: there is nothing left to ask.
  useEffect(() => { if (blocker.state === 'blocked' && !when) blocker.reset(); }, [blocker, when]);

  if (blocker.state !== 'blocked') return null;
  return (
    <Window
      title="Leave without saving?"
      onClose={blocker.reset}
      footer={(
        <>
          <PhoneButton wide onClick={blocker.reset}>Keep editing</PhoneButton>
          <PhoneButton look="text" onClick={blocker.proceed}>Discard and leave</PhoneButton>
        </>
      )}
    >
      <p className={styles.words}>{children}</p>
    </Window>
  );
}
