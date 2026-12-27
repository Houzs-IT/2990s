import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/* Owner 2026-12-25: each fabric is set to the price a sofa in it sells at, and since
   2026-12-27 to the one a bedframe does, apart from it. */
const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../../lib/apiClient', () => ({ authedFetch: api.fetch }));

import type { FabricTrackingRow } from '../../lib/products/fabric-queries';
import { FabricsTable, SeriesPrice } from './FabricsTable';

const fabric = (fabric_code: string, over: Partial<FabricTrackingRow> = {}) => ({
  id: `id-${fabric_code}`, fabric_code, fabric_description: null, series: 'MONZA', supplier_code: null,
  price_tier: 'PRICE_1', sofa_price_tier: 'PRICE_2', pos_sofa_price_tier: null, bedframe_price_tier: 'PRICE_2', ...over,
}) as FabricTrackingRow;
const ROWS = [
  fabric('MZ-FL-01', { pos_sofa_price_tier: 'PRICE_4' }),
  fabric('MZ-FL-02', { pos_sofa_price_tier: 'PRICE_4', sofa_price_tier: 'PRICE_1' }),
  fabric('EM-01', { series: 'EMBRACE' }),
];
const show = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
);
const writes = () => api.fetch.mock.calls.map(([path, init]) => [init.method, path, JSON.parse(init.body)]);

beforeEach(() => { api.fetch.mockReset().mockResolvedValue({ ok: true, updated: 1 }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Fabrics', () => {
  it('shows the price each fabric sells a sofa at, else the one Houzs has it at', () => {
    show(<FabricsTable rows={ROWS} isLoading={false} error={null} />);
    expect(screen.getByLabelText('Sofa price of MZ-FL-02')).toHaveDisplayValue('P5 (FL)');
    expect(screen.getByLabelText('Sofa price of EM-01')).toHaveDisplayValue('P2');
    expect(within(screen.getByLabelText('Sofa price of EM-01')).getAllByRole('option').map((o) => o.textContent)).toEqual(['P1', 'P2', 'P3 (HL)', 'P4 (HTL)', 'P5 (FL)', 'P6 (FTL)']);
  });

  it('keeps the price of a bedframe apart, which is the sofa’s until it is set', async () => {
    show(<FabricsTable rows={[...ROWS, fabric('BF-15', { series: 'BF', pos_sofa_price_tier: 'PRICE_1', pos_bedframe_price_tier: 'PRICE_2' })]} isLoading={false} error={null} />);
    expect(screen.getByLabelText('Bedframe price of MZ-FL-01')).toHaveDisplayValue('P5 (FL)');
    expect(screen.getByLabelText('Sofa price of BF-15')).toHaveDisplayValue('P1');
    expect(screen.getByLabelText('Bedframe price of BF-15')).toHaveDisplayValue('P2');
    fireEvent.change(screen.getByLabelText('Bedframe price of MZ-FL-01'), { target: { value: 'PRICE_HTL' } });
    await waitFor(() => expect(writes()).toEqual([['PATCH', '/fabric-tracking/pos-sofa-tier', { ids: ['id-MZ-FL-01'], tier: 'PRICE_HTL', category: 'BEDFRAME' }]]));
  });

  it('saves the price picked for one fabric, and says so when it fails', async () => {
    show(<FabricsTable rows={ROWS} isLoading={false} error={null} />);
    api.fetch.mockRejectedValueOnce(new Error('no permission'));
    fireEvent.change(screen.getByLabelText('Sofa price of EM-01'), { target: { value: 'PRICE_1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save: no permission');
    expect(writes()).toEqual([['PATCH', '/fabric-tracking/pos-sofa-tier', { ids: ['id-EM-01'], tier: 'PRICE_1' }]]);
  });

  it('sets a whole series at once, after asking', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    show(<SeriesPrice rows={ROWS} />);
    fireEvent.change(screen.getByLabelText('Series'), { target: { value: 'MONZA' } });
    const price = screen.getByLabelText('Sofa price of the series');
    expect(price).toHaveDisplayValue('P5 (FL)');
    expect(screen.getByRole('button', { name: 'Set' })).toBeDisabled();
    fireEvent.change(price, { target: { value: 'PRICE_3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(ask).toHaveBeenLastCalledWith('Sofas in all 2 MONZA fabrics will sell at Price 3 (HL). Continue?');
    expect(api.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(writes()).toEqual([
      ['PATCH', '/fabric-tracking/pos-sofa-tier', { ids: ['id-MZ-FL-01', 'id-MZ-FL-02'], tier: 'PRICE_3' }],
    ]));
    // The same for the bedframes in it.
    fireEvent.change(screen.getByLabelText('Sofa or bedframe'), { target: { value: 'BEDFRAME' } });
    fireEvent.change(screen.getByLabelText('Bedframe price of the series'), { target: { value: 'PRICE_FTL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(ask).toHaveBeenLastCalledWith('Bedframes in all 2 MONZA fabrics will sell at Price 6 (FTL). Continue?');
    await waitFor(() => expect(writes()[1]).toEqual(['PATCH', '/fabric-tracking/pos-sofa-tier', { ids: ['id-MZ-FL-01', 'id-MZ-FL-02'], tier: 'PRICE_FTL', category: 'BEDFRAME' }]));
  });

  it('offers a series with mixed prices no price until one is picked', () => {
    show(<SeriesPrice rows={[...ROWS, fabric('MZ-HL-01')]} />);
    fireEvent.change(screen.getByLabelText('Series'), { target: { value: 'MONZA' } });
    const price = screen.getByLabelText('Sofa price of the series');
    expect(within(price).getByRole('option', { name: 'Choose a price', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set' })).toBeDisabled();
  });
});
