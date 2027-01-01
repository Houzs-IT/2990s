import { memo, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Package,
  Sofa,
  Bed,
  Bath,
  Coffee,
  Baby,
  Star,
  Search,
  RotateCcw,
  Sparkles,
  ImageOff,
  Settings,
  Plus,
  BarChart3,
  Coins,
  ExternalLink,
  Store,
  Rocket,
  BookOpen,
  Bot,
  type LucideIcon,
} from 'lucide-react';
import { fmtRM } from '@2990s/shared';
import { useMfgCatalog, useMfgCatalogRealtime, useCategoriesAll, type MfgCatalogRow, type MfgCatalogCategory, type CategoryRow } from '../lib/queries';
import { useProductModels } from '../lib/products/product-models-queries';
import { withCatalogModelPresentation } from '../lib/catalog-model-presentation';
import { useStaff, isPosSalesRole } from '../lib/staff';
import { useHrAccess, useMaintainAccess, useMarketingAccess } from '../lib/houzs-perms';
import { useMarketingState } from '../lib/marketing-api';
import { useStories } from '../lib/product-story-api';
import { useAiMe } from '../lib/ai-connector-api';
import { SpecWindow } from '../components/story/SpecList';
import { LOOK, isPhotosOnly, isReady, seriesName, storyModels, type Series, type SpecLine } from '../components/story/story-model';
import { authedFetchRaw, IS_HOUZS } from '../lib/apiClient';
import { useCart, cartHasSofa, cartHasMainNonSofa, type FlatConfigSnapshot } from '../state/cart';
import { fmtAccessoryPrice } from '../lib/sofa-accessories';
import { preloadConfiguratorRoute } from '../lib/configurator-route';
import { isLastAnswer } from '../lib/last-answer';
import { CategoryArtwork } from '../components/CategoryArtwork';
import { ProductPhoto } from '../components/ProductPhoto';
import { Topbar } from '../components/Topbar';
import { CustomerOrderFab } from '../components/CustomerOrderFab';
import { useMediaQuery } from '../hooks/useMediaQuery';
import styles from './Catalog.module.css';
import storyCss from '../components/story/story.module.css';

/* TEMPORARY (goes with the Backend emergency hatch) — Backend portal origin
   for the sales-side "Create Sales Order" link. Overridable per environment
   via VITE_BACKEND_PORTAL_URL; defaults to the live CF Pages deployment (the
   same value the API's wrangler.toml BACKEND_PORTAL_URL carries). */
const BACKEND_PORTAL_URL =
  (import.meta.env.VITE_BACKEND_PORTAL_URL as string | undefined) ??
  'https://erp.2990shome.com';

// PR — Commander 2026-05-27: Catalog now reads `mfg_products` (Backend SKU
// Master output) JOINed with `product_models` (photo + Model-level metadata).
// Replaces the prototype's hardcoded `/products` read which never got seeded.
// Sidebar counts roll up from the live mfg_products list; cards render the
// Model photo commander uploaded via Backend → Products → Modular tab.

const CAT_ICON: Record<string, LucideIcon> = {
  sofa: Sofa,
  mattress: Bed,
  bedframe: Bed,
  dining: Coffee,
  bathroom: Bath,
  kids: Baby,
  accessory: Star,
};

const EMPTY_ROWS: MfgCatalogRow[] = [];
const EMPTY_CATEGORIES: CategoryRow[] = [];

const MOBILE_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'mattress', label: 'Mattress' },
  { id: 'bedframe', label: 'Bedframe' },
  { id: 'sofa', label: 'Sofa' },
  { id: 'accessory', label: 'Accessories' },
] as const;

const productInitial = (name: string): string =>
  name?.trim()?.charAt(0)?.toUpperCase() ?? '?';

/* Catalog filter persistence (Loo 2026-06-09). The category + brand live in the
   URL search params (?cat=&brand=), NOT component state. That makes them part of
   the history entry, so EITHER Back — the browser/swipe back OR the in-app ←
   (which now does navigate(-1)) — pops to the exact catalogue URL and shows the
   same category. Scroll is restored by <ScrollRestoration> in the router. A
   plain /catalog (New Order, deep link) has no params → opens clean on "All
   open". Search text stays component-local (transient). Replaces the earlier
   nav-state approach, which only the in-app button could trigger. */

/** Group SKUs by Model so the grid renders one card per Model, not one per
 *  SKU. A Model with 6 sizes would otherwise spam the grid with 6 identical
 *  photos. Cards then show "By size" / "6 variants" as the price hint. */
