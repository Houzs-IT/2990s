import { describe, it, expect } from 'vitest';
import {
  validateCustomer,
  validateAddress,
  validateEmergency,
  validateTargetDate,
  validateAddonsPayment,
  validateConfirmPayment,
  validateSign,
  extraPaymentComplete,
  paymentForTotal,
  paymentProofRequired,
  presetOf,
  computeMinCalendarDate,
  computeAddonTotal,
  firstName,
  type HandoverForm,
  type AddonInfo,
} from './handover-helpers';

const baseForm: HandoverForm = {
  name: '', phone: '', email: '', salespersonId: '', customerType: 'new',
  // A venue is picked by the time the step can advance, so the fixture carries
  // one and the cases BELOW vary it. Every pre-2026-08-25 expectation in this
  // file predates the field and is unchanged by it.
  venueId: '38', venueName: 'MID VALLEY',
  addressLater: false, fullAddress: '', addressLine2: '',
  postcode: '', city: '', state: '',
  buildingType: '', billingSame: true,
  billingAddress: '', billingAddressLine2: '',
  billingPostcode: '', billingCity: '', billingState: '',
  emergencyName: '', emergencyRelation: '', emergencyPhone: '',
  race: '', birthday: '', gender: '',
  deliveryDate: '', deliveryDateLater: false,
  processDate: '',
  addons: {}, paymentMethod: '',
  amountPaid: 0, extraPayments: [], additionalDeliveryFee: 0, crossCategorySourceSo: '',
  paymentPreset: 'full', approvalCode: '',
  slipUploadSessionId: null, paymentRecorded: false,
  installmentMonths: null,
  merchantProvider: null,
  signed: false,
  acknowledgedTerms: false,
};

describe('validateCustomer', () => {
  // Demographics are compulsory for every customer (Loo 2026-06-28), so a valid
  // case must carry race + birthday + gender alongside the contact fields.
  const demographics = { race: 'Malay', birthday: '2000-01-15', gender: 'Male' };
  it('requires name, phone, and valid email', () => {
    expect(validateCustomer(baseForm, true)).toBe(false);
    expect(validateCustomer({ ...baseForm, name: 'Loo', ...demographics }, true)).toBe(false);
    // Phone is mandatory (compulsory-phone, PR #457) — name + email alone is not enough.
    expect(validateCustomer({ ...baseForm, name: 'Loo', email: 'a@b.com', ...demographics }, true)).toBe(false);
    expect(validateCustomer({ ...baseForm, name: 'Loo', phone: '0123456789', email: 'invalid', ...demographics }, true)).toBe(false);
    expect(validateCustomer({ ...baseForm, name: 'Loo', phone: '0123456789', email: 'a@b.com', ...demographics }, true)).toBe(true);
  });
});

describe('validateCustomer — race/birthday/gender compulsory for EVERY customer', () => {
  // A complete, valid contact; only customerType + demographics vary per case.
  const okContact = { ...baseForm, name: 'Loo', phone: '0123456789', email: 'a@b.com' };
  it('NEW customer missing all demographics is invalid', () => {
    expect(validateCustomer({ ...okContact, customerType: 'NEW', race: '', birthday: '', gender: '' }, true)).toBe(false);
  });
  it('NEW customer with race + birthday + gender is valid', () => {
    expect(validateCustomer({ ...okContact, customerType: 'NEW', race: 'Malay', birthday: '2000-01-15', gender: 'Male' }, true)).toBe(true);
  });
  it('NEW customer missing only birthday is invalid', () => {
    expect(validateCustomer({ ...okContact, customerType: 'NEW', race: 'Indian', birthday: '', gender: 'Female' }, true)).toBe(false);
  });
  it('NEW customer missing only gender is invalid', () => {
    expect(validateCustomer({ ...okContact, customerType: 'NEW', race: 'Indian', birthday: '2000-01-15', gender: '' }, true)).toBe(false);
  });
  it('EXISTING customer missing demographics is now ALSO blocked', () => {
    expect(validateCustomer({ ...okContact, customerType: 'EXISTING', race: '', birthday: '', gender: '' }, true)).toBe(false);
  });
  it('EXISTING customer with demographics is valid', () => {
    expect(validateCustomer({ ...okContact, customerType: 'EXISTING', race: 'Chinese', birthday: '1990-05-20', gender: 'Female' }, true)).toBe(true);
  });
});

