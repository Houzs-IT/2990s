// Changing the prices of SKUs: the window of one that is not a sofa's, and the saving that
// screens 24 and 25 share.
import { useState, type ReactNode } from 'react';
import { bedframePriceAt, ORDINARY_SOFA_TIER, type SofaPriceTier } from '@2990s/shared';
import { useSaveSkuPrices, type MfgProductRow } from '../../../lib/products/mfg-products-queries';
import { atLevel, isPriceClash, ontoPricesNow, typedIn, type SkuChange } from '../../../lib/products/sku-prices';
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
 * others were saved, `window` says which, and can save the rest or put the saved ones back; when none was,
 * the error goes to the window that asked.
 */
export function useSaver(): { save: SavePrices; window: ReactNode } {
  const saveSkus = useSaveSkuPrices();
  const say = useMessage();
  const [partly, setPartly] = useState<{ saved: SkuChange[]; rest: SkuChange[]; said: string; putsBack: boolean; clash: boolean; words: string } | null>(null);

  /** `saved`: what puts back the ones of this change that were saved before. */
  const save = async (changes: readonly SkuChange[], said: string, putsBack = false, saved: readonly SkuChange[] = []) => {
    const { undo, error } = await saveSkus(changes).catch((refused: unknown) => {
      if (!saved.length) throw refused;
      return { undo: [], error: refused };
    });
    const all = [...saved, ...undo];
    if (error) {
      const [refused, ...later] = changes.slice(undo.length);
      setPartly({ saved: all, rest: [ontoPricesNow(refused!, error), ...later], said, putsBack, clash: isPriceClash(error), words: serverWords(error) });
    } else say(said, putsBack ? undefined : () => void putBack(all));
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
            <PhoneButton wide onClick={() => { setPartly(null); void save(partly.rest, partly.said, partly.putsBack, partly.saved); }}>Save the rest too</PhoneButton>
            <PhoneButton wide look="line" onClick={() => { setPartly(null); void putBack(partly.saved); }}>Put the saved ones back</PhoneButton>
            <PhoneButton look="text" onClick={() => setPartly(null)}>Leave them</PhoneButton>
          </>
        )}
      >
        <dl className={styles.partly}>
          <dt>Saved</dt><dd>{partly.saved.map((c) => c.name).join(', ')}</dd>
          <dt>Not saved</dt><dd>{partly.rest.map((c) => c.name).join(', ')}</dd>
        </dl>
        <p role="alert" className={styles.words}>{partly.words}</p>
        {partly.clash && (
          <dl className={styles.partly}>
            <dt>{partly.rest[0]!.name}, if you save the rest too</dt>
            {typedIn(partly.rest[0]!).map(({ where, sen }) => <dd key={where}>{where}: {sen === null ? 'blank' : writeRm(sen)}</dd>)}
          </dl>
        )}
      </Window>
    ),
  };
}

/** The price and the PWP price of one SKU: a bedframe's at one of Price 1 to 6. */
export function SkuPriceWindow({ sku, tier = ORDINARY_SOFA_TIER, title, sub, name, start, save, onClose }: {
  sku: MfgProductRow;
  tier?: SofaPriceTier;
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
  const { sellSen, pwpSen } = bedframePriceAt(sku, tier);
  return (
    <PriceWindow
      title={title}
      sub={sub}
      start={start}
      fields={[
        { id: 'price', label: 'Price', saved: [sellSen || null], whenBlank: sku.category === 'BEDFRAME' ? 'No price: not sold in these fabrics' : 'No price yet', clear: 'Leave it blank' },
        {
          id: 'pwp', label: 'PWP price', saved: [pwpSen || null], from: sellSen, whenBlank: 'No PWP price yet', clear: 'No PWP price',
          compare: ({ price }) => (price ? { say: 'Normal price', sen: price, below: 'Saves', above: 'above it', same: 'Same price' } : null),
        },
      ]}
      onSave={(values) => save([{ id: sku.id, name, seen: sku, ...atLevel(tier, values) }], `Saved. ${name} ${said(values)}`)}
      onClose={onClose}
    />
  );
}
