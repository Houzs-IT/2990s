import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  ShieldCheck,
  Inbox,
  Send,
  CheckCircle2,
  MapPin,
  Calendar,
  Clock,
  X,
  Package,
  Save,
  ArrowRight,
  Circle,
  Check,
  Delete,
  Receipt,
  Store,
  Loader2,
  FileText,
  Search,
  ChevronLeft,
  ChevronRight,
  Users,
  Pencil,
  Plus,
  ExternalLink,
} from 'lucide-react';
import { IconButton } from '@2990s/design-system';
import { groupSoLinesForDisplay, sortSoLinesByGroupRank } from '@2990s/shared/so-line-display';
import { splitSofaCode } from '@2990s/shared';
import { REQUIRED_VARIANT_AXES_BY_CATEGORY } from '@2990s/shared/so-variant-rule';
import { PAYMENT_METHOD_CODES } from '@2990s/shared/payment-methods';
import { meetsProceedGate } from '@2990s/shared/order-rules';
import { getSoEditScope } from '../lib/so-edit-scope';
import { paymentProofRequired } from '../lib/handover-helpers';
import { soProcessingDatePayload } from '../lib/pos-handover-so';
import { useAuth } from '../lib/auth';
import { authedFetch as apiAuthedFetch, authedFetchRaw, posApiBase } from '../lib/apiClient';
import { readMoney, readMoneyMyr, readPaidTotal, senToMyr } from '../lib/houzs-money-keys';
import { soMoneyPayload } from '../lib/pos-handover-so';
import { Topbar } from '../components/Topbar';
import { HeaderButton } from '../components/phone/HeaderButton';
import { MessageProvider, useMessage } from '../components/phone/Message';
import { LeaveGuard } from '../components/phone/LeaveGuard';
import { OrderTabs, StillNeeds, type OrderCheck, type OrderTab } from '../components/orders/OrderTabs';
import { CountryPhoneInput } from '../components/CountryPhoneInput';
import { SlipUploadStep } from '../components/SlipUploadStep';
import { TbcLineEditor, type TbcEditTarget } from '../components/TbcLineEditor';
import {
  MERCHANT_FALLBACK,
  INSTALLMENT_FALLBACK,
  parseTermMonths,
} from '../components/handover/AddonsPaymentStep';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalities, useSalesStats } from '../lib/queries';
import { swapDepthOf } from '../lib/sofa-swap-seed';
import {
  placeOptionGroups,
  placeParams,
  type SalesPlaceEntry,
  type SalesPlacePick,
} from '../lib/sales-place';
import { hiddenOrderCount } from '../lib/order-board-counts';
import {
  usePaymentMethodLabels,
  useSoDropdownValues,
} from '../lib/so-maintenance/so-dropdown-options-queries';
import { useStaff, useSalesStaff } from '../lib/staff';
import { SO_REMOVE_PROCESSING_DATE, useCanViewAllSales, useHasPerm } from '../lib/houzs-perms';
import { salespersonPicker, type SalespersonOption } from '../lib/salesperson-picker';
import { useInactiveSellers } from '../lib/inactive-sellers';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useToday } from '../hooks/useToday';
import { launchHouzsSso, canLaunchHouzs } from '../lib/houzs-sso';
import { lockScopeOf, loginFailureMessage, tooManyMessage } from '../lib/houzs-login';
import { saveProblemMessages } from '../lib/so-problems';
import styles from './OrderStatus.module.css';

const PIN_LEN = 6;
// Scoped by user.id so a fresh login on the same tablet re-prompts for PIN
// instead of inheriting the previous user's unlocked state.
const SESSION_KEY_PREFIX = 'pos-orders-unlocked-v2:';

// mfg_so_status enum. The 3-column board buckets these (see LANES).
// ON_HOLD / CANCELLED are excluded server-side, so the board never sees them.
type SoStatus =
  /* Houzs treats DRAFT as "not a real order" everywhere that counts — it is
     excluded from their MTD figures and earns no commission
     (scm/shared/hr-commission.ts COMMISSION_EXCLUDED_STATUSES). GET /mine
     excludes it too, so one should not normally reach this board. It is listed
     anyway because the status arrives as untyped JSON: if that filter is ever
     relaxed, an unlisted status silently fell through laneIdFor into 'Proceed'
     and rendered as locked-and-with-the-coordinator. */
  | 'DRAFT'
  | 'CONFIRMED'
  | 'IN_PRODUCTION'
  | 'READY_TO_SHIP'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'INVOICED'
  | 'CLOSED'
  | 'ON_HOLD'
  | 'CANCELLED';

interface OrderItem {
  qty: number;
  lineTotal: number;
  productName: string | null;
  productImage: string | null;
  remark: string | null;
  /** TBC fill-in (Loo 2026-06-11) — the line's edit target when this row may
   *  be completed from the drawer (own CONFIRMED order, not a SERVICE / PWP
   *  line, API new enough to send line ids). null = read-only row. */
  edit: TbcEditTarget | null;
}

interface MyOrderRow {
  id: string;
  placedAt: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerCity: string | null;
  customerAddress: string | null;
  customerAddressLine2: string | null;
  customerPostcode: string | null;
  customerState: string | null;
  total: number;
  subtotal: number;
  addonTotal: number;
  paid: number;
  status: SoStatus;
  proceededAt: string | null;
  deliveryDate: string | null;
  processingDate: string | null;
  deliverySlot: string | null;
  paymentMethod: string | null;
  approvalCode: string | null;
  notes: string | null;
  staffName: string | null;
  staffInitials: string | null;
  pieces: number;
  firstImage: string | null;
  items: OrderItem[];
}

// Shape of one Sales Order row from GET /mfg-sales-orders/mine.
interface MineSoRow {
  doc_no: string;
  debtor_name: string | null;
  phone: string | null;
  email: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  postcode: string | null;
  customer_state: string | null;
  customer_delivery_date: string | null;
  /** The Processing Date, under BOTH column spellings — Houzs migration 0286
   *  renamed internal_expected_dd → processing_date, so a live row answers on
   *  the second and only the second. Reading the old one alone left every SO
   *  in this list with a blank Processing Date, which unlocked the fields the
   *  passed-date lock exists to lock. */
  internal_expected_dd: string | null;
  processing_date: string | null;
  status: SoStatus;
  payment_method: string | null;
  approval_code: string | null;
  note: string | null;
  so_date: string | null;
  created_at: string;
  proceeded_at: string | null;
  total_revenue_centi: number | null;
  line_count: number | null;
  paid_centi_total: number | null;
  items: Array<{
    /** Optional — an older deployed API may not send these yet; the TBC
     *  editor only renders when id is present. */
    id?: string;
    item_group?: string | null;
    unit_price_centi?: number | null;
    discount_centi?: number | null;
    item_code: string;
    description: string | null;
    qty: number | null;
    total_centi: number | null;
    variants: unknown;
    remark?: string | null;
  }> | null;
}

/* ─── Period model (My-orders toolbar) ───────────────────────────────────
   The board + the two KPI cards display ONE selected period — either a whole
   calendar month (◀ June 2026 ▶) or a from–to date range. Search is separate:
   a non-empty search query ignores the period and looks across all dates. */
type Period =
  | { mode: 'month'; year: number; month0: number }
  | { mode: 'range'; from: string; to: string }; // YYYY-MM-DD ('' = open)

const pad2 = (n: number) => String(n).padStart(2, '0');

/** The calendar month a Malaysian day (`YYYY-MM-DD`) is in. */
const monthPeriodOf = (today: string): Period =>
  ({ mode: 'month', year: Number(today.slice(0, 4)), month0: Number(today.slice(5, 7)) - 1 });

/** Period → MY-local YYYY-MM-DD window (`to` inclusive) the API expects. */
const periodToWindow = (p: Period): { from: string | null; to: string | null } => {
  if (p.mode === 'range') return { from: p.from || null, to: p.to || null };
  const lastDay = new Date(Date.UTC(p.year, p.month0 + 1, 0)).getUTCDate();
  return {
    from: `${p.year}-${pad2(p.month0 + 1)}-01`,
    to: `${p.year}-${pad2(p.month0 + 1)}-${pad2(lastDay)}`,
  };
};

/** Stable cache-key fragment for a period. */
const periodKey = (p: Period): string =>
  p.mode === 'month' ? `m:${p.year}-${p.month0}` : `r:${p.from}_${p.to}`;

const monthName = (year: number, month0: number): string =>
  new Intl.DateTimeFormat('en-MY', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month0, 1)));

const useMyOrders = (period: Period, search: string, salesperson: string | null, place: string | null, enabled = true) =>
  useQuery({
    enabled,
    // Search ignores the period and the place (global lookup); otherwise key by
    // both so each month / range / place caches on its own. salesperson scopes
    // the whole board (owner-tier only; ignored server-side for everyone else).
    queryKey: [
      'my-orders',
      salesperson ?? 'self',
      search.trim() ? `q:${search.trim()}` : `p:${periodKey(period)}|${place ?? ''}`,
    ],
    // Reads the salesperson's own Backend Sales Orders via the API (the board
    // is unified onto mfg_sales_orders; the legacy retail `orders` table is no
    // longer used here). salesperson_id filtering + CANCELLED/ON_HOLD exclusion
    // happen server-side in GET /mfg-sales-orders/mine.
    queryFn: async (): Promise<MyOrderRow[]> => {
      const params = new URLSearchParams();
      const q = search.trim();
      if (q) {
        params.set('q', q);
      } else {
        const { from, to } = periodToWindow(period);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        // The cards' pick, by the same rule (lib/sales-place.ts).
        for (const [key, value] of Object.entries(placeParams(place))) params.set(key, value);
      }
      if (salesperson) params.set('salesperson', salesperson);
      const qs = params.toString();
      const body = await apiAuthedFetch<{ salesOrders: MineSoRow[] }>(
        `/mfg-sales-orders/mine${qs ? `?${qs}` : ''}`,
      );
      return (body.salesOrders ?? []).map((r): MyOrderRow => {
        /* Loo 2026-06-05 — fold per-module sofa SKU lines (variants.buildKey
           groups from the P3 split) into ONE Model row with the combined
           price, matching the customer-facing SO print. Lines without a
           buildKey (legacy SOs, services, bedframes…) pass through 1:1. */
        const items: OrderItem[] = groupSoLinesForDisplay(
          /* Priority lines (Loo 2026-06-12): mains first, services last —
             same rank order as the customer print + Backend PDF. */
          sortSoLinesByGroupRank(r.items ?? [], (l) => l.item_group),
        ).map((g) => {
          /* TBC fill-in (Loo 2026-06-11) — SERVICE lines (fees / add-on SKUs)
             stay read-only; an older API without line ids hides the editor.
             PWP reward lines ARE editable (Loo 2026-06-12 — their TBC picks
             must be completable too; the server's delta pricing never touches
             the granted base) but they can't swap products (voucher binding). */
          const lead = g.lines[0]!;
          /* Edit target = the build's CARRIER row (lowest cellIndex — where
             the create path stamped discount + breakdown columns), NOT the
             display-walk lead: on SOs booked before 2026-06-12 they differ,
             and tbc-update rewrites the breakdown columns on whichever line
             it is pointed at — pointing it elsewhere would leave them
             populated on TWO rows of one build. */
          const cellIndexOf = (l: (typeof g.lines)[number]): number => {
            const v = l.variants as Record<string, unknown> | null;
            const idx = v && typeof v === 'object' ? (v as { cellIndex?: unknown }).cellIndex : undefined;
            return typeof idx === 'number' && Number.isFinite(idx) ? idx : Number.MAX_SAFE_INTEGER;
          };
          const target = g.kind === 'sofa-build'
            ? [...g.lines].sort((x, y) => cellIndexOf(x) - cellIndexOf(y))[0]!
            : lead;
          const targetVariants = (target.variants ?? {}) as Record<string, unknown>;
          const editableLine =
            target.id != null &&
            String(target.item_group ?? '') !== 'service' &&
            !String(target.item_code).startsWith('SVC-');
          /* Sofa exchange context (Loo 2026-06-12): the build's combined total
             feeds the configurator's floor-rule preview; the current cells
             (module code from the split line's SKU + x/y/rot) seed the canvas
             on "Change to Same Model". */
          const buildTotalCenti = g.kind === 'sofa-build' && g.display
            ? g.display.totalCenti
            : readMoney(lead, 'total');
          const buildCells = g.kind === 'sofa-build'
            ? g.lines
                .map((l) => {
                  const lv = (l.variants ?? {}) as Record<string, unknown>;
                  return {
                    moduleId: splitSofaCode(l.item_code).sizeCode || l.item_code,
                    x: typeof lv.x === 'number' ? lv.x : 0,
                    y: typeof lv.y === 'number' ? lv.y : 0,
                    rot: typeof lv.rot === 'number' ? lv.rot : 0,
                    ...(swapDepthOf(lv) ? { depth: swapDepthOf(lv) } : {}),
                    cellIndex: typeof lv.cellIndex === 'number' ? lv.cellIndex : 0,
                  };
                })
                .sort((a, b) => a.cellIndex - b.cellIndex)
                .map(({ cellIndex: _i, ...c }) => c)
            : undefined;
          const edit: TbcEditTarget | null = editableLine
            ? {
                itemId: target.id!,
                itemCode: target.item_code,
                itemGroup: String(target.item_group ?? 'others'),
                qty: target.qty ?? 1,
                unitPriceCenti: readMoney(target, 'unit_price'),
                discountCenti: readMoney(target, 'discount'),
                variants: targetVariants,
                isSofaBuild: g.kind === 'sofa-build',
                isPwp: Boolean(targetVariants.pwp),
                buildTotalCenti,
                ...(buildCells ? { buildCells } : {}),
              }
            : null;
          return g.kind === 'sofa-build' && g.display
            ? {
                qty: g.display.qty,
                lineTotal: Math.round(g.display.totalCenti / 100),
                productName: g.display.description,
                productImage: null,
                remark: g.display.remark,
                edit,
              }
            : {
                qty: lead.qty ?? 0,
                lineTotal: readMoneyMyr(lead, 'total'),
                productName: lead.description ?? lead.item_code,
                productImage: null,
                remark: lead.remark ?? null,
                edit,
              };
        });
        const total = readMoneyMyr(r, 'total_revenue');
        return {
          id: r.doc_no,
          placedAt: r.created_at,
          customerName: r.debtor_name ?? '',
          customerPhone: r.phone ?? null,
          customerEmail: r.email ?? null,
          customerCity: r.city ?? null,
          customerAddress: r.address1 ?? null,
          customerAddressLine2: r.address2 ?? null,
          customerPostcode: r.postcode ?? null,
          customerState: r.customer_state ?? null,
          // No separate subtotal on the SO — the total stands in for it; add-ons
          // ride inside the line totals so there's no separate add-on bucket.
          subtotal: total,
          addonTotal: 0,
          total,
          paid: senToMyr(readPaidTotal(r)),
          status: r.status,
          proceededAt: r.proceeded_at ?? null,
          deliveryDate: r.customer_delivery_date ?? null,
          processingDate: r.processing_date ?? r.internal_expected_dd ?? null,
          deliverySlot: null,
          paymentMethod: r.payment_method ?? null,
          approvalCode: r.approval_code ?? null,
          notes: r.note ?? null,
          // The salesperson is the viewer — no per-order staff badge needed.
          staffName: null,
          staffInitials: null,
          pieces: r.line_count ?? items.reduce((s, it) => s + it.qty, 0),
          firstImage: null,
          items,
        };
      });
    },
    staleTime: 10_000,
    // Fallback to a poll if Supabase Realtime is blocked on the tablet network.
    refetchInterval: 30_000,
  });

