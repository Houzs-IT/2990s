import { useState } from 'react';
import type { SofaPriceTier } from '@2990s/shared';
import { useSetFabricLevel, type FabricTrackingRow } from '../../../lib/products/fabric-queries';
import { FABRIC_USES, FABRIC_USE_NAME, fabricLevel, SOFA_TIER_CODE, type FabricUse } from '../../../lib/sofa-price-tiers';
import { fabricLevels, fabricName, idsBy } from './fabric-series';
import { LevelSegment } from './LevelSegment';
import { useSaid } from './useSaid';
import styles from './FabricTiers.module.css';

const ALL = 'all';

/** Colours with the price a sofa and a bedframe in each sell at. A tap opens P1 to P6 for
 *  both under it, and a choice is saved at once. `all` puts the whole series on top. */
export function FabricTiers({ fabrics, all, readonly }: { fabrics: readonly FabricTrackingRow[]; all?: boolean; readonly: boolean }) {
  const { mutateAsync: set } = useSetFabricLevel();
  const { saveNow } = useSaid();
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState<{ use: FabricUse; tier: SofaPriceTier } | null>(null);
  const pick = async (name: string, rows: readonly FabricTrackingRow[], use: FabricUse, tier: SofaPriceTier) => {
    setSaving({ use, tier });
    await saveNow(
      () => set({ ids: rows.map((r) => r.id), tier, use }),
      `${name}, ${FABRIC_USE_NAME[use].toLowerCase()}: ${SOFA_TIER_CODE[tier]}`,
      async () => { for (const [was, ids] of idsBy(rows, (r) => fabricLevel(r, use))) await set({ ids, tier: was, use }); },
    );
    setSaving(null);
  };

  const lines = [
    ...(all ? [{ id: ALL, name: 'All', code: undefined, rows: fabrics }] : []),
    ...fabrics.map((f) => ({ id: f.id, ...fabricName(f), rows: [f] })),
  ];
  return (
    <div className={styles.card}>
      {lines.map(({ id, name, code, rows }) => {
        const { words, ordinary } = fabricLevels(rows);
        const inside = (
          <>
            <span data-all={id === ALL ? '' : undefined}>{name}{code && <small>{code}</small>}</span>
            <b data-plain={ordinary ? '' : undefined}>{words}</b>
          </>
        );
        return (
          <div key={id} className={styles.colour}>
            {readonly ? <div className={styles.row}>{inside}</div>
              : <button type="button" className={styles.row} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{inside}</button>}
            {open === id && FABRIC_USES.map((use) => {
              const [first, ...others] = idsBy(rows, (r) => fabricLevel(r, use));
              const now = saving?.use === use ? saving.tier : others.length ? '' : first![0];
              return (
                <div key={use} className={styles.tiers}>
                  <span>{FABRIC_USE_NAME[use]}</span>
                  <LevelSegment
                    label={`${FABRIC_USE_NAME[use]} price of ${name}`}
                    value={now}
                    onChange={(tier) => { if (tier !== now && !saving) void pick(name, rows, use, tier); }}
                  />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
