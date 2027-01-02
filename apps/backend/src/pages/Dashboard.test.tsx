import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Dashboard } from './Dashboard';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ staff: { name: 'Test Staff' } }) }));
vi.mock('../lib/flow-queries', () => ({
  useMfgSalesOrdersSummary: () => ({ data: { salesOrders: [] } }),
}));

describe('Dashboard after shop sales moved to Houzs ERP', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-02T10:00:00+08:00'));
  });
  afterEach(() => vi.useRealTimers());

  it('says shop orders are not counted here and links to Houzs ERP', () => {
    render(<Dashboard />);
    expect(screen.getByRole('note').textContent).toContain(
      'Shop orders since 21 July 2026 are in Houzs ERP and are not counted here.',
    );
    expect(screen.getByRole('link', { name: 'Open Houzs ERP' }).getAttribute('href'))
      .toBe('https://erp.houzscentury.com');
  });

  it('no longer claims the figures are live shop sales', () => {
    const { container } = render(<Dashboard />);
    expect(container.textContent).not.toMatch(/Live from POS|showroom placed/i);
  });
});