describe('validateCustomer — the venue is only demanded when one can be offered', () => {
  /* Houzs resolves a venue server-side by itself, so the people whose venue DOES
     resolve can place orders today with no venue field at all. Company 2 has
     ZERO rows in the venue master (measured 2026-08-25), so on that tenant this
     screen may have nothing to show. Demanding a venue there would newly block
     the only people who were never blocked — the opposite of the fix. */
  const okContact = {
    ...baseForm, name: 'Loo', phone: '0123456789', email: 'a@b.com',
    race: 'Chinese', birthday: '1990-05-20', gender: 'Female',
    venueId: '', venueName: '',
  };
  it('lets the order through when the screen has no venue to offer', () => {
    expect(validateCustomer(okContact, false)).toBe(true);
  });
  it('still demands every other field when no venue can be offered', () => {
    expect(validateCustomer({ ...okContact, phone: '' }, false)).toBe(false);
  });
  it('demands the venue as soon as one CAN be offered', () => {
    expect(validateCustomer(okContact, true)).toBe(false);
  });
});

describe('validateCustomer — venue is required, and the NAME is what counts', () => {
  /* Houzs refuses to CONFIRM an order with no venue, and this handover sent
     neither field until 2026-08-25 — every order died at "Complete order" on a
     screen with nowhere to supply one. Gated HERE so it is caught before the
     customer signs, not by the server afterwards. */
  const okContact = {
    ...baseForm, name: 'Loo', phone: '0123456789', email: 'a@b.com',
    race: 'Chinese', birthday: '1990-05-20', gender: 'Female',
  };
  it('blocks the step when no venue is picked', () => {
    expect(validateCustomer({ ...okContact, venueId: '', venueName: '' }, true)).toBe(false);
  });
  it('blocks a whitespace-only venue', () => {
    expect(validateCustomer({ ...okContact, venueId: '', venueName: '   ' }, true)).toBe(false);
  });
  it('accepts a venue picked from the master', () => {
    expect(validateCustomer({ ...okContact, venueId: '38', venueName: 'MID VALLEY' }, true)).toBe(true);
  });
  /* Houzs tolerates a venue that is not in the master — its projects reference
     more venues than project_venues holds — and stamps the TEXT. So must we. */
  it('accepts an unmastered venue carrying only the name', () => {
    expect(validateCustomer({ ...okContact, venueId: '', venueName: '2990s PJ' }, true)).toBe(true);
  });
  /* THE TRAP. Houzs's venue_id column is a uuid and project_venues ids are
     INTEGERS, so venueIdUuidOrNull() nulls any id we send. An order carrying
     only the id PASSES their confirm gate and is saved with a BLANK venue —
     refused would have been better, because nothing reports this. */
  it('REJECTS an id with no name — that combination saves a venue-less order', () => {
    expect(validateCustomer({ ...okContact, venueId: '38', venueName: '' }, true)).toBe(false);
  });
});

describe('validateAddress', () => {
  it('passes when addressLater', () => {
    expect(validateAddress({ ...baseForm, addressLater: true })).toBe(true);
  });
  it('requires all fields when not addressLater', () => {
    const filled = {
      ...baseForm, addressLater: false,
      fullAddress: 'X', postcode: '50480', city: 'KL', state: 'Selangor',
      buildingType: 'condo' as const,
    };
    expect(validateAddress(filled)).toBe(true);
    expect(validateAddress({ ...filled, buildingType: '' })).toBe(false);
  });
});

describe('validateEmergency', () => {
  it('fails when all three empty (compulsory since 2026-06-06)', () => {
    expect(validateEmergency(baseForm)).toBe(false);
  });
  it('fails when any one is filled but not all three', () => {
    expect(validateEmergency({ ...baseForm, emergencyName: 'X' })).toBe(false);
    expect(validateEmergency({ ...baseForm, emergencyName: 'X', emergencyRelation: 'Wife' })).toBe(false);
  });
  it('passes when all three filled', () => {
    expect(validateEmergency({
      ...baseForm,
      emergencyName: 'X', emergencyRelation: 'Wife', emergencyPhone: '012',
    })).toBe(true);
  });
});

