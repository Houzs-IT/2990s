// A selling price typed in the tablet's SKU Master that Houzs did not save. What was typed stays
// here until the person says which of the two it is.
import { useId, useState } from 'react';
import { Button } from '@2990s/design-system';
import { useSaveSkuPrice } from '../../lib/products/mfg-products-queries';
import { isPriceClash, ontoPricesNow, typedIn, type SkuChange } from '../../lib/products/sku-prices';
import { serverWords } from '../../lib/server-words';
import { useDialog } from '../phone/useDialog';
import { writeRm } from './phone/BigPrice';
import styles from './PriceRefused.module.css';

export interface RefusedPrice { change: SkuChange; error: unknown }

export function PriceRefused({ refused, onDone }: { refused: RefusedPrice; onDone: () => void }) {
  const id = useId();
  const [{ change, error }, setRefused] = useState(refused);
  const [saving, setSaving] = useState(false);
  const savePrice = useSaveSkuPrice(change.id);
  const { where, sen } = typedIn(change)[0]!; // a cell changes one price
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
