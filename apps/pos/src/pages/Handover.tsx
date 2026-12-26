import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useCart, cartSubtotal } from '../state/cart';
import {
  usePosHandoffToSo,
  cartLinesToSoItems,
  fetchItemCodeMap,
  buildDeliveryFeeCartInputs,
  PosHandoffApiError,
  describePosHandoffError,
  soProcessingDatePayload,
  soMoneyPayload,
  type PosHandoffPayload,
} from '../lib/pos-handover-so';
import { useDeleteQuote } from '../lib/quotes';
import { useAddons, useLocalities, useDeliveryFeeConfig, useSpecialDeliveryFees, useCrossCategoryEligibility, useCrossCategoryAutoMatch, useCatalog, useSofaCombos } from '../lib/queries';
import { useMfgCatalogIndex } from '../lib/cart-display';
import { useAuth } from '../lib/auth';
import { computeSoDeliveryFee } from '@2990s/shared/pricing';
import {
  validateCustomer, validateAddress, validateEmergency, validateTargetDate,
  validateAddonsPayment, validateConfirmPayment, validateSign,
  getStepBlockers,
  computeAddonTotal,
  loadHandoverFormSnapshot, clearHandoverFormSnapshot, HANDOVER_FORM_SNAPSHOT_KEY,
  todayLocalIso,
  type HandoverForm, type AddonInfo,
} from '../lib/handover-helpers';
import { missingVariantAxes } from '@2990s/shared';
import { Topbar } from '../components/Topbar';
import { PhaseNav } from '../components/handover/PhaseNav';
import { StepFooter } from '../components/handover/StepFooter';
import { runOnce } from '../lib/run-once';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { OrderSummaryPane } from '../components/handover/OrderSummaryPane';
import { OrderSummaryDisclosure } from '../components/handover/OrderSummaryDisclosure';
import { CustomerStep } from '../components/handover/CustomerStep';
import { AddressStep } from '../components/handover/AddressStep';
import { EmergencyStep } from '../components/handover/EmergencyStep';
import { TargetDateStep } from '../components/handover/TargetDateStep';
import { AddonsPaymentStep } from '../components/handover/AddonsPaymentStep';
import { ConfirmPaymentStep } from '../components/handover/ConfirmPaymentStep';
import { Button } from '@2990s/design-system';
import { VoucherPicker, type AppliedVoucher } from '../components/handover/VoucherPicker';
import { planVoucher, type VoucherCartLine } from '../lib/voucher-apply';
import { leadModuleValueCenti } from '@2990s/shared/voucher-sofa-cap';
import { useSofaModulePrices } from '../lib/sofa-module-prices';
import { submitWithVoucher } from '../lib/voucher-submit';
import { deliveryFeeRemovalNote, planDeliveryFeeRemoval, removableDeliveryFee } from '../lib/delivery-fee-removal';
import { useStaff } from '../lib/staff';
import { useMarketingAccess } from '../lib/houzs-perms';
import { useVenues, useActiveVenue } from '../lib/so-maintenance/venues-queries';
import { SignConfirmStep } from '../components/handover/SignConfirmStep';
import type { SignaturePadHandle } from '../components/handover/SignaturePad';
import styles from './Handover.module.css';

const STEPS = [
  { phase: 1 as const, key: 'customer'  as const, label: 'Customer' },
  { phase: 1 as const, key: 'address'   as const, label: 'Address' },
  { phase: 1 as const, key: 'emergency' as const, label: 'Emergency' },
  { phase: 1 as const, key: 'target'    as const, label: 'Target date' },
  { phase: 2 as const, key: 'addons'    as const, label: 'Add-ons & payment' },
  { phase: 2 as const, key: 'confirm'   as const, label: 'Confirm payment' },
  { phase: 2 as const, key: 'sign'      as const, label: 'Sign & confirm' },
] as const;

type StepKey = typeof STEPS[number]['key'];

const empty: HandoverForm = {
  name: '', phone: '', email: '',
  salespersonId: '',
  customerType: 'NEW',
  venueId: '', venueName: '',
  addressLater: false,
  fullAddress: '', addressLine2: '',
  postcode: '', city: '', state: '', buildingType: '',
  billingSame: true,
  billingAddress: '', billingAddressLine2: '',
  billingPostcode: '', billingCity: '', billingState: '',
  emergencyName: '', emergencyRelation: '', emergencyPhone: '',
  race: '', birthday: '', gender: '',
  deliveryDate: '', deliveryDateLater: false,
  processDate: '',
  addons: {}, paymentMethod: '',
  amountPaid: 0,
  extraPayments: [],
  additionalDeliveryFee: 0,
  deliveryFeeRemoved: false,
  crossCategorySourceSo: '',
  paymentPreset: 'full', approvalCode: '',
  slipUploadSessionId: null, paymentRecorded: false,
  signed: false,
  acknowledgedTerms: false,
  installmentMonths: null,
  merchantProvider: null,
};

