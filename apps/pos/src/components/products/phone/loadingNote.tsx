import { serverWords } from '../../../lib/server-words';
import { ListNote } from './parts';

/** In place of a list while some of its answers are missing. null: they are all there. One
 *  that only failed to be read again still has the last answer. */
export function loadingNote(...queries: readonly { data: unknown; error: Error | null }[]) {
  const missing = queries.filter((q) => q.data === undefined);
  const failed = missing.find((q) => q.error);
  if (failed) return <ListNote problem>Could not be loaded. {serverWords(failed.error)}</ListNote>;
  return missing.length ? <ListNote>Loading…</ListNote> : null;
}
