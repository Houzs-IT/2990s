import { describe, it, expect } from 'vitest';
import {
  canViewAllSales, isSelfScopedSales, ALL_SALES_VIEWER_ROLES,
  hasOtherSalesGrant, isOwnSalesOnly, canSeeEverySalesperson,
} from './roles';

describe('ALL_SALES_VIEWER_ROLES', () => {
  it('is exactly super_admin, sales_director, outlet_manager', () => {
    expect(ALL_SALES_VIEWER_ROLES).toEqual(['super_admin', 'sales_director', 'outlet_manager']);
  });
});

describe('canViewAllSales', () => {
  it.each(['super_admin', 'sales_director', 'outlet_manager'])('true for %s', (r) => {
    expect(canViewAllSales(r)).toBe(true);
  });
  it.each(['sales', 'sales_executive', 'admin', 'coordinator', 'finance', 'showroom_lead', 'master_account', 'unknown'])(
    'false for %s',
    (r) => {
      expect(canViewAllSales(r)).toBe(false);
    },
  );
  it('false for null/undefined/empty', () => {
    expect(canViewAllSales(null)).toBe(false);
    expect(canViewAllSales(undefined)).toBe(false);
    expect(canViewAllSales('')).toBe(false);
  });
});

describe('isSelfScopedSales', () => {
  it.each(['sales', 'sales_executive'])('true for %s', (r) => {
    expect(isSelfScopedSales(r)).toBe(true);
  });
  it.each(['outlet_manager', 'sales_director', 'super_admin', 'admin', 'coordinator', 'finance', 'master_account'])(
    'false for %s',
    (r) => {
      expect(isSelfScopedSales(r)).toBe(false);
    },
  );
  it('false for null/undefined/empty', () => {
    expect(isSelfScopedSales(null)).toBe(false);
    expect(isSelfScopedSales(undefined)).toBe(false);
    expect(isSelfScopedSales('')).toBe(false);
  });
});

describe('other-salesperson grant (staff.can_view_other_sales)', () => {
  it('only a strict true is a grant', () => {
    expect(hasOtherSalesGrant(true)).toBe(true);
    expect(hasOtherSalesGrant(false)).toBe(false);
    expect(hasOtherSalesGrant(null)).toBe(false);
    expect(hasOtherSalesGrant(undefined)).toBe(false);
    expect(hasOtherSalesGrant('true')).toBe(false);
  });
  it('a self-scoped salesperson without the grant is held to own orders', () => {
    expect(isOwnSalesOnly('sales', false)).toBe(true);
    expect(isOwnSalesOnly('sales_executive', null)).toBe(true);
  });
  it('the grant lifts a self-scoped salesperson off own orders', () => {
    expect(isOwnSalesOnly('sales', true)).toBe(false);
    expect(isOwnSalesOnly('sales_executive', true)).toBe(false);
  });
  it('the grant never narrows anyone: non-self-scoped roles are not held to own orders', () => {
    expect(isOwnSalesOnly('admin', false)).toBe(false);
    expect(isOwnSalesOnly('coordinator', false)).toBe(false);
  });
  it('sees every salesperson: a view-all role, or the grant', () => {
    expect(canSeeEverySalesperson('outlet_manager', false)).toBe(true);
    expect(canSeeEverySalesperson('sales', true)).toBe(true);
    expect(canSeeEverySalesperson('sales', false)).toBe(false);
    expect(canSeeEverySalesperson('sales', undefined)).toBe(false);
  });
});
