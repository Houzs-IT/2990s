/* customerType / buildingType / merchantProvider vocabularies now come from
   so_dropdown_options (the SO Maintenance page) at runtime — see
   useSoDropdownValues() — so these are plain strings, not literal unions.
   PaymentMethod stays a closed union of internal CODES: the four methods
   drive branch logic (merchant → bank chips, installment → term chips) and
   the deposit ledger. Since the 2026-06-06 unify the card labels + order
   come live from the payment_method maintenance rows (locked to four, value
   → code via @2990s/shared/payment-methods) — the union and the maintenance
   list are the same four by construction. */
export type CustomerType = string;
export type BuildingType = string;
export type PaymentMethod = '' | 'merchant' | 'transfer' | 'installment' | 'cash';
export type MerchantProvider = string;
export type PaymentPreset = 'half' | 'full' | 'seventy' | 'custom';

export interface AddonSelection {
  selected: boolean;
  expanded: boolean;
  floorsCount?: number;
  itemsCount?: number;
  qty?: number;
}

export interface AddonInfo {
  kind: 'qty' | 'floors_items' | 'flat';
  price: number;
  perFloorItem: number;
}

/** Split payment (Loo 2026-06-06) — one EXTRA transaction collected at
 *  handover on top of the primary payment (e.g. half cash + half card).
 *  Each row picks its own method + amount + approval code; merchant /
 *  installment sub-fields mirror the primary cascade. Amounts are whole RM. */
export interface ExtraPayment {
  /** Stable row identity for React keys — never sent to the API. */
  uid: string;
  method: Exclude<PaymentMethod, ''>;
  amount: number;
  approvalCode: string;
  merchantProvider: MerchantProvider | null;
  installmentMonths: number | null;
  /** Spec D4 — every split payment carries its own slip. */
  slipUploadSessionId: string | null;
}

/** Everything collected at handover = primary amount + every extra row. */
export const collectedTotal = (f: Pick<HandoverForm, 'amountPaid' | 'extraPayments'>): number =>
  f.amountPaid + (f.extraPayments ?? []).reduce((acc, p) => acc + (p.amount || 0), 0);

/** Approval code + payment slip are required only for a payment that is BOTH
 *  non-zero AND non-cash (Loo 2026-06-18). Cash never needs proof; a zero payment
 *  (free RM0 order / nothing collected now) needs none either. Shared by the
 *  primary payment, each split row, the ConfirmPaymentStep required-markers, and
 *  the OrderStatus top-up form so the surfaces can't drift. */
export const paymentProofRequired = (method: string, amount: number): boolean =>
  amount > 0 && method !== 'cash';

/** Per-row completeness — method picked, positive amount, the method-scoped
 *  sub-field (bank / term), and (only for a non-cash row) approval code + slip. */
export const extraPaymentComplete = (p: ExtraPayment): boolean =>
  Boolean(p.method)
  && p.amount > 0
  && (p.method !== 'merchant' || p.merchantProvider != null)
  && (p.method !== 'installment' || p.installmentMonths != null)
  && (!paymentProofRequired(p.method, p.amount)
      || (p.approvalCode.trim().length > 0 && p.slipUploadSessionId !== null));

export interface HandoverForm {
  name: string; phone: string; email: string;
  salespersonId: string; customerType: CustomerType;

  /** WHERE this order was sold — the exhibition or showroom it is attributed to.
   *  Houzs refuses to CONFIRM an order with no venue (their
   *  scm/lib/so-confirm-gate.ts rule 3, owner ruling "venue is compulsory的"),
   *  and until 2026-08-25 this handover sent neither field, so the whole order
   *  died at "Complete order" with "A venue is required before this order can
   *  be confirmed." — on a screen that had nowhere to supply one.
   *
   *  BOTH are kept, and `venueName` is the one that counts. Houzs stores the
   *  venue as TEXT; its `venue_id` column is a uuid and project_venues ids are
   *  INTEGERS, so their venueIdUuidOrNull() nulls every id we could send. An
   *  order carrying only `venueId` therefore PASSES their gate and lands with a
   *  blank venue — worse than being refused, because nothing says so. Hence
   *  validateCustomer gates on the NAME. */
  venueId: string;
  venueName: string;

