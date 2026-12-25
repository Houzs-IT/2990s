import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

/* A new version takes over when someone goes to another screen, and Products kept
   one address for all its tabs: a page left open there ran yesterday's version for
   as long as it stayed open (owner 2026-12-25). Each tab is its own address now. */
vi.mock('../lib/apiClient', () => ({
  authedFetch: () => new Promise(() => {}), authedFetchRaw: () => new Promise(() => {}),
  API_URL: 'https://example.test/api/scm', IS_HOUZS: true, HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://example.test/api', posApiBase: () => 'https://example.test/api/pos',
}));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { role: 'sales' } }) }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: true, isLoading: false }) }));
vi.mock('../components/products/SofaComboTab', () => ({ SofaComboTab: () => <p>the combos</p> }));
vi.mock('../components/products/PwpRulesTab', () => ({ PwpRulesTab: () => <p>the PWP rules</p> }));

import { Products } from './Products';

afterEach(cleanup);

const open = (at: string) => {
  const router = createMemoryRouter(
    [{ path: '/catalog', element: <p>the catalogue</p> }, { path: '/products/:tab?', element: <Products /> }],
    { initialEntries: ['/catalog', at], initialIndex: 1 },
  );
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
};
const activeTab = () => screen.getAllByRole('tab').filter((t) => t.dataset.active === 'true').map((t) => t.textContent);

describe('Products tabs', () => {
  it('opens the tab its address names, and gives each tab its own', async () => {
    const router = open('/products/combos');
    expect(screen.getByText('the combos')).toBeInTheDocument();
    expect(activeTab()).toEqual(['Combo Pricing']);

    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'PWP & Promo' })); });
    expect(router.state.location.pathname).toBe('/products/pwp');
    expect(screen.getByText('the PWP rules')).toBeInTheDocument();

    // Back leaves Products, as before, instead of walking through its tabs.
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByText('the catalogue')).toBeInTheDocument();
  });

  it('opens SKU Master at /products, and for a tab that does not exist', async () => {
    const router = open('/products');
    expect(activeTab()).toEqual(['SKU Master']);
    await act(async () => { await router.navigate('/products/nothing'); });
    expect(activeTab()).toEqual(['SKU Master']);
  });
});
