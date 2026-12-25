// ----------------------------------------------------------------------------
// A customer the POS knows from an earlier order (Houzs: GET /mfg-sales-orders/customer-search).
// Pure, so that the handover and the AI Connector (owner 2026-12-25) recognise the same one.
// ----------------------------------------------------------------------------

/** One dedup'd customer identity, carrying the NEWEST order's snapshot. */
export interface CustomerSearchHit {
  debtorName: string;
  phone: string | null;
  email: string | null;
  customerType: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  postcode: string | null;
  customerState: string | null;
  buildingType: string | null;
  /* The trio travels as a unit — the server coalesces emergency contact per
     GROUP (newest order carrying any of the three wins all three), never
     mixing one order's name with another's phone. */
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship: string | null;
  /* Marketing demographics from the customers table (by the newest order's
     customer_id, server-side). Prefilled into the Customer step on a pick. */
  customerId: string | null;
  race: string | null;
  birthday: string | null;
  gender: string | null;
  lastDocNo: string;
  lastOrderAt: string;
}

/** Same-customer test against the 0144 identity rule: lower(trim(name)) must
 *  match AND the phone must be the same number. Phones compare on digits with
 *  suffix tolerance (form may hold "16 616 4727" while storage is E.164
 *  "+60166164727" — same number, different prefix shape); both sides must be
 *  ≥8 digits so a fragment can't fake a match. Same phone + different name =
 *  a DIFFERENT customer, per the rule. */
const digits = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '');

const samePhone = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const da = digits(a); const db = digits(b);
  if (da.length < 8 || db.length < 8) return false;
  return da === db || da.endsWith(db) || db.endsWith(da);
};

export const matchCustomerIdentity = (
  hits: CustomerSearchHit[] | undefined,
  name: string,
  phone: string,
): CustomerSearchHit | null => {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return (hits ?? []).find(
    (h) => h.debtorName.trim().toLowerCase() === n && samePhone(h.phone, phone),
  ) ?? null;
};
