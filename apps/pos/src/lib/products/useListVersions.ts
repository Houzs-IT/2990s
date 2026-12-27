import { todayMY } from '@2990s/shared';
import { useMaintenanceConfig, useMaintenanceConfigHistory, useSaveMaintenanceConfig } from './mfg-products-queries';
import { laterSaves, versionsOf, type ListSave, type ListVersions } from './option-list-changes';

/** The option lists as Houzs keeps them, versions that wait for a later day included, and
 *  saving into them (./option-list-changes). The tablet's Maintenance and the phone's both do. */
export function useListVersions(scope = 'master') {
  const resolved = useMaintenanceConfig(scope);
  const history = useMaintenanceConfigHistory(scope);
  const { mutateAsync: post } = useSaveMaintenanceConfig();

  /** As Houzs has them this moment: someone else may have saved one since the page was opened. */
  const fresh = async (): Promise<ListVersions> => {
    const { data } = await resolved.refetch({ throwOnError: true });
    if (!data?.data) throw new Error('The lists could not be read. Try again.');
    const waiting = data.hasPendingPriceChange ? (await history.refetch({ throwOnError: true })).data?.history ?? [] : [];
    return { now: data.data, waiting: versionsOf(waiting).filter((v) => v.waiting) };
  };
  const save = async (saves: readonly ListSave[]) => { for (const s of saves) await post({ scope, ...s }); };
  const readAgain = () => Promise.all([resolved.refetch(), history.refetch()]);
  /** `send` puts a compartment's photo into today's version, or takes it out; the ones that wait get the same. */
  const changePhoto = async (send: () => Promise<unknown>) => {
    const before = await fresh();
    await send();
    const after = await fresh();
    await save(laterSaves(after, todayMY(), 'sofaCompartments', before.now, after.now));
    await readAgain();
  };
  return { resolved, history, fresh, save, readAgain, changePhoto };
}
