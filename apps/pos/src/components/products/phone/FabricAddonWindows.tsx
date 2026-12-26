import { useState } from 'react';
import { todayMY, type FabricTier } from '@2990s/shared';
import type { FabricPricingSeries } from '../../../lib/fabric-series-groups';
import {
  useDeleteCompartmentFabricTierOverride, useScheduleUpgradePrices, useUpdateFabricLibraryTier, useUpdateFabricTierAddonConfig, useUpsertCompartmentFabricTierOverride,
  type FabricLibraryRow,
} from '../../../lib/queries';
import { upgradePricesOn, useUpgradePrices } from '../../../lib/upgrade-prices';
import { shortDay } from '../../phone/days';
import { EditWindow } from './EditWindow';
import { ChoiceField, NumberField, StartsField } from './fields';
import { isEmpty, useDraft } from './draft';
import { amountsOf, amountsOn, CORNER, levelNow, type AmountRow, type Amounts, type LevelField } from './fabric-addon';
import { idsBy } from './fabric-series';
import { useSaid } from './useSaid';

/** The day a change starts, and everything as it will be on it. */
function useStart() {
  const dated = useUpgradePrices();
  const [day, setDay] = useState(todayMY);
  const later = day > todayMY();
  return {
    day, later,
    then: later ? upgradePricesOn(dated.data?.prices ?? [], day) : undefined,
    field: <StartsField value={day} onChange={setDay} disabled={!dated.data} note={dated.error ? 'The start days could not be loaded, so this starts today.' : undefined} />,
  };
}

const FIELDS = { Sofa: ['sofaTier2Delta', 'sofaTier3Delta'], Bedframe: ['bedframeTier2Delta', 'bedframeTier3Delta'] } as const;

/** What A and B add to a sofa, to a sofa with a corner, or to a bedframe. */
export function FabricAmountWindow({ row, live, readonly, onClose }: { row: AmountRow; live: Amounts; readonly: boolean; onClose: () => void }) {
  const { day, later, then, field } = useStart();
  const { mutateAsync: schedule } = useScheduleUpgradePrices();
  const { mutateAsync: update } = useUpdateFabricTierAddonConfig();
  const { mutateAsync: setCorner } = useUpsertCompartmentFabricTierOverride();
  const { mutateAsync: dropCorner } = useDeleteCompartmentFabricTierOverride();
  const { said, saveNow } = useSaid();
  const was = amountsOn(then, live);
  const { a, b } = amountsOf(row, was);
  const { now, changes, set } = useDraft({ a, b });
  const isCorner = row === 'Sofa with CNR';

  /** A corner's amounts. null = the sofa's. */
  const saveCorner = async (own: { tier2Delta: number | null; tier3Delta: number | null }) => {
    if (later) await schedule([{ kind: 'compartment', ref: CORNER, startsOn: day, changes: own }]);
    else if (own.tier2Delta === null && own.tier3Delta === null) await dropCorner(CORNER);
    else await setCorner({ compartmentId: CORNER, ...own });
  };
  const own = { tier2Delta: was.corner?.tier2Delta ?? null, tier3Delta: was.corner?.tier3Delta ?? null };
  const saved = (undo: () => Promise<unknown>) => (later ? said(`${row} changes on ${shortDay(day)}`) : said(`${row} saved`, undo));
  const save = async () => {
    if (isCorner) {
      await saveCorner({ tier2Delta: changes.a ?? own.tier2Delta, tier3Delta: changes.b ?? own.tier3Delta });
      return saved(() => saveCorner(own));
    }
    const [A, B] = FIELDS[row as keyof typeof FIELDS];
    const patch = { ...(changes.a === undefined ? {} : { [A]: changes.a }), ...(changes.b === undefined ? {} : { [B]: changes.b }) };
    if (later) await schedule([{ kind: 'amounts', ref: '', startsOn: day, changes: patch }]);
    else await update(patch);
    saved(() => update(Object.fromEntries(Object.keys(patch).map((key) => [key, live.config[key as keyof typeof live.config]]))));
  };
  const amount = (key: 'a' | 'b') => (
    <NumberField label={`Add-on ${key.toUpperCase()}`} money plus step={100} first={90} value={now[key]} onChange={(rm) => set({ [key]: rm })} />
  );
  return (
    <EditWindow
      title={row}
      changed={!isEmpty(changes)}
      onSave={save}
      onRemove={isCorner && (own.tier2Delta ?? own.tier3Delta) !== null ? () => {
        onClose();
        void saveNow(() => saveCorner({ tier2Delta: null, tier3Delta: null }), `${row} uses the sofa’s amounts${later ? ` from ${shortDay(day)}` : ''}`, later ? undefined : () => saveCorner(own));
      } : undefined}
      removeWords="Use the sofa’s amounts"
      readOnly={readonly}
      onClose={onClose}
    >
      {amount('a')}
      {amount('b')}
      {!readonly && field}
    </EditWindow>
  );
}

const LEVELS = [{ value: 'PRICE_1', label: 'None' }, { value: 'PRICE_2', label: 'A' }, { value: 'PRICE_3', label: 'B' }] as const;

/** Which add-on a series has: on a sofa, and on a bedframe. */
export function FabricLevelWindow({ series: { label, fabrics }, readonly, onClose }: { series: FabricPricingSeries<FabricLibraryRow>; readonly: boolean; onClose: () => void }) {
  const { day, later, then, field } = useStart();
  const { mutateAsync: schedule } = useScheduleUpgradePrices();
  const { mutateAsync: update } = useUpdateFabricLibraryTier();
  const { said } = useSaid();
  const was = fabrics.map((f) => then?.fabrics.find((x) => x.id === f.id) ?? f);
  const { now, changes, set } = useDraft<Record<LevelField, string>>({ sofaTier: levelNow(was, 'sofaTier'), bedframeTier: levelNow(was, 'bedframeTier') });
  const fields = Object.keys(changes) as LevelField[];

  const save = async () => {
    if (later) {
      await schedule(fabrics.map((f) => ({ kind: 'series', ref: f.id, startsOn: day, changes: changes as Record<LevelField, FabricTier> })));
      return said(`${label} changes on ${shortDay(day)}`);
    }
    for (const key of fields) await update({ ids: fabrics.map((f) => f.id), field: key, tier: now[key] as FabricTier });
    said(`${label} saved`, async () => {
      for (const key of fields) for (const [tier, ids] of idsBy(fabrics, (f) => f[key] ?? 'PRICE_1')) await update({ ids, field: key, tier: tier as FabricTier });
    });
  };
  const choice = (key: LevelField, words: string) => <ChoiceField<string> label={words} options={LEVELS} value={now[key]} onChange={(tier) => set({ [key]: tier })} />;
  return (
    <EditWindow title={label} changed={fields.length > 0} onSave={save} readOnly={readonly} onClose={onClose}>
      {choice('sofaTier', 'Sofa')}
      {choice('bedframeTier', 'Bedframe')}
      {!readonly && field}
    </EditWindow>
  );
}
