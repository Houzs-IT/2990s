import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The customer's printout must show a line's discount: a waived delivery fee
// used to read "250.00 … 0.00" with nothing between (ticket 2990-0086).

const items = vi.hoisted(() => ({ current: [] as Record<string, unknown>[] }));

vi.mock('../lib/apiClient', () => ({
  IS_HOUZS: true,
  authedFetch: vi.fn(async () => ({
    salesOrder: { doc_no: 'SO-1', debtor_name: 'Test', total_revenue_sen: 299900 },
    items: items.current,
  })),
  authedFetchRaw: vi.fn(async () => new Response('{"payments":[]}')),
}));
vi.mock('../lib/so-maintenance/so-dropdown-options-queries', () => ({ usePaymentMethodLabels: () => ({}) }));

const { SalesOrderPrint } = await import('./SalesOrderPrint');

const cellsOf = async (name: string): Promise<string[]> => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/print/sales-order/SO-1']}>
        <Routes><Route path="/print/sales-order/:orderId" element={<SalesOrderPrint />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const row = await waitFor(() => {
    const found = screen.getAllByRole('row').find((r) => r.textContent?.includes(name));
    if (!found) throw new Error(`no row for ${name}`);
    return found;
  });
  return [...row.querySelectorAll('[role="cell"]')].slice(-3).map((c) => c.textContent ?? '');
};

const delivery = { item_code: 'SVC-DELIVERY', item_group: 'service', description: 'Delivery fee', qty: 1 };

describe('Sales Order printout — discount column', () => {
  afterEach(cleanup);

  it('shows a waived delivery fee as price, discount, zero', async () => {
    items.current = [{ ...delivery, unit_price_sen: 25000, discount_sen: 25000, total_sen: 0 }];
    expect(await cellsOf('Delivery fee')).toEqual(['250.00', '-250.00', '0.00']);
  });

  it('reads the 2990 spelling of the same column', async () => {
    items.current = [{ ...delivery, unit_price_centi: 25000, discount_centi: 12500, total_centi: 12500 }];
    expect(await cellsOf('Delivery fee')).toEqual(['250.00', '-125.00', '125.00']);
  });

  it('shows a dash on a full-price line beside a discounted one', async () => {
    items.current = [
      { ...delivery, item_code: 'M1', item_group: 'mattress', description: 'Mattress', unit_price_sen: 299900, discount_sen: 0, total_sen: 299900 },
      { ...delivery, unit_price_sen: 25000, discount_sen: 25000, total_sen: 0 },
    ];
    expect(await cellsOf('Mattress')).toEqual(['2,999.00', '—', '2,999.00']);
  });

  it('leaves the column out when no line has a discount', async () => {
    items.current = [{ ...delivery, unit_price_sen: 25000, discount_sen: 0, total_sen: 25000 }];
    expect(await cellsOf('Delivery fee')).toEqual(['1', '250.00', '250.00']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      ['SKU', 'Description', 'Qty', 'Unit PriceMYR', 'Line TotalMYR'],
    );
  });

  it('adds up the discount of a sofa sold as several pieces', async () => {
    const piece = { item_group: 'sofa', qty: 1, unit_price_sen: 100000 };
    items.current = [
      { ...piece, item_code: 'KABBIN-L(LHF)', description: 'SOFA KABBIN L(LHF)', discount_sen: 5000, total_sen: 95000, variants: { buildKey: 'b1', cellIndex: 0 } },
      { ...piece, item_code: 'KABBIN-2A(RHF)', description: 'SOFA KABBIN 2A(RHF)', discount_sen: 2500, total_sen: 97500, variants: { buildKey: 'b1', cellIndex: 1 } },
    ];
    expect(await cellsOf('KABBIN')).toEqual(['2,000.00', '-75.00', '1,925.00']);
  });
});
