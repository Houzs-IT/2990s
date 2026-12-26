import { useState } from 'react';
import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { fabricSofaTier, useSetFabricSofaTier, type FabricTrackingRow } from '../../../lib/products/fabric-queries';
import { SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { Segment } from '../../phone/Segment';
import { fabricName, idsBy, sofaTiers } from './fabric-series';
import { useSaid } from './useSaid';
import styles from './FabricTiers.module.css';

const short = (tier: SofaPriceTier) => tier.replace('PRICE_', 'P');
const TIERS = SOFA_PRICE_TIERS.map((value) => ({ value, label: short(value), spoken: SOFA_TIER_NAME[value] }));
const ALL = 'all';

/** Colours with the price a sofa in each sells at. A tap opens P1 to P4 under it, and a
 *  choice is saved at once. `all` puts the whole series on top. */
export function FabricTiers({ fabrics, all, readonly }: { fabrics: readonly FabricTrackingRow[]; all?: boolean; readonly: boolean }) {
  const { mutateAsync: set } = useSetFabricSofaTier();
  const { saveNow } = useSaid();
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState<SofaPriceTier | null>(null);
  const pick = async (name: string, rows: readonly FabricTrackingRow[], tier: SofaPriceTier) => {
    setSaving(tier);
    await saveNow(
      () => set({ ids: rows.map((r) => r.id), tier }),
      `${name}: ${short(tier)}`,
      async () => { for (const [was, ids] of idsBy(rows, fabricSofaTier)) await set({ ids, tier: was }); },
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
        const { words, ordinary } = sofaTiers(rows);
        const [first, ...others] = idsBy(rows, fabricSofaTier);
        const now = saving ?? (others.length ? '' : first![0]);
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
            {open === id && (
              <div className={styles.tiers}>
                <Segment<SofaPriceTier | ''>
                  tall
                  label={`Price of ${name}`}
                  options={TIERS}
                  value={now}
                  onChange={(tier) => { if (tier && tier !== now && !saving) void pick(name, rows, tier); }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