describe('validateTargetDate', () => {
  // Fixed "today" injected so the cases stay deterministic; the prod call
  // site omits it and gets a live device-local today (no-past-dates rule).
  const TODAY = '2026-06-01';
  it('passes when "For further notice" (UFN) — both dates left open', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDateLater: true }, TODAY)).toBe(true);
  });
  it('fails with no dates at all', () => {
    expect(validateTargetDate(baseForm, TODAY)).toBe(false);
  });
  it('requires a Process Date once a delivery date is committed', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04' }, TODAY)).toBe(false);
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04', processDate: '2026-06-01' }, TODAY)).toBe(true);
  });
  it('rejects a Process Date later than the delivery date', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04', processDate: '2026-06-10' }, TODAY)).toBe(false);
  });
  it('allows Process Date equal to the delivery date', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04', processDate: '2026-06-04' }, TODAY)).toBe(true);
  });
  it('rejects a Process Date in the past (Loo 2026-06-11)', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04', processDate: '2026-05-30' }, TODAY)).toBe(false);
  });
  it('rejects a delivery date in the past (Loo 2026-06-11)', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-05-30', processDate: '2026-05-30' }, TODAY)).toBe(false);
  });
  it('allows both dates falling on today itself', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: TODAY, processDate: TODAY }, TODAY)).toBe(true);
  });
  it('defaults todayIso to the live device date when omitted', () => {
    // A pair far in the past must fail against the real clock…
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2020-01-02', processDate: '2020-01-01' })).toBe(false);
    // …while UFN stays exempt from date checks entirely.
    expect(validateTargetDate({ ...baseForm, deliveryDateLater: true })).toBe(true);
  });
  // TBC lines (Loo 2026-06-11) — open picks (fabric/gap/leg/divan) mean a
  // Processing date would 409 variants_incomplete server-side; the step must
  // force "For further notice" instead of letting the customer sign first.
  it('blocks a valid date pair while the cart has TBC lines', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDate: '2026-06-04', processDate: '2026-06-01' }, TODAY, true)).toBe(false);
  });
  it('still allows "For further notice" with TBC lines', () => {
    expect(validateTargetDate({ ...baseForm, deliveryDateLater: true }, TODAY, true)).toBe(true);
  });
});

describe('validateAddonsPayment', () => {
  it('requires paymentMethod', () => {
    expect(validateAddonsPayment(baseForm)).toBe(false);
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'transfer' })).toBe(true);
  });
});

describe('validateAddonsPayment + installment term', () => {
  it('non-installment methods need no term', () => {
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'transfer' })).toBe(true);
  });
  it('installment requires a 6/12 term', () => {
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'installment', installmentMonths: null })).toBe(false);
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'installment', installmentMonths: 12 })).toBe(true);
  });
});

describe('validateAddonsPayment + merchant provider', () => {
  it('merchant requires a GHL/HLB/MBB/PBB provider', () => {
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'merchant', merchantProvider: null })).toBe(false);
    expect(validateAddonsPayment({ ...baseForm, paymentMethod: 'merchant', merchantProvider: 'GHL' })).toBe(true);
  });
});

