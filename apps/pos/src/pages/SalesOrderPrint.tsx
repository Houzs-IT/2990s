import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Printer, Share } from 'lucide-react';
import { useSalesOrderDoc, type PrintableLine, type PrintableSO } from '../lib/so-doc';
import { hasLineDiscount } from '../lib/so-line-discount';
import { buildSalesOrderPdf, canShareFiles } from '../lib/so-pdf';
import { COMPANY_LEGAL, RECEIPT_TERMS } from '../lib/legal';
import { usePaymentMethodLabels } from '../lib/so-maintenance/so-dropdown-options-queries';
import { IS_SIMULATION } from '../lib/simulation-mode';
import styles from './SalesOrderPrint.module.css';

const fmtAmount = (n: number) =>
  n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtMoney = (n: number) => `MYR ${fmtAmount(n)}`;

/* A hyphenated code (ARRUS-FIRM, PWP-9714DTRM) wraps as one unit instead of
   splitting at its hyphen; .code only breaks inside when wider than the column. */
const keepCodes = (text: string): ReactNode[] =>
  text.split(/(\s+)/).map((part, i) =>
    /\w-\w/.test(part) ? <span key={i} className={styles.code}>{part}</span> : part,
  );

const fmtIsoDate = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
};

// A4 customer-facing Sales Order — layout mirrors the reference template Loo
// shared. Sourced from the LIVE order model (mfg_sales_orders) via
// useSalesOrderDoc. Shown on-screen for the customer to view on the tablet;
// the "Print / Save as PDF" button (hidden in print) hands them a PDF.
export const SalesOrderPrint = () => {
  // Route param is the SO docNo (SO-NNNNNN).
  const { orderId } = useParams<{ orderId: string }>();
  const { data, isLoading, error } = useSalesOrderDoc(orderId);

  if (isLoading) return <main className={styles.shell}>Loading…</main>;
  if (error || !data) {
    return (
      <main className={styles.shell}>
        Could not load order: {String((error as Error)?.message ?? 'not found')}
      </main>
    );
  }

  return (
    <main className={styles.shell}>
      <div className={styles.toolbar}>
        <Link to="/my-orders" className={styles.toolbarBack}>
          <ArrowLeft size={18} strokeWidth={1.75} /> Back
        </Link>
        <PrintOrShareButton order={data} />
      </div>
      <article className={`${styles.page} sales-order-page`}>
        {IS_SIMULATION && (
          <div className={styles.simulationBadge}>SIMULATION — NOT A SALES ORDER</div>
        )}
        <Header order={data} />
        <MetaRow order={data} />
        <PartiesRow order={data} />
        <div className={styles.itemsViewport} tabIndex={0} role="region" aria-label="Order items">
          <ItemsTable order={data} />
        </div>
        <div className={styles.afterItems}>
          <SignatureBlock order={data} />
          <TotalsBlock order={data} />
        </div>
        {/* Terms and footer print as one block, so the footer never lands
            alone on a page of its own. */}
        <div className={styles.closing}>
          <TermsBlock />
          <Footer order={data} />
        </div>
      </article>
    </main>
  );
};

const PrintOrShareButton = ({ order }: { order: PrintableSO }) => {
  const paymentLabels = usePaymentMethodLabels() as Record<string, string>;
  const [isSharingSupported] = useState(canShareFiles);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const paymentMethodLabel = order.paymentMethod
    ? paymentLabels[order.paymentMethod] ?? order.paymentMethod
    : null;

  useEffect(() => {
    if (!isSharingSupported) return;
    let isCancelled = false;
    setPdfFile(null);
    const build = async (): Promise<void> => {
      try {
        const file = await buildSalesOrderPdf(order, { paymentMethodLabel, isSimulation: IS_SIMULATION });
        if (!isCancelled) setPdfFile(file);
      } catch (error) {
        console.error('Sales Order PDF build failed', error);
        if (!isCancelled) setErrorMessage('Could not make the PDF. Use Print instead.');
      }
    };
    void build();
    return () => {
      isCancelled = true;
    };
  }, [isSharingSupported, order, paymentMethodLabel]);

  const print = (): void => {
    setIsMenuOpen(false);
    window.print();
  };

  const share = async (): Promise<void> => {
    if (!pdfFile) return;
    setIsMenuOpen(false);
    setErrorMessage(null);
    try {
      await navigator.share({ files: [pdfFile], title: `Sales Order ${order.id}` });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Sales Order share failed', error);
      setErrorMessage('Could not open sharing. Use Print instead.');
    }
  };

  if (!isSharingSupported) {
    return (
      <button type="button" className={styles.toolbarPrint} onClick={print}>
        <Printer size={16} strokeWidth={1.75} /> Print / Save as PDF
      </button>
    );
  }

  return (
    <div className={styles.toolbarActions}>
      <button
        type="button"
        className={styles.toolbarPrint}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        onClick={() => setIsMenuOpen((isOpen) => !isOpen)}
      >
        <Printer size={16} strokeWidth={1.75} /> Print / Share
      </button>
      {isMenuOpen && (
        <>
          <button
            type="button"
            className={styles.menuBackdrop}
            aria-label="Close menu"
            onClick={() => setIsMenuOpen(false)}
          />
          <div className={styles.menu} role="menu" onKeyDown={(event) => event.key === 'Escape' && setIsMenuOpen(false)}>
            <button type="button" role="menuitem" className={styles.menuItem} onClick={print} autoFocus>
              <Printer size={20} strokeWidth={1.75} /> Print
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => void share()}
              disabled={!pdfFile}
            >
              <Share size={20} strokeWidth={1.75} /> {pdfFile ? 'Share PDF' : 'Preparing PDF…'}
            </button>
          </div>
        </>
      )}
      {errorMessage && <p className={styles.toolbarError} role="alert">{errorMessage}</p>}
    </div>
  );
};

