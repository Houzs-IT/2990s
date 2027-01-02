import { useSyncExternalStore } from 'react';
import { todayMY } from '@2990s/shared';

/** A screen in view notices a new Malaysian day at most this long after midnight.
 *  A hidden one waits until it is looked at, so the showroom tablets left on
 *  overnight do not all ask Houzs at midnight. */
export const DAY_CHECK_MS = 30_000;

function subscribe(tell: () => void): () => void {
  const check = () => { if (!document.hidden) tell(); };
  const ticker = window.setInterval(check, DAY_CHECK_MS);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  return () => {
    window.clearInterval(ticker);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
  };
}

/** Today in Malaysia (`YYYY-MM-DD`). The screen moves on by itself when the day
 *  does: a tablet left on overnight must not keep yesterday, or last month, as
 *  its today. */
export const useToday = (): string => useSyncExternalStore(subscribe, todayMY);
