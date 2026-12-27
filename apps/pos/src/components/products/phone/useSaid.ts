import { serverWords } from '../../../lib/server-words';
import { useMessage } from '../../phone/Message';

/** Says what was saved. `undo` saves the old values again, and says that too. */
export function useSaid() {
  const say = useMessage();
  const said = (words: string, undo?: () => Promise<unknown>) => say(words, undo && (() => {
    undo().then(() => say('Put back as it was'), (error: unknown) => say(`Not put back. ${serverWords(error)}`));
  }));
  return {
    said,
    /** A switch or a choice, which has no window to say it in. */
    saveNow: async (save: () => Promise<unknown>, words: string, undo?: () => Promise<unknown>) => {
      try {
        await save();
        said(words, undo);
      } catch (error) { say(`Not saved. ${serverWords(error)}`); }
    },
  };
}
