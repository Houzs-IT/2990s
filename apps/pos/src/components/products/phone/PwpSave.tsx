// Reading and saving on screens 34 to 36: what stands there until a list is read, what is said
// after a save, the way back, and a switch that saves.
import { useState } from 'react';
import { serverWords } from '../../../lib/server-words';
import { useMessage } from '../../phone/Message';
import { Switch } from '../../phone/Switch';
import { ListNote } from './parts';

/** Where a list will be: it is loading, or why it could not. */
export const Waiting = ({ error }: { error: Error | null }) => (
  <ListNote problem={!!error}>{error ? `Could not be loaded. ${serverWords(error)}` : 'Loading…'}</ListNote>
);

type Send = () => Promise<unknown>;
export type Save = (words: string, send: Send, undo?: Send) => Promise<void>;

/** Sends a change, reads the list again and says so. `undo` saves the old values again, the
 *  same way: only for what can really be put back. A refusal goes to whoever asked. */
export function useSave(reload: Send): Save {
  const say = useMessage();
  return async (words, send, undo) => {
    await send();
    await reload();
    say(words, undo && (() => {
      undo().then(reload).then(() => say('Put back as it was'), (error: unknown) => say(`Not put back. ${serverWords(error)}`));
    }));
  };
}

/** A switch that saves at once. It stays where it was put until the save is done. */
export function SavedSwitch({ label, on, disabled, save }: { label: string; on: boolean; disabled?: boolean; save: (on: boolean) => Promise<unknown> }) {
  const say = useMessage();
  const [to, setTo] = useState<boolean | null>(null);
  return (
    <Switch
      label={label}
      on={to ?? on}
      disabled={disabled}
      onChange={(next) => {
        if (to !== null) return;
        setTo(next);
        save(next).catch((error: unknown) => say(serverWords(error))).finally(() => setTo(null));
      }}
    />
  );
}