const Header = ({ order }: { order: PrintableSO }) => (
  <header className={styles.header}>
    <div className={styles.headerLeft}>
      <div className={styles.companyName}>{COMPANY_LEGAL.name}</div>
      <div className={styles.companySsm}>SSM {COMPANY_LEGAL.ssm}</div>
      <div className={styles.companyAddress}>
        {COMPANY_LEGAL.hqLines.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
      {/* Contact number (Loo 2026-09-01) — one company-wide customer service
          line under the letterhead address (owner 2026-11-15). Skipped
          entirely when unset, so the block never prints a bare label. */}
      {COMPANY_LEGAL.customerServicePhone && (
        <div className={styles.companyContact}>Customer service: {COMPANY_LEGAL.customerServicePhone}</div>
      )}
    </div>
    <div className={styles.headerRight}>
      <div className={styles.docTitle}>SALES ORDER</div>
      <div className={styles.docId}>{order.id}</div>
      <div className={styles.docMeta}>Date: {fmtIsoDate(order.date)}</div>
    </div>
  </header>
);

const MetaRow = ({ order }: { order: PrintableSO }) => {
  /* 2026-06-06 payment-method unify — live labels from SO Maintenance. */
  const paymentLabels = usePaymentMethodLabels() as Record<string, string>;
  return (
    <div className={styles.metaRow}>
      <div className={styles.metaBox}>
        <div className={styles.metaLabel}>Order reference</div>
        <div className={styles.metaValue}>{order.id}</div>
        <div className={styles.metaSub}>Placed {fmtIsoDate(order.date)}</div>
      </div>
      <div className={styles.metaBox}>
        <div className={styles.metaLabel}>Delivery Estimate Date</div>
        <div className={styles.metaValue}>
          {order.deliveryDate ? fmtIsoDate(order.deliveryDate) : 'To be confirmed'}
        </div>
        {/* Per-tender breakdown folded into this box (Loo 2026-06-09): method +
            amount, one compact row each, no date. The approval code sits on its
            own line underneath, so a long reference never wraps mid-number.
            Falls back to the single declared method when no payments are
            recorded yet. */}
        {order.payments.length > 0 ? (
          <div className={styles.metaPayments}>
            <div className={styles.metaPayCaption}>Payments received</div>
            {order.payments.map((p) => (
              <div key={p.id} className={styles.metaPayRow}>
                <span className={styles.metaPayMethod}>{p.methodLabel}</span>
                <span className={styles.metaPayAmount}>{fmtMoney(p.amount)}</span>
                {p.approvalCode && <span className={styles.metaPayCode}>Ref {p.approvalCode}</span>}
              </div>
            ))}
          </div>
        ) : (
          <div className={styles.metaSub}>
            Method: {order.paymentMethod ? paymentLabels[order.paymentMethod] ?? order.paymentMethod : '—'}
          </div>
        )}
      </div>
    </div>
  );
};

const PartiesRow = ({ order }: { order: PrintableSO }) => (
  <div className={styles.partiesRow}>
    <div className={styles.partyBox}>
      <div className={styles.partyLabel}>Bill to</div>
      <div className={styles.partyName}>{order.customerName || '—'}</div>
      {order.customerAddressLines.map((line) => (
        <div key={line} className={styles.partyLine}>{line}</div>
      ))}
      {order.customerPhone && (
        <div className={styles.partyLine}>{order.customerPhone}</div>
      )}
    </div>
    <div className={styles.partyBox}>
      <div className={styles.partyLabel}>Sold by</div>
      <div className={styles.partyName}>{order.soldByName}</div>
      {order.soldByAddressLines.map((line, i) => (
        <div key={i} className={styles.partyLine}>{line}</div>
      ))}
    </div>
  </div>
);

/* Block-level grid rows, not a <table>: the iPad prints with WebKit, which
   ignores break-inside on <tr>, so a table row could print cut in half across
   a page break. A block row with break-inside: avoid moves to the next page
   whole. ARIA roles keep the table semantics. */
const ItemsTable = ({ order }: { order: PrintableSO }) => {
  const showDiscount = hasLineDiscount(order.lines);
  const rows = order.lines.map((l, i) => <ItemRow key={i} line={l} showDiscount={showDiscount} />);
  return (
    <div className={showDiscount ? `${styles.items} ${styles.withDiscount}` : styles.items} role="table">
      {/* The heading and the first line share one unbreakable block, so the
          heading can never be left alone at the foot of a page. */}
      <div className={styles.itemsLead} role="rowgroup">
        <div className={styles.itemsHead} role="row">
          <div role="columnheader">SKU</div>
          <div role="columnheader">Description</div>
          <div className={styles.colQty} role="columnheader">Qty</div>
          <div className={styles.colMoney} role="columnheader">
            Unit Price<span className={styles.headCurrency}>MYR</span>
          </div>
          {showDiscount && (
            <div className={styles.colMoney} role="columnheader">
              Discount<span className={styles.headCurrency}>MYR</span>
            </div>
          )}
          <div className={styles.colMoney} role="columnheader">
            Line Total<span className={styles.headCurrency}>MYR</span>
          </div>
        </div>
        {rows[0]}
      </div>
      {rows.slice(1)}
    </div>
  );
};

const ItemRow = ({ line: l, showDiscount }: { line: PrintableLine; showDiscount: boolean }) => (
  <div className={styles.itemRow} role="row">
    <div className={styles.colSku} role="cell">{keepCodes(l.sku)}</div>
    <div className={styles.colDesc} role="cell">
      {l.description}
      {l.sub && <span className={styles.lineDesc}>{l.sub}</span>}
      {/* Spec D3 (2026-06-06) — the per-line remark the salesperson keyed
          on the product page prints for the customer, same as the
          backend SO PDF. */}
      {l.remark && <span className={styles.lineDesc}>Remark: {l.remark}</span>}
      {l.notes.map((n, j) => (
        <span
          key={j}
          className={n.tone === 'used' ? styles.pwpUsed : styles.pwpUnused}
        >
          {keepCodes(n.text)}
        </span>
      ))}
    </div>
    <div className={styles.colQty} role="cell">{l.qty}</div>
    <div className={styles.colMoney} role="cell">{fmtAmount(l.unitPrice)}</div>
    {/* Without it a waived delivery fee reads "250.00 … 0.00" (ticket 2990-0086). */}
    {showDiscount && (
      <div className={styles.colMoney} role="cell">{l.discount > 0 ? `-${fmtAmount(l.discount)}` : '—'}</div>
    )}
    <div className={styles.colMoney} role="cell">{fmtAmount(l.lineTotal)}</div>
  </div>
);

const TotalsBlock = ({ order }: { order: PrintableSO }) => (
  <div className={styles.totalsWrap}>
    <div className={styles.totals}>
      <div className={styles.totalRow}>
        <span className={styles.totalLabel}>Subtotal</span>
        <span className={styles.totalValue}>{fmtMoney(order.subtotal)}</span>
      </div>
      <div className={styles.totalRow}>
        <span className={styles.totalLabel}>Paid to date</span>
        <span className={styles.totalValue}>{fmtMoney(order.paid)}</span>
      </div>
      <div className={styles.totalRow}>
        <span className={styles.totalLabel}>Total</span>
        <span className={styles.totalValue}>{fmtMoney(order.total)}</span>
      </div>
      <div className={`${styles.totalRow} ${styles.balanceRow}`}>
        <span className={styles.totalLabel}>Balance due</span>
        <span className={styles.totalValue}>{fmtMoney(order.balance)}</span>
      </div>
    </div>
  </div>
);

const SignatureBlock = ({ order }: { order: PrintableSO }) => (
  <div className={styles.signatureBox}>
    <div className={styles.signatureCanvas}>
      {order.signature && (
        <img
          src={order.signature}
          alt="Customer signature"
          className={styles.signatureImg}
        />
      )}
    </div>
    <div className={styles.signatureLabel}>Customer signature</div>
    <div className={styles.signatureSub}>
      {order.customerName}
      {order.customerPhone ? ` · ${order.customerPhone}` : ''}
    </div>
  </div>
);

const TermsBlock = () => (
  <section className={styles.termsWrap}>
    <div className={styles.termsHead}>Terms &amp; conditions</div>
    <ol className={styles.terms}>
      {RECEIPT_TERMS.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ol>
  </section>
);

const Footer = ({ order }: { order: PrintableSO }) => (
  <footer className={styles.docFooter}>
    <span>{order.id}</span>
    <span>{COMPANY_LEGAL.portalLabel} · {fmtIsoDate(order.date)}</span>
  </footer>
);