describe('validateConfirmPayment', () => {
  const subtotal = 2990;
  it('requires recorded, code, amount in range', () => {
    const f = { ...baseForm, paymentMethod: 'transfer' as const, amountPaid: 2990, approvalCode: '123', paymentRecorded: true, slipUploadSessionId: 'sess' };
    expect(validateConfirmPayment(f, subtotal, 0)).toBe(true);
    expect(validateConfirmPayment({ ...f, approvalCode: '' }, subtotal, 0)).toBe(false);
    expect(validateConfirmPayment({ ...f, amountPaid: 100 }, subtotal, 0)).toBe(false);
    expect(validateConfirmPayment({ ...f, paymentRecorded: false }, subtotal, 0)).toBe(false);
  });
  it('requires a slip session for every payment method', () => {
    for (const m of ['merchant', 'installment', 'transfer'] as const) {
      const f = { ...baseForm, paymentMethod: m, amountPaid: 2990, approvalCode: '123', paymentRecorded: true };
      expect(validateConfirmPayment(f, subtotal, 0)).toBe(false);
      expect(validateConfirmPayment({ ...f, slipUploadSessionId: 'sess' }, subtotal, 0)).toBe(true);
    }
  });
  it('rejects when paymentMethod is empty (defense-in-depth)', () => {
    const f: HandoverForm = {
      ...baseForm,
      paymentMethod: '',  // empty placeholder
      amountPaid: 2990,
      approvalCode: '123',
      paymentRecorded: true,
    };
    expect(validateConfirmPayment(f, 2990, 0)).toBe(false);
  });

  /* Free Item Campaign giveaway (Loo 2026-06-19) — a fully-free order (total
     RM 0) collects nothing, so NEITHER the amount-paid / 50%-deposit floor NOR
     the approval-code / payment-slip requirement may block "Continue to
     signature". Only "Confirm payment received" (paymentRecorded) stays. */
  it('a fully-free order (total RM 0) proceeds with no payment, slip or approval code', () => {
    const free = { ...baseForm, paymentMethod: 'cash' as const, amountPaid: 0, approvalCode: '', paymentRecorded: true, slipUploadSessionId: null };
    expect(validateConfirmPayment(free, 0, 0, 0)).toBe(true);
  });
  it('a free order still requires "Confirm payment received" (paymentRecorded)', () => {
    const f = { ...baseForm, paymentMethod: 'cash' as const, amountPaid: 0, approvalCode: '', paymentRecorded: false, slipUploadSessionId: null };
    expect(validateConfirmPayment(f, 0, 0, 0)).toBe(false);
  });
  it('a free order still rejects over-collection (paid > 0 against an RM 0 total)', () => {
    const f = { ...baseForm, paymentMethod: 'cash' as const, amountPaid: 50, approvalCode: '', paymentRecorded: true, slipUploadSessionId: null };
    expect(validateConfirmPayment(f, 0, 0, 0)).toBe(false);
  });

  it('the payable total INCLUDES delivery fee (goods 2990 + addon 80 + delivery 500 = 3570)', () => {
    const base = { ...baseForm, paymentMethod: 'cash' as const, approvalCode: '123', paymentRecorded: true, slipUploadSessionId: 'sess' };
    // Full payment must clear at the whole-order total (3570), not the
    // goods+addon basis (3070) which previously capped it too low.
    expect(validateConfirmPayment({ ...base, amountPaid: 3570 }, 2990, 80, 500)).toBe(true);
    // A 50% deposit floor is now half of 3570 = 1785; 1535 (half of the old
    // 3070 basis) is BELOW the floor and must be rejected.
    expect(validateConfirmPayment({ ...base, amountPaid: 1785 }, 2990, 80, 500)).toBe(true);
    expect(validateConfirmPayment({ ...base, amountPaid: 1535 }, 2990, 80, 500)).toBe(false);
  });

  /* Campaign voucher (migration 0212) — found on the first live test order,
     2026-08-13: SO of sofa 2990 + chair 990 + delivery 250 = 4230, less an
     RM 500 voucher = 3730. The step showed "must be at least RM 2,115", which
     is half of 4230 — the floor was computed on the PRE-voucher total, so the
     salesperson was asked for a deposit on money the customer isn't paying.
     ConfirmPaymentStep already subtracted the voucher; the validator did not. */
  describe('campaign voucher is deducted before the deposit floor', () => {
    const base = { ...baseForm, paymentMethod: 'cash' as const, approvalCode: '123', paymentRecorded: true, slipUploadSessionId: 'sess' };

    it('the 50% floor is half the POST-voucher total (1865), not half of 4230', () => {
      expect(validateConfirmPayment({ ...base, amountPaid: 1865 }, 3980, 0, 250, 500)).toBe(true);
      // 2115 = half of the pre-voucher total. Still allowed (it is above the
      // floor and below the ceiling) — but it must no longer be DEMANDED.
      expect(validateConfirmPayment({ ...base, amountPaid: 1864 }, 3980, 0, 250, 500)).toBe(false);
    });

    it('full payment clears at the discounted total, and over-collection is rejected', () => {
      expect(validateConfirmPayment({ ...base, amountPaid: 3730 }, 3980, 0, 250, 500)).toBe(true);
      // 4230 is the pre-voucher total — collecting it would overcharge by the
      // voucher's whole face value.
      expect(validateConfirmPayment({ ...base, amountPaid: 4230 }, 3980, 0, 250, 500)).toBe(false);
    });

    it('a voucher worth more than the order floors the total at 0, never negative', () => {
      const free = { ...base, amountPaid: 0, approvalCode: '', slipUploadSessionId: null };
      expect(validateConfirmPayment(free, 100, 0, 0, 500)).toBe(true);
    });

    it('omitting voucherTotal keeps the old behaviour for every pre-voucher caller', () => {
      expect(validateConfirmPayment({ ...base, amountPaid: 2115 }, 3980, 0, 250)).toBe(true);
      expect(validateConfirmPayment({ ...base, amountPaid: 2114 }, 3980, 0, 250)).toBe(false);
    });
  });

  /* Split payment (Loo 2026-06-06) — extras count toward the floor/ceiling
     and every extra row must be complete. */
  describe('split payment', () => {
    // transfer (not cash) so the "incomplete without proof" cases below still
    // bite — cash legs no longer require approval/slip (Loo 2026-06-18).
    const okExtra = { uid: 'test-uid-1', method: 'transfer' as const, amount: 1000, approvalCode: 'CR-1', merchantProvider: null, installmentMonths: null, slipUploadSessionId: 'ex-sess' };
    const base = {
      ...baseForm, paymentMethod: 'transfer' as const, approvalCode: '123',
      paymentRecorded: true, slipUploadSessionId: 'sess',
    };
    it('primary below 50% passes once extras lift the COLLECTED total over the floor', () => {
      // total 2990 → floor 1495. Primary 800 alone fails; +1000 transfer extra = 1800 passes.
      expect(validateConfirmPayment({ ...base, amountPaid: 800 }, 2990, 0)).toBe(false);
      expect(validateConfirmPayment({ ...base, amountPaid: 800, extraPayments: [okExtra] }, 2990, 0)).toBe(true);
    });
    it('collected total above the order total is rejected', () => {
      expect(validateConfirmPayment(
        { ...base, amountPaid: 2990, extraPayments: [okExtra] }, 2990, 0,
      )).toBe(false);
    });
    it('an incomplete extra row blocks (no approval code / missing merchant / missing term)', () => {
      expect(validateConfirmPayment(
        { ...base, amountPaid: 800, extraPayments: [{ ...okExtra, approvalCode: '' }] }, 2990, 0,
      )).toBe(false);
      expect(validateConfirmPayment(
        { ...base, amountPaid: 800, extraPayments: [{ ...okExtra, method: 'merchant', merchantProvider: null }] }, 2990, 0,
      )).toBe(false);
      expect(validateConfirmPayment(
        { ...base, amountPaid: 800, extraPayments: [{ ...okExtra, method: 'merchant', merchantProvider: 'GHL' }] }, 2990, 0,
      )).toBe(true);
      expect(validateConfirmPayment(
        { ...base, amountPaid: 800, extraPayments: [{ ...okExtra, method: 'installment', installmentMonths: null }] }, 2990, 0,
      )).toBe(false);
      expect(validateConfirmPayment(
        { ...base, amountPaid: 800, extraPayments: [{ ...okExtra, method: 'installment', installmentMonths: 12 }] }, 2990, 0,
      )).toBe(true);
    });
    it('a zero-amount primary is rejected even when extras cover the floor', () => {
      expect(validateConfirmPayment(
        { ...base, amountPaid: 0, extraPayments: [{ ...okExtra, amount: 2990 }] }, 2990, 0,
      )).toBe(false);
    });
    it('a non-cash extra payment is incomplete without its own slip (spec D4)', () => {
      const p = { uid: 'test-uid-2', method: 'transfer' as const, amount: 100, approvalCode: 'R-1',
        merchantProvider: null, installmentMonths: null, slipUploadSessionId: null };
      expect(extraPaymentComplete(p)).toBe(false);
      expect(extraPaymentComplete({ ...p, slipUploadSessionId: 'sess-1' })).toBe(true);
    });
    it('a cash extra payment is complete with no approval code or slip', () => {
      const cash = { uid: 'test-uid-3', method: 'cash' as const, amount: 100, approvalCode: '',
        merchantProvider: null, installmentMonths: null, slipUploadSessionId: null };
      expect(extraPaymentComplete(cash)).toBe(true);
    });
  });
});

