import styles from './Switch.module.css';

export function Switch({ label, on, onChange, disabled }: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={styles.switch} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}
