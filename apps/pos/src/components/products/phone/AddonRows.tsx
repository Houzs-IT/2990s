import { useState, type ReactNode } from 'react';
import { Row, RowList } from '../../phone/RowList';
import { Switch } from '../../phone/Switch';
import styles from './AddonRows.module.css';

export interface AddonLine {
  id: string;
  name: string;
  sub?: ReactNode;
  /** "+RM 490", "RM 80", or "Free" in grey. */
  amount: string;
  on: boolean;
}

/** Add-ons, each with its switch. The ones that are off are grey, at the end. */
export function AddonRows({ rows, readonly, onOpen, onSwitch }: {
  rows: readonly AddonLine[];
  readonly: boolean;
  onOpen: (id: string) => void;
  onSwitch: (id: string, on: boolean) => Promise<void>;
}) {
  return (
    <div className={styles.rows}>
      <RowList card>
        {[...rows].sort((a, b) => Number(b.on) - Number(a.on)).map((r) => (
          <AddonRow key={r.id} row={r} readonly={readonly} onOpen={() => onOpen(r.id)} onSwitch={(on) => onSwitch(r.id, on)} />
        ))}
      </RowList>
    </div>
  );
}

function AddonRow({ row, readonly, onOpen, onSwitch }: { row: AddonLine; readonly: boolean; onOpen: () => void; onSwitch: (on: boolean) => Promise<void> }) {
  /** What it was just turned to, while that is being saved. */
  const [turned, setTurned] = useState<boolean | null>(null);
  const on = turned ?? row.on;
  return (
    <Row
      name={<span data-soft={on ? undefined : ''}>{row.name}</span>}
      sub={row.sub}
      value={<span data-soft={on && row.amount !== 'Free' ? undefined : ''}>{row.amount}</span>}
      onClick={onOpen}
      end={(
        <Switch
          label={row.name}
          on={on}
          disabled={readonly || turned !== null}
          onChange={(next) => { setTurned(next); void onSwitch(next).finally(() => setTurned(null)); }}
        />
      )}
    />
  );
}
