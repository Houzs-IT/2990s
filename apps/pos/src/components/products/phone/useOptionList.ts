import { useMemo } from 'react';
import { useDeleteMaintenanceConfigRow, useRenameSofaCompartment, type MaintenanceConfig } from '../../../lib/products/mfg-products-queries';
import { addOption, editOption, removeOption, savesOf, stopOf, versionsOf, type ListVersions, type OptionEdit, type Renamed } from '../../../lib/products/option-list-changes';
import type { OptionListKey } from '../../../lib/products/option-lists';
import { useListVersions } from '../../../lib/products/useListVersions';
import { loadingNote } from './loadingNote';
import { historyOf } from './option-list-history';

/** One option list: what is in it, what changed when, and its saves (lib/products/option-list-changes). */
export function useOptionList(list: OptionListKey) {
  const { resolved, history, fresh, save, readAgain, changePhoto } = useListVersions();
  const { mutateAsync: drop } = useDeleteMaintenanceConfigRow();
  const { mutateAsync: rename } = useRenameSofaCompartment();
  const now = resolved.data?.data;
  const rows = history.data?.history;
  const versions = useMemo((): ListVersions | null => (now ? { now, waiting: versionsOf(rows ?? []).filter((v) => v.waiting) } : null), [now, rows]);
  const days = useMemo(() => historyOf(rows ?? [], list), [rows, list]);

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
    changePhoto,
  };
}
export type OptionListState = ReturnType<typeof useOptionList>;