export const Handover = () => {
  const navigate = useNavigate();
  const auth = useAuth();
  // Name for the voucher redemption ledger — AuthUser carries only an id.
  const staff = useStaff();
  const { isMarketing } = useMarketingAccess();
  const phone = useMediaQuery('(max-width: 767px)');
  const lines = useCart((s) => s.lines);
  const clear = useCart((s) => s.clear);
  const adoptServerPrice = useCart((s) => s.adoptServerPrice);
  const sourceQuoteId = useCart((s) => s.sourceQuoteId);
  const subtotal = cartSubtotal(lines);

  // Captures the canvas signature at submit time so we persist the exact ink
  // the customer drew — the Sales Order PDF re-embeds it 1:1.
  const signatureRef = useRef<SignaturePadHandle>(null);
  // Covers the whole submit (item map, voucher claim, SO post), not just the
  // final mutation, so a double-tap cannot send twice.
  const submitInFlight = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const venuesForGate = useVenues();
  const activeVenueForGate = useActiveVenue();

  const [idx, setIdx] = useState(0);
  // Only show blockers banner AFTER user clicks Continue and validation fails.
  // Resets on step change so the new step starts clean.
  const [attempted, setAttempted] = useState(false);
  const [form, setForm] = useState<HandoverForm>(() => {
    const base = { ...empty, salespersonId: auth.user?.id ?? '' };
    const saved = loadHandoverFormSnapshot();
    if (!saved) return base;
    return {
      ...base,
      ...saved,
      // Never carry a signature/acknowledgement across attempts; never let a
      // snapshot from another login override who the salesperson is.
      signed: false,
      acknowledgedTerms: false,
      salespersonId: saved.salespersonId || base.salespersonId,
      // Old snapshots (pre-uid) won't have uid on ExtraPayment rows — assign
      // stable ids so key={p.uid} never collapses to undefined/duplicate keys.
      extraPayments: (saved.extraPayments ?? []).map((p) => ({
        ...p,
        uid: p.uid ?? Math.random().toString(36).slice(2, 10),
      })),
    };
  });
  // Snapshot every keystroke — cheap (one small JSON) and the tablet survives
  // an accidental Back / refresh mid-handover.
  useEffect(() => {
    try {
      sessionStorage.setItem(HANDOVER_FORM_SNAPSHOT_KEY, JSON.stringify(form));
    } catch { /* storage off */ }
  }, [form]);

  /* iPad: every step change starts at the top. The handover is one tall,
     document-scrolled column (no inner scroller), so after Continue the old
     scroll offset would otherwise strand the operator near the bottom of the
     new — often shorter — step (Loo 2026-06-09). Instant, both directions. */
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [idx]);
  const [serverError, setServerError] = useState<string | null>(null);
  // Phones: Complete order is in the bar wherever the page stands, and why it was refused,
  // with the way out, is at the page's end.
  useEffect(() => {
    if (phone && serverError) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [phone, serverError]);
  /* pricing_drift offer — see the catch in submitHandoffToSo. Holds the ONE
     line the server re-priced, so the salesperson can adopt Houzs's figure
     instead of being stuck behind a rejection they cannot fix from the POS
     (the tablet catalog serves no selling price for 62 sofa module SKUs). */
  const [driftFix, setDriftFix] = useState<
    { lineKey: string; itemCode: string; serverRM: number; tabletRM: number } | null
  >(null);

  /* Task #70 — Manufacturing SO handoff. The Sales Order is the single order
     system of record (Commander 2026-05-30: unify POS orders onto
     mfg_sales_orders). SO-parity cleanup (Loo 2026-06-06): the legacy
     POST /orders escape hatch + its VITE_HANDOVER_MODE build flag are GONE —
     one env var could silently reroute every POS order onto the dead retail
     schema with different validation. POST /mfg-sales-orders is the only path. */
  const handoffToSo = usePosHandoffToSo();
  const deleteQuote = useDeleteQuote();
  const addons = useAddons();
  const localities = useLocalities();
  const catalog = useCatalog();
  // The mfg-catalog index (Model + category per SKU id) drives the special-delivery
  // RuleTarget matching — same index CartContents uses for Free Item eligibility,
  // so size-variant SKUs the legacy catalog misses still resolve their Model.
  const mfgById = useMfgCatalogIndex();
  // Sofa combos → comboModulesById, the slot map a `combo`-scoped rule matches a
  // build against (mirrors CartContents + the server recompute).
  const { data: sofaCombos = [] } = useSofaCombos();
  const comboModulesById = useMemo(
    () => new Map(sofaCombos.map((cb) => [cb.id, cb.modules])),
    [sofaCombos],
  );
  const deliveryCfgQuery = useDeliveryFeeConfig();
  const specialFeesQuery = useSpecialDeliveryFees();

  // Cross-category link — debounce the typed SO number, then server-validate it
  // so the discount only applies for a REAL eligible order (no more "type
  // anything"). 350ms after typing stops, the check runs.
  const [debouncedSo, setDebouncedSo] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSo(form.crossCategorySourceSo.trim()), 350);
    return () => clearTimeout(t);
  }, [form.crossCategorySourceSo]);
  const linkCheck = useCrossCategoryEligibility(debouncedSo, form.phone.trim());

  // "Auto-match" button — scan the customer's earlier SOs and fill in the most
  // recent linkable one. notFound shows only after a press that found nothing;
  // it's cleared when a new scan starts or the SO field is edited by hand.
  const autoMatchMut = useCrossCategoryAutoMatch();
  const [autoMatchNotFound, setAutoMatchNotFound] = useState(false);
  // The not-found caption is about a specific customer — drop it if the customer
  // identity is edited on a prior step, so it can't mislabel a different customer.
  useEffect(() => setAutoMatchNotFound(false), [form.name, form.phone]);
  const runAutoMatch = () => {
    setAutoMatchNotFound(false);
    autoMatchMut.mutate(
      { name: form.name.trim(), phone: form.phone.trim() },
      {
        onSuccess: (r) => {
          if (r.found && r.docNo) setForm((f) => ({ ...f, crossCategorySourceSo: r.docNo! }));
          else setAutoMatchNotFound(true);
        },
      },
    );
  };

  const update = <K extends keyof HandoverForm>(k: K, v: HandoverForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  /* Campaign voucher (migration 0212). MUST stay above the early return below —
     hooks have to run in the same order every render.
     `voucher` holds the plan planVoucher() produced at pick time, re-derived
     whenever the cart changes, so editing the cart after applying can never
     leave a stale discount attached to the payload. */
  /* Module prices for every sofa Model in the catalog, fetched once. Must sit
     above the empty-cart return below — rules of hooks. */
  const sofaPrices = useSofaModulePrices();
  const voucherLines: VoucherCartLine[] = useMemo(
    () => lines.map((l) => {
      const isSofaBuild = l.config.kind === 'sofa';
      // config.total is per-unit WHOLE MYR; the SO ledger is sen.
      const lineTotalCenti = Math.round(l.qty * l.config.total * 100);
      /* A sofa may only carry what module row 0 can hold, because that is the
         single row the server puts the line's whole discount on. Null here (an
         unpriced module, a bundle with no cells, catalog still loading) means
         the sofa carries nothing — never that it carries everything. */
      const cfg = l.config;
      /* A line declaring an extra add-on charge is split EVENLY across its
         modules server-side (`evenSplitPrice: extraRM > 0`,
         mfg-sales-orders.ts) instead of by catalogue weight. That makes row 0
         worth build/N — knowable, so pass the flag rather than refusing. */
      const hasExtraCharge = Number((cfg as { extraAddonAmountRM?: unknown }).extraAddonAmountRM ?? 0) > 0;
      const lead = cfg.kind === 'sofa'
        ? leadModuleValueCenti({
            cells: cfg.cells,
            depth: cfg.depth ?? null,
            buildUnitPriceCenti: Math.round(cfg.total * 100),
            qty: l.qty,
            modulePrices: sofaPrices.pricesFor(cfg.productId, cfg.depth ?? null),
            evenSplitPrice: hasExtraCharge,
          })
        : null;
      return {
        key: l.key,
        qty: l.qty,
        lineTotalCenti,
        isSofaBuild,
        ...(lead != null ? { sofaLeadModuleCenti: lead } : {}),
      };
    }),
    [lines, sofaPrices],
  );
  const [voucher, setVoucher] = useState<AppliedVoucher | null>(null);
  useEffect(() => {
    if (!voucher) return;
    const fresh = planVoucher(
      {
        id: voucher.campaign.id, name: voucher.campaign.name,
        valueCenti: voucher.campaign.valueCenti, remaining: voucher.campaign.remaining,
        minPurchaseQty: voucher.campaign.minPurchaseQty, active: voucher.campaign.active,
      },
      voucherLines,
    );
    // Cart changed and the voucher no longer qualifies (or the split moved) —
    // drop or re-shape it rather than submitting yesterday's numbers.
    if (!fresh.ok) { setVoucher(null); return; }
    if (fresh.appliedCenti !== voucher.appliedCenti) {
      setVoucher({ ...voucher, discountByLineKey: fresh.discountByLineKey, appliedCenti: fresh.appliedCenti });
    }
  }, [voucherLines, voucher]);

  if (lines.length === 0) {
    return (
      <>
        <Topbar step="customer" backTo="/catalog" backLabel="Back to catalog" />
        <main className={styles.shell}>
          <p className={styles.empty}>
            Cart is empty. <Link to="/catalog">Back to catalog</Link>
          </p>
        </main>
      </>
    );
  }

  const current = STEPS[idx]!;
  const phase = current.phase;
  const isLast = idx === STEPS.length - 1;

  const addonInfos: Record<string, AddonInfo> = Object.fromEntries(
    (addons.data ?? []).map((a) => [a.id, {
      kind: a.kind, price: a.price, perFloorItem: a.perFloorItem ?? 0,
    }]),
  );
  const addonTotal = computeAddonTotal(form.addons, addonInfos);

  // Delivery fee (migrations 0029 + 0133) — Backend sets base + cross-category
  // rates; POS adds an optional additional fee at handover. Categories are the
  // cart's distinct DELIVERABLE groups (sofa/mattress/bedframe) via the SAME
  // inferItemGroup the SO handover sends as item_group, MINUS free-item-campaign
  // lines (a giveaway adds no delivery) — so the fee shown here equals the fee the
  // server charges. (The old legacy-catalog category lookup resolved to nothing in
  // production, where `products` is empty, and silently showed RM 0.)
  const productById = new Map((catalog.data ?? []).map((p) => [p.id, p]));
  /* TBC lines (Loo 2026-06-11) — items whose category-mandatory picks (fabric /
     gap / leg / divan, shared so-variant-rule) are still open. A Processing
     date would 409 variants_incomplete at the server, AFTER the customer has
     signed — so the date step forces "For further notice" while any exist.
     Plain compute (no hook): this sits below an early return. */
  const tbcItemNames = Array.from(new Set(
    cartLinesToSoItems(lines, catalog.data)
      .filter((it) => missingVariantAxes(it.itemGroup, it.variants).length > 0)
      .map((it) => it.description || it.itemCode),
  ));
  const hasTbcLines = tbcItemNames.length > 0;
  const deliveryCfg = deliveryCfgQuery.data ?? { baseFee: 0, crossCategoryFee: 0 };
  // Deliverable categories + special-delivery fees (migration 0182, #691
  // RuleTarget). Each special-delivery rule's target (model / variant /
  // compartment / combo) is matched against the cart's RuleLineInput[] with the
  // SAME shared deliveryTargetMatchesAnyLine the server runs at recompute — so
  // this previewed fee equals the fee the server persists. Free-item-campaign
  // lines are excluded (a giveaway adds no delivery).
  const { categoryIds: cartCategoryIds, specialModels: cartSpecialModels } =
    buildDeliveryFeeCartInputs(lines, productById, mfgById, specialFeesQuery.data ?? [], comboModulesById);
  // Cross-category follow-up — only when the typed SO number is server-validated
  // as eligible (exists / not cancelled / same customer / not already used). The
  // `debouncedSo === current` guard means a stale check result never applies the
  // discount while the field is mid-edit.
  const soTyped = form.crossCategorySourceSo.trim();
  const linkSettled = soTyped.length > 0 && debouncedSo === soTyped && !linkCheck.isFetching;
  const linkEligible = linkSettled && linkCheck.data?.eligible === true;
  const linkInvalid = linkSettled && linkCheck.data?.eligible === false;
  const isCrossCategoryFollowup = linkEligible;
  const deliveryFee = computeSoDeliveryFee(
    {
      categoryIds: cartCategoryIds,
      specialModels: cartSpecialModels,
      isCrossCategoryFollowup,
      additionalFee: form.additionalDeliveryFee,
    },
    { baseFee: deliveryCfg.baseFee, crossCategoryFee: deliveryCfg.crossCategoryFee },
  );
  /* Plain computes (no hooks) — these sit below the early return, same as
     tbcItemNames. The voucher HOOKS live above it. */
  const voucherTotal = voucher ? Math.round(voucher.appliedCenti / 100) : 0;
  /* Removed delivery fee — planned on every render from the live fee and cart,
     so a later link, product or voucher change moves the discount with it. When
     the products can no longer cover it, the fee is simply charged. */
  const removableFee = removableDeliveryFee(deliveryFee);
  const removalPlan = planDeliveryFeeRemoval(removableFee, voucherLines, voucher?.discountByLineKey);
  const removal = form.deliveryFeeRemoved ? removalPlan : null;
  /* Everything taken off the products: what the deposit floor and the
     full-payment ceiling must be net of. */
  const discountTotal = voucherTotal + (removal?.removedRM ?? 0);
  /* A typed SO number still being checked prices delivery at the full rate for
     a moment. The discount is built from that figure, so wait for the answer. */
  const removalPending = Boolean(removal) && soTyped.length > 0 && !linkSettled;
  const setDeliveryFeeRemoved = (removed: boolean) => {
    if (removed === Boolean(form.deliveryFeeRemoved)) return;
    // The total changes, so the payment is recorded and signed for again.
    setForm((f) => ({
      ...f,
      deliveryFeeRemoved: removed,
      ...(f.paymentPreset === 'custom' ? {} : { paymentPreset: 'full' as const, amountPaid: 0 }),
      paymentRecorded: false, signed: false, acknowledgedTerms: false,
    }));
  };
  const total = Math.max(0, subtotal + addonTotal + deliveryFee.total - discountTotal);

  /* Can this screen offer a venue at all? React Query dedupes both of these
     with CustomerStep's own calls (same keys), so this costs no extra request.
     See validateCustomer — when the answer is NO, the venue is not demanded
     here, because demanding a field the screen cannot supply would newly block
     the only people who are not blocked today. */
  const venueOfferable =
    (venuesForGate.data ?? []).length > 0 || Boolean(activeVenueForGate.data?.venueName);

  const validity: Record<StepKey, boolean> = {
    customer:  validateCustomer(form, venueOfferable),
    address:   validateAddress(form),
    emergency: validateEmergency(form),
    target:    validateTargetDate(form, todayLocalIso(), hasTbcLines),
    // Block this step when a linked SO number was typed but is invalid — the
    // server would reject the order, so catch it here with a clear message.
    addons:    validateAddonsPayment(form) && !linkInvalid && !removalPending,
    confirm:   validateConfirmPayment(form, subtotal, addonTotal, deliveryFee.total, discountTotal),
    sign:      validateSign(form) && !removalPending,
  };

  const goPrev = () => {
    setAttempted(false);
    if (idx > 0) setIdx(idx - 1);
    else navigate('/cart');
  };

  const goNext = async () => {
    const stepKey = current.key;
    if (!validity[stepKey]) {
      setAttempted(true);
      return;
    }
    if (isLast) {
      // The marketing account walks the handover but never places the order
      // (owner 2026-10-08). The button is disabled too; this is the backstop.
      if (isMarketing) return;
      await submitHandoffToSo();
      return;
    }
    setAttempted(false);
    setIdx(idx + 1);
  };

  /* Task #70 — POS handover → Backend manufacturing SO.
     Maps the HandoverForm + cart into the camelCase payload the Backend's
     POST /mfg-sales-orders endpoint expects, fires the mutation, and on
     success navigates to /handover-confirmed/:docNo. The Backend's order
     coordinator picks up the new SO from there.

     Notes:
       - The SO API runs the server-authoritative pricing recompute and
         rejects POS-tablet drift >0.5% with a `pricing_drift` 400 —
         describePosHandoffError surfaces the offending line + both figures.
       - paid (whole-MYR) becomes depositCenti (sen) on the SO header. */
  const submitHandoffToSo = () => runOnce(submitInFlight, sendHandoffToSo, setSubmitting);
  const sendHandoffToSo = async () => {
    setServerError(null);
    setDriftFix(null);
    try {
      // Resolve each cart line to its real size-specific mfg_products.code —
      // the cart stores the mfg id (`mfg-xxxx`), but the SO API validates +
      // reprices against the CODE. Without this every handover fails the
      // server's itemCode guard (unknown_item_code). Also resolves the clean
      // Model name per line for the sofa SO description ("Annsa · 1A(LHF) + …").
      const resolution = await fetchItemCodeMap(lines);
      // The voucher's per-line shares ride in as discountCenti. Only THIS call
      // gets them — the TBC probe above must stay discount-free, it only reads
      // `variants`.
      const items = cartLinesToSoItems(lines, catalog.data, resolution, removal?.discountByLineKey ?? voucher?.discountByLineKey);
      // PaymentMethod / merchant / installments — narrow the HandoverForm's
      // permissive string union to the API's value set. Empty string never
      // reaches here because validity['addons'] gates it.
      const paymentMethod = form.paymentMethod === ''
        ? undefined
        : form.paymentMethod;
      const targetDate = form.deliveryDate || undefined;
      const processDate = form.processDate || undefined;
      // Customer signature (data URL) captured on the pad — the same ink the
      // legacy path sent; now also carried onto the SO (signature_b64).
      const signatureData = signatureRef.current?.getDataUrl() || undefined;
      // Billing address — only when it differs from the delivery address. Flatten
      // the structured billing fields into the SO's single bill_to_address line.
      const billToAddress = form.billingSame
        ? undefined
        : [
            form.billingAddress,
            form.billingAddressLine2,
            [form.billingPostcode, form.billingCity].map((s) => s.trim()).filter(Boolean).join(' '),
            form.billingState,
          ].map((s) => s.trim()).filter(Boolean).join(', ') || undefined;

      const payload: PosHandoffPayload = {
        debtorName: form.name.trim(),
        ...(form.email.trim() ? { email: form.email.trim() } : {}),
        customerType: form.customerType,
        ...(form.salespersonId ? { salespersonId: form.salespersonId } : {}),
        /* Venue — the TEXT is what Houzs stores and what its confirm gate is
           really asking for; the id rides along for parity with their desktop
           New-SO form and is dropped server-side unless it is a uuid. Sending
           the id ALONE would satisfy the gate and save a blank venue. */
        ...(form.venueName.trim() ? { venue: form.venueName.trim() } : {}),
        ...(form.venueId ? { venueId: form.venueId } : {}),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        ...(form.fullAddress.trim() ? { address1: form.fullAddress.trim() } : {}),
        ...(form.addressLine2.trim() ? { address2: form.addressLine2.trim() } : {}),
        ...(form.city.trim() ? { city: form.city.trim() } : {}),
        ...(form.postcode.trim() ? { postcode: form.postcode.trim() } : {}),
        ...(form.state.trim() ? { customerState: form.state.trim() } : {}),
        ...(form.buildingType ? { buildingType: form.buildingType } : {}),
        ...(billToAddress ? { billToAddress } : {}),
        ...(form.emergencyName.trim() ? { emergencyContactName: form.emergencyName.trim() } : {}),
        ...(form.emergencyPhone.trim() ? { emergencyContactPhone: form.emergencyPhone.trim() } : {}),
        ...(form.emergencyRelation.trim()
          ? { emergencyContactRelationship: form.emergencyRelation.trim() }
          : {}),
        ...(form.race.trim() ? { customerRace: form.race.trim() } : {}),
        ...(form.birthday.trim() ? { customerBirthday: form.birthday } : {}),
        ...(form.gender.trim() ? { customerGender: form.gender.trim() } : {}),
        // target_date = customer's preference; customer_delivery_date is the
        // operational follower the Backend cascades to every line; internal_-
        // expected_dd = the factory start (Process Date). The SO API requires
        // Process + Delivery to arrive together (or neither), so we only send the
        // date trio when BOTH are present — "For further notice" sends neither.
        // TBC lines (Loo 2026-06-11): a restored form snapshot may still carry
        // dates from before the cart turned TBC — strip them so the server's
        // variants_incomplete 409 can't fire after the customer signed.
        ...(targetDate && processDate && !hasTbcLines
          ? {
              targetDate,
              customerDeliveryDate: targetDate,
              // Both spellings of the Processing Date — see soProcessingDatePayload.
              ...soProcessingDatePayload(processDate),
            }
          : {}),
        ...(signatureData ? { signatureB64: signatureData } : {}),
        ...(form.slipUploadSessionId ? { uploadSessionId: form.slipUploadSessionId } : {}),
        ...(paymentMethod ? { paymentMethod } : {}),
        ...(form.installmentMonths ? { installmentMonths: form.installmentMonths } : {}),
        ...(form.merchantProvider ? { merchantProvider: form.merchantProvider } : {}),
        ...(form.approvalCode.trim() ? { approvalCode: form.approvalCode.trim() } : {}),
        // Whole-MYR → sen, under both payload keys (see soMoneyPayload).
        ...soMoneyPayload('deposit', Math.round(form.amountPaid * 100)),
        // Split payment (Loo 2026-06-06) — only when extra transactions exist.
        // Row 1 = the primary payment fields above (also kept on the header);
        // the server then books EVERY row and sums them into the deposit.
        // Houzs reads p.amountSen and its schema REQUIRES it, so a row carrying
        // only amountCenti is rejected outright — send the pair.
        ...(form.extraPayments.length > 0 && paymentMethod
          ? {
              payments: [
                {
                  method: paymentMethod,
                  ...soMoneyPayload('amount', Math.round(form.amountPaid * 100)),
                  // Spec D4 — each row's own slip; cash legs carry none (Loo
                  // 2026-06-18), so include it only when present. The primary row
                  // reuses the order-level slip (form.slipUploadSessionId).
                  ...(form.slipUploadSessionId ? { uploadSessionId: form.slipUploadSessionId } : {}),
                  ...(form.approvalCode.trim() ? { approvalCode: form.approvalCode.trim() } : {}),
                  ...(form.merchantProvider ? { merchantProvider: form.merchantProvider } : {}),
                  ...(form.installmentMonths ? { installmentMonths: form.installmentMonths } : {}),
                },
                ...form.extraPayments.map((p) => ({
                  method: p.method,
                  ...soMoneyPayload('amount', Math.round(p.amount * 100)),
                  // Spec D4 — each extra's own slip; cash legs carry none (Loo
                  // 2026-06-18), so include it only when present.
                  ...(p.slipUploadSessionId ? { uploadSessionId: p.slipUploadSessionId } : {}),
                  ...(p.approvalCode.trim() ? { approvalCode: p.approvalCode.trim() } : {}),
                  ...(p.merchantProvider ? { merchantProvider: p.merchantProvider } : {}),
                  ...(p.installmentMonths ? { installmentMonths: p.installmentMonths } : {}),
                })),
              ],
            }
          : {}),
        // Delivery fee (migration 0133) — opt this SO into the server-recomputed
        // delivery fee + forward the optional additional fee sales keyed in.
        applyDeliveryFee: true,
        additionalDeliveryFee: form.additionalDeliveryFee,
        ...(removal ? { note: deliveryFeeRemovalNote(removal.removedRM, staff.data?.name) } : {}),
        // Cross-category follow-up link (migration 0141) — the earlier SO number.
        ...(form.crossCategorySourceSo.trim()
          ? { crossCategorySourceDocNo: form.crossCategorySourceSo.trim() }
          : {}),
        // SO-SKU spec P2 (§4.2) — selected handover add-ons (dispose / lift)
        // ride the handoff so the server books them as SERVICE SKU lines.
        // Selection only (same shape as legacy submitOrder, key renamed to
        // `id`); the server re-prices from the addons table.
        ...((): Partial<PosHandoffPayload> => {
          const addons = Object.entries(form.addons)
            .filter(([, s]) => s.selected)
            .map(([addonId, s]) => ({
              id: addonId,
              ...(s.qty !== undefined ? { qty: s.qty } : {}),
              ...(s.floorsCount !== undefined ? { floorsCount: s.floorsCount } : {}),
              ...(s.itemsCount !== undefined ? { itemsCount: s.itemsCount } : {}),
            }));
          return addons.length > 0 ? { addons } : {};
        })(),
        items,
      };

      /* Voucher bracket (migration 0212): claim the stock BEFORE submitting —
         the payload already carries the discount, so a sold-out voucher must
         stop the order. A failed order releases; a failed confirm does NOT fail
         the order, because by then the SO exists in Houzs and retrying would
         duplicate it. All three rules live in submitWithVoucher(). */
      const result = await submitWithVoucher(
        voucher
          ? {
              campaignId: voucher.campaign.id,
              appliedCenti: voucher.appliedCenti,
              ...(auth.user?.id ? { redeemedBy: auth.user.id } : {}),
              ...(staff.data?.name ? { redeemedByName: staff.data.name } : {}),
              ...(form.name.trim() ? { customerName: form.name.trim() } : {}),
              ...(form.phone.trim() ? { customerPhone: form.phone.trim() } : {}),
            }
          : null,
        () => handoffToSo.mutateAsync(payload),
        { onWarn: (m) => console.warn('[voucher]', m) },
      );
      // Consume the originating quote (if any) — mirrors submitOrder().
      if (sourceQuoteId) deleteQuote.mutate(sourceQuoteId);
      clear();
      clearHandoverFormSnapshot();
      navigate(`/handover-confirmed/${encodeURIComponent(result.docNo)}`, { replace: true });
    } catch (err) {
      if (err instanceof PosHandoffApiError) {
        // describePosHandoffError folds in reason/message AND the per-line
        // variants_incomplete offenders ("LOTTI-1A(LHF): missing legHeight")
        // so the salesperson knows WHICH line to Edit, not just an error code.
        setServerError(describePosHandoffError(err.payload));
        /* pricing_drift is the one rejection the salesperson CANNOT act on:
           "refresh and try again" never helps, because the tablet's catalog is
           missing the module prices and every retry recomputes the same wrong
           figure. The rejection does, however, carry the server's own price —
           the number Houzs would have persisted. Offer to adopt it.

           Deliberately narrow: only a pricing_drift, only when lineIdx maps to
           a real cart line, and only when the server's figure is HIGHER than
           the tablet's. A server price BELOW ours would mean adopting a
           discount nobody authorised, which is the "honest pricing" promise
           running the wrong way — leave those to a coordinator. */
        const p = err.payload;
        if (p.error === 'pricing_drift' && typeof p.lineIdx === 'number') {
          const line = lines[p.lineIdx];
          const serverRM = Math.round((p.server ?? 0) / 100);
          const tabletRM = Math.round((p.client ?? 0) / 100);
          if (line && serverRM > tabletRM && serverRM > 0) {
            setDriftFix({ lineKey: line.key, itemCode: String(p.itemCode ?? ''), serverRM, tabletRM });
          }
        }
        return;
      }
      setServerError(err instanceof Error ? err.message : 'Order submission failed');
    }
  };

  /* Adopt Houzs's price for the drifted line and send the salesperson back to
     Confirm payment. Three things must follow, in this order:
       · the cart line takes the server's per-unit price;
       · the signature is voided — the customer signed a total that no longer
         exists, and re-signing is the whole point of going back;
       · the step returns to Confirm, where the deposit floor recomputes off the
         new total (validateConfirmPayment already nets the voucher out).
     The voucher plan re-derives itself from `voucherLines` via the effect
     above, so its share moves with the price without anything here. */
  const applyDriftFix = () => {
    if (!driftFix) return;
    adoptServerPrice(driftFix.lineKey, driftFix.serverRM);
    update('signed', false);
    update('acknowledgedTerms', false);
    setServerError(null);
    setDriftFix(null);
    setAttempted(false);
    const confirmIdx = STEPS.findIndex((s) => s.key === 'confirm');
    if (confirmIdx >= 0) setIdx(confirmIdx);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void goNext();
  };

  const backToCart = (
    <Link to="/cart" className={styles.backPill} aria-label="Back to cart">
      <ArrowLeft size={14} strokeWidth={1.75} />
      <span>Back to cart</span>
    </Link>
  );

  return (
    <>
      <Topbar step="customer" backTo="/cart" backLabel="Back to cart" />
      <main className={styles.shell}>
        <form className={styles.layout} onSubmit={onSubmit}>
          <div className={styles.main}>
            {!phone && (
              <div className={styles.eyebrowRow}>
                <div className={styles.phaseEyebrow}>
                  PHASE {phase} OF 2 · {phase === 1 ? 'ADDITIONAL INFO' : 'CONFIRM & PAY'}
                </div>
                {backToCart}
              </div>
            )}

            <PhaseNav
              phase={phase}
              steps={STEPS}
              currentIdx={idx}
              onJump={(targetIdx) => { if (targetIdx <= idx) setIdx(targetIdx); }}
            />
            <div key={current.key} className={styles.stepTransition}>
            {current.key === 'customer'  && <CustomerStep  form={form} update={update} />}
            {current.key === 'address'   && <AddressStep   form={form} update={update} localities={localities.data ?? []} />}
            {current.key === 'emergency' && <EmergencyStep form={form} update={update} />}
            {current.key === 'target'    && <TargetDateStep form={form} update={update} tbcItemNames={tbcItemNames} />}
            {current.key === 'addons'    && (
              <AddonsPaymentStep
                form={form}
                update={update}
                addons={addons.data ?? []}
                linkStatus={{
                  show: soTyped.length > 0,
                  checking: soTyped.length > 0 && (debouncedSo !== soTyped || linkCheck.isFetching),
                  eligible: linkEligible,
                  message: linkInvalid ? (linkCheck.data?.message ?? 'Invalid order number.') : null,
                  debtorName: linkEligible ? (linkCheck.data?.debtorName ?? null) : null,
                }}
                autoMatch={{
                  canRun: form.name.trim().length > 0 && form.phone.trim().length > 0,
                  loading: autoMatchMut.isPending,
                  notFound: autoMatchNotFound,
                  run: runAutoMatch,
                  clear: () => setAutoMatchNotFound(false),
                }}
                deliveryFeeChoice={{
                  feeRM: removableFee,
                  removed: removal !== null,
                  canRemove: removalPlan !== null,
                  set: setDeliveryFeeRemoved,
                }}
              />
            )}
            {current.key === 'confirm'   && (
              <ConfirmPaymentStep
                form={form} update={update}
                subtotal={subtotal} addonTotal={addonTotal} deliveryFeeTotal={deliveryFee.total}
                voucherTotal={discountTotal}
                voucherSlot={<VoucherPicker lines={voucherLines} applied={voucher} onChange={setVoucher} />}
              />
            )}
            {current.key === 'sign'      && <SignConfirmStep   form={form} update={update} signatureRef={signatureRef} />}
            </div>

            {serverError && <p className={styles.error}>{serverError}</p>}
            {driftFix && (
              <div className={styles.driftFix}>
                <div className={styles.driftFixBody}>
                  <strong>HouzsERP prices {driftFix.itemCode} at RM {driftFix.serverRM.toLocaleString('en-MY')}</strong>
                  {' '}— the tablet has RM {driftFix.tabletRM.toLocaleString('en-MY')}.
                  <span className={styles.driftFixNote}>
                    This happens when the catalog is missing a module&rsquo;s price. Retrying won&rsquo;t
                    help &mdash; the tablet recomputes the same figure every time. Updating uses
                    HouzsERP&rsquo;s price, which is what the order would have been booked at anyway.
                    The customer will need to sign again.
                  </span>
                  <span className={styles.driftFixNote}>
                    Worth telling an admin to record RM{' '}
                    {(driftFix.serverRM - driftFix.tabletRM).toLocaleString('en-MY')} against the
                    missing module, so this stops happening on every sale of this Model.
                  </span>
                </div>
                <Button variant="secondary" onClick={applyDriftFix}>
                  Update price &amp; review payment
                </Button>
              </div>
            )}

            {/* Phones: at the end of the page. The first step has it in the bar. */}
            {phone && idx > 0 && backToCart}

            <StepFooter
              isFirst={idx === 0}
              currentKey={current.key}
              valid={validity[current.key]}
              submitting={submitting}
              paymentRecorded={form.paymentRecorded}
              blockers={[
                ...getStepBlockers(current.key, form, subtotal, addonTotal, deliveryFee.total, hasTbcLines, discountTotal),
                ...(removalPending ? ['Still checking the previous SO number'] : []),
              ]}
              attempted={attempted}
              onPrev={goPrev}
              onNext={goNext}
              onRecordPayment={() => update('paymentRecorded', true)}
              orderBlocked={isMarketing}
            />
          </div>

          <OrderSummaryDisclosure total={total}>
          <OrderSummaryPane
            mode="form"
            lines={lines}
            form={form}
            subtotal={subtotal}
            addonTotal={addonTotal}
            deliveryFee={deliveryFee}
            voucherTotal={voucherTotal}
            deliveryFeeRemoved={removal?.removedRM ?? 0}
            {...(voucher ? { voucherLabel: voucher.campaign.name } : {})}
            total={total}
          />
          </OrderSummaryDisclosure>
        </form>
      </main>
    </>
  );
};
