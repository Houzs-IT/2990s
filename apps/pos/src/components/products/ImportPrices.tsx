// Import prices (owner 2026-12-27): a price list that was changed in Excel, looked through
// before any of it is saved. One body for the tablet's panel and the phone's window.
import { useRef, useState, type ButtonHTMLAttributes } from 'react';
import { Button } from '@2990s/design-system';
import { maintValues } from '@2990s/shared';
import { useMaintenanceConfig, useSaveSkuPrices } from '../../lib/products/mfg-products-queries';
import type { Product } from '../../lib/products/products-list';
import { isPriceClash, ontoPricesNow, type SkuChange } from '../../lib/products/sku-prices';
import { readPriceList, type PriceImport } from '../../lib/products/skus-csv';
import { serverWords } from '../../lib/server-words';
import { PhoneButton } from '../phone/PhoneButton';
import { writeRm } from './phone/BigPrice';
import styles from './ImportPrices.module.css';

const Press = ({ phone, main, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { phone: boolean; main?: boolean }) => (phone
  ? <PhoneButton wide look={main ? 'ink' : 'line'} {...rest} />
  : <Button variant={main ? 'primary' : 'secondary'} {...rest} />);

const afterRefusal = ([refused, ...later]: readonly SkuChange[], error: unknown): SkuChange[] => (refused ? [ontoPricesNow(refused, error), ...later] : []);

const MOST_SHOWN = 400;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-MY')} ${n === 1 ? one : many}`;

export function ImportPrices({ products, phone = false, onBusy }: {
  products: readonly Product[];
  phone?: boolean;
  /** It is saving: closing it now would hide how far it got. */
  onBusy: (busy: boolean) => void;
}) {
  const everySeat = maintValues(useMaintenanceConfig('master').data?.data?.sofaSizes);
  const picker = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<(PriceImport & { file: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** SKUs saved so far, while saving. */
  const [saving, setSaving] = useState<{ done: number; of: number } | null>(null);
  const [saved, setSaved] = useState<{ words: string; undo: SkuChange[] } | null>(null);
  const saveSkus = useSaveSkuPrices((done) => setSaving((now) => now && { ...now, done }));

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    setSaved(null);
    setRead(null);
    try {
      const text = await file.text();
      if (text.startsWith('PK')) throw new Error('This is an Excel workbook. In Excel, choose Save As and CSV, then choose that file here.');
      setRead({ ...readPriceList(text, products, everySeat), file: file.name });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  const run = async (changes: readonly SkuChange[], words: string, putsBack = false) => {
    setProblem(null);
    setSaving({ done: 0, of: changes.length });
    onBusy(true);
    try {
      const { undo, error } = await saveSkus(changes);
      setRead(null);
      setSaved({
        undo: putsBack ? afterRefusal(changes.slice(undo.length), error) : undo,
        words: !error ? words : `${count(undo.length, 'SKU')} of ${changes.length} ${putsBack ? 'put back' : 'saved'}. It stopped at ${changes[undo.length]!.name}: ${serverWords(error)}${putsBack ? '' : ' Choose the same file again to go on: what is saved already is skipped.'}`,
      });
    } catch (error) {
      const changed = isPriceClash(error);
      if (changed && putsBack) setSaved((now) => now && { ...now, undo: afterRefusal(changes, error) });
      else if (changed) setRead(null);
      setProblem(`Nothing was saved. ${changed ? `${changes[0]!.name}: ` : ''}${serverWords(error)}${!changed ? '' : putsBack ? ' Press the button again to put the old prices back anyway.' : ' Choose the same file again to see its changes against the prices there now.'}`);
    } finally {
      setSaving(null);
      onBusy(false);
    }
  };

  return (
    <div className={`${styles.body} ${phone ? styles.phone : ''}`}>
      {!read && !saved && (
        <ol className={styles.how}>
          <li>Export the price list, and open it in Excel.</li>
          <li>Change prices under P1 to P6, in RM. A sofa has one line for each seat size.</li>
          <li>Leave a cell blank to keep the price as it is now. Type 0 to take a price away: it is then not sold in those fabrics.</li>
          <li>Save it as CSV and choose it here. You see every change before anything is saved.</li>
        </ol>
      )}
      {problem && <p role="alert" className={styles.problem}>{problem}</p>}
      {saved && <p role="status" className={styles.said}>{saved.words}</p>}

      {read && (
        <>
          <p className={styles.said}>
            {read.moves.length ? `${count(read.moves.length, 'price')} on ${count(read.changes.length, 'SKU')} will change.` : 'Nothing changes: every price in it is as it is now.'}
            <small>{read.file}</small>
          </p>
          {read.problems.length > 0 && (
            <details className={styles.problems} open={read.problems.length <= 5}>
              <summary>{count(read.problems.length, 'entry', 'entries')} left out</summary>
              <ul>{read.problems.slice(0, MOST_SHOWN).map((p) => <li key={p}>{p}</li>)}</ul>
            </details>
          )}
          {read.moves.length > 0 && (
            <div className={styles.moves}>
              <table>
                <thead><tr><th scope="col">Price of</th><th scope="col">Now</th><th scope="col">New</th></tr></thead>
                <tbody>
                  {read.moves.slice(0, MOST_SHOWN).map((m) => (
                    <tr key={m.what}><td>{m.what}</td><td>{m.was === null ? '–' : writeRm(m.was)}</td><td>{m.now !== null ? writeRm(m.now) : m.pwp ? 'No PWP price' : 'No price, not sold'}</td></tr>
                  ))}
                </tbody>
              </table>
              {read.moves.length > MOST_SHOWN && <p>and {(read.moves.length - MOST_SHOWN).toLocaleString('en-MY')} more</p>}
            </div>
          )}
        </>
      )}

      <input ref={picker} type="file" accept=".csv,text/csv" hidden aria-label="Price list" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
      <div className={styles.buttons}>
        {saving ? <p role="status">Saving {saving.done} of {count(saving.of, 'SKU')}. Keep this open.</p> : (
          <>
            {read && read.moves.length > 0 && <Press phone={phone} main onClick={() => void run(read.changes, `Saved: ${count(read.moves.length, 'price')} on ${count(read.changes.length, 'SKU')}.`)}>Save {count(read.moves.length, 'price')}</Press>}
            {saved && saved.undo.length > 0 && <Press phone={phone} onClick={() => void run(saved.undo, 'Put back as they were.', true)}>Put the old prices back</Press>}
            <Press phone={phone} main={!read && !saved} onClick={() => picker.current?.click()}>{read || saved ? 'Choose another file' : 'Choose a CSV file'}</Press>
          </>
        )}
      </div>
    </div>
  );
}
