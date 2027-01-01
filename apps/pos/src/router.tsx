import { Suspense } from 'react';
import { createBrowserRouter, Navigate, Outlet, ScrollRestoration } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Login } from './pages/Login';
import { SetPassword } from './pages/SetPassword';
import { Catalog } from './pages/Catalog';
import { AuthGate } from './components/AuthGate';
import { MaintainGate } from './components/MaintainGate';
import { HrGate } from './components/HrGate';
import { MarketingGate } from './components/MarketingGate';
import { loadConfiguratorRoute } from './lib/configurator-route';
import { LastAnswerGuard } from './lib/last-answer';
import { lazyPage } from './lib/lazy-page';
import { useAutoUpdate } from './lib/app-update';
import { MaintenanceNotice } from './components/MaintenanceNotice';
import { NewVersionBar } from './components/NewVersionBar';
import { RouteScreenError } from './components/ScreenError';

/* Code-splitting (perf, 2026-06-13) — the POS shipped as ONE ~1.2 MB JS chunk
   because every page was imported eagerly here, so the Configurator (sofa snap
   math), the ~2.8k-LOC Products editor, SO Maintenance, etc. all had to
   download + parse before the catalogue (the landing route) could paint. Only
   the auth entry (Login / SetPassword) and the catalogue stay eager; every
   other route is a lazyPage() and loads on demand behind the <Suspense> in
   RootLayout. The PWA still precaches the split chunks in the background after
   first paint, so navigation stays instant once installed. */
const ChangePin = lazyPage('/change-pin', () => import('./pages/ChangePin').then((m) => ({ default: m.ChangePin })));
const Configurator = lazyPage('/configure', loadConfiguratorRoute);
const Cart = lazyPage('/cart', () => import('./pages/Cart').then((m) => ({ default: m.Cart })));
const Handover = lazyPage('/handover', () => import('./pages/Handover').then((m) => ({ default: m.Handover })));
const HandoverConfirmed = lazyPage('/handover-confirmed', () => import('./pages/HandoverConfirmed').then((m) => ({ default: m.HandoverConfirmed })));
const OrderStatus = lazyPage('/my-orders', () => import('./pages/OrderStatus').then((m) => ({ default: m.OrderStatus })));
const Quotes = lazyPage('/quotes', () => import('./pages/Quotes').then((m) => ({ default: m.Quotes })));
const SalesOrderPrint = lazyPage('/print', () => import('./pages/SalesOrderPrint').then((m) => ({ default: m.SalesOrderPrint })));
const Products = lazyPage('/products', async () => {
  const page = await import('./pages/Products');
  await page.loadOnPhone();
  return { default: page.Products };
});
const SalesOrderMaintenance = lazyPage('/sales-order-maintenance', () => import('./pages/SalesOrderMaintenance').then((m) => ({ default: m.SalesOrderMaintenance })));
const NewOrder = lazyPage('/new-order', () => import('./pages/NewOrder').then((m) => ({ default: m.NewOrder })));
const ItSupport = lazyPage('/it-support', () => import('./pages/ItSupport').then((m) => ({ default: m.ItSupport })));
const Marketing = lazyPage('/marketing', () => import('./pages/Marketing').then((m) => ({ default: m.Marketing })));
const ProductStory = lazyPage('/product-story', () => import('./pages/ProductStory').then((m) => ({ default: m.ProductStory })));
const ProductStoryEditor = lazyPage('/marketing/story', () => import('./pages/ProductStory').then((m) => ({ default: m.ProductStoryEditor })));
const PublicStory = lazyPage('/story', () => import('./pages/ProductStory').then((m) => ({ default: m.PublicStory })));
const AiConnector = lazyPage('/ai-connector', () => import('./pages/AiConnector').then((m) => ({ default: m.AiConnector })));
const AiConnect = lazyPage('/ai-connect', () => import('./pages/AiConnect').then((m) => ({ default: m.AiConnect })));
const OpexCommission = lazyPage('/opex/commission', () => import('./pages/OpexCommission').then((m) => ({ default: m.OpexCommission })));

/* Root layout — hosts <ScrollRestoration> for the whole app. It restores window
   scroll on history POP (the browser/swipe Back AND the configurator's in-app
   navigate(-1)), so returning to a scrolled catalogue lands on the same frame;
   PUSH navigations (drilling into a product) start at the top as usual. Scroll
   is keyed per history entry (default getKey = location.key). */
/* Shown while a route chunk downloads. Deliberately minimal — chunks are
   small + edge-cached (and SW-precached once installed), so this rarely shows
   for more than a frame. */
function RouteFallback({ children = 'Loading…' }: { children?: string }) {
  return (
    <div style={{
      minHeight: '60vh', display: 'grid', placeItems: 'center',
      fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-13, 0.8125rem)', color: 'var(--fg-muted)',
    }}>
      {children}
    </div>
  );
}

