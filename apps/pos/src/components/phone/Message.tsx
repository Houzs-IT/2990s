import { createContext, useCallback, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Message.module.css';

type Say = (text: ReactNode, undo?: () => void) => void;
const MessageContext = createContext<Say>(() => {});

/** Shows a line at the bottom for six seconds: `say('Saved', () => putBack())`. Offer Undo
    only where it really puts things back. */
export const useMessage = () => useContext(MessageContext);

/** One per page. `above` is the height of the page's fixed bar, without the bottom edge. */
export function MessageProvider({ above = 0, children }: { above?: number; children: ReactNode }) {
  const [message, setMessage] = useState<{ text: ReactNode; undo?: () => void } | null>(null);
  const say = useCallback<Say>((text, undo) => setMessage({ text, undo }), []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <MessageContext.Provider value={say}>
      {children}
      {createPortal(
        // Always there, or a screen reader does not hear what is put in it.
        <div role="status" className={styles.host} style={{ '--above': `${above}px` } as CSSProperties}>
          {message && (
            <div className={styles.message}>
              <span>{message.text}</span>
              {message.undo && (
                <button type="button" onClick={() => { setMessage(null); message.undo?.(); }}>Undo</button>
              )}
            </div>
          )}
        </div>,
        document.body,
      )}
    </MessageContext.Provider>
  );
}