  addressLater: boolean;
  fullAddress: string; addressLine2: string;
  postcode: string; city: string; state: string;
  buildingType: BuildingType;
  billingSame: boolean;
  // Billing address — only used when !billingSame. Persisted to
  // orders.customer_billing_* columns (migration 0028).
  billingAddress: string; billingAddressLine2: string;
  billingPostcode: string; billingCity: string; billingState: string;

  emergencyName: string; emergencyRelation: string; emergencyPhone: string;

  /** Marketing demographics (2026-06-26). Captured at handover, persisted to the
   *  customers table (not the SO/PDF). REQUIRED for every customer (Loo 2026-06-28) —
   *  prefilled from an existing pick but must be present to advance. birthday is
   *  ISO YYYY-MM-DD; gender is a GENDER_OPTIONS value; exact age is derived from
   *  birthday. */
  race: string; birthday: string; gender: string;

  deliveryDate: string; deliveryDateLater: boolean;
  /** Factory start date ("Process Date") — when production should begin so we
   *  don't pull stock too early for a far-out delivery. Must be today-or-future
   *  and on/before deliveryDate. Empty when "For further notice" (UFN). Maps to
   *  the SO's internal_expected_dd column; the API pairs it with deliveryDate. */
  processDate: string;

  addons: Record<string, AddonSelection>;
  paymentMethod: PaymentMethod;
  /** Installment term in months (from the installment_plan dropdown options).
   *  Required when paymentMethod === 'installment'. */
  installmentMonths: number | null;
  /** Merchant acquirer / terminal. Required when paymentMethod === 'merchant'. */
  merchantProvider: MerchantProvider | null;

  amountPaid: number;
  /** Split payment (Loo 2026-06-06) — extra transactions on top of the primary
   *  one. Empty for the ordinary single-payment handover. */
  extraPayments: ExtraPayment[];
  /** Additional delivery fee keyed in by sales at handover. Whole RM, 0 if none. */
  additionalDeliveryFee: number;
  /** The salesperson removed the system's delivery fee: it comes off the
   *  products instead (lib/delivery-fee-removal.ts). Absent = charged. */
  deliveryFeeRemoved?: boolean;
  /** Cross-category follow-up: the earlier SO's number sales types so delivery
   *  is charged the reduced cross / special-cross rate. Empty = standalone order. */
  crossCategorySourceSo: string;
  paymentPreset: PaymentPreset;
  /** The order total the payment above was worked out for (paymentForTotal). */
  paymentTotal?: number;
  approvalCode: string;
  slipUploadSessionId: string | null;
  paymentRecorded: boolean;

  signed: boolean;
  /** Customer ticked "has read and agrees to the terms and conditions" in the
   *  Sign & confirm step. Required alongside the signature to place the order. */
  acknowledgedTerms: boolean;
}

/* ── the amount paid, when the total moves ────────────────────────────────── */

/** What each button of Confirm payment comes to. */
export const presetAmounts = (total: number): Record<Exclude<PaymentPreset, 'custom'>, number> =>
  ({ full: total, half: Math.round(total / 2), seventy: Math.round(total * 0.7) });

/** The button an amount is that of. */
export const presetOf = (amount: number, total: number): PaymentPreset => {
  const of = presetAmounts(total);
  return amount === of.full ? 'full' : amount === of.half ? 'half' : amount === of.seventy ? 'seventy' : 'custom';
};

/** The total moved since the payment was worked out: a voucher, an updated price, a delivery fee
 *  removed, another cart. What the form takes over, or null when nothing moved. An amount from one
 *  of the buttons moves with the total, unless it was confirmed as received: then that much is in
 *  hand, whatever the total is now, and it is confirmed again. The customer signs the new total. */