interface CatalogCard {
  modelKey:    string;       // model_id when present, else SKU id (orphan)
  categoryId:  string;
  /** Raw mfg category enum — drives flat-product direct-add (ACCESSORY/SERVICE). */
  category:    MfgCatalogCategory;
  name:        string;
  description: string | null;
  branding:    string | null;
  photoUrl:    string | null;
  /** Lead SKU's code — shown on the card chip + used in the configure link. */
  leadSku:     string;
  leadSkuId:   string;
  variantCount: number;
  /** Lowest base price among variants (sen). null when no SKU has a price. */
  minPriceSen: number | null;
  /** All matching mfg_product ids — used for filter scoring. */
  skuCodes:    string[];
}

/* Commander 2026-05-28: drop the trailing "(K)" / "(Q)" / "(7FT)" /
   "(L)" type size suffix from a SKU description string so the catalog
   card reads as a model, not a single-size line item. Matches both
   1-letter mattress size codes (K, Q, S, SS, SK, SP) and free-form
   parenthesised sizes (numeric, FT, CM, etc.). Returns null/empty
   unchanged. Trailing whitespace cleaned up too. */
function stripSizeSuffix(s: string | null | undefined): string | null {
  if (!s) return s ?? null;
  return s.replace(/\s*\([^()]+\)\s*$/, '').trim() || null;
}

/* Commander 2026-05-28: bucket the filtered cards by branding so the
   catalog renders one section per brand (HAPPI.S / 2990 / Other). Sort
   ordering: non-null brands alphabetical, "Other" last. Cards within
   each section keep their existing global name-sort order. */
function groupByBranding(cards: CatalogCard[]): { branding: string; items: CatalogCard[] }[] {
  const map = new Map<string, CatalogCard[]>();
  for (const c of cards) {
    const key = (c.branding ?? '').trim() || 'Other';
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(c);
  }
  return Array.from(map.entries())
    .sort((a, b) => {
      if (a[0] === 'Other') return 1;
      if (b[0] === 'Other') return -1;
      return a[0].localeCompare(b[0]);
    })
    .map(([branding, items]) => ({ branding, items }));
}

