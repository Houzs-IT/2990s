import { useState, type CSSProperties } from 'react';
import { Minus, Plus } from 'lucide-react';
import { fmtMoney, fmtRM } from '@2990s/shared';
import styles from './BigPrice.module.css';

/** "1,590" from 159000 sen, and "1,590.50" where there are sen: never rounded away. */
export const writeSen = (sen: number): string =>
  sen % 100 === 0 ? fmtMoney(sen / 100) : (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "RM 1,590", "−RM 100". */
export const writeRm = (sen: number): string => `${sen < 0 ? '−' : ''}RM ${writeSen(Math.abs(sen))}`;

/** What was typed, in sen. '' is no amount; undefined is not an amount at all. */
export const readSen = (text: string): number | null | undefined => {
  const plain = text.replace(/[,\s]/g, '');
  if (plain === '') return null;
  return /^\d{0,7}(\.\d{0,2})?$/.test(plain) && plain !== '.' ? Math.round(Number(plain) * 100) : undefined;
};

/**
 * An amount in large type between − and +. Tap the number to type it. Amounts are in sen;
 * null is blank.
 */
export function BigPrice({ label, sen, onChange, step = 100, from = 0, plus, minus, onEnter }: {
  label: string;
  sen: number | null;
  onChange: (sen: number | null) => void;
  /** What − and + change it by, in RM. */
  step?: number;
  /** Where − and + start while it is blank, in sen. */
  from?: number;
  /** An extra charge: "+RM". */
  plus?: boolean;
  /** It may go below zero (a discount): the sign is then its own. */
  minus?: boolean;
  onEnter?: () => void;
}) {
  // While the field has the focus it shows what was typed, not the amount written nicely.
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? (sen === null ? '' : writeSen(Math.abs(sen)));
  const digits = text.replace(/\D/g, '').length;
  const sign = sen !== null && sen < 0 ? '−' : plus && sen !== 0 ? '+' : '';
  const move = (by: number) => {
    const next = (sen ?? from) + by * 100;
    setTyped(null);
    onChange(minus ? next : Math.max(0, next));
  };
  return (
    <div className={styles.row}>
      <button type="button" className={styles.less} aria-label={`Take off ${fmtRM(step)}`} disabled={!minus && !(sen ?? from)} onClick={() => move(-step)}>
        <Minus size={20} strokeWidth={1.75} />
      </button>
      <label className={styles.amount} style={{ '--digits': digits, '--marks': text.length - digits, '--big': `${digits > 5 ? 32 : digits > 4 ? 38 : 46}px` } as CSSProperties}>
        <span>{sign}RM</span>
        <input
          data-big
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={label}
          placeholder="–"
          value={text}
          onFocus={(e) => { setTyped(text.replace(/,/g, '')); const field = e.currentTarget; requestAnimationFrame(() => field.select()); }}
          onBlur={() => setTyped(null)}
          onChange={(e) => {
            const next = readSen(e.target.value);
            if (next === undefined) return;
            setTyped(e.target.value);
            onChange(next !== null && sen !== null && sen < 0 ? -next : next);
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); } }}
        />
      </label>
      <button type="button" className={styles.more} aria-label={`Add ${fmtRM(step)}`} onClick={() => move(step)}>
        <Plus size={20} strokeWidth={1.75} />
      </button>
    </div>
  );
}
