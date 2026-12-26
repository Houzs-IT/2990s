import { useMemo } from 'react';
import { todayMY } from '@2990s/shared';
import {
  useDeleteMaintenanceConfigRow, useMaintenanceConfig, useMaintenanceConfigHistory, useRenameSofaCompartment, useSaveMaintenanceConfig, type MaintenanceConfig,
} from '../../../lib/products/mfg-products-queries';
import {
  addOption, editOption, historyOf, laterSaves, removeOption, savesOf, stopOf, versionsOf, type ListSave, type ListVersions, type OptionEdit, type Renamed,
} from './option-list-changes';
import { loadingNote } from './loadingNote';
import type { OptionListKey } from './option-lists';

/** One option list: what is in it, what changed when, and its saves (./option-list-changes). */
export function useOptionList(list: OptionListKey) {
  const resolved = useMaintenanceConfig('master');
  const history = useMaintenanceConfigHistory('master');
  const { mutateAsync: post } = useSaveMaintenanceConfig();
  const { mutateAsync: drop } = useDeleteMaintenanceConfigRow();
  const { mutateAsync: rename } = useRenameSofaCompartment();
  const now = resolved.data?.data;
  const rows = history.data?.history;
  const versions = useMemo((): ListVersions | null => (now ? { now, waiting: versionsOf(rows ?? []).filter((v) => v.waiting) } : null), [now, rows]);
  const days = useMemo(() => historyOf(rows ?? [], list), [rows, list]);

  /** As Houzs has them this moment: someone else may have saved one since the page was opened. */
  const fresh = async (): Promise<ListVersions> => {
    const { data } = await resolved.refetch({ throwOnError: true });
    if (!data?.data) throw new Error('The lists could not be read. Try again.');
    const waiting = data.hasPendingPriceChange ? (await history.refetch({ throwOnError: true })).data?.history ?? [] : [];
    return { now: data.data, waiting: versionsOf(waiting).filter((v) => v.waiting) };
  };
  const save = async (saves: readonly ListSave[]) => { for (const s of saves) await post({ scope: 'master', ...s }); };
  const readAgain = () => Promise.all([resolved.refetch(), history.refetch()]);
  const change = async (day: string, make: (config: MaintenanceConfig) => MaintenanceConfig, renamed?: Renamed) => {
    await save(savesOf(await fresh(), day, list, make, renamed));
    await readAgain();
  };

  return {
    versions,
    days,
    note: loadingNote(resolved),
    history: { loading: history.isLoading, error: history.error },
    add: (day: string, entry: OptionEdit) => change(day, (c) => addOption(c, list, entry)),
    remove: (day: string, name: string) => change(day, (c) => removeOption(c, list, name)),
    edit: async (day: string, name: string, edit: OptionEdit) => {
      const { name: to = name, ...rest } = edit;
      if (to === name) return change(day, (c) => editOption(c, list, name, rest));
      if (list !== 'sofaCompartments') return change(day, (c) => editOption(c, list, name, edit), { from: name, to });
      // Houzs renames a compartment itself, at once: in every version, Models and combos. It
      // refuses one that something uses already.
      await rename({ from: name, to });
      return Object.keys(rest).length ? change(day, (c) => editOption(c, list, to, rest)) : readAgain();
    },
    /** Cancels what this list would change on a later day. */
    stop: async (day: string) => {
      const { saves, drop: ids } = stopOf(await fresh(), day, list);
      await save(saves);
      for (const id of ids) await drop(id);
      await readAgain();
    },
    /** `send` puts a photo into today's version, or takes it out; the ones that wait get the same. */
    changePhoto: async (send: () => Promise<unknown>) => {
      const before = await fresh();
      await send();
      const after = await fresh();
      await save(laterSaves(after, todayMY(), list, before.now, after.now));
      await readAgain();
    },
  };
}
export type OptionListState = ReturnType<typeof useOptionList>;
