import { Suspense } from 'react';
import { lazyScreen, type LazyScreen } from '../../../lib/lazy-page';
import type { TopTab } from '../../../pages/Products';
import type { PhonePageProps } from './parts';
import { ProductsHome } from './ProductsHome';

// Each screen is fetched when it is opened, as the pages of the POS are.
const PAGES: Record<TopTab, LazyScreen<PhonePageProps>> = {
  sku: lazyScreen<PhonePageProps>(() => import('./SkuMaster').then((m) => ({ default: m.SkuMaster }))),
  modular: lazyScreen<PhonePageProps>(() => import('./Modular').then((m) => ({ default: m.Modular }))),
  specialAddons: lazyScreen<PhonePageProps>(() => import('./Addons').then((m) => ({ default: m.Addons }))),
  fabrics: lazyScreen<PhonePageProps>(() => import('./Fabrics').then((m) => ({ default: m.Fabrics }))),
  maintenance: lazyScreen<PhonePageProps>(() => import('./Maintenance').then((m) => ({ default: m.Maintenance }))),
  combos: lazyScreen<PhonePageProps>(() => import('./Combos').then((m) => ({ default: m.Combos }))),
  delivery: lazyScreen<PhonePageProps>(() => import('./Delivery').then((m) => ({ default: m.Delivery }))),
  pwp: lazyScreen<PhonePageProps>(() => import('./Pwp').then((m) => ({ default: m.Pwp }))),
  campaignPromos: lazyScreen<PhonePageProps>(() => import('./Vouchers').then((m) => ({ default: m.Vouchers }))),
};

/** Fetches a tab's screen ahead of it. */
export const loadTab = (tab: TopTab | undefined) => (tab ? PAGES[tab].load() : null);

/** Products below 768px: a list of the nine tabs, and a screen for each. They use the same
 *  queries and rules as the tablet's page (pages/Products.tsx). */
export function PhoneProducts({ tab, readonly }: { tab: TopTab | undefined } & PhonePageProps) {
  const Screen = tab ? PAGES[tab] : ProductsHome;
  return <Suspense><Screen key={tab} readonly={readonly} /></Suspense>;
}