// (P4.3) no-op — polling replaces the `my-orders-so` realtime channel. The
// useMyOrders query already carries refetchInterval: 30_000 (Houzs has no
// realtime), so the board refetches on that cadence. Kept exported so OrderBoard
// stays unchanged.
const useMyOrdersRealtime = () => {
  /* no-op */
};

/* ─── Drawer-action error legibility (Loo 2026-06-11) ────────────────────
   Save / Proceed PATCHes used to dump the raw 409 JSON into the foot strip
   ("{"error":"variants_incomplete","offenders":[…]}"), which told a
   salesperson nothing. authedFetch keeps the parsed body on the error and
   describeSoActionError turns the known shapes into one plain sentence. */
class SoApiError extends Error {
  status: number;
  payload: Record<string, unknown> | null;
  constructor(status: number, payload: Record<string, unknown> | null) {
    super(String(payload?.reason ?? payload?.message ?? payload?.error ?? `Request failed (${status})`));
    this.status = status;
    this.payload = payload;
  }
}

/* Canonical axis key → human label across every category (divanHeight →
   "Divan Height", fabricCode → "Fabrics", …) from the shared rule. */
const VARIANT_AXIS_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(REQUIRED_VARIANT_AXES_BY_CATEGORY).flat().map((a) => [a.key, a.label]),
);

const describeSoActionError = (e: unknown, isPhone = false): string => {
  if (!(e instanceof SoApiError)) return e instanceof Error ? e.message : 'Request failed';
  const p = e.payload ?? {};
  const err = String(p.error ?? '');
  if (err === 'variants_incomplete') {
    const offenders = (p.offenders as Array<{ itemCode?: string; missing?: string[] }> | undefined) ?? [];
    const detail = offenders
      .map((o) => `${o.itemCode ?? 'item'} still needs ${(o.missing ?? []).map((k) => VARIANT_AXIS_LABELS[k] ?? k).join(', ')}`)
      .join('; ');
    return `Some items have picks the customer hasn't confirmed yet — ${detail}. `
      + `Tap the pencil on that item ${isPhone ? 'in Items' : 'above'} to complete them, then set the dates and Proceed.`;
  }
  if (err === 'so_version_conflict' || err === 'so_version_required') {
    return 'Someone else changed this order just now. Close this order, open it again and retry.';
  }
  if (err === 'so_total_below_original') {
    return 'Changes cannot reduce the bill below the original sales order total.';
  }
  if (err === 'processing_delivery_must_pair') {
    return 'Processing and Delivery dates must be set together (or both left empty).';
  }
  if (err === 'processing_date_unpaid') {
    return 'A processing date can only be set once at least 30% of the order total is paid. Record the deposit first, then set the dates.';
  }
  if (err === 'so_locked_processing') {
    return 'The processing date has passed — dates and items are locked. Customer, address and payment can still be updated.';
  }
  if (err === 'processing_date_remove_forbidden') {
    return 'Only a Super Admin can remove the processing date. Ask a Super Admin to clear it.';
  }
  if (err === 'so_identity_locked') {
    return 'This order already has a delivery order / invoice — customer and address are locked. Payment can still be updated.';
  }
  const reason = p.reason ?? p.message;
  const problems = saveProblemMessages(e.payload);
  // One line per problem under the sentence; the foot strip uses pre-line.
  if (reason && problems.length > 1) return [String(reason), ...problems.map((m) => `• ${m}`)].join('\n');
  if (reason) return String(reason);
  return err ? `${err.replaceAll('_', ' ')}.` : `Request failed (${e.status}).`;
};

const fmtMoney = (n: number) => n.toLocaleString('en-MY');
const fmtTimeAgo = (iso: string): string => {
  const d = new Date(iso).getTime();
  const diff = Math.floor((Date.now() - d) / 60000);
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff}m ago`;
  if (diff < 1440) return `${Math.floor(diff / 60)}h ago`;
  return `${Math.floor(diff / 1440)}d ago`;
};

export const OrderStatus = () => {
  const { user } = useAuth();
  const sessionKey = user ? `${SESSION_KEY_PREFIX}${user.id}` : null;
  const [unlocked, setUnlocked] = useState<boolean>(() => {
    if (!user || typeof sessionStorage === 'undefined') return false;
    return sessionStorage.getItem(`${SESSION_KEY_PREFIX}${user.id}`) === '1';
  });

  if (!user) return null; // AuthGate blocks unauthenticated access upstream.

  if (!unlocked) {
    return (
      <PinGate
        onUnlock={() => {
          if (sessionKey) sessionStorage.setItem(sessionKey, '1');
          setUnlocked(true);
        }}
      />
    );
  }

  return <OrderBoard sessionKey={sessionKey} />;
};

/* ─── PIN Gate ─── */

const PinGate = ({ onUnlock }: { onUnlock: () => void }) => {
  const [pin, setPin] = useState('');
  const [showErr, setShowErr] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);

  // onUnlock is recreated on every parent render. Stashing it in a ref keeps
  // the submit effect's dep array stable — otherwise the effect re-runs every
  // render, its cleanup fires, and any in-flight fetch gets wrongly cancelled.
  const onUnlockRef = useRef(onUnlock);
  onUnlockRef.current = onUnlock;

  // Countdown for rate-limit lockout.
  useEffect(() => {
    if (retryAfter === null) return;
    if (retryAfter <= 0) {
      setRetryAfter(null);
      setErrorMsg(null);
      return;
    }
    const t = window.setTimeout(
      () => setRetryAfter((s) => (s == null ? null : s - 1)),
      1000,
    );
    return () => window.clearTimeout(t);
  }, [retryAfter]);

  // Submit when PIN reaches 6 digits.
  useEffect(() => {
    if (pin.length !== PIN_LEN || busy) return;
    const submit = async () => {
      setBusy(true);
      try {
        // authedFetchRaw throws `not_authenticated` (no token) or when the API
        // base is unset — same "session lost" outcome as the old !token/!API_URL
        // guard, now sourced through the single seam.
        let res: Response;
        try {
          // /pos/verify-pin is an AUTHED route on the /api/pos base (OUTSIDE the
          // /api/scm base on Houzs) — posApiBase() routes it correctly on both
          // targets. Houzs returns { valid } (parity shim), same as 2990.
          res = await authedFetchRaw('/pos/verify-pin', {
            method: 'POST',
            body: JSON.stringify({ pin }),
          }, posApiBase());
        } catch {
          setPin('');
          setShowErr(true);
          setErrorMsg('Session lost — sign in again');
          window.setTimeout(() => setShowErr(false), 700);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as {
          valid?: boolean;
          remainingAttempts?: number;
          retryAfter?: number;
          error?: string;
          scope?: string;
        };
        if (res.ok && body.valid) {
          window.setTimeout(() => onUnlockRef.current(), 180);
          return;
        }
        setPin('');
        setShowErr(true);
        if (res.status === 429 && typeof body.retryAfter === 'number') {
          setRetryAfter(body.retryAfter);
          setErrorMsg(tooManyMessage(body.retryAfter, lockScopeOf(body)));
        } else if (body.valid === false) {
          const remaining = body.remainingAttempts ?? 0;
          setErrorMsg(remaining > 0 ? `Wrong PIN — ${remaining} left` : 'Wrong PIN');
        } else if (res.status === 429 || res.status === 423 || res.status === 503) {
          // Houzs ERP #6549: verify-pin counts wrong PINs (429 past the cap,
          // fail-closed 503). Same sentences as the sign-in screen.
          setErrorMsg(res.status === 429
            ? tooManyMessage(null, lockScopeOf(body))
            : loginFailureMessage(res.status === 423 ? { kind: 'locked' } : { kind: 'unavailable' }));
        } else {
          setErrorMsg(body.error ?? 'Verification failed');
        }
        window.setTimeout(() => setShowErr(false), 700);
      } finally {
        setBusy(false);
      }
    };
    void submit();
  }, [pin, busy]);

  const locked = retryAfter !== null && retryAfter > 0;
  const padDisabled = busy || locked;

  const press = useCallback(
    (k: string | 'del' | 'clr') => {
      if (padDisabled) return;
      if (k === 'del') { setPin((p) => p.slice(0, -1)); return; }
      if (k === 'clr') { setPin(''); return; }
      if (errorMsg && !locked) setErrorMsg(null);
      setShowErr(false);
      setPin((p) => (p.length >= PIN_LEN ? p : p + k));
    },
    [padDisabled, errorMsg, locked],
  );

  return (
    <>
      <Topbar />
      <main className={styles.gate}>
        <div className={styles.gateCard}>
          <div className={styles.gateIcon}>
            <ShieldCheck size={26} strokeWidth={1.75} />
          </div>
          <div className={styles.gateEyebrow}>Your orders</div>
          <h2 className={styles.gateTitle}>Enter your PIN</h2>
          <p className={styles.gateSub}>
            Same PIN you signed in with. Keeps customer details safe when the
            tablet is shared.
          </p>

          <div
            className={`${styles.gateDots} ${showErr ? styles.gateDotsErr : ''}`}
            aria-live="polite"
          >
            {Array.from({ length: PIN_LEN }).map((_, i) => (
              <span
                key={i}
                className={`${styles.gateDot} ${
                  showErr ? styles.gateDotErr : pin.length > i ? styles.gateDotOn : ''
                }`}
                aria-hidden="true"
              />
            ))}
          </div>

          {errorMsg && <div className={styles.gateError} role="alert">{errorMsg}</div>}

          <div className={styles.gatePad}>
            {['1','2','3','4','5','6','7','8','9'].map((k) => (
              <button
                key={k}
                type="button"
                className={styles.gateKey}
                onClick={() => press(k)}
                disabled={padDisabled}
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.gateKey} ${styles.gateKeyUtil}`}
              onClick={() => press('clr')}
              disabled={padDisabled}
            >
              Clear
            </button>
            <button
              type="button"
              className={styles.gateKey}
              onClick={() => press('0')}
              disabled={padDisabled}
            >
              0
            </button>
            <button
              type="button"
              className={`${styles.gateKey} ${styles.gateKeyUtil}`}
              onClick={() => press('del')}
              disabled={padDisabled}
              aria-label="Delete last digit"
            >
              <Delete size={18} strokeWidth={1.75} />
            </button>
          </div>

          <Link to="/catalog" className={styles.gateBack}>
            <ArrowLeft size={14} strokeWidth={1.75} /> Back to catalog
          </Link>
        </div>
      </main>
    </>
  );
};

/* ─── Order Board (3 lanes) ─── */

interface LaneDef {
  id: 'place' | 'proceed' | 'delivered';
  num: string;
  title: string;
  sub: string;
  Icon: typeof Inbox;
  matches: SoStatus[];
}

