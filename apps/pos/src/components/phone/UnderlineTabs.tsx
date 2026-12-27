import { tabKeys, type TabOption } from './tabKeys';
import styles from './UnderlineTabs.module.css';

/** The pages of one product: SKU prices, Modular, Combos. */
export function UnderlineTabs<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className={styles.tabs} onKeyDown={tabKeys(options, value, onChange)}>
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
          {o.label}
          {o.count !== undefined && <span>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
