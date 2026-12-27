import { useEffect, useRef } from 'react';
import { todayLocalIso, type HandoverForm } from '../../lib/handover-helpers';
import { useAllStaff } from '../../lib/staff';
import { SO_ATTRIBUTE_OTHER, useHasPerm } from '../../lib/houzs-perms';
import { useSoDropdownValues } from '../../lib/so-maintenance/so-dropdown-options-queries';
import { useVenues, useActiveVenue } from '../../lib/so-maintenance/venues-queries';
import { Field } from './Field';
import { CountryPhoneInput } from '../CountryPhoneInput';
import { CustomerNameSearch } from '../CustomerNameSearch';
import {
  useCustomerNameSearch,
  matchCustomerIdentity,
  type CustomerSearchHit,
} from '../../lib/customer-search';
import styles from '../../pages/Handover.module.css';
import { RACE_OPTIONS, GENDER_OPTIONS } from '@2990s/shared';

/* Shown until /so-dropdown-options loads — mirrors the seeded customer_type
   rows (values 'NEW' / 'EXISTING', the vocabulary the Backend SO pages use). */
const CUSTOMER_TYPE_FALLBACK = [
  { value: 'NEW', label: 'New customer' },
  { value: 'EXISTING', label: 'Existing customer' },
];

export const CustomerStep = ({
  form, update,
}: {
  form: HandoverForm;
  update: <K extends keyof HandoverForm>(k: K, v: HandoverForm[K]) => void;
}) => {
  const staff = useAllStaff({ onlySales: true });
  const customerTypes = useSoDropdownValues('customer_type', CUSTOMER_TYPE_FALLBACK);
  /* Loo 2026-06-05 — a salesperson can only create orders under their own account.
     Whoever Houzs lets book for a colleague gets the list (owner 2026-12-25). */
  const lockedToSelf = !useHasPerm(SO_ATTRIBUTE_OTHER);

  /* Returning-customer pick (Loo 2026-06-06) — autofill EVERYTHING the
     snapshot carries: contact here, plus the Address step's fields and the
     Emergency step's contact (Loo 2026-06-12) so the salesperson doesn't
     re-key them. All editable after. (Customer type is NOT copied — it's
     auto-derived below from whether the identity is recognised, per Loo's
     follow-up the same day.) */
  const pickCustomer = (h: CustomerSearchHit) => {
    update('name', h.debtorName);
    if (h.phone) update('phone', h.phone);
    if (h.email) update('email', h.email);
    if (h.address1) update('fullAddress', h.address1);
    if (h.address2) update('addressLine2', h.address2);
    if (h.city) update('city', h.city);
    if (h.postcode) update('postcode', h.postcode);
    if (h.customerState) update('state', h.customerState);
    if (h.buildingType) update('buildingType', h.buildingType);
    if (h.emergencyContactName) update('emergencyName', h.emergencyContactName);
    if (h.emergencyContactPhone) update('emergencyPhone', h.emergencyContactPhone);
    if (h.emergencyContactRelationship) update('emergencyRelation', h.emergencyContactRelationship);
    if (h.race) update('race', h.race);
    if (h.birthday) update('birthday', h.birthday);
    if (h.gender) update('gender', h.gender);
  };

  /* Customer type is AUTO-SEEDED but user-overridable (Loo 2026-07-22 —
     previously read-only). Live (name, phone) pair is checked against the
     customer list — both matching → EXISTING, anything else → NEW. The
     derived value seeds the select on entry AND continues to auto-follow
     name/phone edits until the operator makes a manual pick, at which point
     `userTouched` locks the manual value in place. React Query dedupes the
     lookup with the name dropdown's own search (same key), so no extra
     network. */
  const identitySearch = useCustomerNameSearch(form.name, true);
  const matched = matchCustomerIdentity(identitySearch.data, form.name, form.phone);
  const derivedType = matched ? 'EXISTING' : 'NEW';
  const userTouched = useRef(false);
  useEffect(() => {
    if (userTouched.current) return;
    if (form.customerType !== derivedType) update('customerType', derivedType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [derivedType]);

  /* VENUE (2026-08-25) — where this order was sold. Houzs will not CONFIRM an
     order without one, and this screen used to have nowhere to supply it, so
     the order died at "Complete order" with a demand the salesperson could not
     meet from any screen they had.

     Two sources, in this order:
       1. What Houzs already resolved for this person today (the running
          exhibition, else their parked Showroom). Pre-selected, still editable —
          a rep sent to a different hall must be able to say so.
       2. The venue master, picked by hand. This is the NORMAL path between
          fairs: on 2026-08-25, zero exhibitions were running and 83 of 90 staff
          resolved nothing automatically.

     A resolved venue that is NOT in the master (Houzs tolerates that — its
     projects reference more venues than the master holds) still seeds the field
     as free TEXT, and is kept as an extra option so selecting nothing else
     cannot silently drop it. */
  const venues = useVenues();
  const activeVenue = useActiveVenue();
  const venueSeeded = useRef(false);
  useEffect(() => {
    if (venueSeeded.current) return;
    if (form.venueName.trim() || form.venueId) { venueSeeded.current = true; return; }
    const a = activeVenue.data;
    if (!a?.venueName) return;
    venueSeeded.current = true;
    update('venueName', a.venueName);
    if (a.venueId) update('venueId', a.venueId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVenue.data]);

  /* The seeded venue is unmastered when it has a name but no master id. Kept as
     its own option so the select can SHOW it; picking anything else replaces it. */
  const unmasteredVenue =
    form.venueName.trim() && !form.venueId
    && !(venues.data ?? []).some((v) => v.name === form.venueName)
      ? form.venueName
      : null;

  /** Is the venue on screen still the one Houzs resolved? */
  const stillAutoVenue =
    !!activeVenue.data?.venueName
    && activeVenue.data.venueName === form.venueName;

  /* Same question validateCustomer is asked in Handover.tsx: can this screen
     actually offer a venue? Recomputed rather than passed so the LABEL cannot
     drift from the gate — an asterisk on a field the operator has no way to
     fill is a lie the step would then refuse to explain. */
  const venueOfferable =
    (venues.data ?? []).length > 0 || Boolean(activeVenue.data?.venueName);

  return (
    <section className={styles.stepBody}>
      <h2 className={styles.stepTitle}>Customer additional info</h2>
      <p className={`${styles.stepLead} ${styles.notOnPhones}`}>
        Ask the customer to check their details. The items in your cart are ready for this order.
      </p>

      <div className="fieldRow">
        <Field label="Full name *">
          <CustomerNameSearch
            required
            autoFocus
            value={form.name}
            onChange={(v) => update('name', v)}
            onPick={pickCustomer}
          />
        </Field>
        <Field label="Phone *">
          <CountryPhoneInput
            required
            value={form.phone}
            onChange={(next) => update('phone', next)}
          />
        </Field>
      </div>

      <Field label="Email *">
        <input
          type="email"
          required
          value={form.email}
          onChange={(e) => update('email', e.target.value)}
          autoComplete="email"
          placeholder="customer@example.com — for receipt & order updates"
        />
      </Field>

      <div className="fieldRow">
        <Field label="Salesperson">
          <select
            value={form.salespersonId}
            onChange={(e) => update('salespersonId', e.target.value)}
            disabled={staff.isLoading || lockedToSelf}
          >
            {staff.isLoading && <option value="">Loading…</option>}
            {(staff.data ?? [])
              .filter((s) => !lockedToSelf || s.id === form.salespersonId)
              .map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
          </select>
        </Field>
        <Field label={venueOfferable ? 'Venue *' : 'Venue'}>
          <select
            value={form.venueId || (unmasteredVenue ? `text:${unmasteredVenue}` : '')}
            disabled={venues.isLoading}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) { update('venueId', ''); update('venueName', ''); return; }
              if (v.startsWith('text:')) { update('venueId', ''); update('venueName', v.slice(5)); return; }
              update('venueId', v);
              update('venueName', (venues.data ?? []).find((r) => r.id === v)?.name ?? '');
            }}
          >
            <option value="">{venues.isLoading ? 'Loading…' : '— select venue —'}</option>
            {unmasteredVenue && (
              <option value={`text:${unmasteredVenue}`}>{unmasteredVenue}</option>
            )}
            {(venues.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <p className={styles.signCaption} style={{ marginTop: 4 }}>
            {/* The provenance line is true only while the pick IS the resolved
                venue — once the operator changes it, saying where it "came
                from" would describe a value no longer on screen. */}
            {!stillAutoVenue
              ? 'Where this order was sold. Required before the order can be placed.'
              : activeVenue.data?.source === 'PMS' && activeVenue.data.projectName
                ? `Filled in from ${activeVenue.data.projectName} — change it if you are somewhere else`
                : activeVenue.data?.source === 'SHOWROOM'
                  ? 'Filled in from your showroom — change it if you are somewhere else'
                  : 'Where this order was sold. Required before the order can be placed.'}
          </p>
        </Field>
      </div>

      <div className="fieldRow">
        <Field label="Customer type (auto)">
          <select
            value={form.customerType}
            onChange={(e) => {
              userTouched.current = true;
              update('customerType', e.target.value);
            }}
            title={matched
              ? `Matched ${matched.debtorName} (${matched.phone ?? 'no phone'}) — last order ${matched.lastDocNo}`
              : 'No matching customer for this name + phone — recorded as a new customer'}
          >
            {customerTypes.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <p className={styles.signCaption} style={{ marginTop: 4 }}>
            {userTouched.current
              ? 'Manual override — auto-detect paused for this order'
              : matched
                ? `Recognised — last order ${matched.lastDocNo}`
                : 'Auto-detected from past orders (name + phone) — override anytime'}
          </p>
        </Field>
      </div>

      <div className="fieldRow">
        <Field label="Race *">
          <select value={form.race} required onChange={(e) => update('race', e.target.value)}>
            <option value="">— select —</option>
            {RACE_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Gender *">
          <select value={form.gender} required onChange={(e) => update('gender', e.target.value)}>
            <option value="">— select —</option>
            {GENDER_OPTIONS.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </Field>
      </div>

      <div className="fieldRow">
        <Field label="Birthday *">
          <input
            type="date"
            value={form.birthday}
            required
            min="1924-01-01"
            max={todayLocalIso()}
            onChange={(e) => update('birthday', e.target.value)}
          />
        </Field>
      </div>
    </section>
  );
};