const LANES: ReadonlyArray<LaneDef> = [
  {
    id: 'place',
    num: '01',
    title: 'Order placed',
    sub: 'Just placed · may need detail tweaks',
    Icon: Inbox,
    matches: ['CONFIRMED'],
  },
  {
    id: 'proceed',
    num: '02',
    title: 'Proceed',
    sub: 'Locked · coordinator handling',
    Icon: Send,
    matches: ['IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED'],
  },
  {
    id: 'delivered',
    num: '03',
    title: 'Delivered',
    sub: 'Closed · signed off',
    Icon: CheckCircle2,
    matches: ['DELIVERED', 'INVOICED', 'CLOSED'],
  },
];

/* Lane bucketing — "Proceed" is a SALES marker, NOT a production status (Owner
   2026-06-03). A CONFIRMED order moves Place→Proceed the moment it is proceeded;
   the backend status stays CONFIRMED (the coordinator drives the real production
   status from the SO detail). Any production status the backend itself sets
   still buckets under Proceed; terminal statuses bucket under Delivered.

   ⚠️ THE MARKER MOVED (2026-08-18, Houzs). This read `proceededAt`, i.e. the
   `proceeded_at` column, until Houzs retired it — and "retired" is the operative
   word: it was a SECOND storage for the Processing Date, and their owner ruled
   three times (2026-07-31, 2026-08-13, 2026-08-18) that there is exactly ONE.
   `backend/tests/soProcessingDateOneStorage.test.ts` over there now fails any
   executable line that names it, so it is not coming back and must not be asked
   for. Their probe recorded the effect on us: of company 2's live orders, 16
   carried a proceed stamp with NO Processing Date, and under the one-storage
   rule those are simply not proceeded.

   Houzs stopped sending the field, our read became `undefined`, and every
   CONFIRMED order — proceeded or not — fell back to "Order placed". The board
   stopped showing what the coordinator had already done, silently.

   So the marker is now the PROCESSING DATE, which is the same fact under the
   surviving name and is already on this row (`processing_date`, with the legacy
   `internal_expected_dd` as a fallback — see the read above). An order with no
   Processing Date is not proceeded; the repair for one that should be is a human
   entering the date, never code inventing it. */
/* The final `return 'proceed'` is a fallback for a status this file does not
   name, and 'Proceed' reads as "locked · coordinator handling" — the most
   progressed lane before delivery. So an UNKNOWN order is shown as further
   along than it is, which is the wrong way to be wrong. DRAFT is called out
   explicitly for that reason: it is the least progressed state there is, and
   belongs in 'Order placed'. Add any new pre-CONFIRMED status here too. */
/** Is this order proceeded? The ONE storage is the Processing Date.
 *
 *  Kept separate from `laneIdFor` so the rule has a name and one home — the
 *  whole defect this replaces came from the same fact living in two columns.
 *  `proceededAt` is still accepted as a fallback and is deliberately LAST: a
 *  2990-side API (local dev, and any surface Houzs has not migrated) may still
 *  serve it, but where both are present the Processing Date wins, so the two can
 *  never disagree in Houzs's favour. Drop the fallback once nothing serves it. */
/** Houzs (2026-08-18): setting a Processing Date moves CONFIRMED → IN_PRODUCTION,
 *  clearing it moves IN_PRODUCTION back. So "Move back" is offered on IN_PRODUCTION
 *  until the date passes; the server still 409s if a DO/SI exists. `mayClear` is who
 *  holds the key for clearing the date. Houzs has let everyone clear it before that day
 *  since 2026-12-04; the tablets still offer it to key holders only. */
export const canMoveBackToEdit = (status: string, processingPassed: boolean, mayClear: boolean): boolean =>
  mayClear && status === 'IN_PRODUCTION' && !processingPassed;

export const soIsProceeded = (o: Pick<MyOrderRow, 'processingDate' | 'proceededAt'>): boolean =>
  Boolean(o.processingDate ?? o.proceededAt);

const laneIdFor = (o: MyOrderRow): LaneDef['id'] => {
  if (LANES[2]?.matches.includes(o.status)) return 'delivered';
  if (o.status === 'DRAFT') return 'place';
  if (o.status === 'CONFIRMED') return soIsProceeded(o) ? 'proceed' : 'place';
  return 'proceed';
};

/* ─── Toolbar: salesperson + period filters ─── */

const OrderSearch = ({ query, setQuery }: { query: string; setQuery: (query: string) => void }) => (
  <div className={styles.searchBox}>
    <Search size={18} strokeWidth={1.75} aria-hidden="true" />
    <input
      type="search"
      className={styles.searchInput}
      value={query}
      onChange={(event) => setQuery(event.target.value)}
      placeholder="Search SO no., customer or phone"
      aria-label="Search orders"
    />
    {query && (
      <button type="button" className={styles.searchClear} onClick={() => setQuery('')} aria-label="Clear search">
        <X size={16} strokeWidth={1.75} />
      </button>
    )}
  </div>
);

/* Showroom or roadshow event (owner 2026-10-30) — see lib/sales-place.ts. Not
   gated on canSeeAll: it only narrows what the caller already sees. */
