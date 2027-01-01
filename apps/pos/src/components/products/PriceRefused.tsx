// A selling price typed in the tablet's SKU Master that Houzs did not save. What was typed stays
// here until the person says which of the two it is.
import { useId, useState } from 'react';
import { Button } from '@2990s/design-system';
import { useSaveSkuPrice } from '../../lib/products/mfg-products-queries';
import { seatLabel } from '../../lib/products/seat-sizes';
import { isPriceClash, ontoPricesNow, type SkuChange } from '../../lib/products/sku-prices';
import { serverWords } from '../../lib/server-words';
import { SOFA_TIER_NAME } from '../../lib/sofa-price-tiers';
import { useDialog } from '../phone/useDialog';
import { writeRm } from './phone/BigPrice';
import styles from './PriceRefused.module.css';

export interface RefusedPrice { change: SkuChange; error: unknown }

/** The one price a cell changes: "Price 2 · seat 24″", and the amount. */
function typedIn({ seats, levels, price, pwp }: SkuChange): { where: string; sen: number | null } {
  const seat = seats?.[0];
  if (seat) return { where: `${SOFA_TIER_NAME[seat.tier]} · seat ${seatLabel(seat.size)}`, sen: seat.sen };
  const level = levels?.[0];
  const at = level ?? { price, pwp };
  return { where: [at.pwp !== undefined ? 'PWP price' : 'Price', level && SOFA_TIER_NAME[level.tier]].filter(Boolean).join(' · '), sen: at.pwp ?? at.price ?? null };
}

export function PriceRefused({ refused, onDone }: { refused: RefusedPrice; onDone: () => void }) {
  const id = useId();
  const [{ change, error }, setRefused] = useState(refused);
  const [saving, setSaving] = useState(false);
  const savePrice = useSaveSkuPrice(change.id);
  const { where, sen } = typedIn(change);
  const again = async () => {
    setSaving(true);
    const next = ontoPricesNow(change, error);
    try {
      await savePrice(next);
      onDone();
    } catch (refusedAgain) {
      setRefused({ change: next, error: refusedAgain });
      setSaving(false);
    }
  };
  return (
    <dialog {...useDialog(onDone)} className={styles.window} aria-labelledby={id}>
      <h2 id={id}>{change.name}: price not saved</h2>
      <p role="alert">{serverWords(error)}</p>
      <dl>
        <dt>You typed</dt>
        <dd>{sen === null ? 'Blank' : writeRm(sen)}<small>{where}</small></dd>
      </dl>
      <footer>
        <Button variant="secondary" disabled={saving} onClick={onDone}>{isPriceClash(error) ? 'Keep the price there now' : 'Do not save it'}</Button>
        <Button variant="primary" disabled={saving} onClick={() => void again()}>{saving ? 'Saving…' : sen === null ? 'Save it as blank' : `Save ${writeRm(sen)}`}</Button>
      </footer>
    </dialog>
  );
}