/* Owner 2026-12-27: after "Update price" or a voucher the amount stayed on the old figure with
   "Full payment" lit, and the order was booked with less money than it said. */
describe('paymentForTotal', () => {
  const paying = (over: Partial<HandoverForm>): HandoverForm => ({ ...baseForm, paymentTotal: 3780, paymentPreset: 'full', amountPaid: 3780, signed: true, acknowledgedTerms: true, ...over });

  it('fills in the whole total the first time, and changes nothing while the total stays', () => {
    const first = paymentForTotal({ ...baseForm, paymentPreset: 'full', amountPaid: 0 }, 3780);
    expect(first).toMatchObject({ paymentTotal: 3780, amountPaid: 3780 });
    expect(paymentForTotal(paying({ paymentRecorded: true }), 3780)).toBeNull();
    expect(paymentForTotal(paying({ paymentTotal: NaN }), NaN)).toBeNull();
  });

  it('moves the amount of a button with the total, and the new total is signed for', () => {
    expect(paymentForTotal(paying({}), 3280)).toEqual({ paymentTotal: 3280, amountPaid: 3280, paymentRecorded: false, signed: false, acknowledgedTerms: false });
    expect(paymentForTotal(paying({ paymentPreset: 'half', amountPaid: 1890 }), 3281)).toMatchObject({ amountPaid: 1641 });
    expect(paymentForTotal(paying({ paymentPreset: 'seventy', amountPaid: 2646 }), 4780)).toMatchObject({ amountPaid: 3346 });
    expect(paymentForTotal(paying({}), 0)).toMatchObject({ amountPaid: 0 });
  });

  it('leaves an amount that was typed', () => {
    expect(paymentForTotal(paying({ paymentPreset: 'custom', amountPaid: 2000 }), 4780)).not.toHaveProperty('amountPaid');
  });

  it('never claims more than was confirmed as received: that amount stays and is confirmed again', () => {
    const got = { ...paying({ paymentRecorded: true }), ...paymentForTotal(paying({ paymentRecorded: true }), 4780) };
    expect(got).toMatchObject({ amountPaid: 3780, paymentPreset: 'custom', paymentRecorded: false, signed: false });
    expect(presetOf(got.amountPaid, 4780)).toBe('custom');
    expect(validateConfirmPayment({ ...got, paymentMethod: 'cash' }, 4780, 0)).toBe(false);
    // It does not follow what comes after either.
    expect(paymentForTotal(got, 3780)).toMatchObject({ paymentTotal: 3780 });
    expect(paymentForTotal(got, 3780)).not.toHaveProperty('amountPaid');
  });
});

