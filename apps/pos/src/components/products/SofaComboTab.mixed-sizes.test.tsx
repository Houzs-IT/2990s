import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SofaComboRule } from '../../lib/products/sofa-combos-queries';
import type { MfgProductRow } from '../../lib/products/mfg-products-queries';
import type { ProductModelRow } from '../../lib/products/product-models-queries';

// Owner 2026-12-31: a combo has a price for a mix of seat sizes, one size a module.
const mocks = vi.hoisted(() => ({
  create: vi.fn(), update: vi.fn(), refetch: vi.fn(),
  combos: [] as SofaComboRule[],
  listsFail: false,
}));

const combo = (over: Partial<SofaComboRule>): SofaComboRule => ({
  id: 'c', baseModel: '8212', modules: [['6FT'], ['7FT']], accessories: [], tier: 'PRICE_2', customerId: null,
  pricesByHeight: {}, sellingPricesByHeight: { DEFAULT: 499000 }, label: null, effectiveFrom: '2026-12-17',
  deletedAt: null, notes: '', createdAt: '', updatedAt: '', createdBy: null, ...over,
});

const PRODUCTS = {
  SOFA: [
    { model_id: 'm-8212', base_model: '8212', model_name: '8212' },
    { model_id: 'm-8210', base_model: '8210', model_name: 'TANNAH' },
    { model_id: 'm-annsa', base_model: 'Annsa', model_name: 'Annsa' },
    { model_id: 'm-8213', base_model: '8213', model_name: '8213' },
  ],
  FABRIC_ACCESSORY: [
    { model_id: 'bc07', code: 'BC07-MF', name: 'BACK CUSHION 07-MF', sell_price_sen: 29000, status: 'ACTIVE', pos_active: false },
    { model_id: 'sb03', code: 'SB03', name: 'SAND BACK 03', sell_price_sen: 39000, status: 'ACTIVE', pos_active: false },
    { model_id: 'sb04', code: 'SB04', name: 'SAND BACK 04', sell_price_sen: null, status: 'ACTIVE', pos_active: false },
    { model_id: 'ar01', code: 'AR01', name: 'ARM REST 01', sell_price_sen: 19000, status: 'ACTIVE', pos_active: true },
    { model_id: 'pillow', code: 'SQUARE PILLOW', name: 'SQUARE PILLOW', sell_price_sen: 19000, status: 'ACTIVE', pos_active: true },
  ],
} as unknown as Record<string, MfgProductRow[]>;
const MODELS = {
  SOFA: [
    { id: 'm-8212', model_code: '8212', active: true, allowed_options: { sizes: ['DEFAULT'], sofa_accessories: ['sb03', 'bc07', 'sb04'] } },
    { id: 'm-8210', model_code: '8210', active: true, allowed_options: { sofa_accessories: ['ar01', 'pillow'] } },
    { id: 'm-annsa', model_code: 'Annsa', active: true, allowed_options: {} },
    { id: 'm-8213', model_code: '8213', active: true, allowed_options: { sizes: ['32', '36'], mixed_seat_sizes: true } },
  ],
  FABRIC_ACCESSORY: [
    { id: 'bc07', model_code: 'BC07-MF', active: true, allowed_options: {} },
    { id: 'sb03', model_code: 'SB03', active: true, allowed_options: {} },
    { id: 'sb04', model_code: 'SB04', active: true, allowed_options: {} },
    { id: 'ar01', model_code: 'AR01', active: true, allowed_options: {} },
    { id: 'pillow', model_code: 'SQUARE PILLOW', active: true, allowed_options: { on_sofa: false } },
    { id: 'old', model_code: 'BC01', name: 'BACK CUSHION 01', active: false, allowed_options: {} },
  ],
} as unknown as Record<string, ProductModelRow[]>;

vi.mock('../../lib/products/sofa-combos-queries', () => ({
  useSofaCombos: () => ({ data: mocks.combos, isLoading: false }),
  useCreateSofaCombo: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateSofaCombo: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteSofaCombo: () => ({ mutate: vi.fn() }),
  useSofaComboHistory: () => ({ data: [], isLoading: false }),
}));
// Production's Maintenance list, in its own order.
const ALL_HEIGHTS = ['24', '26', '28', '30', '32', '35', '37', 'Flat', 'DEFAULT', '25', '33', '36', '43', '20'];
vi.mock('../../lib/products/mfg-products-queries', () => ({
  useMfgProducts: ({ category }: { category: string }) => ({ data: PRODUCTS[category] }),
  useMaintenanceConfig: () => ({ data: { data: { sofaSizes: ALL_HEIGHTS, sofaCompartments: ['1B(LHF)', 'L(RHF)'] } } }),
}));
vi.mock('../../lib/products/product-models-queries', () => ({
  useProductModels: ({ category }: { category: string }) => (mocks.listsFail
    ? { data: undefined, isError: true, refetch: mocks.refetch }
    : { data: MODELS[category] }),
}));

import { SofaComboTab } from './SofaComboTab';

beforeEach(() => {
  mocks.combos = []; mocks.listsFail = false;
  mocks.create.mockReset().mockResolvedValue({}); mocks.update.mockReset().mockResolvedValue({}); mocks.refetch.mockReset();
});
afterEach(cleanup);

const openNewCombo = (model?: string) => {
  render(<SofaComboTab mode="full" />);
  fireEvent.click(screen.getByRole('button', { name: 'New Combo' }));
  if (model) fireEvent.change(screen.getByDisplayValue('Choose a model'), { target: { value: model } });
};
const addModule = (code: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add Module' }));
  fireEvent.click(screen.getAllByRole('button', { name: code }).at(-1)!);
};

describe('New combo at a mix of seat sizes', () => {
  const mixIt = (modules: string[], sizes: Record<string, string>) => {
    openNewCombo('8213');
    modules.forEach(addModule);
    Object.entries(sizes).forEach(([module, size]) => fireEvent.change(screen.getByRole('combobox', { name: module }), { target: { value: size } }));
    fireEvent.click(screen.getByRole('button', { name: 'Add this mix' }));
    fireEvent.change(screen.getByLabelText(/^Selling price at 1B\(LHF\)?.*36|^Selling price at .*36.*/, { selector: '[aria-label*="+"]' }), { target: { value: '4190' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
  };

  it('saves the price under one size a module', async () => {
    mixIt(['1B(LHF)', 'L(RHF)'], { '1B(LHF)': '36', 'L(RHF)': '32' });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ modules: [['1B(LHF)'], ['L(RHF)']], sellingPricesByHeight: { '36_32': 419000 } });
  });

  it('offers no mix for a sofa that is one size throughout', () => {
    openNewCombo('8212');
    addModule('1B(LHF)'); addModule('L(RHF)');
    expect(screen.queryByRole('button', { name: 'Add this mix' })).not.toBeInTheDocument();
  });
});
