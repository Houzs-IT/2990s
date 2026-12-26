import { useState } from 'react';

/** What was typed over the saved values. A field nobody touched follows the saved one: when a
 *  later start day is picked, the window shows what is already planned for it. */
export function useDraft<T extends object>(saved: T) {
  const [typed, setTyped] = useState<Partial<T>>({});
  return {
    now: { ...saved, ...typed } as T,
    /** Only what differs from the saved values. */
    changes: Object.fromEntries(Object.entries(typed).filter(([key, value]) => value !== saved[key as keyof T])) as Partial<T>,
    set: (patch: Partial<T>) => setTyped((old) => ({ ...old, ...patch })),
  };
}
export const isEmpty = (changes: object): boolean => Object.keys(changes).length === 0;