describe('presetOf', () => {
  it('names the button an amount is that of', () => {
    expect([2990, 1495, 2093, 2000, 0].map((n) => presetOf(n, 2990))).toEqual(['full', 'half', 'seventy', 'custom', 'custom']);
    expect(presetOf(0, 0)).toBe('full'); // a free order
  });
});

describe('paymentProofRequired', () => {
  it('is false for a zero payment (any method)', () => {
    expect(paymentProofRequired('cash', 0)).toBe(false);
    expect(paymentProofRequired('transfer', 0)).toBe(false);
  });
  it('is false for cash at any positive amount', () => {
    expect(paymentProofRequired('cash', 1000)).toBe(false);
  });
  it('is true for a non-zero non-cash payment', () => {
    expect(paymentProofRequired('transfer', 1000)).toBe(true);
    expect(paymentProofRequired('merchant', 1)).toBe(true);
    expect(paymentProofRequired('installment', 500)).toBe(true);
  });
});

describe('validateConfirmPayment — cash needs no approval/slip', () => {
  const recorded = { ...baseForm, paymentRecorded: true };
  it('a cash payment proceeds with no approval code or slip', () => {
    expect(validateConfirmPayment({ ...recorded, paymentMethod: 'cash', amountPaid: 1000 }, 1000, 0, 0)).toBe(true);
  });
  it('a non-cash payment still requires both approval code and slip', () => {
    expect(validateConfirmPayment({ ...recorded, paymentMethod: 'transfer', amountPaid: 1000 }, 1000, 0, 0)).toBe(false);
    expect(validateConfirmPayment({ ...recorded, paymentMethod: 'transfer', amountPaid: 1000, approvalCode: 'A1' }, 1000, 0, 0)).toBe(false);
    expect(validateConfirmPayment({ ...recorded, paymentMethod: 'transfer', amountPaid: 1000, approvalCode: 'A1', slipUploadSessionId: 's1' }, 1000, 0, 0)).toBe(true);
  });
});

