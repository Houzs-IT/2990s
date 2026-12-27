import { tabKeys, type TabOption } from './tabKeys';
import styles from './Segment.module.css';

/** One choice out of a few, in a pill: 24″ / 28″, P1 to P4, Rules / Free gifts / Free items. */
export function Segment<T extends string>({ label, options, value, onChange, tall }: {
  label: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** 42px and 14px text, instead of 38px and 13px. */
  tall?: boolean;
}) {
  const twoLines = options.some((o) => o.sub !== undefined);
  return (
    <div
      role="tablist"
      aria-label={label}
      className={`${styles.segment} ${tall ? styles.tall : ''} ${twoLines ? styles.twoLines : ''}`}
      onKeyDown={tabKeys(options, value, onChange)}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          data-tab={o.value}
          aria-selected={o.value === value}
          aria-label={o.spoken}
          tabIndex={o.value === value ? 0 : -1}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          <span>{o.label}</span>
          {o.count !== undefined && o.count > 0 && <span className={styles.count}>{o.count}</span>}
          {o.sub !== undefined && <small className={o.subBurnt ? styles.burnt : ''}>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}