function RootLayout() {
  /* A new version takes over between two screens, by reloading onto the next one. */
  const switching = useAutoUpdate();
  const client = useQueryClient();
  return (
    <>
      <ScrollRestoration />
      <MaintenanceNotice />
      <NewVersionBar />
      {/* One Suspense boundary covers every lazyPage() route element below. */}
      {switching ? <RouteFallback>Updating to the latest version…</RouteFallback> : (
        <Suspense fallback={<RouteFallback />}>
          <LastAnswerGuard client={client}><Outlet /></LastAnswerGuard>
        </Suspense>
      )}
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <RouteScreenError />,
    children: [
  { path: '/login', element: <Login /> },
  /* Invited POS-side staff land here from the magic-link email. Must stay
     OUTSIDE the AuthGate wrapper — the user is authed via Supabase session
     from the magic link, not via PIN, so the LockScreen fallback would
     otherwise block them. After they submit, AuthGate's password_set check
     will see the flipped flag and let them through to LockScreen / app. */
  { path: '/set-password', element: <SetPassword /> },
  { path: '/catalog', element: <AuthGate><Catalog /></AuthGate> },
  { path: '/configure/:productId', element: <AuthGate><Configurator /></AuthGate> },
  { path: '/cart', element: <AuthGate><Cart /></AuthGate> },
  { path: '/handover', element: <AuthGate><Handover /></AuthGate> },
  /* Task #70 — Manufacturing SO handover thank-you. Shows the docNo straight
     after POST /mfg-sales-orders without a DB round trip. (The legacy retail
     /confirmed/:orderId page was removed with the /orders cleanup 2026-06-12.) */
  { path: '/handover-confirmed/:docNo', element: <AuthGate><HandoverConfirmed /></AuthGate> },
  { path: '/my-orders', element: <AuthGate><OrderStatus /></AuthGate> },
  { path: '/quotes', element: <AuthGate><Quotes /></AuthGate> },
  /* WS2 (2026-05-31) — sales self-service PIN change. Inside AuthGate; the page
     itself bounces non-sales to /catalog (they have no PIN). */
  { path: '/change-pin', element: <AuthGate><ChangePin /></AuthGate> },
  /* IT Support — report to the Houzs IT Hub; the page bounces off the Houzs target. */
  { path: '/it-support', element: <AuthGate><ItSupport /></AuthGate> },
  { path: '/print/sales-order/:orderId', element: <AuthGate><SalesOrderPrint /></AuthGate> },
  /* PR — Commander 2026-05-28 ("把 Backend 的 Products 整个模块 port 到 POS").
     2026-06-01 — now wrapped in <MaintainGate>: only master-admin roles
     (admin / super_admin / master_account) may open it; everyone else is
     bounced to /catalog. The page still derives view/add/full from useStaff()
     for the admins who get in. */
  { path: '/products/:tab?', element: <AuthGate><MaintainGate><Products /></MaintainGate></AuthGate> },
  /* PR — Commander 2026-05-28 ("Sales Order Maintenance 这个 module 也要 port
     到 POS"). Mode-based role gate inside the page:
       - admin                              → full
       - outlet_manager / sales_director    → add-only (no edit, no delete)
       - sales_executive / sales / default  → view
     Hits the SAME /venues, /localities, /state-warehouse-mappings,
     /so-dropdown-options API endpoints as Backend — bidirectional sync. */
  { path: '/sales-order-maintenance', element: <AuthGate><MaintainGate><SalesOrderMaintenance /></MaintainGate></AuthGate> },
  /* PR — Commander 2026-05-28 ("就直接添加一个 New Order 的 button, 点了
     之后就可以开了。不要跳 Backend，永远在 POS 系统里"). Topic 4 path 2:
     customer-first SO creation. Captures customer details, POSTs an empty
     SO header to /mfg-sales-orders, lands on the existing POS-native
     /handover-confirmed thank-you screen. */
  { path: '/new-order', element: <AuthGate><MaintainGate><NewOrder /></MaintainGate></AuthGate> },
  /* Sales analysis moved under Marketing (owner 2026-10-08) — the old path
     still lands there, so a bookmark keeps working. */
  { path: '/sales-analysis', element: <Navigate to="/marketing?tab=sales" replace /> },
  /* MARKETING (owner 2026-10-08): Showroom display · Product launching · Sales
     analysis. The marketing account OR the Maintain tier — MarketingGate. */
  { path: '/marketing', element: <AuthGate><MarketingGate><Marketing /></MarketingGate></AuthGate> },
  /* PRODUCT STORY (owner 2026-12-21): Marketing fills it in, every sales person
     shows it, and /story/:token is the customer's own link, deliberately
     OUTSIDE AuthGate: a customer has no login. */
  { path: '/marketing/story/:modelId', element: <AuthGate><MarketingGate><ProductStoryEditor /></MarketingGate></AuthGate> },
  { path: '/product-story/:modelId', element: <AuthGate><ProductStory /></AuthGate> },
  { path: '/story/:token', element: <PublicStory /> },
  /* OPEX ▸ Commission (Loo 2026-08-31). Guarded by HrGate, NOT MaintainGate:
     the page's API is Houzs /hr/*, which gates on the flat permission key
     `scm.hr.read` and ignores the POS role. Gating on the role instead would
     show the page to someone the server refuses, or hide it from someone who
     legitimately holds the key. */
  { path: '/opex/commission', element: <AuthGate><HrGate><OpexCommission /></HrGate></AuthGate> },
  /* AI CONNECTOR (owner 2026-12-25). Open to anyone signed in: its API answers each
     person with what is theirs, and a page to run it only for the Owner and Super
     Admins. /ai-connect is where Claude or ChatGPT sends someone to press Allow. */
  { path: '/ai-connector/:tab?', element: <AuthGate><AiConnector /></AuthGate> },
  { path: '/ai-connect', element: <AuthGate><AiConnect /></AuthGate> },
  { path: '/', element: <Navigate to="/catalog" replace /> },
  { path: '*', element: <Navigate to="/catalog" replace /> },
    ],
  },
]);
