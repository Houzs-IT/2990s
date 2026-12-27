import { useLayoutEffect, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { fmtRM } from '@2990s/shared';
import { PAYMENT_METHOD_CODES, type PaymentMethodCode } from '@2990s/shared/payment-methods';
import { Field } from './Field';
import { SlipUploadStep } from '../SlipUploadStep';
import { MERCHANT_FALLBACK, INSTALLMENT_FALLBACK, parseTermMonths } from './AddonsPaymentStep';
import { collectedTotal, paymentForTotal, paymentProofRequired, presetAmounts, presetOf, type HandoverForm, type ExtraPayment } from '../../lib/handover-helpers';
import { usePaymentMethodLabels, useSoDropdownValues } from '../../lib/so-maintenance/so-dropdown-options-queries';
import styles from '../../pages/Handover.module.css';

export const ConfirmPaymentStep = ({
  form, update, subtotal, addonTotal, deliveryFeeTotal, voucherTotal = 0, voucherSlot,
}: {
  form: HandoverForm;
  update: <K extends keyof HandoverForm>(k: K, v: HandoverForm[K]) => void;
  subtotal: number;
  addonTotal: number;
  deliveryFeeTotal: number;
  /** Campaign voucher deduction in whole MYR (migration 0212). Subtracted
   *  BEFORE the presets below, or the salesperson collects a 50% deposit on a
   *  total the customer is not paying. */
  voucherTotal?: number;
  /** The picker itself, injected so this step stays free of campaign imports. */
  voucherSlot?: React.ReactNode;
}) => {
  // Payable total = the WHOLE order (goods + add-ons + delivery), less any
  // voucher, so the deposit floor + full-payment ceiling match the Order
  // summary on the right.
  const total = Math.max(0, subtotal + addonTotal + deliveryFeeTotal - voucherTotal);
  const { half: halfTotal, seventy: seventyTotal } = presetAmounts(total);
  // Fully-free order (Free Item Campaign giveaway): nothing to collect, so the
  // approval code + payment slip are not required (Loo 2026-06-19).
  const isFree = total <= 0;

  /* The amount follows the total: on opening (the form starts at 0), and when a voucher, an
     updated price or a removed delivery fee moves it (owner 2026-12-27: it stayed on the old
     figure with "Full payment" lit). `was`: the total a payment had been confirmed for. */
  const [was, setWas] = useState<number | null>(null);
  useLayoutEffect(() => {
    const next = paymentForTotal(form, total);
    if (!next) return;
    if (form.paymentRecorded) setWas(form.paymentTotal ?? null);
    (Object.entries(next) as [keyof HandoverForm, never][]).forEach(([k, v]) => update(k, v));
  });

  const setPreset = (preset: HandoverForm['paymentPreset'], amount: number) => {
    update('paymentPreset', preset);
    update('amountPaid', amount);
  };

  // The button that is lit says what the amount IS, not which one was tapped last.
  const lit = presetOf(form.amountPaid, total);

  /* 2026-06-06 payment-method unify — label follows the live maintenance
     row, so a rename in SO Maintenance shows here too. */
  const methodLabels = usePaymentMethodLabels() as Record<string, string>;
  const methodLabel = methodLabels[form.paymentMethod] ?? '—';

  /* Split payment (Loo 2026-06-06) — extra transactions on top of the primary
     one (e.g. half cash + half card). Same maintained sources as the primary
     cascade: merchants + installment terms from SO Maintenance. */
  const extras = form.extraPayments ?? [];
  const merchants = useSoDropdownValues('payment_merchant', MERCHANT_FALLBACK);
  const parsedTerms = Array.from(new Set(
    useSoDropdownValues('installment_plan', INSTALLMENT_FALLBACK)
      .map((o) => parseTermMonths(o.value))
      .filter((n): n is number => n !== null),
  )).sort((a, b) => a - b);
  const installmentTerms = parsedTerms.length > 0 ? parsedTerms : [6, 12];
  const collected = collectedTotal(form);

  const setExtras = (next: ExtraPayment[]) => update('extraPayments', next);
  const patchExtra = (i: number, patch: Partial<ExtraPayment>) =>
    setExtras(extras.map((p, idx) => {
      if (idx !== i) return p;
      const next = { ...p, ...patch };
      // Method switch clears the sub-fields that don't apply (mirrors the
      // primary cascade's selectMethod), so a Merchant→Cash flip never
      // submits a stale bank or term.
      if (patch.method) {
        if (patch.method !== 'merchant') next.merchantProvider = null;
        if (patch.method !== 'installment') next.installmentMonths = null;
      }
      return next;
    }));

  return (
    <section className={styles.stepBody}>
      <h2 className={styles.stepTitle}>Confirm payment</h2>
      <p className={`${styles.stepLead} ${isFree ? '' : styles.notOnPhones}`}>
        {isFree ? (
          <>This is a <strong>free order</strong> — nothing to collect. No payment amount, slip, or approval code is needed; just record and continue.</>
        ) : (
          <>Record the payment received via <strong>{methodLabel}</strong>. Customer can pay any amount between{' '}
          <strong>50% deposit</strong> ({fmtRM(halfTotal)}) and the full total ({fmtRM(total)}).</>
        )}
      </p>

      {voucherSlot}

      <div className={styles.amountCard}>
        <span className={styles.amountLabel}>Amount paid</span>
        <div className={styles.amountInputWrap}>
          <span className={styles.amountPrefix}>RM</span>
          <input
            type="number"
            min={halfTotal}
            max={total}
            value={form.amountPaid || ''}
            onChange={(e) => {
              const v = Number(e.target.value);
              update('amountPaid', v);
              update('paymentPreset', presetOf(v, total));
            }}
            placeholder={String(total)}
            className={styles.amountInput}
          />
        </div>
        {/* Phones leave out the sentence above that gives the range, so it is said here once
            the amount is outside it. */}
        {!isFree && (collected < halfTotal || collected > total) && (
          <p className={styles.amountNote}>
            Total collected must be between {fmtRM(halfTotal)} (50% deposit) and {fmtRM(total)} (full total).
          </p>
        )}
        {was !== null && was !== total && !form.paymentRecorded && (
          <p className={styles.amountMoved} role="status">
            The total was {fmtRM(was)} and is now <strong>{fmtRM(total)}</strong>.
            {collected < total && <> <strong>{fmtRM(total - collected)}</strong> is still to collect.</>}
            {collected > total && <> <strong>{fmtRM(collected - total)}</strong> too much was collected.</>}
            {' '}Check the amount, then confirm the payment again.
          </p>
        )}
      </div>

      <div className={styles.presetRow}>
        <PresetPill
          active={lit === 'half'}
          onClick={() => setPreset('half', halfTotal)}
        >
          50% deposit · {fmtRM(halfTotal)}
        </PresetPill>
        <PresetPill
          active={lit === 'full'}
          onClick={() => setPreset('full', total)}
        >
          Full payment · {fmtRM(total)}
        </PresetPill>
        <PresetPill
          active={lit === 'seventy'}
          onClick={() => setPreset('seventy', seventyTotal)}
        >
          70% · {fmtRM(seventyTotal)}
        </PresetPill>
      </div>

      <Field label={`Approval code${paymentProofRequired(form.paymentMethod, form.amountPaid) ? ' *' : ''}`}>
        <input
          type="text"
          value={form.approvalCode}
          onChange={(e) => update('approvalCode', e.target.value)}
          placeholder={
            form.paymentMethod === 'transfer'
              ? 'DuitNow / bank reference'
              : form.paymentMethod === 'installment'
                ? 'Agreement / contract no.'
                : form.paymentMethod === 'cash'
                  ? 'Cash receipt / reference no.'
                  : 'Approval code from POS terminal'
          }
        />
      </Field>

      {/* ── Split payment (Loo 2026-06-06) — extra transactions ───────── */}
      <h3 className="subTitle">Split payment (optional)</h3>
      <p className={`${styles.stepLead} ${styles.notOnPhones}`}>
        Customer paying with more than one method? Add each extra transaction —
        the order books every one to the payment ledger.
      </p>
      {extras.map((p, i) => (
        <div
          key={p.uid}
          className={styles.splitPayment}
        >
          <Field label={`Payment ${i + 2} method *`}>
            <select
              value={p.method}
              onChange={(e) => patchExtra(i, { method: e.target.value as PaymentMethodCode })}
            >
              {PAYMENT_METHOD_CODES.map((code) => (
                <option key={code} value={code}>{methodLabels[code] ?? code}</option>
              ))}
            </select>
          </Field>
          <Field label="Amount (RM) *">
            <input
              type="number"
              min={1}
              value={p.amount || ''}
              onChange={(e) => patchExtra(i, { amount: Number(e.target.value) || 0 })}
              placeholder="0"
            />
          </Field>
          <Field label={`Approval code${paymentProofRequired(p.method, p.amount) ? ' *' : ''}`}>
            <input
              type="text"
              value={p.approvalCode}
              onChange={(e) => patchExtra(i, { approvalCode: e.target.value })}
              placeholder={
                p.method === 'transfer' ? 'DuitNow / bank reference'
                  : p.method === 'installment' ? 'Agreement / contract no.'
                    : p.method === 'cash' ? 'Cash receipt / reference no.'
                      : 'Approval code from POS terminal'
              }
            />
          </Field>
          <button
            type="button"
            onClick={() => setExtras(extras.filter((_, idx) => idx !== i))}
            title="Remove this payment"
            aria-label={`Remove payment ${i + 2}`}
            className={styles.removePayment}
          >
            <Trash2 size={16} strokeWidth={1.75} />
          </button>
          {p.method === 'merchant' && (
            <div style={{ gridColumn: '1 / -1' }}>
              <Field label="Merchant *">
                <select
                  value={p.merchantProvider ?? ''}
                  onChange={(e) => patchExtra(i, { merchantProvider: e.target.value || null })}
                >
                  <option value="">Select…</option>
                  {merchants.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {p.method === 'installment' && (
            <div style={{ gridColumn: '1 / -1' }}>
              <Field label="Installment term *">
                <select
                  value={p.installmentMonths ?? ''}
                  onChange={(e) => patchExtra(i, { installmentMonths: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Select…</option>
                  {installmentTerms.map((t) => (
                    <option key={t} value={t}>{t} months</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          <div style={{ gridColumn: '1 / -1' }}>
            <Field label={`Payment ${i + 2} slip / proof${paymentProofRequired(p.method, p.amount) ? ' *' : ''}`}>
              <SlipUploadStep
                onConfirmed={(id) => patchExtra(i, { slipUploadSessionId: id })}
                onCleared={() => patchExtra(i, { slipUploadSessionId: null })}
              />
            </Field>
          </div>
        </div>
      ))}
      <button
        type="button"
        className={styles.presetPill}
        onClick={() => setExtras([
          ...extras,
          /* Loo 2026-06-09 — seed the new split row with the OUTSTANDING balance
             (total − everything collected so far) so a "rest on this method"
             entry is one tap. Mirrors the amount-paid + Record-payment defaults. */
          { uid: Math.random().toString(36).slice(2, 10), method: 'cash', amount: Math.max(0, total - collected), approvalCode: '', merchantProvider: null, installmentMonths: null, slipUploadSessionId: null },
        ])}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
      >
        <Plus size={14} strokeWidth={2} />
        Add payment
      </button>
      {/* Only summarise splits that carry a real amount (Loo 2026-07-22 —
          previously a freshly-added split row that still had amount=0 rendered
          as "Cash RM 0" in the breakdown, making the totals string look
          contradictory. The row itself keeps showing above so the operator can
          finish typing the amount; validateConfirmPayment already blocks
          submit while any row has amount<=0). */}
      {extras.some((p) => (p.amount ?? 0) > 0) && (
        <p className={styles.stepLead} style={{ marginTop: 8 }}>
          Total collected: <strong>{fmtRM(collected)}</strong> of {fmtRM(total)}
          {' '}({methodLabel} {fmtRM(form.amountPaid)}
          {extras.filter((p) => (p.amount ?? 0) > 0).map((p) => (
            <span key={p.uid}> + {methodLabels[p.method] ?? p.method} {fmtRM(p.amount)}</span>
          ))})
        </p>
      )}

      <h3 className="subTitle">
        Payment 1 slip / proof {paymentProofRequired(form.paymentMethod, form.amountPaid)
          ? <span className={styles.required}>*</span>
          : <span className={styles.stepLead}>(optional)</span>}
      </h3>
      <SlipUploadStep
        onConfirmed={(id) => update('slipUploadSessionId', id)}
        onCleared={() => update('slipUploadSessionId', null)}
      />

      {form.paymentRecorded && (
        <p className={styles.recordedNote}>
          <Check size={14} strokeWidth={2} />
          Payment recorded · {fmtRM(collected)}{extras.length > 0 ? ` (${extras.length + 1} transactions)` : ''}
        </p>
      )}
    </section>
  );
};

const PresetPill = ({
  active, onClick, children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`${styles.presetPill} ${active ? styles.presetPillActive : ''}`}
    aria-pressed={active}
  >
    {children}
  </button>
);