const PlacePicker = ({
  places,
  place,
  setPlace,
}: {
  places: readonly SalesPlaceEntry[];
  place: SalesPlacePick | null;
  setPlace: (p: SalesPlacePick | null) => void;
}) => {
  const groups = placeOptionGroups(places, place);
  const all = [...groups.showrooms, ...groups.events, ...groups.other];
  return (
    <label className={`${styles.spPicker} ${styles.placePicker}`}>
      <MapPin size={16} strokeWidth={1.75} aria-hidden="true" />
      <select
        className={`${styles.spSelect} ${styles.placeSelect}`}
        value={place?.value ?? ''}
        onChange={(e) => setPlace(all.find((o) => o.value === e.target.value) ?? null)}
        aria-label="Filter by showroom or roadshow event"
      >
        <option value="">All showrooms &amp; roadshows</option>
        {groups.showrooms.length > 0 && (
          <optgroup label="Showrooms">
            {groups.showrooms.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        )}
        {groups.events.length > 0 && (
          <optgroup label="Roadshow events">
            {groups.events.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        )}
        {groups.other.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
};

const OrderToolbar = ({
  search,
  thisMonth,
  period,
  setPeriod,
  picker,
  salesperson,
  setSalesperson,
  places,
  place,
  setPlace,
}: {
  search?: ReactNode;
  thisMonth: Period;
  period: Period;
  setPeriod: (p: Period) => void;
  picker: ReturnType<typeof salespersonPicker>;
  salesperson: string;
  setSalesperson: (s: string) => void;
  /** Undefined on an API without the pick — the picker then stays hidden. */
  places: readonly SalesPlaceEntry[] | undefined;
  place: SalesPlacePick | null;
  setPlace: (p: SalesPlacePick | null) => void;
}) => {
  // Can't browse into the future, so clamp the stepper here.
  const atCurrentMonth = periodKey(period) === periodKey(thisMonth);
  const isDefault = atCurrentMonth;

  const stepMonth = (delta: number) => {
    if (period.mode !== 'month') return;
    const d = new Date(Date.UTC(period.year, period.month0 + delta, 1));
    setPeriod({ mode: 'month', year: d.getUTCFullYear(), month0: d.getUTCMonth() });
  };

  const toMonth = () =>
    setPeriod(period.mode === 'month' ? period : thisMonth);
  const toRange = () => {
    if (period.mode === 'range') return;
    const w = periodToWindow(period);
    setPeriod({ mode: 'range', from: w.from ?? '', to: w.to ?? '' });
  };

  return (
    <section className={styles.toolbar} aria-label="Order filters">
      {search}
      {picker && (
        <label className={styles.spPicker}>
          <Users size={16} strokeWidth={1.75} />
          <select
            className={styles.spSelect}
            value={salesperson}
            onChange={(e) => setSalesperson(e.target.value)}
            aria-label="Filter by salesperson"
          >
            <option value="all">{picker.allLabel}</option>
            {picker.options.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{s.inactive ? ' (Inactive)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {places && <PlacePicker places={places} place={place} setPlace={setPlace} />}

      <div className={styles.periodCtl}>
        <div className={styles.modeToggle} role="tablist" aria-label="Period mode">
          <button
            type="button"
            role="tab"
            aria-selected={period.mode === 'month'}
            data-active={period.mode === 'month'}
            onClick={toMonth}
          >
            Month
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={period.mode === 'range'}
            data-active={period.mode === 'range'}
            onClick={toRange}
          >
            Range
          </button>
        </div>

        {period.mode === 'month' ? (
          <div className={styles.monthStepper}>
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={18} strokeWidth={1.75} />
            </button>
            <span className={styles.monthLabel}>
              {monthName(period.year, period.month0)}
            </span>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              disabled={atCurrentMonth}
              aria-label="Next month"
            >
              <ChevronRight size={18} strokeWidth={1.75} />
            </button>
          </div>
        ) : (
          <div className={styles.rangeInputs}>
            <input
              type="date"
              className={styles.dateInput}
              value={period.from}
              max={period.to || undefined}
              onChange={(e) => setPeriod({ ...period, from: e.target.value })}
              aria-label="From date"
            />
            <span className={styles.rangeDash}>–</span>
            <input
              type="date"
              className={styles.dateInput}
              value={period.to}
              min={period.from || undefined}
              onChange={(e) => setPeriod({ ...period, to: e.target.value })}
              aria-label="To date"
            />
          </div>
        )}

        {!isDefault && (
          <button
            type="button"
            className={styles.resetLink}
            onClick={() => setPeriod(thisMonth)}
          >
            This month
          </button>
        )}
      </div>
    </section>
  );
};

const OrderBoard = ({ sessionKey }: { sessionKey: string | null }) => {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const [selectedLane, setSelectedLane] = useState<LaneDef['id']>('place');
  const statusTabRefs = useRef<Partial<Record<LaneDef['id'], HTMLButtonElement | null>>>({});
  /* Null = this month, and it stays this month: a tablet left on over the end of
     the month moves on with it. Any other period stays until it is changed. */
  const today = useToday();
  const thisMonth = monthPeriodOf(today);
  const [picked, setPicked] = useState<Period | null>(null);
  const period = picked ?? thisMonth;
  const setPeriod = (p: Period) => setPicked(periodKey(p) === periodKey(thisMonth) ? null : p);
  const [query, setQuery] = useState('');
  // Debounce the search box so we don't refetch on every keystroke.
  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);
  const searching = debouncedQuery.trim().length > 0;

  // View-all roles (super_admin / sales_director / outlet_manager) may view
  // every salesperson's board via a filter; everyone else stays self-scoped.
  // On the Houzs target this ALSO admits whoever Houzs itself scopes the rows
  // for (`scm.sales.viewAll`) — the derived POS role alone missed the owner.
  const staff = useStaff();
  const canSeeAll = useCanViewAllSales();
  const [salesperson, setSalesperson] = useState<string>('all'); // 'all' | staffId
  /* Anyone else may pick a salesperson who reports to them (2990-0073); Houzs
     checks the pick, and the picker only shows when it lists someone. */
  const effectiveSalesperson = canSeeAll || salesperson !== 'all' ? salesperson : null;
  const salesStaff = useSalesStaff(canSeeAll);
  const inactive = useInactiveSellers(periodToWindow(period), canSeeAll).data ?? [];
  // A picked one stays in the list in a period without their orders, or the picker would go blank.
  const [pickedInactive, setPickedInactive] = useState<SalespersonOption | null>(null);
  const pickSalesperson = (id: string) => {
    setPickedInactive((was) => [...inactive, ...(was ? [was] : [])].find((s) => s.id === id) ?? null);
    setSalesperson(id);
  };

  // Showroom or roadshow event — narrows the cards and the board alike.
  const [place, setPlace] = useState<SalesPlacePick | null>(null);
  const pickPlace = useCallback((next: SalesPlacePick | null) => {
    setPlace(next);
    // An event is shown whole — its own days, not the part inside one month.
    if (next?.range) setPicked({ mode: 'range', from: next.range.from, to: next.range.to });
  }, []);

  const orders = useMyOrders(period, debouncedQuery, effectiveSalesperson, place?.value ?? null);
  const stats = useSalesStats(periodToWindow(period), effectiveSalesperson, place?.value ?? null);
  /* The cards' own answer — not the previous one, kept while it loads so the
     place picker keeps its list. */
  const statsNow = stats.isPlaceholderData ? undefined : stats.data;
  const picker = salespersonPicker(canSeeAll, salesStaff.data ?? [], stats.data?.reports,
    pickedInactive ? [...inactive.filter((s) => s.id !== pickedInactive.id), pickedInactive] : inactive);
  /* An API without the pick ignores it: drop the pick rather than label every
     place's figures with one place's name. */
  useEffect(() => {
    if (place && statsNow && !Array.isArray(statsNow.places)) setPlace(null);
  }, [place, statsNow]);
  useMyOrdersRealtime();
  const list = orders.data ?? [];
  const [active, setActive] = useState<MyOrderRow | null>(null);

  /* On a phone an open order is a page with its own address, so the phone's Back returns
     to the list (owner 2026-12-27). The tablet's window has none. */
  const navigate = useNavigate();
  const orderInAddress = useSearchParams()[0].get('order');
  const openOrder = (o: MyOrderRow) => {
    setActive(o);
    if (isPhone) navigate({ search: `?order=${encodeURIComponent(o.id)}` }, { preventScrollReset: true });
  };
  const closeOrder = useCallback(() => {
    if (!orderInAddress) setActive(null);
    else if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate('/my-orders', { replace: true });
  }, [navigate, orderInAddress]);
  /* Back from its PDF, or after a reload, the board is on this month again: an order of
     another month is then looked up by its number. */
  const lookedUp = useMyOrders(period, orderInAddress ?? '', effectiveSalesperson, null,
    !!orderInAddress && orders.isSuccess && !list.some((o) => o.id === orderInAddress),
  ).data?.find((o) => o.id === orderInAddress);

  // Who is VIEWING the board. Always the logged-in user.
  const viewerName = staff.data?.name ?? 'Sales';
  /* Whose numbers the Personal KPI card is showing — NOT necessarily the
     viewer. When a view-all role filters to another salesperson the server
     scopes that card to them and returns their name as stats.staffName
     (pos.ts:335-345, :441). This used to render the *viewer's* name over
     someone else's figures, so a director filtered to another salesperson
     read "KRIS · 0 orders" and concluded Kris had none — when it meant the
     filtered salesperson had none. Resolve from the picker list first so the
     label is correct on the first paint rather than after the stats round-trip.
     Once the stats answer, their own name wins: a member who may open every
     order but not a colleague's figures gets their own back (2990-0089). */
  const selectedStaffName =
    salesperson !== 'all'
      ? picker?.options.find((s) => s.id === salesperson)?.name
      : undefined;
  const personalName = statsNow?.staffName ?? selectedStaffName ?? viewerName;
  const periodLabel =
    period.mode === 'month'
      ? monthName(period.year, period.month0)
      : statsNow?.monthLabel ?? 'the selected dates';

  /* Count reconciliation (2026-08-11) — see lib/order-board-counts.ts for why
     the KPI cards and this board can disagree, and why the check is one-way. */
  const hiddenCount = hiddenOrderCount({
    canSeeAll,
    salesperson,
    showroomCount: statsNow?.showroomCount,
    personalCount: selectedStaffName && statsNow?.staffName !== selectedStaffName ? null : statsNow?.personalCount,
    shown: list.length,
    searching,
    loading: orders.isLoading || stats.isLoading || stats.isPlaceholderData,
  });

  // Keep the active drawer order in sync with refetches, and open the one in the address.
  useEffect(() => {
    const id = orderInAddress ?? active?.id;
    const fresh = list.find((o) => o.id === id) ?? lookedUp;
    if (fresh && fresh !== active) setActive(fresh);
  }, [list, active, orderInAddress, lookedUp]);
  // Back, or another order's address: the open one closes. After the one above, which may just have refreshed it.
  useEffect(() => { setActive((now) => (now?.id === orderInAddress ? now : null)); }, [orderInAddress]);

  const grouped = useMemo(() => {
    const map: Record<LaneDef['id'], MyOrderRow[]> = {
      place: [],
      proceed: [],
      delivered: [],
    };
    for (const o of list) {
      map[laneIdFor(o)].push(o);
    }
    return map;
  }, [list]);

  const lockAgain = () => {
    if (sessionKey) sessionStorage.removeItem(sessionKey);
    window.location.reload();
  };

  return (
    /* `above`: the buttons of an open order. */
    <MessageProvider above={active ? 108 : 8}>
    <Topbar
      centerBelowOnMobile={isPhone}
      centerSlot={isPhone ? <OrderSearch query={query} setQuery={setQuery} /> : undefined}
      phoneTitle="My orders"
      phoneBack="/catalog"
      phoneBackLabel="Back to catalog"
      phoneActions={<HeaderButton label="Lock again" icon={<ShieldCheck size={20} strokeWidth={1.75} />} onClick={lockAgain} />}
    />
    <main className={styles.shell}>
      <header className={styles.header}>
        <Link to="/catalog">
          <IconButton
            icon={<ArrowLeft size={20} strokeWidth={1.75} />}
            aria-label="Back to catalog"
          />
        </Link>
        <div>
          <span className="t-eyebrow">Sales view · {viewerName}</span>
          <h1 className={styles.heading}>My orders</h1>
        </div>
        <div className={styles.headerRight}>
          <button
            type="button"
            className={styles.lockBtn}
            aria-label="Lock again"
            onClick={lockAgain}
          >
            <ShieldCheck size={14} strokeWidth={1.75} /><span>Lock again</span>
          </button>
        </div>
      </header>

      <SalesKpis stats={stats} personalName={personalName} placeLabel={place?.title ?? null} />

      <OrderToolbar
        search={isPhone ? undefined : <OrderSearch query={query} setQuery={setQuery} />}
        thisMonth={thisMonth}
        period={period}
        setPeriod={setPeriod}
        picker={picker}
        salesperson={salesperson}
        setSalesperson={pickSalesperson}
        places={stats.data?.places}
        place={place}
        setPlace={pickPlace}
      />

      {isPhone && (
        <div className={styles.statusTabs} role="tablist" aria-label="Order status">
          {LANES.map((lane, index) => (
            <button
              key={lane.id}
              ref={(element) => { statusTabRefs.current[lane.id] = element; }}
              type="button"
              role="tab"
              id={`order-status-${lane.id}`}
              aria-controls="order-status-panel"
              aria-selected={selectedLane === lane.id}
              tabIndex={selectedLane === lane.id ? 0 : -1}
              className={styles.statusTab}
              onClick={() => setSelectedLane(lane.id)}
              onKeyDown={(event) => {
                const nextIndex = event.key === 'ArrowRight' ? (index + 1) % LANES.length
                  : event.key === 'ArrowLeft' ? (index + LANES.length - 1) % LANES.length
                  : event.key === 'Home' ? 0
                  : event.key === 'End' ? LANES.length - 1 : null;
                if (nextIndex === null) return;
                event.preventDefault();
                const next = LANES[nextIndex];
                if (next) {
                  setSelectedLane(next.id);
                  statusTabRefs.current[next.id]?.focus();
                }
              }}
            >
              <span>{lane.title}</span>
              <span className={styles.statusTabCount}>
                {orders.isLoading || orders.error ? '—' : grouped[lane.id].length}
              </span>
            </button>
          ))}
        </div>
      )}

      {searching && (
        <p className={styles.searchHint}>
          Showing search results across all dates{place ? ', showrooms and roadshows' : ''}.
        </p>
      )}

      {hiddenCount > 0 && (
        <p className={styles.searchHint}>
          {hiddenCount} {hiddenCount === 1 ? 'order counts' : 'orders count'} toward the
          totals above but {hiddenCount === 1 ? 'is' : 'are'} not shown here — unconfirmed
          (draft) orders are excluded from the board.
        </p>
      )}

      <div
        id={isPhone ? 'order-status-panel' : undefined}
        role={isPhone ? 'tabpanel' : undefined}
        aria-labelledby={isPhone ? `order-status-${selectedLane}` : undefined}
        tabIndex={isPhone ? 0 : undefined}
      >
      {orders.isLoading ? (
        <p className={styles.empty}>Loading…</p>
      ) : orders.error ? (
        <p className={styles.empty}>Failed to load: {String(orders.error)}</p>
      ) : list.length === 0 ? (
        /* Name the active filter. The search branch already did; the
           salesperson branch did not, so an empty board read as missing data
           rather than a filter result — and the Showroom card above stays
           showroom-wide either way, which makes the two look contradictory.
           When NO salesperson is picked the absence of the suffix is itself
           the signal: the board really is empty, so go look elsewhere. */
        <div className={styles.empty}>
          {searching ? (
            <p>No orders match “{debouncedQuery.trim()}”.</p>
          ) : (
            <>
              <p>
                No orders in {periodLabel}
                {selectedStaffName ? ` for ${selectedStaffName}` : ''}
                {place ? ` at ${place.title}` : ''}.
              </p>
              {selectedStaffName && (
                <p className={styles.searchHint}>
                  The Showroom card above counts every salesperson.
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <div className={isPhone ? styles.phoneOrders : styles.lanes}>
          {LANES.filter((lane) => !isPhone || lane.id === selectedLane).map((lane) => {
            const items = grouped[lane.id];
            const Icon = lane.Icon;
            return (
              <section key={lane.id} className={isPhone ? styles.phoneLane : styles.lane}>
                {isPhone ? (
                  <div className={styles.phoneLaneMeta}>
                    <span>{lane.sub}</span>
                    <span>{items.length} {items.length === 1 ? 'order' : 'orders'}</span>
                  </div>
                ) : (
                <header className={styles.laneHead}>
                  <div className={styles.laneNum}>{lane.num}</div>
                  <div className={styles.laneInfo}>
                    <Icon size={14} strokeWidth={1.75} />
                    <span className={styles.laneTitle}>{lane.title}</span>
                    <span className={styles.laneSub}>{lane.sub}</span>
                  </div>
                  <div className={styles.laneCount}>{items.length}</div>
                </header>
                )}
                <div className={isPhone ? styles.phoneLaneBody : styles.laneBody}>
                  {items.length === 0 ? (
                    <div className={styles.laneEmpty}>
                      {isPhone ? (
                        <>
                          <p>{searching ? `No matches in ${lane.title}.` : `No ${lane.title.toLowerCase()} orders in ${periodLabel}.`}</p>
                          {searching && LANES.filter((other) => other.id !== lane.id && grouped[other.id].length > 0).map((other) => (
                            <button
                              key={other.id}
                              type="button"
                              className={styles.statusMatchLink}
                              onClick={() => {
                                setSelectedLane(other.id);
                                statusTabRefs.current[other.id]?.focus();
                              }}
                            >
                              View {grouped[other.id].length} in {other.title}
                            </button>
                          ))}
                        </>
                      ) : 'Nothing here yet'}
                    </div>
                  ) : (
                    items.map((o) => (
                      <OrderTile key={o.id} order={o} onOpen={openOrder} />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      </div>
    </main>
    {/* Not inside <main>, which slides in on a phone and would carry the order along. */}
    {active && (
      <OrderDetail key={active.id} order={active} isPhone={isPhone} onClose={closeOrder} />
    )}
    </MessageProvider>
  );
};

/* ─── Sales KPIs (2 cards above the board) ─── */

export const SalesKpis = ({
  stats,
  /** Whose figures the Personal card holds — the filtered salesperson when one
   *  is picked, otherwise the viewer. Not always the logged-in user. */
  personalName,
  /** The picked showroom or roadshow event both cards are narrowed to. */
  placeLabel,
}: {
  stats: ReturnType<typeof useSalesStats>;
  personalName: string;
  placeLabel: string | null;
}) => {
  /* The previous answer stays in `stats.data` while the next loads (it keeps the
     place picker's list); its figures belong to the previous pick, so the cards
     spin over it instead of showing them under the new one. */
  const data = stats.isPlaceholderData ? undefined : stats.data;
  const loading = !data && !stats.error;
  const monthLabel = data?.monthLabel ?? '';
  const scopeLabel = stats.data?.showroomScope === 'company' ? 'Company' : 'Showroom';
  const at = placeLabel ? `${placeLabel} · ` : '';
  const mobileRows = [
    {
      id: 'personal',
      label: 'Personal',
      note: personalName,
      Icon: ShieldCheck,
      total: data?.personalTotal ?? 0,
      count: data?.personalCount ?? 0,
      products: data?.personalProducts ?? 0,
      service: data?.personalService ?? 0,
      kpi: data?.personalKpi ?? 0,
    },
    {
      id: 'showroom',
      label: scopeLabel,
      note: 'All salespeople',
      Icon: Store,
      total: data?.showroomTotal ?? 0,
      count: data?.showroomCount ?? 0,
      products: data?.showroomProducts ?? 0,
      service: data?.showroomService ?? 0,
      kpi: data?.showroomKpi ?? 0,
    },
    ...(data?.teamTotal != null ? [{
      id: 'team',
      label: 'Team',
      note: data.teamName ?? 'Team',
      Icon: Users,
      total: data.teamTotal,
      count: data.teamCount ?? 0,
      products: data.teamProducts ?? 0,
      service: data.teamService ?? 0,
      kpi: data.teamKpi ?? 0,
    }] : []),
  ];
  return (
    <section className={`${styles.kpis} ${data?.teamTotal != null ? styles.kpisThree : ''}`} aria-label={`Sales · ${at}${monthLabel}`}>
      <div className={styles.kpiMobile}>
        <div className={styles.kpiMobilePeriod}>
          <strong>{monthLabel || '—'}</strong>
          <span>{placeLabel ? `Sales at ${placeLabel}` : 'Sales summary'}</span>
        </div>
        <div className={styles.kpiMobileCard}>
          {mobileRows.map(({ id, label, note, Icon, total, count, products, service, kpi }) => (
            <details key={id} className={styles.kpiMobileRow}>
              <summary className={styles.kpiMobileSummary}>
                <span className={styles.kpiMobileScope}>
                  <span className={styles.kpiMobileLabel}><Icon size={18} strokeWidth={1.75} aria-hidden="true" />{label}</span>
                  <span className={styles.kpiMobileNote}>{note}</span>
                </span>
                <span className={styles.kpiMobileTotal}>
                  {loading ? (
                    <span className={styles.kpiMobileLoading} role="status"><Loader2 size={16} strokeWidth={1.75} className={styles.kpiSpin} aria-hidden="true" />Loading…</span>
                  ) : stats.error ? (
                    <span className={styles.kpiError}>Couldn’t load</span>
                  ) : (
                    <><strong>RM {fmtMoney(total)}</strong><small>{count} {count === 1 ? 'order' : 'orders'}</small></>
                  )}
                </span>
                <ChevronRight className={styles.kpiMobileChevron} size={16} strokeWidth={1.75} aria-hidden="true" />
              </summary>
              {!loading && !stats.error && <KpiBreakdown products={products} service={service} kpi={kpi} />}
            </details>
          ))}
        </div>
      </div>
      <div className={styles.kpiCard}>
        <div className={styles.kpiHead}>
          <Store size={13} strokeWidth={1.75} />
          {scopeLabel} · {at}{monthLabel || '—'}
        </div>
        {loading ? (
          <KpiPlaceholder />
        ) : stats.error ? (
          <div className={styles.kpiError}>Couldn’t load</div>
        ) : (
          <>
            <div className={styles.kpiNum}>
              <span className={styles.kpiUnit}>RM</span>
              {fmtMoney(data?.showroomTotal ?? 0)}
            </div>
            <div className={styles.kpiDelta}>
              <Receipt size={12} strokeWidth={1.75} />
              {data?.showroomCount ?? 0}{' '}
              {(data?.showroomCount ?? 0) === 1 ? 'order' : 'orders'}
            </div>
            <KpiBreakdown
              products={data?.showroomProducts ?? 0}
              service={data?.showroomService ?? 0}
              kpi={data?.showroomKpi ?? 0}
            />
          </>
        )}
      </div>

      <div className={styles.kpiCard}>
        <div className={styles.kpiHead}>
          <ShieldCheck size={13} strokeWidth={1.75} />
          {personalName} · {at}{monthLabel || '—'}
        </div>
        {loading ? (
          <KpiPlaceholder />
        ) : stats.error ? (
          <div className={styles.kpiError}>Couldn’t load</div>
        ) : (
          <>
            <div className={styles.kpiNum}>
              <span className={styles.kpiUnit}>RM</span>
              {fmtMoney(data?.personalTotal ?? 0)}
            </div>
            <div className={styles.kpiDelta}>
              <Receipt size={12} strokeWidth={1.75} />
              {data?.personalCount ?? 0}{' '}
              {(data?.personalCount ?? 0) === 1 ? 'order' : 'orders'}
            </div>
            <KpiBreakdown
              products={data?.personalProducts ?? 0}
              service={data?.personalService ?? 0}
              kpi={data?.personalKpi ?? 0}
            />
          </>
        )}
      </div>

      {data?.teamTotal != null && (
        <div className={styles.kpiCard}>
          <div className={styles.kpiHead}>
            <Users size={13} strokeWidth={1.75} />
            {data.teamName ?? 'Team'} · {at}{monthLabel || '—'}
          </div>
          <div className={styles.kpiNum}>
            <span className={styles.kpiUnit}>RM</span>
            {fmtMoney(data.teamTotal)}
          </div>
          <div className={styles.kpiDelta}>
            <Receipt size={12} strokeWidth={1.75} />
            {data.teamCount ?? 0} {(data.teamCount ?? 0) === 1 ? 'order' : 'orders'}
          </div>
          <KpiBreakdown
            products={data.teamProducts ?? 0}
            service={data.teamService ?? 0}
            kpi={data.teamKpi ?? 0}
          />
        </div>
      )}
    </section>
  );
};

/* Revenue split under each card (Loo 2026-06-20). Products is the threshold
   base — it excludes the Service and KPI-item rows — so it reads first + bold.
   The three rows sum to the headline total above. */
const KpiBreakdown = ({
  products,
  service,
  kpi,
}: {
  products: number;
  service: number;
  kpi: number;
}) => (
  <div className={styles.kpiBreakdown}>
    <div className={`${styles.kpiBreakRow} ${styles.kpiBreakPrimary}`}>
      <span className={styles.kpiBreakLabel}>Products sales revenue</span>
      <span className={styles.kpiBreakValue}>
        <span className={styles.kpiBreakUnit}>RM</span>{fmtMoney(products)}
      </span>
    </div>
    <div className={styles.kpiBreakRow}>
      <span className={styles.kpiBreakLabel}>Service sales revenue</span>
      <span className={styles.kpiBreakValue}>
        <span className={styles.kpiBreakUnit}>RM</span>{fmtMoney(service)}
      </span>
    </div>
    <div className={styles.kpiBreakRow}>
      <span className={styles.kpiBreakLabel}>KPI item sales revenue</span>
      <span className={styles.kpiBreakValue}>
        <span className={styles.kpiBreakUnit}>RM</span>{fmtMoney(kpi)}
      </span>
    </div>
  </div>
);

const KpiPlaceholder = () => (
  <div className={styles.kpiLoading}>
    <Loader2 size={16} strokeWidth={1.75} className={styles.kpiSpin} />
  </div>
);

const OrderTile = ({ order, onOpen }: {
  order: MyOrderRow;
  onOpen: (o: MyOrderRow) => void;
}) => {
  /* Loo 2026-06-09 — never round UP to 100% while a balance remains: 99.75%
     paid must read 99% (and the bar stay short of full), not a misleading
     "100% paid". Only a fully-cleared balance shows 100%. */
  const paidPct = order.total > 0
    ? (order.paid >= order.total ? 100 : Math.min(99, Math.floor((order.paid / order.total) * 100)))
    : 0;
  const dateLabel = order.deliveryDate
    ? new Date(order.deliveryDate).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })
    : 'Date TBD';
  const addressLabel = order.customerCity ?? order.customerAddress?.slice(0, 28) ?? 'Address pending';

  return (
    <button type="button" className={styles.tile} onClick={() => onOpen(order)}>
      <div className={styles.tileTopRow}>
        <div className={styles.tileTopInfo}>
          <span className={styles.tileId}>{order.id}</span>
          <span className={styles.tileName}>{order.customerName}</span>
        </div>
        <div
          className={styles.tilePhoto}
          style={order.firstImage ? { backgroundImage: `url(${order.firstImage})` } : undefined}
        >
          {!order.firstImage && <Package size={18} strokeWidth={1.5} />}
          {order.pieces > 1 && (
            <span className={styles.tilePieces}>×{order.pieces}</span>
          )}
        </div>
      </div>
      <div className={styles.tileTotalRow}>
        <span className={styles.tileTotal}>
          <span className={styles.tileTotalUnit}>RM</span>{fmtMoney(order.total)}
        </span>
        <span className={styles.tilePaid}>
          <Clock size={10} strokeWidth={1.75} />
          {paidPct}% paid
        </span>
      </div>
      <div className={styles.tilePaidBar}>
        <div
          className={`${styles.tilePaidBarFill} ${paidPct < 50 ? styles.tilePaidBarFillLow : ''}`}
          style={{ width: `${paidPct}%` }}
        />
      </div>
      <div className={styles.tileMeta}>
        <span className={styles.tileMetaItem}>
          <Calendar size={11} strokeWidth={1.75} />
          {dateLabel}
        </span>
        <span className={styles.tileMetaItem}>
          <MapPin size={11} strokeWidth={1.75} />
          {addressLabel}
        </span>
      </div>
      <div className={styles.tileFoot}>
        <span>{order.staffName ?? '—'}</span>
        <span>{fmtTimeAgo(order.placedAt)}</span>
      </div>
    </button>
  );
};

/* ─── Order Detail Drawer ─── */

const LANE_LABEL: Record<SoStatus, string> = {
  // "Draft" and not "Order placed" — an order the salesperson started and never
  // confirmed. It is not a sale: Houzs pays no commission on it.
  DRAFT: 'Draft · not confirmed',
  CONFIRMED: 'Order placed',
  IN_PRODUCTION: 'In production',
  READY_TO_SHIP: 'Ready to ship',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  INVOICED: 'Invoiced',
  CLOSED: 'Closed',
  ON_HOLD: 'On hold',
  CANCELLED: 'Cancelled',
};

const fmtAbsDate = (iso: string | null): string => {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
};

const OrderDetail = ({ order, isPhone, onClose }: {
  order: MyOrderRow;
  /** A phone shows the four parts as tabs, on a page of its own (owner 2026-12-27). */
  isPhone: boolean;
  onClose: () => void;
}) => {
  const detailRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<OrderTab>('items');
  const goToTab = (next: OrderTab) => {
    setTab(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };
  /* All four stay on the page and are only hidden: the item editor and the payment slip
     keep what was typed or uploaded in their own state. */
  const part = (id: OrderTab) => (isPhone ? { role: 'tabpanel', 'aria-label': id, hidden: tab !== id } : {});
  const say = useMessage();
  const done = (text: string) => { if (isPhone) say(text); };
  const leavingSaved = useRef(false);
  const queryClient = useQueryClient();
  const { user } = useAuth();
  /* Edit scope by lane (Loo 2026-06-13). editablePlaced = Order placed
     (items + dates + everything); canEditDetails = customer/address/payment,
     editable across the whole Proceed lane (incl. production statuses). */
  const { editablePlaced, canEditDetails, canEditControlledAddress } = getSoEditScope({
    status: order.status,
    proceededAt: order.proceededAt ?? null,
    processingDate: order.processingDate ?? null,  // parity with Houzs address-lock: state/city/postcode lock once processing_date < today
  });
  /* TBC fill-in (Loo 2026-06-11) — which item row's editor is expanded. Reset
     when switching orders (the index would point at another order's line). */
  const [editLineIdx, setEditLineIdx] = useState<number | null>(null);
  const [itemTouched, setItemTouched] = useState(false);
  useEffect(() => { setEditLineIdx(null); }, [order.id]);

  // Local edit state. Resync ONLY when switching orders, not on background
  // refetches of the same order — otherwise typing would get blown away.
  const [edited, setEdited] = useState<MyOrderRow>(() => ({ ...order, approvalCode: null }));
  /* Moving back takes both dates off the order in Houzs. They stay in their fields for Move to
     Proceed, and until one is changed by hand Save changes leaves them out: a Processing Date sends
     the order straight back to production (owner 2026-12-27). */
  const [offOrder, setOffOrder] = useState<Pick<MyOrderRow, 'processingDate' | 'deliveryDate'> | null>(null);
  const datesWait = offOrder !== null && edited.processingDate === offOrder.processingDate && edited.deliveryDate === offOrder.deliveryDate;
  /* Resync on order switch. approvalCode is blanked every time: it is NOT a
     header field (absent from `dirty` + buildPatch) — it only feeds the NEXT
     payment's approval code. Seeding it from order.approval_code made a new
     payment silently inherit the PREVIOUS payment's terminal ref (Loo
     2026-06-09); the post-record onSuccess clears it for the same reason. */
  useEffect(() => { setEdited({ ...order, approvalCode: null }); setOffOrder(null); }, [order.id]);
  /** The fields as they were last saved: `order` is the old one until the list is read again. */
  const [settled, setSettled] = useState<MyOrderRow | null>(null);

  // Payment recorded this session (added on top of order.paid).
  const [paymentAdd, setPaymentAdd] = useState<string>('');

  /* Loo 2026-06-09 — default the amount to the OUTSTANDING balance so the
     operator can just confirm a full balance payment instead of typing it.
     Resyncs when switching orders and after the board refetches a new paid
     total (e.g. just after recording a payment → prefills the new remainder;
     zero balance → blank). Keyed on paid/total so a same-order background
     refetch with no money change can't blow away a custom amount mid-type. */
  useEffect(() => {
    const outstanding = Math.max(0, order.total - order.paid);
    setPaymentAdd(outstanding > 0 ? String(outstanding) : '');
  }, [order.id, order.total, order.paid]);

  // "Paid so far" = the order's recorded paid total from /mine (handover
  // deposit + any ledger payments). After recording a payment we invalidate
  // ['my-orders']; the board refetches and syncs the open drawer's order, so
  // this reflects the new total without a separate ledger fetch here.
  const paidSoFar = order.paid;

  // Earliest delivery date = order placed_at + 30 days (production + logistics
  // window). Sales can't quote a date earlier than that.
  const minDeliveryDate = useMemo(() => {
    const placedAt = new Date(order.placedAt);
    placedAt.setDate(placedAt.getDate() + 30);
    placedAt.setHours(0, 0, 0, 0);
    const y = placedAt.getFullYear();
    const m = String(placedAt.getMonth() + 1).padStart(2, '0');
    const d = String(placedAt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, [order.placedAt]);

  // Processing Date floor = today (Malaysia, UTC+8) — mirrors the API's
  // processing_date_past guard, which rejects a NEW past Processing Date.
  const todayMY = useToday();

  /* Un-proceed gate (Loo 2026-06-13) — a proceeded SO can be pulled back to the
     editable "Order placed" lane so its details can be fixed, then re-proceeded.
     Allowed only while the processing date hasn't passed — mirrors the server's
     soProcessingLocked (procYmd < todayMY → locked; empty / today / future stay
     open), so the button hides in the normal case where a PATCH would 409
     so_locked_processing. The server stays authoritative (it also honours the
     legacy processing_date fallback) and 409s — surfaced inline — if ever beaten.
     Only the SALES "Proceed" marker is reversible: orders the coordinator has
     pushed into a real production status (IN_PRODUCTION / READY_TO_SHIP /
     SHIPPED) keep the lock. */
  const processingPassed =
    !!order.processingDate && order.processingDate.slice(0, 10) < todayMY;
  const mayClearDate = useHasPerm(SO_REMOVE_PROCESSING_DATE);
  const canUnproceed = canMoveBackToEdit(order.status, processingPassed, mayClearDate);

  // Cascading dropdowns (state → city → postcode) sourced from my_localities.
  const localities = useLocalities();
  const states = useMemo(() => {
    const set = new Set<string>();
    for (const l of localities.data ?? []) set.add(l.state);
    return Array.from(set).sort();
  }, [localities.data]);
  const cities = useMemo(() => {
    if (!edited.customerState) return [] as string[];
    const set = new Set<string>();
    for (const l of localities.data ?? []) {
      if (l.state === edited.customerState) set.add(l.city);
    }
    return Array.from(set).sort();
  }, [localities.data, edited.customerState]);
  const postcodes = useMemo(() => {
    if (!edited.customerState || !edited.customerCity) return [] as string[];
    const set = new Set<string>();
    for (const l of localities.data ?? []) {
      if (l.state === edited.customerState && l.city === edited.customerCity) set.add(l.postcode);
    }
    return Array.from(set).sort();
  }, [localities.data, edited.customerState, edited.customerCity]);

  const set = <K extends keyof MyOrderRow>(k: K, v: MyOrderRow[K]) =>
    setEdited((prev) => ({ ...prev, [k]: v }));

  const additionalPaid = Math.max(0, Number(paymentAdd) || 0);
  /* Progress reflects the RECORDED ledger total only (paidSoFar). We no longer
     fold the typed amount into the bar: the amount field now autofills the
     outstanding balance (Loo 2026-06-09), so an optimistic preview would always
     read 100% before anything is recorded — and disagree with the order card. */
  /* Never round UP to 100% while a balance remains (see card tile above) —
     99.75% paid reads 99%, so the "100% collected" line and the full bar only
     show when the balance is truly cleared. */
  const paidPct = order.total > 0
    ? (paidSoFar >= order.total ? 100 : Math.min(99, Math.floor((paidSoFar / order.total) * 100)))
    : 0;

  const customerInfoOk = !!(edited.customerName.trim() && edited.customerEmail?.trim());
  const addressOk = !!(edited.customerAddress?.trim() && edited.customerPostcode?.trim());
  const dateOk = !!edited.deliveryDate;
  // Processing date present (Loo 2026-06-30) — a POS-button-only requirement on
  // top of the shared gate. The processing date is production's "ready to build"
  // signal, so the salesperson can't press Move-to-Proceed until it's filled in
  // (and it only unlocks once ≥50% is paid, see the field below). This rides on
  // the client button alone — the server's auto-proceed path is left unchanged.
  const processingDateOk = !!edited.processingDate;
  // Gate on the live ledger (paidSoFar), the recorded source of truth. A
  // fully-free order (total 0 — Free Item Campaign giveaway) has nothing to
  // collect, so the paid tick is satisfied — matches meetsProceedGate below.
  const paidOk = order.total <= 0 || paidSoFar / order.total >= 0.5;
  // Processing Date gate uses a DIFFERENT threshold (30%, owner 2026-07-14 —
  // aligned to Houzs). Keep the 50% one above for Move-to-Proceed.
  const paidForProcDateOk = order.total <= 0 || paidSoFar / order.total >= 0.3;
  // Outstanding balance — once it hits zero the order is fully collected, so the
  // "top up / record payment" form below is hidden (nothing left to collect).
  const outstanding = Math.max(0, order.total - paidSoFar);
  // The Move-to-Proceed gate. The shared meetsProceedGate half (customer + email,
  // address + postcode, delivery date, ≥50% paid) stays in lock-step with the
  // server's create-time auto-proceed so those never drift; processingDateOk is an
  // ADDITIONAL POS-button-only tick (Loo 2026-06-30) — server behaviour unchanged.
  const allOk = processingDateOk && meetsProceedGate({
    hasCustomerName: !!edited.customerName.trim(),
    hasEmail: !!edited.customerEmail?.trim(),
    hasAddress: !!edited.customerAddress?.trim(),
    hasPostcode: !!edited.customerPostcode?.trim(),
    hasDeliveryDate: dateOk,
    paid: paidSoFar,
    total: order.total,
  });
  const checklist: OrderCheck[] = [
    { label: 'Customer info', ok: customerInfoOk, tab: 'customer' },
    { label: 'Delivery address', ok: addressOk, tab: 'delivery' },
    { label: 'Delivery date', ok: dateOk, tab: 'delivery' },
    { label: '≥ 50% paid', ok: paidOk, tab: 'payment' },
    { label: 'Processing date', ok: processingDateOk, tab: 'delivery' },
  ];

  // Dirty check: any of the editable header fields changed. (Payment is now
  // recorded via its own action against the SO ledger, not folded into Save.)
  const dirty =
    edited.customerName !== order.customerName ||
    edited.customerPhone !== order.customerPhone ||
    edited.customerEmail !== order.customerEmail ||
    edited.customerAddress !== order.customerAddress ||
    edited.customerAddressLine2 !== order.customerAddressLine2 ||
    edited.customerPostcode !== order.customerPostcode ||
    edited.customerCity !== order.customerCity ||
    edited.customerState !== order.customerState ||
    (!datesWait && (edited.deliveryDate !== order.deliveryDate || edited.processingDate !== order.processingDate));

  // SO header PATCH body — camelCase keys per the API contract.
  const buildPatch = (withDates = !datesWait): Record<string, unknown> => {
    const patch: Record<string, unknown> = {
      debtorName: edited.customerName.trim() || null,
      phone: edited.customerPhone?.trim() || null,
      email: edited.customerEmail?.trim() || null,
      address1: edited.customerAddress?.trim() || null,
      address2: edited.customerAddressLine2?.trim() || null,
      city: edited.customerCity?.trim() || null,
      postcode: edited.customerPostcode?.trim() || null,
      customerState: edited.customerState?.trim() || null,
    };
    // Only send a date when it actually changed — re-sending an unchanged PAST
    // value would trip the API's delivery_date_past / processing_date_past guard
    // (it grandfathers an unchanged elapsed date only if we don't re-send it).
    // The Processing Date also triggers the backend's variant-completeness and
    // Processing ≤ Delivery checks, surfaced via the Save error line.
    if (withDates && edited.deliveryDate !== order.deliveryDate) {
      patch.customerDeliveryDate = edited.deliveryDate || null;
    }
    if (withDates && edited.processingDate !== order.processingDate) {
      // Both payload spellings — see soProcessingDatePayload. Houzs's header
      // PATCH map lost `internalExpectedDd` in the 0286 rename, so the legacy
      // key alone was accepted and then silently dropped: the date never
      // reached the column and the save reported success.
      Object.assign(patch, soProcessingDatePayload(edited.processingDate || null));
    }
    return patch;
  };

  const authedFetch = async (path: string, init: RequestInit) => {
    // Auth + base + X-Company-Id come from the single seam (authedFetchRaw);
    // this wrapper only adds the SO-action error shape the foot strip needs.
    const res = await authedFetchRaw(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    });
    if (!res.ok) {
      /* Keep the parsed body on the error so the foot strip can render a
         HUMAN sentence (Loo 2026-06-11 — the raw JSON dump told a salesperson
         nothing). describeSoActionError formats the known shapes. */
      let payload: Record<string, unknown> | null = null;
      try { payload = (await res.json()) as Record<string, unknown>; } catch { /* non-JSON body */ }
      throw new SoApiError(res.status, payload);
    }
    return res;
  };

  /* Houzs refuses a header PATCH without the `version` the screen loaded (428
     so_version_required, "opened with an older screen") once its rollout grace
     window closed. /mine carries no version, so read it from the detail just
     before writing. shortcut: read-then-write, so it cannot catch an edit made
     since this drawer opened; upgrade when /mine returns `version`. */
  const currentVersion = async (): Promise<number> => {
    const res = await authedFetch(`/mfg-sales-orders/${encodeURIComponent(order.id)}`, { method: 'GET' });
    const v = Number(((await res.json()) as { salesOrder?: { version?: unknown } }).salesOrder?.version);
    return Number.isInteger(v) && v >= 1 ? v : 1;
  };

  /* Record-payment full set (spec 2026-06-06 D4/D6) — method cascade synced
     with SO Maintenance (same hooks as the handover), per-payment slip,
     ledger history. */
  const methodLabels = usePaymentMethodLabels() as Record<string, string>;
  const merchants = useSoDropdownValues('payment_merchant', MERCHANT_FALLBACK);
  const onlineTypes = useSoDropdownValues('online_type', []);
  const installmentPlans = useSoDropdownValues('installment_plan', INSTALLMENT_FALLBACK);
  const [payMethod, setPayMethod] = useState<'merchant' | 'transfer' | 'cash' | 'installment'>('cash');
  const [payMerchant, setPayMerchant] = useState('');
  const [payOnlineType, setPayOnlineType] = useState('');
  const [payInstallmentMonths, setPayInstallmentMonths] = useState<number | null>(null);
  const [paySlipSession, setPaySlipSession] = useState<string | null>(null);
  // Approval code + slip are required only for a non-zero, non-cash top-up
  // (Loo 2026-06-18) — a cash payment needs neither.
  const payProofNeeded = paymentProofRequired(payMethod, additionalPaid);
  /* Slip uploader remount key — a recorded payment must reset the uploader
     to idle (its internal state is otherwise sticky). */
  const [slipResetKey, setSlipResetKey] = useState(0);
  const paymentsQ = useQuery({
    queryKey: ['so-payments', order.id],
    queryFn: async () => {
      const res = await authedFetch(`/mfg-sales-orders/${order.id}/payments`, { method: 'GET' });
      return ((await res.json()) as { payments: Array<{
        id: string; paid_at: string; method: string; approval_code: string | null;
        amount_centi: number; slip_key: string | null;
      }> }).payments;
    },
  });

  /* Header edit → PATCH /mfg-sales-orders/:docNo. `recustomer: true` (Loo
     2026-06-13) opts this Save into server-side customer re-resolution: if the
     edited name+phone resolve to a different customer, the server re-points this
     SO's minted PWP vouchers + RE-DETECTS the cross-category delivery fee
     (auto-match → cross rate, or plain fee) and returns the summary below. PWP
     PRODUCT prices are maintained — only an item swap re-prices those. */
  const saveMutation = useMutation({
    mutationFn: async (_fields: MyOrderRow): Promise<{
      deliveryRedetected?: boolean; crossCategory?: boolean; deliveryFeeCenti?: number;
    }> => {
      const res = await authedFetch(`/mfg-sales-orders/${order.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...buildPatch(), recustomer: true, version: await currentVersion() }),
      });
      return (await res.json()) as { deliveryRedetected?: boolean; crossCategory?: boolean };
    },
    onSuccess: (_saved, fields) => {
      setSettled(fields);
      done('Saved');
      queryClient.invalidateQueries({ queryKey: ['my-orders'] });
      queryClient.invalidateQueries({ queryKey: ['so-payments', order.id] });
    },
  });

  // Record payment → POST /mfg-sales-orders/:docNo/payments (SO ledger). Full
  // set (spec D4/D6): method cascade synced with SO Maintenance, a REQUIRED
  // slip per payment, approval code, server-side overpay guard.
  const paymentMutation = useMutation({
    mutationFn: async () => {
      const amount = additionalPaid;
      if (amount <= 0 || (payProofNeeded && !paySlipSession)) return;
      const today = new Date().toISOString().slice(0, 10);
      await authedFetch(`/mfg-sales-orders/${order.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          paidAt: today,
          method: payMethod,
          // Houzs's paymentCreateSchema REQUIRES amountSen (Zod), so a body
          // carrying only amountCenti is rejected 400 — send the pair.
          ...soMoneyPayload('amount', Math.round(amount * 100)),
          ...(payMethod === 'merchant' ? { merchantProvider: payMerchant || null } : {}),
          ...(payMethod === 'merchant' || payMethod === 'installment'
            ? { installmentMonths: payInstallmentMonths } : {}),
          ...(payMethod === 'transfer' ? { onlineType: payOnlineType || null } : {}),
          ...(edited.approvalCode?.trim() ? { approvalCode: edited.approvalCode.trim() } : {}),
          ...(user?.id ? { collectedBy: user.id } : {}),
          ...(paySlipSession ? { uploadSessionId: paySlipSession } : {}),
        }),
      });
    },
    onSuccess: () => {
      done('Payment recorded');
      setPaymentAdd('');
      setPaySlipSession(null);
      setSlipResetKey((k) => k + 1);
      // Clear the approval code so the next payment can't silently reuse the
      // last terminal ref. Raw setter used intentionally — approvalCode is NOT
      // in the dirty expression, so this won't flip the Save button on.
      setEdited((prev) => ({ ...prev, approvalCode: null }));
      queryClient.invalidateQueries({ queryKey: ['my-orders'] });
      queryClient.invalidateQueries({ queryKey: ['so-payments', order.id] });
    },
  });

  // Proceed = a SALES tracking marker, NOT a production hand-off. It (1) saves
  // the salesperson-entered info into the backend SO detail and (2) stamps
  // proceeded_at as the "done" marker. We deliberately do NOT change the
  // production status — it stays CONFIRMED; the backend coordinator drives the
  // real status from the SO detail. One PATCH carries both the header edits and
  // the proceeded_at stamp (the API stamps it once, never overwriting an earlier
  // value).
  const proceedMutation = useMutation({
    mutationFn: async () => {
      await authedFetch(`/mfg-sales-orders/${order.id}`, {
        method: 'PATCH',
        // Houzs proceeds an order only when a Processing Date is in the patch
        // (proceededAt is ignored), so send it even when unchanged.
        body: JSON.stringify({
          ...buildPatch(true),
          ...soProcessingDatePayload(edited.processingDate || null),
          version: await currentVersion(),
        }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-orders'] });
      done(`${order.id} moved to Proceed`);
      leavingSaved.current = true;
      onClose();
    },
  });

  /* Un-proceed (Loo 2026-06-13) — clear proceeded_at so a proceeded SO drops
     back to the editable "Order placed" lane. Send ONLY { proceededAt: null }
     (a minimal body skips the unrelated phone / dropdown / variant guards). We
     deliberately do NOT onClose: the board refetches, the open drawer re-syncs
     the active order, `editablePlaced` flips true, and this same drawer
     re-renders with the dates + items unlocked + Move to Proceed — so the
     salesperson edits in place and re-proceeds (move-back → edit → proceed). The
     server allows the explicit null clear (the stamp-once guard still refuses a
     non-null re-stamp) and 409s if the processing date has already passed. */
  const unproceedMutation = useMutation({
    mutationFn: async () => {
      await authedFetch(`/mfg-sales-orders/${order.id}`, {
        method: 'PATCH',
        // Clearing the Processing Date is what moves IN_PRODUCTION back to CONFIRMED.
        body: JSON.stringify({ ...soProcessingDatePayload(null), version: await currentVersion() }),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-orders'] });
      if (edited.processingDate) setOffOrder({ processingDate: edited.processingDate, deliveryDate: edited.deliveryDate });
      done('Back in Order placed');
    },
  });

  // What leaving would lose.
  const unsaved = (dirty && edited !== settled) || paySlipSession !== null || !!edited.approvalCode?.trim() || itemTouched;

  const onSave = () => saveMutation.mutate(edited);
  const onRecordPayment = () => { if (additionalPaid > 0 && (!payProofNeeded || paySlipSession !== null)) paymentMutation.mutate(); };
  const onProceed = () => {
    if (!allOk) return;
    proceedMutation.mutate();
  };
  const onUnproceed = () => unproceedMutation.mutate();

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    detailRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (detailRef.current?.querySelector('dialog[open]')) return; // LeaveGuard has the keys
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab') return;
      const controls = Array.from(detailRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      ) ?? []).filter((el) => el.getClientRects().length > 0);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) { e.preventDefault(); return; }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === detailRef.current)) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  /* Open in Houzs — deep-link to the full SO detail page on Houzs ERP so the
     salesperson can hit Submit SO Amendment (or view History, Print PDF etc.)
     for anything the compact POS drawer doesn't cover. Owner 2026-07-22 —
     specifically the "processing_date passed, items locked, need to change
     something" case: POS can't submit amendments (POS != coordinator), Houzs
     desktop can. SSO handoff (no email+password re-prompt) via the same
     exchange endpoint the topbar Houzs menu uses. Hidden on the 2990-target
     build. */
  const [openingHouzs, setOpeningHouzs] = useState(false);
  const [openHouzsError, setOpenHouzsError] = useState<string | null>(null);
  const canOpenInHouzs = canLaunchHouzs();
  const handleOpenInHouzs = useCallback(async () => {
    setOpeningHouzs(true);
    setOpenHouzsError(null);
    try {
      // ?edit=1 lands the sales user directly in the editor. For a
      // processing-locked SO (the reason this button exists) that is the
      // amendment form — "Submit amendment request" is the primary button.
      // For a still-editable SO it's just the normal edit mode, so a
      // salesperson who wanted to only view can hit Cancel. Owner 2026-07-22:
      // one click, not two.
      await launchHouzsSso(`/scm/sales-orders/${encodeURIComponent(order.id)}?edit=1`);
    } catch (e) {
      setOpenHouzsError((e as Error)?.message ?? 'sso_failed');
    } finally {
      setOpeningHouzs(false);
    }
  }, [order.id]);

  /* These two are in the header and the footer on the tablet; a phone has them at the end
     of Items. */
  const openInHouzs = canOpenInHouzs && (
    <button
      type="button"
      onClick={handleOpenInHouzs}
      disabled={openingHouzs}
      title={openHouzsError ?? 'Open this SO on Houzs (Submit Amendment, History, Print)'}
      className={styles.detailPrintBtn}
    >
      <ExternalLink size={14} strokeWidth={1.75} />
      {openingHouzs ? 'Opening…' : 'Open in Houzs'}
    </button>
  );
  /* Un-proceed (Loo 2026-06-13) — a proceeded SO is locked for the
     coordinator, but the salesperson can pull it back to "Order placed"
     to fix DATES / ITEMS, as long as the processing date hasn't passed.
     After this the drawer flips to Order-placed (dates + items editable). */
  const moveBack = !editablePlaced && canUnproceed && (
    <>
      {unproceedMutation.error && (
        <p className={styles.detailFootError}>
          Couldn’t move back: {describeSoActionError(unproceedMutation.error)}
        </p>
      )}
      <div className={styles.detailCta}>
        <span className={styles.detailCtaHint}>
          Move back to edit · only before the processing date
        </span>
        <button
          type="button"
          className={styles.detailSaveBtn}
          onClick={onUnproceed}
          disabled={unproceedMutation.isPending}
        >
          <ArrowLeft size={14} strokeWidth={1.75} />
          {unproceedMutation.isPending ? 'Moving…' : 'Move to Order placed'}
        </button>
      </div>
    </>
  );

  return (
    <div className={styles.detailOverlay} onClick={onClose}>
      <aside ref={detailRef} className={styles.detail} role="dialog" aria-modal="true" aria-label={`Order ${order.id}`} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <header className={styles.detailHead}>
          <div>
            <div className={styles.detailEyebrow}>Order · {order.status === 'CONFIRMED' && soIsProceeded(order) ? 'Proceed' : LANE_LABEL[order.status]}</div>
            <h2 className={styles.detailTitle}>{order.id}</h2>
            <div className={styles.detailSub}>
              {order.customerName} · placed {fmtTimeAgo(order.placedAt)} by {order.staffName ?? '—'}
            </div>
          </div>
          <div className={styles.detailHeadActions}>
            {isPhone ? (
              <Link to={`/print/sales-order/${order.id}`} className={styles.detailPrintBtn} aria-label="View SO / PDF">
                <FileText size={14} strokeWidth={1.75} />
                PDF
              </Link>
            ) : openInHouzs}
            <IconButton
              icon={<X size={18} strokeWidth={1.75} />}
              aria-label="Close"
              onClick={onClose}
            />
          </div>
        </header>

        {isPhone && (
          <OrderTabs
            value={tab}
            onChange={goToTab}
            pieces={order.pieces}
            customerNeeds={!edited.customerName.trim() ? 'name' : customerInfoOk ? null : 'email'}
            deliveryNeeds={!addressOk ? 'address' : editablePlaced && !(dateOk && processingDateOk) ? 'date' : null}
            paidPct={paidPct}
            paidOk={paidOk}
          />
        )}

        <div ref={bodyRef} className={styles.detailBody}>
          <section className={styles.detailSection} {...part('items')}>
            <h4 className={styles.detailSectionTitle}>
              Items <span className={styles.detailSectionMeta}>{order.pieces} {order.pieces === 1 ? 'piece' : 'pieces'}</span>
            </h4>
            <div className={styles.detailItems}>
              {order.items.map((it, i) => (
                <div key={i}>
                  <div className={styles.detailItem}>
                    <div
                      className={styles.detailItemPhoto}
                      style={it.productImage ? { backgroundImage: `url(${it.productImage})` } : undefined}
                    >
                      {!it.productImage && <Package size={16} strokeWidth={1.5} />}
                    </div>
                    <div className={styles.detailItemBody}>
                      <div className={styles.detailItemName}>{it.productName ?? 'Product'}</div>
                      {it.remark && <div className={styles.detailSectionMeta}>Remark: {it.remark}</div>}
                    </div>
                    {/* TBC fill-in (Loo 2026-06-11) — complete the customer's
                        deferred picks (fabric / dimensions / add-ons) or swap
                        the product. Same gate as the header fields. */}
                    {editablePlaced && it.edit && (
                      <IconButton
                        icon={<Pencil size={16} strokeWidth={1.75} />}
                        aria-label={`Edit ${it.productName ?? 'item'}`}
                        onClick={() => setEditLineIdx(editLineIdx === i ? null : i)}
                      />
                    )}
                    <div className={styles.detailItemQty}>×{it.qty}</div>
                    <div className={styles.detailItemPrice}>
                      <span className={styles.detailItemPriceUnit}>RM</span>{fmtMoney(it.lineTotal)}
                    </div>
                  </div>
                  {editablePlaced && it.edit && editLineIdx === i && (
                    <TbcLineEditor
                      docNo={order.id}
                      target={it.edit}
                      onTouched={setItemTouched}
                      onSaved={() => { done('Saved'); setEditLineIdx(null); }}
                      onClose={() => setEditLineIdx(null)}
                    />
                  )}
                </div>
              ))}
            </div>
            {/* Add product (Task 9, 2026-06-17) — shown only while the SO is in the
                Order placed lane (CONFIRMED + not yet proceeded). editablePlaced
                matches the server's add-item gate: CONFIRMED, no proceeded_at stamp,
                no downstream DO/SI (those flip the status), processing date not
                passed. Navigates to the catalog in addToOrder mode so the
                configurator threads the SO number straight through. */}
            {editablePlaced && (
              <div className={styles.detailFootActions} style={{ marginTop: 8 }}>
                <Link
                  to={`/catalog?addToOrder=${encodeURIComponent(order.id)}`}
                  className={styles.detailPrintBtn}
                >
                  <Plus size={14} strokeWidth={1.75} />
                  Add product
                </Link>
              </div>
            )}
            <div className={styles.detailTotalsRow}>
              <span>Subtotal</span>
              <span><span className={styles.detailItemPriceUnit}>RM</span>{fmtMoney(order.subtotal)}</span>
            </div>
            {order.addonTotal > 0 && (
              <div className={styles.detailTotalsRow}>
                <span>Add-ons</span>
                <span><span className={styles.detailItemPriceUnit}>RM</span>{fmtMoney(order.addonTotal)}</span>
              </div>
            )}
            <div className={`${styles.detailTotalsRow} ${styles.detailTotalsRowGrand}`}>
              <span>Total</span>
              <span><span className={styles.detailItemPriceUnit}>RM</span>{fmtMoney(order.total)}</span>
            </div>
          </section>

          {isPhone && (openInHouzs || moveBack) && (
            <section className={`${styles.detailSection} ${styles.detailMore}`} hidden={tab !== 'items'}>
              {moveBack}
              {openInHouzs}
              {openHouzsError && <p className={styles.detailFootError}>{openHouzsError}</p>}
            </section>
          )}

          <section className={styles.detailSection} {...part('customer')}>
            <h4 className={styles.detailSectionTitle}>
              Customer
              <span className={`${styles.detailTick} ${customerInfoOk ? styles.detailTickOk : ''}`}>
                {customerInfoOk ? 'Complete' : 'Incomplete'}
              </span>
            </h4>
            <div className={styles.detailFieldGrid}>
              <DetailField label="Full name *" disabled={!canEditDetails}>
                <input
                  type="text"
                  value={edited.customerName}
                  onChange={(e) => set('customerName', e.target.value)}
                  disabled={!canEditDetails}
                  placeholder="Customer's full name"
                />
              </DetailField>
              <DetailField label="Phone" disabled={!canEditDetails}>
                <CountryPhoneInput
                  value={edited.customerPhone ?? ''}
                  onChange={(next) => set('customerPhone', next)}
                  disabled={!canEditDetails}
                />
              </DetailField>
              <DetailField label="Email *" span={2} disabled={!canEditDetails}>
                <input
                  type="email"
                  value={edited.customerEmail ?? ''}
                  onChange={(e) => set('customerEmail', e.target.value)}
                  disabled={!canEditDetails}
                  placeholder="customer@example.com"
                />
              </DetailField>
            </div>
          </section>

          <section className={styles.detailSection} {...part('delivery')}>
            <h4 className={styles.detailSectionTitle}>
              Delivery
              <span className={`${styles.detailTick} ${addressOk ? styles.detailTickOk : ''}`}>
                {addressOk ? 'Set' : 'Missing'}
              </span>
            </h4>
            <div className={styles.detailFieldGrid}>
              <DetailField label="Address line 1 *" span={2} disabled={!canEditDetails}>
                <input
                  type="text"
                  value={edited.customerAddress ?? ''}
                  onChange={(e) => set('customerAddress', e.target.value)}
                  disabled={!canEditDetails}
                  placeholder="Unit, street, area"
                />
              </DetailField>
              <DetailField label="Address line 2" span={2} disabled={!canEditDetails}>
                <input
                  type="text"
                  value={edited.customerAddressLine2 ?? ''}
                  onChange={(e) => set('customerAddressLine2', e.target.value)}
                  disabled={!canEditDetails}
                  placeholder="Apt, floor, building (optional)"
                />
              </DetailField>
              {/* State/City/Postcode are CONTROLLED fields on the Houzs server —
                  locked once processing_date passes (state → warehouse binding
                  is why). Address line 1/2 above stay on the looser
                  `canEditDetails` because Houzs treats them as FREE. */}
              <DetailField label="State *" disabled={!canEditControlledAddress}>
                <select
                  value={edited.customerState ?? ''}
                  onChange={(e) => {
                    setEdited((p) => ({
                      ...p,
                      customerState: e.target.value || null,
                      customerCity: null,
                      customerPostcode: null,
                    }));
                  }}
                  disabled={!canEditControlledAddress}
                >
                  <option value="">Select state…</option>
                  {states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </DetailField>
              <DetailField label="City *" half disabled={!canEditControlledAddress || !edited.customerState}>
                <select
                  value={edited.customerCity ?? ''}
                  onChange={(e) => {
                    setEdited((p) => ({
                      ...p,
                      customerCity: e.target.value || null,
                      customerPostcode: null,
                    }));
                  }}
                  disabled={!canEditControlledAddress || !edited.customerState}
                >
                  <option value="">{edited.customerState ? 'Select city…' : 'Pick state first'}</option>
                  {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </DetailField>
              <DetailField label="Postcode *" half disabled={!canEditControlledAddress || !edited.customerCity}>
                <select
                  value={edited.customerPostcode ?? ''}
                  onChange={(e) => set('customerPostcode', e.target.value || null)}
                  disabled={!canEditControlledAddress || !edited.customerCity}
                >
                  <option value="">
                    {!edited.customerState ? 'Pick state first'
                      : !edited.customerCity ? 'Pick city first'
                      : 'Select postcode…'}
                  </option>
                  {postcodes.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </DetailField>
              {/* Dates feed production scheduling — locked in Proceed (D4); edit
                  them by un-proceeding back to Order placed first. The processing
                  date is production's "ready to build" signal, so it stays locked
                  until ≥30% is collected (paidForProcDateOk) — mirrors the
                  server's processing_date_unpaid guard (Houzs owner 2026-07-14
                  relaxed from 50% to 30%; POS aligned 2026-07-22). Loo 2026-06-30. */}
              <DetailField label="Processing date" half disabled={!editablePlaced || !paidForProcDateOk}>
                <input
                  type="date"
                  value={edited.processingDate ?? ''}
                  onChange={(e) => set('processingDate', e.target.value || null)}
                  disabled={!editablePlaced || !paidForProcDateOk}
                  min={todayMY}
                  max={edited.deliveryDate ?? undefined}
                />
                {editablePlaced && !paidForProcDateOk && (
                  <p className={styles.fieldHint}>
                    Set the processing date once ≥30% of the total is paid.
                  </p>
                )}
              </DetailField>
              <DetailField label="Delivery date" half disabled={!editablePlaced}>
                <input
                  type="date"
                  value={edited.deliveryDate ?? ''}
                  onChange={(e) => set('deliveryDate', e.target.value || null)}
                  disabled={!editablePlaced}
                  min={minDeliveryDate}
                />
              </DetailField>
              {editablePlaced && datesWait && (
                <p className={`${styles.fieldHint} ${styles.datesOff}`}>
                  Moving back took these dates off the order. Move to Proceed puts them back.
                </p>
              )}
            </div>
          </section>

          <section className={styles.detailSection} {...part('payment')}>
            <h4 className={styles.detailSectionTitle}>
              Payment
              <span className={`${styles.detailTick} ${paidOk ? styles.detailTickOk : ''}`}>
                {paidOk ? '≥ 50% paid' : 'Below 50%'}
              </span>
            </h4>
            <div className={styles.detailKV}><span>Method</span><span>{order.paymentMethod ?? 'Pending'}</span></div>
            <div className={styles.detailKV}>
              <span>Paid so far</span>
              <span>
                <span className={styles.detailItemPriceUnit}>RM</span>{fmtMoney(paidSoFar)}
                {' '}<em>/ {fmtMoney(order.total)}</em>
              </span>
            </div>
            <div className={styles.detailPayBar}>
              <div
                className={`${styles.detailPayBarFill} ${paidPct < 50 ? styles.tilePaidBarFillLow : ''}`}
                style={{ width: `${paidPct}%` }}
              />
            </div>
            <div className={styles.detailPayLegend}>
              <span>{paidPct}% collected</span>
              <span>Threshold · 50%</span>
            </div>
            {(paymentsQ.data ?? []).length > 0 && (
              <div style={{ marginTop: 8 }}>
                {(paymentsQ.data ?? []).map((p) => (
                  <div key={p.id} className={styles.detailKV}>
                    <span>{p.paid_at} · {methodLabels[p.method] ?? p.method}</span>
                    <span>
                      <span className={styles.detailItemPriceUnit}>RM</span>
                      {fmtMoney(readMoneyMyr(p, 'amount'))}
                      {p.approval_code ? <em> · {p.approval_code}</em> : null}
                    </span>
                  </div>
                ))}
                <div className={styles.detailPayLegend}>
                  <span>{(paymentsQ.data ?? []).length} payment{(paymentsQ.data ?? []).length > 1 ? 's' : ''} recorded</span>
                </div>
              </div>
            )}
            {canEditDetails && outstanding > 0 && (
              <>
                <div className={`${styles.detailFieldGrid} ${styles.detailPayFields}`}>
                  <DetailField label="Method *" disabled={false}>
                    <select value={payMethod} onChange={(e) => {
                      const m = e.target.value as typeof payMethod;
                      setPayMethod(m);
                      if (m !== 'merchant') setPayMerchant('');
                      if (m !== 'merchant' && m !== 'installment') setPayInstallmentMonths(null);
                      if (m !== 'transfer') setPayOnlineType('');
                    }}>
                      {PAYMENT_METHOD_CODES.map((code) => (
                        <option key={code} value={code}>{methodLabels[code] ?? code}</option>
                      ))}
                    </select>
                  </DetailField>
                  {payMethod === 'merchant' && (
                    <DetailField label="Merchant *" half disabled={false}>
                      <select value={payMerchant} onChange={(e) => setPayMerchant(e.target.value)}>
                        <option value="">Select…</option>
                        {merchants.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </select>
                    </DetailField>
                  )}
                  {payMethod === 'transfer' && (
                    <DetailField label="Online type" disabled={false}>
                      <select value={payOnlineType} onChange={(e) => setPayOnlineType(e.target.value)}>
                        <option value="">Select…</option>
                        {onlineTypes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </DetailField>
                  )}
                  {(payMethod === 'merchant' || payMethod === 'installment') && (
                    <DetailField label="Installment term" half={payMethod === 'merchant'} disabled={false}>
                      <select
                        value={payInstallmentMonths ?? ''}
                        onChange={(e) => setPayInstallmentMonths(e.target.value ? Number(e.target.value) : null)}
                      >
                        <option value="">One-off</option>
                        {installmentPlans
                          .map((o) => parseTermMonths(o.value))
                          .filter((n): n is number => n !== null)
                          .map((t) => <option key={t} value={t}>{t} months</option>)}
                      </select>
                    </DetailField>
                  )}
                </div>
                <div className={`${styles.detailFieldGrid} ${styles.detailPayFields}`}>
                  <DetailField label={isPhone ? 'Amount (RM)' : 'Record payment (RM)'} half disabled={false}>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, order.total - paidSoFar)}
                      value={paymentAdd}
                      onChange={(e) => setPaymentAdd(e.target.value)}
                      placeholder="0"
                    />
                  </DetailField>
                  <DetailField label="Approval code" half disabled={false}>
                    <input
                      type="text"
                      value={edited.approvalCode ?? ''}
                      onChange={(e) => set('approvalCode', e.target.value)}
                      placeholder="POS terminal ref"
                    />
                  </DetailField>
                </div>
                <div style={{ marginTop: 8 }}>
                  <DetailField label={`Payment slip / proof${payProofNeeded ? ' *' : ''}`} disabled={false}>
                    <SlipUploadStep
                      key={slipResetKey}
                      onConfirmed={(id) => setPaySlipSession(id)}
                      onCleared={() => setPaySlipSession(null)}
                    />
                  </DetailField>
                </div>

                {paymentMutation.error && (
                  <p className={styles.detailFootError}>
                    Payment failed: {describeSoActionError(paymentMutation.error)}
                  </p>
                )}
                <div className={styles.detailCta}>
                  <button
                    type="button"
                    className={styles.detailSaveBtn}
                    onClick={onRecordPayment}
                    disabled={
                      additionalPaid <= 0
                      || paymentMutation.isPending
                      || (payProofNeeded && (paySlipSession === null || !(edited.approvalCode ?? '').trim()))
                      || (payMethod === 'merchant' && !payMerchant)
                      || (payMethod === 'installment' && payInstallmentMonths === null)
                    }
                  >
                    <Receipt size={14} strokeWidth={1.75} />
                    {paymentMutation.isPending ? 'Recording…' : 'Record payment'}
                  </button>
                </div>
              </>
            )}
          </section>

          {order.notes && (
            <section className={styles.detailSection} hidden={isPhone && tab !== 'customer'}>
              <h4 className={styles.detailSectionTitle}>Notes</h4>
              <p className={styles.detailNotes}>{order.notes}</p>
            </section>
          )}
        </div>

        <footer className={styles.detailFoot}>
          {/* Customer-facing Sales Order — always available (incl. locked /
              delivered orders) so the salesperson can pull it up to show or
              hand the customer a PDF. Reads the live mfg_sales_orders model. */}
          {!isPhone && (
            <div className={styles.detailFootActions}>
              <Link to={`/print/sales-order/${order.id}`} className={styles.detailPrintBtn}>
                <FileText size={14} strokeWidth={1.75} />
                View SO / PDF
              </Link>
            </div>
          )}
          {/* Customer / address / payment edit (Loo 2026-06-13) — the Save
              button shows across the whole Proceed lane (canEditDetails). The
              proceed CHECKLIST + Move-to-Proceed stay on Order placed only. */}
          {canEditDetails && (
            <>
              {editablePlaced && (isPhone ? <StillNeeds checklist={checklist} onGo={goToTab} /> : (
                <div className={styles.detailChecklist}>
                  {checklist.map((c) => <ChecklistItem key={c.label} ok={c.ok} label={c.label} />)}
                </div>
              ))}
              {saveMutation.error && (
                <p className={styles.detailFootError}>
                  Save failed: {describeSoActionError(saveMutation.error, isPhone)}
                </p>
              )}
              {proceedMutation.error && (
                <p className={styles.detailFootError}>
                  Proceed failed: {describeSoActionError(proceedMutation.error, isPhone)}
                </p>
              )}
              {saveMutation.data?.deliveryRedetected ? (
                <p className={styles.detailFootInfo}>
                  Customer changed · delivery fee re-detected
                  {saveMutation.data.crossCategory ? ' (cross-category applied)' : ' (standalone rate)'}.
                </p>
              ) : null}
              <div className={styles.detailCta}>
                <button
                  type="button"
                  className={styles.detailSaveBtn}
                  onClick={onSave}
                  disabled={!dirty || saveMutation.isPending || proceedMutation.isPending}
                >
                  <Save size={14} strokeWidth={1.75} />
                  {saveMutation.isPending ? 'Saving…' : 'Save changes'}
                </button>
                {editablePlaced && (
                  <button
                    type="button"
                    className={styles.detailProceedBtn}
                    onClick={onProceed}
                    disabled={!allOk || saveMutation.isPending || proceedMutation.isPending}
                  >
                    Move to Proceed
                    <ArrowRight size={14} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </>
          )}
          {!isPhone && moveBack}
          {!canEditDetails && !canUnproceed && (
            <span className={styles.detailFootInfo}>
              {LANES[2]?.matches.includes(order.status)
                ? 'Delivered · managed in backend'
                : 'Locked · coordinator handling'}
            </span>
          )}
        </footer>
        {isPhone && <LeaveGuard when={unsaved} saved={leavingSaved}>What you changed on this order is not saved yet.</LeaveGuard>}
      </aside>
    </div>
  );
};

/* ─── Footer checklist item ─── */

const ChecklistItem = ({ ok, label }: { ok: boolean; label: string }) => (
  <span className={`${styles.detailCheck} ${ok ? styles.detailCheckOk : ''}`}>
    {ok
      ? <Check size={14} strokeWidth={2.25} />
      : <Circle size={14} strokeWidth={1.75} />}
    {label}
  </span>
);

/* ─── Editable field primitive ─── */

const DetailField = ({ label, span, half, disabled, children }: {
  label: string;
  span?: number;
  /** On a phone a field has the whole row, unless it is half of one. */
  half?: boolean;
  disabled: boolean;
  children: React.ReactNode;
}) => (
  <label
    className={`${styles.detailField} ${half ? styles.detailFieldHalf : ''} ${disabled ? styles.detailFieldDisabled : ''}`}
    style={span === 2 ? { gridColumn: 'span 2' } : undefined}
  >
    <span className={styles.detailFieldLabel}>{label}</span>
    {children}
  </label>
);
