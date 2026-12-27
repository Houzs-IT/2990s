import { SOFA_PRICE_TIERS, type SofaPriceTier } from '@2990s/shared';
import { SOFA_TIER_CODE, SOFA_TIER_LEATHER, SOFA_TIER_NAME } from '../../../lib/sofa-price-tiers';
import { Segment } from '../../phone/Segment';

const LEVELS = SOFA_PRICE_TIERS.map((value) => ({ value, label: SOFA_TIER_CODE[value], sub: SOFA_TIER_LEATHER[value] ?? '\u00a0', spoken: SOFA_TIER_NAME[value] }));

/** Price 1 to 6. The leather is under its number: beside it, six of them do not fit. */
export const LevelSegment = ({ label = 'Price', value, onChange }: {
  label?: string;
  /** '' = none of them, such as a series whose colours differ. */
  value: SofaPriceTier | '';
  onChange: (tier: SofaPriceTier) => void;
}) => <Segment<SofaPriceTier | ''> label={label} options={LEVELS} value={value} onChange={(tier) => { if (tier) onChange(tier); }} />;