describe('validateSign', () => {
  it('requires signed=true AND terms acknowledged', () => {
    expect(validateSign(baseForm)).toBe(false);
    expect(validateSign({ ...baseForm, signed: true })).toBe(false);
    expect(validateSign({ ...baseForm, acknowledgedTerms: true })).toBe(false);
    expect(validateSign({ ...baseForm, signed: true, acknowledgedTerms: true })).toBe(true);
  });
});

describe('computeMinCalendarDate', () => {
  it('returns order date + 30 days in YYYY-MM-DD', () => {
    const today = new Date('2026-05-17T00:00:00');
    expect(computeMinCalendarDate(today)).toBe('2026-06-16');
  });
  it('wraps month boundary', () => {
    const lastDay = new Date('2026-05-31T00:00:00');
    expect(computeMinCalendarDate(lastDay)).toBe('2026-06-30');
  });
});

describe('computeAddonTotal', () => {
  const infos: Record<string, AddonInfo> = {
    'dispose-mattress': { kind: 'qty', price: 120, perFloorItem: 0 },
    lift: { kind: 'floors_items', price: 0, perFloorItem: 50 },
  };
  it('sums qty addons', () => {
    expect(computeAddonTotal({ 'dispose-mattress': { selected: true, expanded: true, qty: 2 } }, infos)).toBe(240);
  });
  it('sums floors_items addons (first 2 floors free)', () => {
    // max(0, 5-2) × 2 × 50 = 300
    expect(computeAddonTotal({ lift: { selected: true, expanded: true, floorsCount: 5, itemsCount: 2 } }, infos)).toBe(300);
  });
  it('floors_items returns 0 when floors <= 2', () => {
    expect(computeAddonTotal({ lift: { selected: true, expanded: true, floorsCount: 2, itemsCount: 5 } }, infos)).toBe(0);
  });
  it('ignores unselected addons', () => {
    expect(computeAddonTotal({ 'dispose-mattress': { selected: false, expanded: false, qty: 1 } }, infos)).toBe(0);
  });
  it('flat kind ignores qty (canonical: returns basePrice only)', () => {
    const flatInfos: Record<string, AddonInfo> = {
      'assemble': { kind: 'flat', price: 80, perFloorItem: 0 },
    };
    expect(computeAddonTotal({ assemble: { selected: true, expanded: true, qty: 3 } }, flatInfos)).toBe(80);
    // qty: 1 should also be 80
    expect(computeAddonTotal({ assemble: { selected: true, expanded: true, qty: 1 } }, flatInfos)).toBe(80);
  });
});

describe('firstName', () => {
  it('extracts first whitespace-delimited token', () => {
    expect(firstName('Lim Mei Hua')).toBe('Lim');
    expect(firstName('  Aisyah   Wong  ')).toBe('Aisyah');
    expect(firstName('Loo')).toBe('Loo');
    expect(firstName('')).toBe('');
  });
});
