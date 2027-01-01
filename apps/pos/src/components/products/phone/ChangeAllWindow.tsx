import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { changedSen, isPriceClash, type HowMuch, type SkuChange } from '../../../lib/products/sku-prices';
import { serverWords } from '../../../lib/server-words';
import { PhoneButton } from '../../phone/PhoneButton';
import { Segment } from '../../phone/Segment';
import { Window } from '../../phone/Window';
import { writeRm, writeSen } from './BigPrice';
import { ChipsRow } from './ChipsRow';
import type { SavePrices } from './SkuPriceWindow';
import styles from './ChangeAllWindow.module.css';

/** One price in the window. LHF and RHF that share a row are one, and count as two. */
export interface PriceCell {
  /** "1A · 24″", "King" */
  name: string;
  /** What the chips choose it by: "1-seater", "King". */
  group: string;
  /** Its seat size; '' where there is none. */
  size: string;
  sen: number;
  change: (sen: number) => SkuChange[];
}

const SHOWN = 5;
const STEP = { rm: 100, percent: 5 };

/** One request per SKU: the seat sizes of one go together. */
const perSku = (changes: readonly SkuChange[]): SkuChange[] => {
  const skus = new Map<string, SkuChange>();
  for (const change of changes) {
    const before = skus.get(change.id);
    skus.set(change.id, before ? { ...before, ...change, ...(change.seats ? { seats: [...(before.seats ?? []), ...change.seats] } : {}) } : change);
  }
  return [...skus.values()];
};

/** Every price of a product by the same amount: RM 100 more, 5% less. */
export function ChangeAllWindow({ sub, name, cells, groupName, sizeWords = (size) => size, save, onClose }: {
  /** "Booqit · Price 2" */
  sub: string;
  name: string;
  cells: readonly PriceCell[];
  groupName: string;
  sizeWords?: (size: string) => string;
  save: SavePrices;
  onClose: () => void;
}) {
  const sizes = [...new Set(cells.map((c) => c.size))];
  const groups = [...new Set(cells.map((c) => c.group))];
  const [way, setWay] = useState<HowMuch['way']>('rm');
  const [by, setBy] = useState({ rm: 0, percent: 0 });
  const [onSizes, setOnSizes] = useState(sizes);
  const [onGroups, setOnGroups] = useState(groups);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const chosen = cells.filter((c) => onSizes.includes(c.size) && onGroups.includes(c.group))
    .map((cell) => ({ cell, to: changedSen(cell.sen, { way, by: by[way] }) }));
  const changing = chosen.flatMap(({ cell, to }) => (to !== null && to !== cell.sen ? [{ cell, to, changes: cell.change(to) }] : []));
  // Taking off more than a price is would leave it blank, and it would sell at another one.
  const tooLow = chosen.filter((c) => c.to === null).length;
  const count = changing.reduce((sum, c) => sum + c.changes.length, 0);
  const total = cells.reduce((sum, c) => sum + c.change(c.sen).length, 0);
  const amount = by[way];

  const move = (d: 1 | -1) => setBy({ ...by, [way]: by[way] + d * STEP[way] });
  const go = async () => {
    setSaving(true);
    setProblem(null);
    const changes = perSku(changing.flatMap((c) => c.changes));
    try {
      await save(changes, `Saved. ${count} ${name} ${count === 1 ? 'price' : 'prices'} changed`);
      onClose();
    } catch (error) {
      setProblem(isPriceClash(error) ? `${changes[0]!.name}: ${serverWords(error)} The change below now starts from that price. Save again, or close this to leave it.` : serverWords(error));
      setSaving(false);
    }
  };

  return (
    <Window
      title="Change all prices"
      sub={`${sub} · ${total} ${total === 1 ? 'price' : 'prices'}`}
      onClose={onClose}
      footer={(
        <>
          {problem && <p role="alert" className={styles.problem}>{problem}</p>}
          <PhoneButton wide disabled={!count || saving} onClick={() => void go()}>
            {saving ? 'Saving…' : !count ? 'Change prices' : `Change ${count} ${count === 1 ? 'price' : 'prices'}`}
          </PhoneButton>
        </>
      )}
    >
      <div className={styles.way}>
        <Segment tall label="Change by" value={way} onChange={setWay} options={[{ value: 'rm', label: 'By RM' }, { value: 'percent', label: 'By %' }]} />
      </div>
      <div className={styles.amount}>
        <button type="button" className={styles.less} aria-label="Less" onClick={() => move(-1)}><Minus size={20} strokeWidth={1.75} /></button>
        <output aria-live="polite">
          {amount > 0 ? '+' : amount < 0 ? '−' : '±'}{way === 'rm' ? writeRm(Math.abs(amount) * 100) : `${Math.abs(amount)}%`}
        </output>
        <button type="button" className={styles.more} aria-label="More" onClick={() => move(1)}><Plus size={20} strokeWidth={1.75} /></button>
      </div>
      <p className={styles.note}>{way === 'rm' ? 'on every price below' : 'rounded so that each price ends in 90'}</p>
      {sizes.length > 1 && <ChipsRow plain label="Seat" options={sizes.map((s) => ({ value: s, label: sizeWords(s) }))} on={onSizes} onChange={setOnSizes} />}
      {groups.length > 1 && <ChipsRow plain label={groupName} options={groups.map((g) => ({ value: g, label: g }))} on={onGroups} onChange={setOnGroups} />}
      <div className={styles.lines}>
        {changing.slice(0, SHOWN).map(({ cell, to }) => (
          <div key={cell.name}><span>{cell.name}</span><span>{writeSen(cell.sen)} → <strong>{writeSen(to)}</strong></span></div>
        ))}
        {(changing.length === 0 || changing.length > SHOWN || tooLow > 0) && (
          <p>
            {[
              !changing.length ? 'Nothing changes yet' : changing.length > SHOWN ? `and ${changing.length - SHOWN} more` : '',
              tooLow ? `${tooLow} ${tooLow === 1 ? 'stays' : 'stay'} as now: nothing would be left of the price` : '',
            ].filter(Boolean).join('. ')}
          </p>
        )}
      </div>
    </Window>
  );
}
