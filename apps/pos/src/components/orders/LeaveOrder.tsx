import { useCallback, useEffect } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router';
import { PhoneButton } from '../phone/PhoneButton';
import { Window } from '../phone/Window';
import styles from './orders.module.css';

/**
 * Asks before what was typed on an order is lost: by the X, the phone's Back, the PDF, Add
 * product. As UnsavedConfigurationGuard does for a product (pages/Configurator.tsx).
 */
export function LeaveOrder({ when, saved }: {
  when: boolean;
  /** Set to true just before leaving an order that has been saved. */
  saved: { current: boolean };
}) {
  const blocker = useBlocker(() => when && !saved.current);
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
      <p className={styles.unsaved}>What you changed on this order is not saved yet.</p>
    </Window>
  );
}