export const paymentForTotal = (f: HandoverForm, total: number): Partial<HandoverForm> | null => {
  if (Object.is(f.paymentTotal, total)) return null;
  const moved = { paymentTotal: total, paymentRecorded: false, signed: false, acknowledgedTerms: false };
  if (f.paymentPreset === 'custom') return moved;
  return f.paymentRecorded ? { ...moved, paymentPreset: 'custom' } : { ...moved, amountPaid: presetAmounts(total)[f.paymentPreset] };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* `venueOfferable` — can this screen actually offer the operator a venue right
   now (the master returned rows, or one was resolved for them)?

   REQUIRED, not optional, and the reason is the whole point of the flag. Houzs
   resolves a venue server-side on its own, so the people whose venue DOES
   resolve can already place orders today. If this step demanded a venue the
   screen cannot supply — company 2 has ZERO rows in the venue master, measured
   2026-08-25 — it would newly block the only 7 people who were never blocked,
   to enforce a field they have no way to fill. That is a strictly worse outcome
   than the bug being fixed.

   So: when a choice EXISTS, demand it here, before the customer signs. When it
   does not, let the order through exactly as it goes today and leave the answer
   to the server's own resolution. An optional parameter would have defaulted
   this decision silently for every caller that forgot it. */
export const validateCustomer = (f: HandoverForm, venueOfferable: boolean): boolean =>
  f.name.trim().length > 0
  && f.phone.trim().length > 0
  && EMAIL_RE.test(f.email.trim())
  // The venue NAME, not the id — see the HandoverForm comment. Gated on THIS
  // step so a missing venue is caught before the customer signs, rather than
  // by the server after they have.
  && (!venueOfferable || f.venueName.trim().length > 0)
  // Race + gender + birthday are compulsory for EVERY customer (Loo 2026-06-28):
  // an existing pick prefills them, but they must be present before the step can
  // advance — recognised or not.
  && f.race.trim().length > 0
  && f.birthday.trim().length > 0
  && f.gender.trim().length > 0;

export const validateAddress = (f: HandoverForm): boolean => {
  if (f.addressLater) return true;
  const deliveryOk =
    f.fullAddress.trim().length > 0 &&
    f.postcode.trim().length > 0 &&
    f.city.trim().length > 0 &&
    f.state.trim().length > 0 &&
    f.buildingType !== '';
  if (!deliveryOk) return false;
  // When billing differs from delivery, the billing block must also be
  // complete (address line 1 + state + city + postcode).
  if (!f.billingSame) {
    return f.billingAddress.trim().length > 0
      && f.billingPostcode.trim().length > 0
      && f.billingCity.trim().length > 0
      && f.billingState.trim().length > 0;
  }
  return true;
};

/** Loo 2026-06-06 — emergency contact is COMPULSORY (was all-or-nothing
 *  optional): all three fields must be filled before the step can advance. */
export const validateEmergency = (f: HandoverForm): boolean =>
  [f.emergencyName, f.emergencyRelation, f.emergencyPhone].every((v) => v.trim().length > 0);

/** Local-device today as ISO YYYY-MM-DD. POS tablets run on Malaysia local
 *  time, so the no-past-dates rule compares device-local on purpose (the API
 *  re-checks against Malaysia UTC+8 as the authority). */
export const todayLocalIso = (): string => new Date().toLocaleDateString('en-CA');

export const validateTargetDate = (f: HandoverForm, todayIso: string = todayLocalIso(), hasTbcLines = false): boolean => {
  // "For further notice" (UFN) — no dates committed yet; allowed.
  if (f.deliveryDateLater) return true;
  /* TBC lines (Loo 2026-06-11) — a Processing date means "ready to build",
     and the SO API 409s variants_incomplete when any line still has open
     picks (fabric / gap / leg / divan). Force UFN here so sales learn at the
     DATE step, not after the customer has already signed. Dates are set from
     My orders once the picks are completed. */
  if (hasTbcLines) return false;
  // Any other path commits a delivery date, so a Process Date must accompany it
  // (the SO API pairs them), and Process Date may not be later than delivery.
  if (f.deliveryDate.length === 0) return false;
  if (f.processDate.length === 0) return false;
  // Loo 2026-06-11 — neither date may sit in the past (mirrors the API's
  // processing_date_past / delivery_date_past 400s). The date inputs' `min`
  // attribute goes stale on a tablet left open across midnight, and a server
  // reject only surfaces at the FINAL Confirm — after the customer already
  // signed. Gate the step here against a live "today" instead.
  if (f.processDate < todayIso || f.deliveryDate < todayIso) return false;
  return f.processDate <= f.deliveryDate;
};

export const validateAddonsPayment = (f: HandoverForm): boolean => {
  if (f.paymentMethod === '') return false;
  if (f.paymentMethod === 'installment' && f.installmentMonths == null) return false;
  if (f.paymentMethod === 'merchant' && f.merchantProvider == null) return false;
  return true;
};

export const validateConfirmPayment = (f: HandoverForm, subtotal: number, addonTotal: number, deliveryFeeTotal = 0, voucherTotal = 0): boolean => {
  if (f.paymentMethod === '') return false;  // method must be chosen (defense-in-depth — orchestrator step 5 already gates this)
  // The payable total is the WHOLE order — goods + add-ons + delivery, LESS any
  // campaign voucher (migration 0212) — so the 50%-deposit floor and
  // full-payment ceiling match the Order summary total.
  // Split payment (Loo 2026-06-06): the floor/ceiling apply to EVERYTHING
  // collected (primary + extras), and every extra row must be complete.
  const total = Math.max(0, subtotal + addonTotal + deliveryFeeTotal - voucherTotal);
  const halfTotal = Math.round(total / 2);
  const collected = collectedTotal(f);
  // amountPaid may be exactly 0 — a fully-free RM0 order, or nothing collected
  // right now. Only a SPLIT requires a real primary leg.
  if (f.amountPaid < 0) return false;
  if ((f.extraPayments?.length ?? 0) > 0 && f.amountPaid <= 0) return false;
  // ≥50% deposit floor + full-payment ceiling on the COLLECTED total. A free RM0
  // order has halfTotal 0 so collected 0 passes, while any over-collection
  // (collected > 0 = collected > total) is still rejected.
  if (collected < halfTotal || collected > total) return false;
  if (!(f.extraPayments ?? []).every(extraPaymentComplete)) return false;
  if (!f.paymentRecorded) return false;
  // Approval code + slip only for a non-zero, non-cash payment (Loo 2026-06-18) —
  // cash and a free RM0 order need neither.
  if (paymentProofRequired(f.paymentMethod, f.amountPaid)) {
    if (f.approvalCode.trim().length === 0) return false;
    if (f.slipUploadSessionId === null) return false;
  }
  return true;
};

export const validateSign = (f: HandoverForm): boolean => f.signed && f.acknowledgedTerms;

// ─── Step blockers — human-friendly "why is Continue disabled" reasons ──────
// Each function returns a list of short sentences (≤ 60 chars). UI renders
// these above the StepFooter when the user attempts to advance an invalid
// step OR when the disabled Continue button is hovered/focused.

export type HandoverStepKey = 'customer'|'address'|'emergency'|'target'|'addons'|'confirm'|'sign';

const customerBlockers = (f: HandoverForm): string[] => {
  const b: string[] = [];
  if (!f.name.trim()) b.push('Full name required');
  if (!f.phone.trim()) b.push('Phone required');
  if (!f.email.trim()) b.push('Email required');
  else if (!EMAIL_RE.test(f.email.trim())) b.push('Email format invalid (e.g. name@example.com)');
  if (!f.race.trim()) b.push('Race required');
  if (!f.birthday.trim()) b.push('Birthday required');
  if (!f.gender.trim()) b.push('Gender required');
  return b;
};

const addressBlockers = (f: HandoverForm): string[] => {
  if (f.addressLater) return [];
  const b: string[] = [];
  if (!f.fullAddress.trim()) b.push('Address line 1 required');
  if (!f.state.trim()) b.push('State required');
  if (!f.city.trim()) b.push('City required');
  if (!f.postcode.trim()) b.push('Postcode required');
  if (!f.buildingType) b.push('Building type required');
  if (!f.billingSame) {
    if (!f.billingAddress.trim()) b.push('Billing address line 1 required');
    if (!f.billingState.trim()) b.push('Billing state required');
    if (!f.billingCity.trim()) b.push('Billing city required');
    if (!f.billingPostcode.trim()) b.push('Billing postcode required');
  }
  return b;
};

// Loo 2026-06-06 — compulsory: list exactly what is still missing.
const emergencyBlockers = (f: HandoverForm): string[] => {
  const b: string[] = [];
  if (!f.emergencyName.trim())     b.push('Emergency contact name is required');
  if (!f.emergencyRelation.trim()) b.push('Emergency contact relationship is required');
  if (!f.emergencyPhone.trim())    b.push('Emergency contact phone is required');
  return b;
};

const targetDateBlockers = (f: HandoverForm, todayIso: string = todayLocalIso(), hasTbcLines = false): string[] => {
  if (f.deliveryDateLater) return [];  // UFN — both dates left open
  if (hasTbcLines) {
    return [
      'Some items still have picks to confirm (fabric / dimensions)',
      'Choose "For further notice" — set dates from My orders later',
    ];
  }
  const b: string[] = [];
  if (!f.deliveryDate) {
    b.push('Pick a delivery date, or choose "For further notice"');
    return b;
  }
  // Loo 2026-06-11 — live no-past check (the input `min` attr alone goes stale
  // across midnight); keeps the reject HERE instead of a 400 at final Confirm.
  if (f.deliveryDate < todayIso) b.push('Delivery date cannot be in the past — pick today or later');
  if (!f.processDate) b.push('Pick a processing date (factory start)');
  else if (f.processDate < todayIso) b.push('Processing date cannot be in the past — pick today or later');
  else if (f.processDate > f.deliveryDate) b.push('Processing date cannot be later than the delivery date');
  return b;
};

const addonsPaymentBlockers = (f: HandoverForm): string[] => {
  if (!f.paymentMethod) return ['Pick a payment method'];
  if (f.paymentMethod === 'installment' && f.installmentMonths == null) {
    return ['Pick the installment term'];
  }
  if (f.paymentMethod === 'merchant' && f.merchantProvider == null) {
    return ['Pick the merchant'];
  }
  return [];
};

const confirmPaymentBlockers = (f: HandoverForm, subtotal: number, addonTotal: number, deliveryFeeTotal = 0, voucherTotal = 0): string[] => {
  const b: string[] = [];
  if (!f.paymentMethod) b.push('Payment method missing');
  // Whole-order basis — goods + add-ons + delivery, LESS any campaign voucher
  // (matches the Order summary). Split payment: the 50% floor / full ceiling
  // apply to the COLLECTED total.
  // Free Item Campaign giveaway (total 0): halfTotal is 0 so the deposit floor
  // never fires, and any collected > 0 trips the "exceeds the order total"
  // message. Approval/slip follow paymentProofRequired (cash + free need none) —
  // kept in lockstep with validateConfirmPayment.
  const total = Math.max(0, subtotal + addonTotal + deliveryFeeTotal - voucherTotal);
  const halfTotal = Math.round(total / 2);
  const extras = f.extraPayments ?? [];
  const collected = collectedTotal(f);
  if (extras.length > 0 && f.amountPaid <= 0) b.push('First payment amount required');
  if (collected < halfTotal) b.push(`Total collected must be at least RM ${halfTotal.toLocaleString('en-MY')} (50% deposit)`);
  else if (collected > total) b.push('Total collected exceeds the order total');
  extras.forEach((p, i) => {
    if (extraPaymentComplete(p)) return;
    const needsProof = paymentProofRequired(p.method, p.amount);
    const bits = ['pick method', 'amount'];
    if (needsProof) bits.push('approval code');
    let msg = `Payment ${i + 2}: ${bits.join(', ')}`;
    if (p.method === 'merchant') msg += ' (and merchant)';
    else if (p.method === 'installment') msg += ' (and term)';
    if (needsProof && p.slipUploadSessionId === null) msg += ' (and slip)';
    b.push(msg);
  });
  // Approval code + slip only for a non-zero, non-cash primary (Loo 2026-06-18).
  if (paymentProofRequired(f.paymentMethod, f.amountPaid)) {
    if (!f.approvalCode.trim()) b.push('Approval code required');
    if (f.slipUploadSessionId === null) b.push('Payment slip / proof required');
  }
  if (!f.paymentRecorded) b.push('Click "Confirm payment received" first to record');
  return b;
};

const signBlockers = (f: HandoverForm): string[] => {
  const b: string[] = [];
  if (!f.signed) b.push('Customer must sign on the pad below to confirm');
  if (!f.acknowledgedTerms) b.push('Tick the box to acknowledge the terms and conditions');
  return b;
};

export const getStepBlockers = (
  key: HandoverStepKey,
  f: HandoverForm,
  subtotal: number,
  addonTotal: number,
  deliveryFeeTotal = 0,
  hasTbcLines = false,
  /* Appended rather than slotted next to deliveryFeeTotal on purpose — these
     are positional, and every existing caller predates campaign vouchers. */
  voucherTotal = 0,
): string[] => {
  switch (key) {
    case 'customer': return customerBlockers(f);
    case 'address':  return addressBlockers(f);
    case 'emergency': return emergencyBlockers(f);
    case 'target':   return targetDateBlockers(f, todayLocalIso(), hasTbcLines);
    case 'addons':   return addonsPaymentBlockers(f);
    case 'confirm':  return confirmPaymentBlockers(f, subtotal, addonTotal, deliveryFeeTotal, voucherTotal);
    case 'sign':     return signBlockers(f);
  }
};

// Min delivery date = order_date + 30 days (production + logistics window).
// Used both at order placement (today as baseline) and in OrderStatus drawer
// edits (placedAt as baseline). Returns ISO YYYY-MM-DD.
export const computeMinCalendarDate = (orderDate: Date): string => {
  const earliest = new Date(orderDate);
  earliest.setDate(orderDate.getDate() + 30);
  const y = earliest.getFullYear();
  const m = String(earliest.getMonth() + 1).padStart(2, '0');
  const d = String(earliest.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const computeAddonTotal = (
  selections: Record<string, AddonSelection>,
  infos: Record<string, AddonInfo>,
): number => {
  let total = 0;
  for (const [id, sel] of Object.entries(selections)) {
    if (!sel.selected) continue;
    const info = infos[id];
    if (!info) continue;
    if (info.kind === 'floors_items') {
      // Canonical lift math: first 2 floors free (see packages/shared/src/pricing.ts:23)
      total += Math.max(0, (sel.floorsCount ?? 0) - 2) * (sel.itemsCount ?? 0) * info.perFloorItem;
    } else if (info.kind === 'flat') {
      // Canonical flat: basePrice, qty ignored (see packages/shared/src/pricing.ts:24-25)
      total += info.price;
    } else {
      // qty
      total += info.price * (sel.qty ?? 1);
    }
  }
  return total;
};

export const firstName = (fullName: string): string => {
  const trimmed = fullName.trim();
  if (!trimmed) return '';
  return trimmed.split(/\s+/)[0]!;
};
