import { Suspense, lazy, type ComponentType } from 'react';
import type { TopTab } from '../../../pages/Products';
import type { PhonePageProps } from './parts';
import { ProductsHome } from './ProductsHome';

// Each screen is fetched when it is opened, as the pages of the POS are.
const PAGES: Record<TopTab, ComponentType<PhonePageProps>> = {
  sku: lazy(() => import('./SkuMaster').then((m) => ({ default: m.SkuMaster }))),
  modular: lazy(() => import('./Modular').then((m) => ({ default: m.Modular }))),
  specialAddons: lazy(() => import('./Addons').then((m) => ({ default: m.Addons }))),
  fabrics: lazy(() => import('./Fabrics').then((m) => ({ default: m.Fabrics }))),
  maintenance: lazy(() => import('./Maintenance').then((m) => ({ default: m.Maintenance }))),
  combos: lazy(() => import('./Combos').then((m) => ({ default: m.Combos }))),
  delivery: lazy(() => import('./Delivery').then((m) => ({ default: m.Delivery }))),
  pwp: lazy(() => import('./Pwp').then((m) => ({ default: m.Pwp }))),
  campaignPromos: lazy(() => import('./Vouchers').then((m) => ({ default: m.Vouchers }))),
};

/** Products below 768px: a list of the nine tabs, and a screen for each. They use the same
 *  queries and rules as the tablet's page (pages/Products.tsx). */
export function PhoneProducts({ tab, readonly }: { tab: TopTab | undefined } & PhonePageProps) {
  const Screen = tab ? PAGES[tab] : ProductsHome;
  return <Suspense><Screen key={tab} readonly={readonly} /></Suspense>;
}