function buildCards(rows: MfgCatalogRow[]): CatalogCard[] {
  const groups = new Map<string, CatalogCard>();
  for (const r of rows) {
    // A Sofa Accessory that goes on the sofa is sold from a sofa's Custom build
    // only (owner 2026-10-16). One switched off "On the sofa" (owner 2026-10-24:
    // a pillow is bought on its own) is a card like any accessory — its page
    // asks for the fabric every Sofa Accessory line needs. lib/sofa-accessories.ts.
    if (r.onSofa) continue;
    const key = r.modelId ?? r.id; // orphan SKUs (no model) get their own card
    const existing = groups.get(key);
    if (existing) {
      existing.variantCount += 1;
      existing.skuCodes.push(r.code);
      if (r.basePriceSen != null && (existing.minPriceSen == null || r.basePriceSen < existing.minPriceSen)) {
        existing.minPriceSen = r.basePriceSen;
      }
      continue;
    }
    groups.set(key, {
      modelKey:     key,
      categoryId:   r.categoryId,
      category:     r.category,
      // Prefer the Model's name (clean — "ADDA") over the SKU's name
      // ("SOFA ADDA 1A(LHF)") so cards read like a product, not a line item.
      name:         r.modelName ?? r.name,
      /* Commander 2026-05-28: strip the trailing size suffix from the
         displayed detail line so cards show "2990 AKKA-FIRM MATT" instead
         of "2990 AKKA-FIRM MATT (K)". Matches "(K)" / "(Q)" / "(SS)" /
         numeric variants and any trailing size-only parens. Same rule
         applies to sofa size suffixes ("(7FT)" etc.). */
      description:  stripSizeSuffix(r.description),
      branding:     r.branding,
      photoUrl:     r.photoUrl,
      leadSku:      r.code,
      leadSkuId:    r.id,
      variantCount: 1,
      minPriceSen:  r.basePriceSen,
      skuCodes:     [r.code],
    });
  }
  // Stable sort: by name within each category, but the grid layer doesn't
  // know about categories so we just sort by name globally.
  return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export const Catalog = () => {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const catalog = useMfgCatalog();
  // The company-scoped list contains display/config metadata only. Share its
  // cache with Modular and load in parallel; selling rows can render immediately.
  const models = useProductModels({ refetchInterval: 30_000 });
  const { data: staff } = useStaff();
  /* The OPEX section's own gate — the Houzs `scm.hr.read` key, not the POS role.
     Cached for 5 minutes and shared with the route guard, so this costs one
     /auth/me per session rather than one per catalogue paint. */
  const { canRead: canReadHr } = useHrAccess();
  /* Maintain section visibility. NOT isGlobalCurator(staff.role) any more —
     a Houzs Title rename turned that off for the owner on 2026-09-07; see
     useMaintainAccess's header. */
  const { canMaintain } = useMaintainAccess();
  /* MARKETING section (owner 2026-10-08) — the marketing account, plus the
     Maintain tier who already had Sales analysis. The pill on Product
     launching counts requests still in Pending Info. */
  const { canUseMarketing } = useMarketingAccess();
  // Only the sidebar badge needs this full marketing snapshot. Let the selling
  // catalog arrive before adding its request to the initial network traffic.
  const marketing = useMarketingState(canUseMarketing && catalog.data !== undefined);
  const pendingLaunches = (marketing.data?.requests ?? []).filter((r) => r.status === 'pending').length;
  /* PRODUCT STORY (owner 2026-12-21): which cards offer "View story", or only its
     customers' homes while nothing is written of it (2027-01-01), and how
     many products still have none — a count for who writes them here, so not once
     Marketing View does. After the selling catalog, like Marketing's;
     when it cannot load, the catalog simply shows no story rows. */
  const stories = useStories(catalog.data !== undefined);
  const storied = useMemo(
    () => new Set((stories.data?.stories ?? []).filter((s) => isReady(s.content)).map((s) => s.modelId)),
    [stories.data],
  );
  const homesOnly = useMemo(
    () => new Set((stories.data?.stories ?? []).filter((s) => isPhotosOnly(s.content)).map((s) => s.modelId)),
    [stories.data],
  );
  const missingStories = stories.data && !stories.data.fromMarketing ? storyModels(models.data ?? []).filter((m) => !storied.has(m.id)).length : 0;
  /* AI CONNECTOR (owner 2026-12-25): for whoever runs it, and whoever it is open to. */
  const { data: ai } = useAiMe(catalog.data !== undefined);
  /* A card's badge is the product's series (owner 2026-12-25), or its brand when it
     is in none. None at all until the series are in: a badge must not change in
     front of a customer. When they cannot load, every card shows its brand. */
  const seriesOf = stories.data?.seriesOf;
  const seriesList = stories.data?.series;
  useMfgCatalogRealtime();
  const allCategories = useCategoriesAll();
  // The next screen is mostly a product's: have it ready while the cards are being looked at.
  useEffect(() => {
    const later = setTimeout(() => { if (navigator.onLine) preloadConfiguratorRoute(); }, 3_000);
    return () => clearTimeout(later);
  }, []);

  // Category + brand live in the URL so BOTH back paths (browser/swipe back and
  // the in-app navigate(-1)) restore them; { replace: true } keeps a category
  // click from spamming history. Search stays local (transient typing).
  const [searchParams, setSearchParams] = useSearchParams();
  const activeCat = searchParams.get('cat') ?? 'all';
  const activeBranding = searchParams.get('brand') ?? 'all';
  // Add-to-placed-SO mode: ?addToOrder=SO-XXXX is carried from My orders
  // through Catalog so clicking a product threads the param to the Configurator.
  const addToOrderParam = searchParams.get('addToOrder') ?? undefined;
  const [query, setQuery] = useState('');

  const setParam = (key: 'cat' | 'brand', value: string) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === 'all') next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });

  /* TEMPORARY (Backend emergency hatch) — fetch a one-time sign-in token and
     open the Backend SO create form with it. The tab is opened synchronously
     inside the click gesture (popup blockers kill window.open calls that
     happen after an await), then pointed at /sso once the token arrives. */
  const [ssoBusy, setSsoBusy] = useState(false);
  const openBackendSo = async () => {
    if (ssoBusy) return;
    setSsoBusy(true);
    const tab = window.open('', '_blank');
    try {
      // NOTE: the Backend-SSO emergency hatch is a 2990-only flow — /pos/backend-sso
      // mints a Supabase token_hash for the 2990 Backend portal. On the Houzs target
      // this endpoint does not exist; the call 404s and the catch below alerts. See
      // the port FLAG. Auth still flows through the single seam (authedFetchRaw).
      const res = await authedFetchRaw('/pos/backend-sso', {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`backend-sso failed (${res.status})`);
      const body = (await res.json()) as { tokenHash?: string };
      if (!body.tokenHash) throw new Error('backend-sso returned no token');
      const url = `${BACKEND_PORTAL_URL}/sso#token_hash=${encodeURIComponent(body.tokenHash)}`;
      if (tab) tab.location.replace(url);
      else window.open(url, '_blank');
    } catch (err) {
      tab?.close();
      console.error('[backend-sso]', err);
      window.alert('Could not open the Backend order form. Please try again.');
    } finally {
      setSsoBusy(false);
    }
  };
  const setActiveCat = (c: string) => setParam('cat', c);
  const setActiveBranding = (b: string) => setParam('brand', b);

  const rows = useMemo(
    () => withCatalogModelPresentation(catalog.data ?? EMPTY_ROWS, models.data ?? []),
    [catalog.data, models.data],
  );
  const cards = useMemo(() => buildCards(rows), [rows]);

  /* Sofa-exclusivity (Commander 2026-05-30): a sofa is sold on its own ticket.
     When the cart holds a sofa, non-sofa cards are disabled (and vice versa);
     multiple sofas together are fine. Mirrors the cart store guard
     (cartCategoryConflict) + the Sales Order backend rule. */
  const cartLines = useCart((s) => s.lines);
  const hasSofa = cartHasSofa(cartLines);
  // Accessories pair with anything, so only mattress/bedframe ("MAIN non-sofa")
  // constrains a sofa — mirrors cartCategoryConflict + the server rule.
  const hasMainNonSofa = cartHasMainNonSofa(cartLines);

  // Categories come from the categories table directly (not derived from
  // products) so TBC ones still render even with zero products. Brandings
  // come from the live data since only seeded brands are useful as a filter.
  const cats = allCategories.data ?? EMPTY_CATEGORIES;

  const brandingList = useMemo<string[]>(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.branding) set.add(r.branding);
    return Array.from(set).sort();
  }, [rows]);

  const liveCats = useMemo(() => cats.filter((c) => !c.tbc), [cats]);
  const tbcCats = useMemo(() => cats.filter((c) => c.tbc), [cats]);

  // Counts roll up at the card layer (one per Model) so the sidebar reads
  // "Sofas · 12" instead of "Sofas · 180" when each Model has 15 SKUs.
  const counts = useMemo(() => {
    const open = new Set(liveCats.map((c) => c.id));
    const c: Record<string, number> = {
      all: cards.filter((p) => open.has(p.categoryId)).length,
    };
    for (const cat of cats) {
      c[cat.id] = cards.filter((p) => p.categoryId === cat.id).length;
    }
    return c;
  }, [cards, cats, liveCats]);

  const filtered = useMemo(() => {
    const open = new Set(liveCats.map((c) => c.id));
    const q = query.trim().toLowerCase();
    return cards.filter((p) => {
      if (activeCat === 'all') {
        if (!open.has(p.categoryId)) return false;
      } else if (p.categoryId !== activeCat) {
        return false;
      }
      if (activeBranding !== 'all' && p.branding !== activeBranding) return false;
      if (q) {
        const series = seriesOf?.[p.modelKey];
        const hit =
          p.name.toLowerCase().includes(q) ||
          p.skuCodes.some((s) => s.toLowerCase().includes(q)) ||
          (!!series && seriesName(seriesList, series).toLowerCase().includes(q)) ||
          (p.description?.toLowerCase().includes(q) ?? false) ||
          (p.branding?.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      return true;
    });
  }, [cards, activeCat, activeBranding, query, liveCats, seriesOf, seriesList]);

  const brandGroups = useMemo(() => groupByBranding(filtered), [filtered]);

  const resetFilters = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('cat');
      next.delete('brand');
      return next;
    }, { replace: true });
    setQuery('');
  };

  const catalogActions = (
    <>
    <div className={styles.sideHeading}>Quick</div>
    <button
      type="button"
      className={styles.sideItem}
      onClick={resetFilters}
    >
      <RotateCcw size={16} strokeWidth={1.75} />
      <span className={styles.sideLabel}>Reset filters</span>
    </button>
    <button
      type="button"
      className={styles.sideItem}
      onClick={() => setActiveCat('mattress')}
    >
      <Sparkles size={16} strokeWidth={1.75} />
      <span className={styles.sideLabel}>Bestsellers</span>
    </button>

    {/* PR — Commander 2026-05-28: moved Products + SO Maintenance
        out of the top-right toolbar into the bottom-left sidebar.
        They sit under a "Maintain" heading just above the Honest
        Pricing footer so they're the last thing in the rail —
        away from the per-session category browsing flow above. */}
    {/* MAINTAIN is master-admin tooling (New Order / Products / SO
        Maintenance; Sales analysis moved to MARKETING below). Shown to the
        POS curator roles OR to anyone Houzs itself calls an SCM config
        writer — useMaintainAccess. Sales etc. don't see the section, and
        the three routes are guarded in router.tsx (MaintainGate) with the
        SAME predicate so a hand-typed URL can't bypass the hide. */}
    {/* TEMPORARY (Loo 2026-06-10) — emergency hatch while the new POS
        order flow stabilises: sales-side roles get a button that opens
        the Backend's raw SO create form ALREADY SIGNED IN (salespeople
        have no Backend password). POST /pos/backend-sso mints a
        one-time magic-link token for the signed-in salesperson; the
        Backend's /sso page exchanges it for its own session. The
        Backend's POS-only block carves out the Sales Order module to
        match (apps/backend/src/lib/auth.tsx posOnlyAllowedPath).
        Delete this block + openBackendSo + isPosSalesRole + the
        Backend carve-out together once everyone creates orders from
        POS again. */}
    {/* 2990-only emergency hatch: on the Houzs target the POS IS the order
        flow and /pos/backend-sso does not exist (404), so hide it. */}
    {!IS_HOUZS && isPosSalesRole(staff?.role) && (
      <>
        <div className={styles.sideHeading}>Backend</div>
        <button
          type="button"
          className={styles.sideItem}
          onClick={() => void openBackendSo()}
          disabled={ssoBusy}
        >
          <ExternalLink size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>
            {ssoBusy ? 'Opening…' : 'Create Sales Order'}
          </span>
        </button>
      </>
    )}

    {canMaintain && (
      <>
        <div className={styles.sideHeading}>Maintain</div>
        {/* Commander 2026-05-28 ("就直接添加一个 New Order 的 button…
            不要跳 Backend, 永远在 POS 系统里"): customer-first SO creation
            path. Click → POS-native customer form → POSTs empty SO,
            lands on the existing handover-confirmed thank-you screen. */}
        <Link to="/new-order" className={styles.sideItem}>
          <Plus size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>New Order</span>
        </Link>
        <Link to="/products" className={styles.sideItem}>
          <Package size={16} strokeWidth={1.75} />
          {/* The phone's menu has "Products" at its top already: this catalog (owner 2026-12-27). */}
          <span className={styles.sideLabel}>{isPhone ? 'Products & prices' : 'Products'}</span>
        </Link>
        <Link to="/sales-order-maintenance" className={styles.sideItem}>
          <Settings size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>SO Maintenance</span>
        </Link>
      </>
    )}

    {/* OPEX — operating-expense tooling (Loo 2026-08-31). Its own
        heading, NOT under Maintain, because it is gated differently:
        Maintain keys off the POS role, this keys off the Houzs
        permission `scm.hr.read`, which is what the /hr API actually
        enforces. A super_admin without that key does not see it, and
        someone who holds it does — which is the point. */}
    {canReadHr && (
      <>
        <div className={styles.sideHeading}>OPEX</div>
        <Link to="/opex/commission" className={styles.sideItem}>
          <Coins size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>Commission</span>
        </Link>
      </>
    )}

    {/* MARKETING (owner 2026-10-08) — after OPEX, above the Honest pricing
        footer. Sales analysis moved here from Maintain. Same predicate as the
        /marketing route guard and 2990's /marketing API (useMarketingAccess). */}
    {canUseMarketing && (
      <>
        <div className={styles.sideHeading}>Marketing</div>
        <Link to="/marketing?tab=display" className={styles.sideItem}>
          <Store size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>Showroom display</span>
        </Link>
        <Link to="/marketing?tab=launch" className={styles.sideItem}>
          <Rocket size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>Product launching</span>
          {pendingLaunches > 0 && <span className={styles.sideBadge}>{pendingLaunches}</span>}
        </Link>
        <Link to="/marketing?tab=sales" className={styles.sideItem}>
          <BarChart3 size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>Sales analysis</span>
        </Link>
        <Link to="/marketing?tab=story" className={styles.sideItem}>
          <BookOpen size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>Product story</span>
          {missingStories > 0 && <span className={styles.sideBadge} aria-label={`${missingStories} products have no info yet`}>{missingStories}</span>}
        </Link>
      </>
    )}

    {ai && (ai.manager || ai.level !== 'off') && (
      <>
        <div className={styles.sideHeading}>System</div>
        <Link to="/ai-connector" className={styles.sideItem}>
          <Bot size={16} strokeWidth={1.75} />
          <span className={styles.sideLabel}>AI Connector</span>
        </Link>
      </>
    )}
    </>
  );

  const iconFor = (catId?: string | null): LucideIcon =>
    catId ? CAT_ICON[catId] ?? Package : Package;

  const searchControl = (
    <div className={styles.search}>
      <Search size={isPhone ? 18 : 14} strokeWidth={1.75} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search products"
        placeholder={isPhone ? 'Search products, SKU or brand' : 'Name, SKU, brand…'}
        title="Search product name, SKU or brand"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
    </div>
  );

  return (
    <>
      <Topbar
        step="cart"
        centerBelowOnMobile
        centerSlot={isPhone ? searchControl : undefined}
        mobileMenuSlot={catalogActions}
      />
      <main className={styles.app}>
      {/* Without its categories a card is in none of them, and all were left out for a moment. */}
      {catalog.isLoading || allCategories.isLoading ? (
        <p className={styles.empty}>Loading catalog…</p>
      ) : catalog.error ? (
        <p className={styles.empty}>Failed to load: {String(catalog.error)}</p>
      ) : cards.length === 0 ? (
        <p className={styles.empty}>
          No products yet — ask admin to add via Backend → Products & Maintenance → Modular.
        </p>
      ) : (
        <div className={styles.layout}>
          <div className={styles.toolbar}>
            {!isPhone && searchControl}
            <div className={styles.mobileCategories} role="group" aria-label="Product categories">
              {MOBILE_CATEGORIES.map((category) => {
                const available = category.id === 'all' || liveCats.some((item) => item.id === category.id);
                const selected = activeCat === category.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    className={styles.categoryTile}
                    aria-pressed={selected}
                    disabled={!available}
                    onClick={() => setActiveCat(category.id)}
                  >
                    <span className={styles.categoryArtwork}><CategoryArtwork category={category.id} /></span>
                    <span>{category.label}</span>
                    {!available && <span className={styles.categoryUnavailable}>{tbcCats.some((item) => item.id === category.id) ? 'Soon' : 'Unavailable'}</span>}
                  </button>
                );
              })}
            </div>
            <select
              aria-label="Product series"
              className={styles.select}
              value={activeBranding}
              onChange={(e) => setActiveBranding(e.target.value)}
            >
              <option value="all">All series</option>
              {brandingList.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <span className={styles.toolbarCount}>
              {filtered.length} {filtered.length === 1 ? 'piece' : 'pieces'}
            </span>
          </div>

          {/* ─── Left rail ─── */}
          <aside id="catalog-categories" className={styles.sidebar}>
            <div className={styles.sideHeading}>Categories</div>
            <button
              type="button"
              className={`${styles.sideItem} ${activeCat === 'all' ? styles.sideItemActive : ''}`}
              onClick={() => setActiveCat('all')}
            >
              <Package size={16} strokeWidth={1.75} />
              <span className={styles.sideLabel}>All open</span>
              <span className={styles.sideCount}>{counts.all}</span>
            </button>
            {liveCats.map((c) => {
              const Icon = iconFor(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`${styles.sideItem} ${activeCat === c.id ? styles.sideItemActive : ''}`}
                  onClick={() => setActiveCat(c.id)}
                >
                  <Icon size={16} strokeWidth={1.75} />
                  <span className={styles.sideLabel}>{c.label}</span>
                  <span className={styles.sideCount}>{counts[c.id] ?? 0}</span>
                </button>
              );
            })}

            {tbcCats.length > 0 && (
              <>
                <div className={styles.sideHeading}>To be confirmed</div>
                {tbcCats.map((c) => {
                  const Icon = iconFor(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`${styles.sideItem} ${styles.sideItemTbc}`}
                      disabled
                      title="This range is being finalised — opening soon."
                    >
                      <Icon size={16} strokeWidth={1.75} />
                      <span className={styles.sideLabel}>{c.label}</span>
                      <span className={styles.sidePill}>Soon</span>
                    </button>
                  );
                })}
              </>
            )}

            {catalogActions}

            <div className={styles.sideFooter}>
              <div className={styles.sideBrand}>Honest pricing</div>
              <p className={styles.sideBrandBody}>
                Every Model has its own price. No markups, no surprises.
              </p>
            </div>
          </aside>

          {/* ─── Main grid ─── */}
          <section className={styles.main}>
            {(hasSofa || hasMainNonSofa) && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                padding: '10px 14px', marginBottom: 12,
                background: 'var(--c-paper)',
                border: '1px solid var(--line-strong)',
                borderRadius: 'var(--radius-md, 10px)',
                fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-12)', color: 'var(--c-ink)',
              }}>
                <Sofa size={16} strokeWidth={1.75} />
                <span>
                  {hasSofa
                    ? "Sofa order — sofas don't share an order with mattresses or bedframes (accessories are fine). Check out or clear the cart to switch categories."
                    : 'This order has a mattress or bedframe. Sofas are placed separately — check out or clear the cart to start a sofa order.'}
                </span>
              </div>
            )}

            {filtered.length === 0 ? (
              <div className={styles.gridEmpty}>
                <h4>No pieces match.</h4>
                <p>Try clearing the search or pick a different category.</p>
                <button type="button" className={styles.resetBtn} onClick={resetFilters}>
                  Reset filters
                </button>
              </div>
            ) : (
              /* Commander 2026-05-28: group by branding. 2990 has 2 brands
                 (2990, HAPPI.S); each renders as a section with a header
                 chip + its own card grid. Null/empty branding lands in
                 "Other". Card layout inside each section reuses the
                 existing .grid CSS class so spacing/columns stay identical. */
              brandGroups.map(({ branding, items }, groupIndex) => (
                <section key={branding} style={{ marginBottom: 24 }}>
                  <header className={styles.brandGroupHeader} style={{
                    display: 'flex', alignItems: 'baseline', gap: 8,
                    padding: '4px 0 8px',
                  }}>
                    <span style={{
                      fontFamily: 'var(--font-sans)',
                      fontSize: 'var(--fs-12)',
                      fontWeight: 700,
                      letterSpacing: 0.5,
                      textTransform: 'uppercase',
                      background: 'var(--c-paper)',
                      color: 'var(--c-ink)',
                      border: '1px solid var(--line-strong)',
                      padding: '2px 10px',
                      borderRadius: 'var(--radius-pill, 999px)',
                    }}>{branding}</span>
                    <span style={{
                      fontFamily: 'var(--font-sans)',
                      fontSize: 'var(--fs-11)',
                      color: 'var(--fg-muted)',
                    }}>
                      {items.length} {items.length === 1 ? 'piece' : 'pieces'}
                    </span>
                  </header>
                  <div className={styles.grid}>
                    {items.map((p, itemIndex) => {
                      const series = seriesOf?.[p.modelKey] ?? 0;
                      return <ProductCard
                        key={p.modelKey}
                        p={p}
                        series={series}
                        badge={stories.isLoading ? null : series ? seriesName(seriesList, series) : p.branding}
                        eagerPhoto={groupIndex === 0 && itemIndex < 4}
                        blocked={
                          (p.categoryId === 'sofa' && hasMainNonSofa) ||
                          ((p.categoryId === 'mattress' || p.categoryId === 'bedframe') && hasSofa)
                        }
                        addToOrder={addToOrderParam}
                        old={(p.category === 'ACCESSORY' || p.category === 'SERVICE') && isLastAnswer(catalog.dataUpdatedAt)}
                        story={storied.has(p.modelKey) ? 'View story' : homesOnly.has(p.modelKey) ? 'In real homes' : undefined}
                        spec={stories.data?.specs?.[p.modelKey]}
                        canEditStory={canUseMarketing && !stories.data?.fromMarketing}
                      />;
                    })}
                  </div>
                </section>
              ))
            )}
          </section>

        </div>
      )}

    </main>
    <CustomerOrderFab />
    </>
  );
};

