import { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router';
import {
  ArrowLeft,
  Trash2,
  ShoppingCart,
  Calendar,
  Phone,
  Inbox,
} from 'lucide-react';
import { Button, IconButton } from '@2990s/design-system';
import { fmtRM } from '@2990s/shared';
import { useQuotes, useDeleteQuote, type QuoteRow } from '../lib/quotes';
import { useFreePwpCodes } from '../lib/products/pwp-queries';
import { useCart, cartItemCount, cartSummary } from '../state/cart';
import { cartLineTitle, useMfgCatalogIndex } from '../lib/cart-display';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Topbar } from '../components/Topbar';
import { MessageProvider, useMessage } from '../components/phone/Message';
import styles from './Quotes.module.css';

const fmtAgo = (iso: string): string => {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff}m ago`;
  if (diff < 1440) return `${Math.floor(diff / 60)}h ago`;
  return `${Math.floor(diff / 1440)}d ago`;
};

/** The message with Undo is there for six seconds (components/phone/Message). A moment more,
 *  so that Undo is never too late. */
const UNDO_MS = 6100;

/** The bin on a phone (owner 2026-12-27): the quote goes off the list at once and is deleted
 *  when the time for Undo is over. The bin on another quote, or leaving the page, does it
 *  sooner. If the app is closed before that, the quote is still there. */
function useBin(deleteQuote: (q: QuoteRow, failed: () => void) => void) {
  const say = useMessage();
  const [hidden, setHidden] = useState<string[]>([]);
  const deleteWaiting = useRef<(() => void) | null>(null);
  useEffect(() => () => deleteWaiting.current?.(), []);

  const bin = (q: QuoteRow) => {
    deleteWaiting.current?.();
    const show = () => setHidden((ids) => ids.filter((id) => id !== q.id));
    const stop = () => { clearTimeout(timer); deleteWaiting.current = null; };
    const deleteNow = () => {
      stop();
      deleteQuote(q, () => {
        show();
        // With another one waiting, this would take its Undo away.
        if (!deleteWaiting.current) say(`Could not delete the quote for ${q.customer_name}`);
      });
    };
    const timer = setTimeout(deleteNow, UNDO_MS);
    deleteWaiting.current = deleteNow;
    setHidden((ids) => [...ids, q.id]);
    say(`Deleted the quote for ${q.customer_name}`, () => { stop(); show(); });
  };
  return { bin, hidden };
}

export const Quotes = () => (
  <MessageProvider>
    <SavedQuotes />
  </MessageProvider>
);

const SavedQuotes = () => {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const navigate = useNavigate();
  const list = useQuotes();
  const del = useDeleteQuote();
  const freePwp = useFreePwpCodes();
  const restore = useCart((s) => s.restore);
  // One index for every quote card's line previews — same derived title the
  // cart / handover show for the identical CartLine (cart-display.ts).
  const mfgById = useMfgCatalogIndex();

  const loadQuote = (q: QuoteRow) => {
    if (!q.cart || q.cart.length === 0) return;
    // Load into the cart and REMEMBER the source quote — do NOT delete it here.
    // The quote is consumed only when the order is confirmed (Handover submit),
    // so reviewing/loading a draft never destroys it. Explicit Delete still removes it.
    restore(q.cart, q.id);
    navigate('/cart');
  };

  const deleteQuote = (q: QuoteRow, failed = () => {}) => {
    // Free any RESERVED PWP codes this quote's trigger lines held
    // (§8.5c) — deleting a quote releases the occupied numbers.
    for (const l of q.cart ?? []) freePwp.mutate(l.key);
    del.mutateAsync(q.id).catch(failed);
  };
  const { bin, hidden } = useBin(deleteQuote);
  const quotes = (list.data ?? []).filter((q) => !hidden.includes(q.id));
  const pieces = (q: QuoteRow) => (isPhone ? cartItemCount(q.cart) : q.cart.length);

  return (
    <>
    <Topbar step="cart" phoneTitle="Saved quotes" phoneBack="/catalog" phoneBackLabel="Back to catalog" />
    <main className={styles.shell}>
      <header className={styles.header}>
        <Link to="/catalog">
          <IconButton
            icon={<ArrowLeft size={20} strokeWidth={1.75} />}
            aria-label="Back to catalog"
          />
        </Link>
        <div>
          <span className="t-eyebrow">Sales drafts</span>
          <h1 className={styles.heading}>Saved quotes</h1>
        </div>
      </header>

      {list.isLoading ? (
        <p className={styles.empty}>Loading quotes…</p>
      ) : list.error ? (
        <p className={styles.empty}>Failed to load: {String(list.error)}</p>
      ) : quotes.length === 0 ? (
        <div className={styles.empty}>
          <Inbox size={32} strokeWidth={1.5} />
          <p>No saved quotes yet.</p>
          <p className={styles.emptyHint}>
            Click <strong>Save quote</strong> in the cart to draft one for later.
          </p>
          <Link to="/catalog">
            <Button variant="primary">Back to catalog</Button>
          </Link>
        </div>
      ) : (
        <>
        <div className={styles.grid}>
          {quotes.map((q) => (
            <article key={q.id} className={styles.card}>
              <div className={styles.cardHead}>
                <div className={styles.customer}>{q.customer_name}</div>
                <span className={styles.when}>{fmtAgo(q.created_at)}</span>
              </div>
              {q.customer_phone && (
                <div className={styles.phone}>
                  <Phone size={11} strokeWidth={1.75} />
                  {q.customer_phone}
                </div>
              )}

              <ul className={styles.lines}>
                {q.cart.slice(0, 3).map((l, i) => (
                  <li key={`${q.id}-${i}`}>
                    <span className={styles.lineName}>{cartLineTitle(l.config, mfgById.get(l.config.productId))}</span>
                    <span className={styles.lineSummary}>{cartSummary(l.config)}</span>
                    <span className={styles.lineQty}>× {l.qty}</span>
                  </li>
                ))}
                {q.cart.length > 3 && (
                  <li className={styles.linesMore}>
                    + {q.cart.length - 3} more
                  </li>
                )}
              </ul>

              <div className={styles.foot}>
                <div className={styles.totalRow}>
                  <Calendar size={11} strokeWidth={1.75} />
                  <span className={styles.totalLabel}>
                    {pieces(q)} {pieces(q) === 1 ? 'piece' : 'pieces'}
                  </span>
                  <span className={styles.total}>
                    <span className={styles.totalUnit}>RM</span>{q.total.toLocaleString('en-MY')}
                  </span>
                </div>

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={`${styles.actionBtn} ${styles.actionBtnGhost}`}
                    onClick={() => {
                      if (isPhone) bin(q);
                      else if (confirm(`Delete quote for ${q.customer_name}?`)) deleteQuote(q);
                    }}
                    disabled={!isPhone && del.isPending}
                    aria-label={isPhone ? `Delete quote for ${q.customer_name}` : undefined}
                  >
                    <Trash2 size={isPhone ? 18 : 14} strokeWidth={1.75} />
                    {!isPhone && 'Delete'}
                  </button>
                  <button
                    type="button"
                    className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                    onClick={() => loadQuote(q)}
                    disabled={!isPhone && del.isPending}
                  >
                    <ShoppingCart size={14} strokeWidth={1.75} />
                    Load to cart
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
        <div className={styles.backRow}>
          <Link to="/catalog">
            <Button variant="secondary">
              <ArrowLeft size={16} strokeWidth={1.75} />
              Back to catalog
            </Button>
          </Link>
        </div>
        </>
      )}
    </main>
    </>
  );
};
