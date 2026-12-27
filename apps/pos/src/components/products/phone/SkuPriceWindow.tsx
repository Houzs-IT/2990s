// Changing the prices of SKUs: the window of one that is not a sofa's, and the saving that
// screens 24 and 25 share.
import { useState, type ReactNode } from 'react';
import { useSaveSkuPrices, type MfgProductRow } from '../../../lib/products/mfg-products-queries';
import type { SkuChange } from '../../../lib/products/sku-prices';
import { serverWords } from '../../../lib/server-words';
import { useMessage } from '../../phone/Message';
import { PhoneButton } from '../../phone/PhoneButton';
import { Window } from '../../phone/Window';
import { writeRm } from './BigPrice';
import { PriceWindow } from './PriceWindow';
import styles from './SkuPriceWindow.module.css';

export type SavePrices = (changes: readonly SkuChange[], said: string) => Promise<void>;

/**
 * Saves the changes one after the other and says so, with Undo. When one is refused after
 * others were saved, `window` says which, and can put the saved ones back; when none was,
 * the error goes to the window that asked.
 */
export function useSaver(): { save: SavePrices; window: ReactNode } {
  const saveSkus = useSaveSkuPrices();
  const say = useMessage();
  const [partly, setPartly] = useState<{ saved: string[]; not: string[]; undo: SkuChange[]; words: string } | null>(null);

  const save = async (changes: readonly SkuChange[], said: string, putsBack = false) => {
    const { undo, error } = await saveSkus(changes);
    if (error) {
      setPartly({ saved: changes.slice(0, undo.length).map((c) => c.name), not: changes.slice(undo.length).map((c) => c.name), undo, words: serverWords(error) });
    } else say(said, putsBack ? undefined : () => void putBack(undo));
  };
  const putBack = (undo: readonly SkuChange[]) =>
    save(undo, 'Put back as it was', true).catch((error: unknown) => say(`Not put back. ${serverWords(error)}`));

  return {
    save,
    window: partly && (
      <Window
        title="Not every price was saved"
        onClose={() => setPartly(null)}
        footer={(
          <>
            <PhoneButton wide onClick={() => { setPartly(null); void putBack(partly.undo); }}>Put the saved ones back</PhoneButton>
            <PhoneButton look="text" onClick={() => setPartly(null)}>Leave them</PhoneButton>
          </>
        )}
      >
        <dl className={styles.partly}>
          <dt>Saved</dt><dd>{partly.saved.join(', ')}</dd>
          <dt>Not saved</dt><dd>{partly.not.join(', ')}</dd>
        </dl>
        <p role="alert" className={styles.words}>{partly.words}</p>
      </Window>
    ),
  };
}

/** The price and the PWP price of one SKU. */
export function SkuPriceWindow({ sku, title, sub, name, start, save, onClose }: {
  sku: MfgProductRow;
  title: string;
  sub: string;
  /** What the message calls it: "Hilton King". */
  name: string;
  start?: 'price' | 'pwp';
  save: SavePrices;
  onClose: () => void;
}) {
  const said = ({ price, pwp }: { price?: number | null; pwp?: number | null }) => [
    price === undefined ? '' : price === null ? 'has no price now' : `sells at ${writeRm(price)}`,
    pwp === undefined ? '' : pwp === null ? 'has no PWP price now' : `is ${writeRm(pwp)} with PWP`,
  ].filter(Boolean).join(' and ');
  return (
    <PriceWindow
      title={title}
      sub={sub}
      start={start}
      fields={[
        { id: 'price', label: 'Price', saved: [sku.sell_price_sen || null], whenBlank: 'No price yet', clear: 'Leave it blank' },
        {
          id: 'pwp', label: 'PWP price', saved: [sku.pwp_price_sen || null], from: sku.sell_price_sen, whenBlank: 'No PWP price yet', clear: 'No PWP price',
          compare: ({ price }) => (price ? { say: 'Normal price', sen: price, below: 'Saves', above: 'above it', same: 'Same price' } : null),
        },
      ]}
      onSave={(values) => save([{ id: sku.id, name, ...values }], `Saved. ${name} ${said(values)}`)}
      onClose={onClose}
    />
  );
}