interface SellingCardProps {
  p: CatalogCard;
  /** 0 = none: the badge is the brand. */
  series: Series;
  badge: string | null;
  blocked?: boolean;
  addToOrder?: string;
  eagerPhoto: boolean;
  /** The price is still the last visit's, for a second after opening: not one to add to the cart
   *  with a tap. The product's own page asks for today's. */
  old: boolean;
}

/** A product with a story keeps its card exactly as it was, with a row under it that
 *  opens the story. Of one with no story yet it opens its customers' homes, its
 *  specifications, or both. */
const ProductCard = memo(function ProductCard({ story, spec, canEditStory, ...card }: SellingCardProps & { story?: 'View story' | 'In real homes'; spec?: SpecLine[]; canEditStory: boolean }) {
  const [reading, setReading] = useState(false);
  if (!story && !spec?.length) return <SellingCard {...card} />;
  return (
    <div className={storyCss.cardWrap}>
      <SellingCard {...card} />
      <div className={storyCss.cardRow}>
        {story && <Link to={`/product-story/${card.p.modelKey}`} aria-label={`${story}, ${card.p.name}`}>{story}</Link>}
        {story !== 'View story' && !!spec?.length && <button type="button" aria-label={`Specifications, ${card.p.name}`} onClick={() => setReading(true)}>Specifications</button>}
        {reading && <SpecWindow name={card.p.name} spec={spec!} onClose={() => setReading(false)} />}
        {story && canEditStory && <Link to={`/marketing/story/${card.p.modelKey}`} aria-label={`Edit info, ${card.p.name}`}>Edit info</Link>}
      </div>
    </div>
  );
});

