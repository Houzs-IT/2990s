// How many times the Houzs ERP has opened again after maintenance while this page
// was open. Its own file: cart-sync.ts needs it, and houzs-closed.ts needs both.

import { useSyncExternalStore } from 'react';

let opens = 0;
const readers = new Set<() => void>();
const subscribe = (read: () => void) => { readers.add(read); return () => { readers.delete(read); }; };

export const openedAgain = (): void => { opens += 1; readers.forEach((read) => read()); };
export const useHouzsOpens = (): number => useSyncExternalStore(subscribe, () => opens);
