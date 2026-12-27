import { useEffect, useState } from 'react';
import { Check, Ticket, X } from 'lucide-react';
import { FloatingCard } from '../phone/Window';
import { HeaderButton } from '../phone/HeaderButton';
import { PhoneButton } from '../phone/PhoneButton';
import styles from './Voucher.module.css';

/** A PWP or promo code on the product being chosen. The Configurator holds it: a sofa's code
    goes by other rules than a mattress's or a bedframe's, and the words are its own. */
export interface Voucher {
  /** What is typed in the field. */
  input: string;
  onInput: (text: string) => void;
  /** Checks a code and puts it on: this one, else the one in the field. */
  apply: (code?: string) => Promise<void>;
  checking: boolean;
  error: string | null;
  /** The code on this product, and a line about it. */
  code: string | null;
  note?: string;
  remove: () => void;
  /** The code is in the total now. */
  applied: boolean;
  /** A code from this cart that can go on, and what in the cart earned it. */
  ready: { code: string; from?: string | null } | null;
}

const TITLE = 'PWP & Promo Voucher';

/** The field with Apply, why a code was refused, and the code from this cart. */
function VoucherField({ voucher, placeholder }: { voucher: Voucher; placeholder: string }) {
  // A code that is on stays in the field it was typed in; it has a row of its own.
  const input = voucher.input === voucher.code ? '' : voucher.input;
  const ready = voucher.code ? null : voucher.ready;
  return (
    <>
      <form className={styles.row} onSubmit={(e) => { e.preventDefault(); void voucher.apply(); }}>
        <input
          className={styles.input}
          type="text"
          aria-label="Insert PWP Code"
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={input}
          onChange={(e) => voucher.onInput(e.target.value)}
        />
        <PhoneButton type="submit" className={styles.apply} disabled={voucher.checking || !input.trim()}>
          {voucher.checking ? 'Checking…' : 'Apply'}
        </PhoneButton>
      </form>
      {voucher.error && <p role="alert" className={styles.error}>{voucher.error}</p>}
      {ready && (
        <button type="button" className={styles.ready} disabled={voucher.checking} onClick={() => void voucher.apply(ready.code)}>
          <span>{ready.code}{ready.from && <small>From {ready.from}</small>}</span>
          <span>Auto Fill</span>
        </button>
      )}
    </>
  );
}

/** The round ticket in the bar of a product page on a phone, and the small card it opens. */
export function VoucherButton({ voucher, disabled }: { voucher: Voucher; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { code, applied } = voucher;
  // Once it is on, the total behind the card says the rest.
  useEffect(() => { if (applied) setOpen(false); }, [applied]);

  return (
    <>
      <button
        type="button"
        className={styles.ticket}
        aria-label={applied ? `${TITLE}, ${code} applied` : !code && voucher.ready ? `${TITLE}, one code ready` : TITLE}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Ticket size={22} strokeWidth={1.75} aria-hidden />
        {applied ? <span className={styles.tick}><Check size={10} strokeWidth={3.5} aria-hidden /></span>
          : !code && voucher.ready && <span className={styles.dot} />}
      </button>
      {open && (
        <FloatingCard title={TITLE} onClose={() => setOpen(false)}>
          <div className={styles.card}>
            {code ? (
              <div className={styles.applied}>
                <span><strong>{code}</strong>{voucher.note && <small>{voucher.note}</small>}</span>
                <PhoneButton look="burntText" onClick={voucher.remove}>Remove</PhoneButton>
              </div>
            ) : <VoucherField voucher={voucher} placeholder="PWP-1234ABCD" />}
          </div>
        </FloatingCard>
      )}
    </>
  );
}

/** The same in the Promo tab of a sofa's Fabric & options, where the field stays. */
export function VoucherTab({ voucher }: { voucher: Voucher }) {
  return (
    <section className={styles.tab}>
      <header><span>{TITLE}</span> <span>Optional</span></header>
      <VoucherField voucher={voucher} placeholder="Insert PWP Code" />
      {voucher.code && (
        <div className={styles.code}>
          <strong>{voucher.code}</strong>
          <HeaderButton label="Remove this code" icon={<X size={18} strokeWidth={1.75} />} onClick={voucher.remove} />
        </div>
      )}
    </section>
  );
}