function SellingCard({ p, series, badge, blocked = false, addToOrder, eagerPhoto, old }: SellingCardProps) {
  // PR — Commander wanted a "Configure" affordance even when SKUs are not
  // wired into the production configurator yet. For now the card links to
  // the Configurator route using the lead SKU's id; the Configurator will
  // fall back to placeholder for unknown ids.
  //
  // Sofa-exclusivity (Commander 2026-05-30): when `blocked`, the card is greyed
  // + not clickable — a sofa can't share a cart with other categories (and vice
  // versa). The cart store (cartCategoryConflict) enforces the same rule as a
  // backstop in case this card is reached by deep link.
  const addConfigured = useCart((s) => s.addConfigured);
  const navigate = useNavigate();

  // Direct-add (Loo 2026-06-15): flat products (ACCESSORY / SERVICE) have no
  // size/options to choose — their configurator screen is just a price + qty +
  // Add. When such a product has a single SKU (variantCount === 1, nothing to
  // pick), skip that screen: tapping the card adds it straight to cart at qty 1
  // (adjustable in the cart). flatPrice mirrors useProduct() exactly — selling
  // price (sen→RM), or RM 0 for an unpriced accessory. The always-visible
  // CustomerOrderFab badge + subtotal is the confirmation. Mattress/sofa/
  // bedframe (and multi-SKU flats) are untouched — they still open the configurator.
  const isFlat = p.category === 'ACCESSORY' || p.category === 'SERVICE';
  const flatPrice =
    p.minPriceSen != null ? Math.round(p.minPriceSen / 100)
    : p.category === 'ACCESSORY' ? 0
    : null;
  const canDirectAdd = isFlat && p.variantCount === 1 && flatPrice != null;
  // A Sofa Accessory sold on its own opens its page — the fabric is picked
  // there — and shows its price to the sen, as it books.
  const isSofaAccessory = p.category === 'FABRIC_ACCESSORY';

  // Compute the configurator URL — always carry the ?addToOrder param if set.
  const configuratorUrl = addToOrder
    ? `/configure/${p.leadSkuId}?addToOrder=${encodeURIComponent(addToOrder)}`
    : `/configure/${p.leadSkuId}`;

  const addFlatToCart = () => {
    if (old) return void navigate(configuratorUrl);
    const snapshot: FlatConfigSnapshot = {
      kind: 'flat',
      productId: p.leadSkuId,
      productName: p.name,
      category: p.category, // UPPERCASE mfg enum — buckets the SO line under accessories
      total: flatPrice ?? 0,
      summary: 'Flat price',
    };
    addConfigured(snapshot, { qty: 1 });
  };

  const inner = (
    <>
      <div
        className={styles.photo}
      >
        {p.photoUrl && (
          <ProductPhoto
            src={p.photoUrl}
            sizes="(max-width: 419px) 92vw, (max-width: 767px) 46vw, 272px"
            alt=""
            draggable={false}
            loading={eagerPhoto ? 'eager' : 'lazy'}
            decoding="async"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
          />
        )}
        {!p.photoUrl && (
          <span className={styles.photoFallback}>{productInitial(p.name)}</span>
        )}
        {badge && (series
          ? <span className={styles.photoBadge} style={{ background: LOOK[series].bg, color: LOOK[series].series }}>{badge}</span>
          : <span className={styles.photoBadge} data-brand={badge.toLowerCase()}>{badge}</span>
        )}
        {!p.photoUrl && (
          // PR — show a small "no photo" hint on the placeholder so commander
          // can tell at-a-glance which Models still need their hero uploaded.
          <span className={styles.photoEmptyHint} title="No photo uploaded yet">
            <ImageOff size={12} strokeWidth={1.75} /> No photo
          </span>
        )}
      </div>
      <div className={styles.body}>
        <div className={styles.name}>{p.name}</div>
        {p.description && <div className={styles.detail}>{p.description}</div>}
        <div className={styles.heroPrice}>
          {isSofaAccessory
            ? (p.minPriceSen ? fmtAccessoryPrice(p.minPriceSen) : 'Price not set')
            : p.minPriceSen != null
              ? `${p.category === 'SOFA' ? 'Modules from ' : p.variantCount > 1 ? 'From ' : ''}${fmtRM(p.minPriceSen / 100)}`
              : 'Select a configuration to see price'}
        </div>
        <div className={styles.priceRow}>
          <code className={styles.sku}>{p.leadSku}</code>
          <span className={styles.fromLabel}>
            {p.variantCount > 1
              ? `${p.variantCount} variants`
              : canDirectAdd
                ? `Add · ${fmtRM(flatPrice!)}`
                : isSofaAccessory ? 'Choose fabric' : 'By size'}
          </span>
        </div>
      </div>
    </>
  );

  if (blocked) {
    return (
      <div
        className={styles.card}
        aria-disabled="true"
        title="Sofas are placed on their own order — they can't share a cart with other products."
        style={{ opacity: 0.4, cursor: 'not-allowed' }}
      >
        {inner}
      </div>
    );
  }

  // Flat single-SKU product → tap adds straight to cart (no configurator step).
  // In addToOrder mode always route through the configurator (it owns the POST).
  if (canDirectAdd && !addToOrder) {
    return (
      <button
        type="button"
        className={`${styles.card} ${styles.cardButton}`}
        onClick={addFlatToCart}
      >
        {inner}
      </button>
    );
  }

  return (
    <Link
      to={configuratorUrl}
      className={styles.card}
      onMouseEnter={preloadConfiguratorRoute}
      onFocus={preloadConfiguratorRoute}
      onPointerDown={preloadConfiguratorRoute}
    >
      {inner}
    </Link>
  );
}
