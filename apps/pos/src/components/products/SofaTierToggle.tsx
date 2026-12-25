import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { SOFA_TIER_NAME, SOFA_TIER_SHORT } from '../../lib/sofa-price-tiers';
import styles from './SofaTierToggle.module.css';

/** Which Price 1-4 the sofa prices beside it are for (owner 2026-12-25), laid out
 *  as the Houzs ERP SKU Master has it. */
export function SofaTierToggle({ value, onChange }: {
  value: SofaPriceTier;
  onChange: (tier: SofaPriceTier) => void;
}) {
  return (
    <div className={styles.group} role="group" aria-label="Price tier">
      <span className={styles.label}>Tier</span>
      <div className={styles.options}>
        {SOFA_PRICE_TIERS.map((tier) => (
          <button
            key={tier}
            type="button"
            aria-pressed={tier === value}
            className={`${styles.option} ${tier === value ? styles.on : ''}`}
            onClick={() => onChange(tier)}
          >
            {SOFA_TIER_SHORT[tier]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** When the tier picked is used. */
export function SofaTierHint({ value }: { value: SofaPriceTier }) {
  return (
    <span className={styles.hint}>
      {value === 'PRICE_1'
        ? 'Used for every fabric, until you set a price in the fabric’s own tier. A sofa with no fabric chosen yet sells at it too.'
        : `Used when the fabric is set to ${SOFA_TIER_NAME[value]} in Fabrics. Grey = no price here yet, so it sells at the one shown.`}
    </span>
  );
}

/** The toggle over a list of prices, and when the tier it shows is used. */
export function SofaTierBar(props: Parameters<typeof SofaTierToggle>[0]) {
  return (
    <div className={styles.bar}>
      <SofaTierToggle {...props} />
      <SofaTierHint value={props.value} />
    </div>
  );
}
