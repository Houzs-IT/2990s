import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { SofaComboRule } from '../../lib/products/sofa-combos-queries';

/* Owner 2026-12-25: 「combo need got p1 p2 p3 as well」, with its usual price at Price 2. */
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), rule: {} as SofaComboRule, skus: [] as unknown[] }));
const skusAt = (tier: string) => [['2A(LHF)', 200_000], ['L(RHF)', 150_000]].map(([module, sellingPriceSen]) => ({
  code: `TANNAH-${module}`, base_model: 'TANNAH', model_name: 'TANNAH', sell_price_sen: null, seat_height_prices: [{ height: '24', tier, sellingPriceSen }],
}));
vi.mock('../../lib/products/sofa-combos-queries', () => ({
  useSofaCombos: () => ({ data: [mocks.rule], isLoading: false }),
  useCreateSofaCombo: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateSofaCombo: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteSofaCombo: () => ({ mutate: vi.fn() }),
  useSofaComboHistory: () => ({ data: [mocks.rule], isLoading: false }),
}));
vi.mock('../../lib/products/mfg-products-queries', () => ({
  useMfgProducts: () => ({ data: mocks.skus }),
  useMaintenanceConfig: () => ({ data: { data: { sofaSizes: ['24', '28'] } } }),
}));
vi.mock('../../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: [] }) }));

import { SofaComboTab } from './SofaComboTab';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.skus = skusAt('PRICE_2');
  mocks.rule = {
    id: 'c1', baseModel: 'TANNAH', modules: [['2A(LHF)'], ['L(RHF)']], tier: 'PRICE_2', customerId: null, pricesByHeight: {},
    sellingPricesByHeight: { 24: 299_000 }, pwpPricesByHeight: { 24: 199_000 },
    tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_050 }, pwpPricesByHeight: {} } },
    label: null, effectiveFrom: '2020-01-01', deletedAt: null, notes: '', createdAt: '', updatedAt: '', createdBy: null,
  };
});
afterEach(cleanup);
const pick = (scope: HTMLElement, tier: string) => fireEvent.click(within(scope).getByRole('button', { name: tier }));

describe('Combo Pricing by fabric tier', () => {
  it('keeps the toggle on the Model filter’s row, and what the tier is for beside the count', () => {
    const { container } = render(<SofaComboTab mode="full" />);
    expect(screen.getByRole('group', { name: 'Price tier' }).parentElement).toContainElement(screen.getByLabelText('Model'));
    const count = screen.getByText('1 rule').parentElement;
    expect(count).toHaveTextContent('Used for every fabric');
    pick(container, 'P4 (FL)');
    expect(count).toHaveTextContent('Used when the fabric is set to Price 4 (FL)');
  });

  it('shows each tier’s price, and what a blank one sells at instead', () => {
    const { container } = render(<SofaComboTab mode="full" />);
    const grey = { color: 'var(--fg-soft)' };
    expect(within(container).getByRole('button', { name: 'P2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('RM 2,990.00')).not.toHaveStyle(grey);
    pick(container, 'P4 (FL)');
    expect(screen.getByText('RM 5,990.50')).toBeInTheDocument();
    for (const blank of ['P3 (HL)', 'P1']) {
      pick(container, blank);
      expect(screen.getByText('RM 2,990.00')).toHaveStyle(grey);
    }
  });

  it('shows a combo still kept at Price 1 under Price 2 as what it sells at, and edits it where it is', async () => {
    Object.assign(mocks.rule, { tier: 'PRICE_1', tierPrices: {} });
    mocks.skus = skusAt('PRICE_1');
    render(<SofaComboTab mode="full" />);
    expect(screen.getByText('RM 2,990.00')).toHaveStyle({ color: 'var(--fg-soft)' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0]![0]).toMatchObject({ sellingPricesByHeight: { 24: 299_000 }, tierPrices: { PRICE_2: { sellingPricesByHeight: { 24: null } } } });
  });

  it('creates one at Price 2, with the other tiers beside it', async () => {
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: /New Combo/ }));
    const dialog = screen.getByText('New combo').parentElement!.parentElement!;
    fireEvent.change(within(dialog).getAllByRole('combobox')[0]!, { target: { value: 'TANNAH' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Module' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '1NA' }));
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '1990' } });
    pick(dialog, 'P1');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '1790' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({
      tier: 'PRICE_2', sellingPricesByHeight: { 24: 199_000 }, tierPrices: { PRICE_1: { sellingPricesByHeight: { 24: 179_000 } } },
    });
  });

  it('edits the tier it is showing and saves every tier together', async () => {
    const { container } = render(<SofaComboTab mode="full" />);
    pick(container, 'P3 (HL)');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByText('Edit combo').parentElement!.parentElement!;
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '4,990' } });
    pick(dialog, 'P4 (FL)');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('5,990.50');
    pick(dialog, 'P2');
    expect(screen.getByLabelText('PWP price at 24"')).toHaveValue('1,990.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    const none = { 24: null, 28: null };
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      id: 'c1',
      sellingPricesByHeight: { 24: 299_000, 28: null }, pwpPricesByHeight: { 24: 199_000, 28: null },
      tierPrices: {
        PRICE_1: { sellingPricesByHeight: none, pwpPricesByHeight: none },
        PRICE_3: { sellingPricesByHeight: { 24: 499_000, 28: null }, pwpPricesByHeight: none },
        PRICE_4: { sellingPricesByHeight: { 24: 599_050, 28: null }, pwpPricesByHeight: none },
      },
    })));
  });

  it('keeps the box of a height that is priced at one tier only, whichever tier is shown', () => {
    mocks.rule.tierPrices = { PRICE_4: { sellingPricesByHeight: { 28: 599_050 }, pwpPricesByHeight: {} } };
    const { container } = render(<SofaComboTab mode="full" />);
    const heights = () => screen.getAllByText(/^\d\d"$/).map((e) => e.textContent);
    expect(heights()).toEqual(['24"', '28"']);
    pick(container, 'P4 (FL)');
    expect(heights()).toEqual(['24"', '28"']);
  });

  it('opens the tier a price it cannot read is in', () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByText('Edit combo').parentElement!.parentElement!;
    pick(dialog, 'P4 (FL)');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '59x0' } });
    pick(dialog, 'P1');
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    expect(alert).toHaveBeenCalledWith('Check the selling price at 24", Price 4 (FL).');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('59x0');
    expect(mocks.update).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('lists every tier a past version was priced at', () => {
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const entry = screen.getByText('Effective 01/01/2020', { selector: 'strong' }).parentElement!.parentElement!;
    expect(within(entry).getByText('P2').parentElement).toHaveTextContent('RM 2,990.00');
    expect(within(entry).getByText('P4 (FL)').parentElement).toHaveTextContent('RM 5,990.50');
    expect(within(entry).queryByText('P1')).not.toBeInTheDocument();
  });
});
