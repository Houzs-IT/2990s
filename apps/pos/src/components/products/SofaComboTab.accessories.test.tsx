import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SofaComboRule } from '../../lib/products/sofa-combos-queries';
import type { MfgProductRow } from '../../lib/products/mfg-products-queries';
import type { ProductModelRow } from '../../lib/products/product-models-queries';

// Owner 2026-12-25: New combo adds sofa accessories as well as modules. The rows
// are shaped like production's: 8212 ticks two accessories whose SKUs are off the
// POS shelf (which its canvas does not mind), and staff had typed them into a
// combo's label because there was nowhere to put them.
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
    { id: 'm-8213', model_code: '8213', active: true, allowed_options: { sizes: ['43', '32'] } },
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
  useMaintenanceConfig: () => ({ data: { data: { sofaSizes: ALL_HEIGHTS, sofaCompartments: ['6FT', '7FT'] } } }),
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
const price = (value = '4990') => fireEvent.change(screen.getByLabelText('Selling price at DEFAULT'), { target: { value } });
const accessoryCard = () => within(screen.getByRole('group', { name: 'Sofa accessories' }));
const times = (n: number, button: HTMLElement) => { for (let i = 0; i < n; i++) fireEvent.click(button); };

describe('New combo with sofa accessories', () => {
  it('saves the pieces the set includes, and names them in the label the other screens show', async () => {
    openNewCombo('8212');
    addModule('6FT');
    addModule('7FT');
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));

    const card = accessoryCard();
    times(3, card.getByRole('button', { name: 'One more BC07-MF' }));
    times(4, card.getByRole('button', { name: 'One more SB03' }));
    fireEvent.click(card.getByRole('button', { name: 'One fewer SB03' }));
    expect(card.getByText('BC07-MF × 3 · SB03 × 3')).toBeInTheDocument();

    price();
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      baseModel: '8212',
      modules: [['6FT'], ['7FT']],
      accessories: [{ modelId: 'bc07', qty: 3 }, { modelId: 'sb03', qty: 3 }],
      label: '6FT + 7FT + BC07-MF × 3 · SB03 × 3',
    }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('can price the set with its pieces for one fabric tier', async () => {
    openNewCombo('8212');
    addModule('6FT');
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB03' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'P4 (FL)' }).at(-1)!); // the form's own toggle
    fireEvent.change(screen.getByLabelText('Selling price at DEFAULT'), { target: { value: '5990' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({
      accessories: [{ modelId: 'sb03', qty: 1 }],
      sellingPricesByHeight: { DEFAULT: null },
      tierPrices: { PRICE_4: { sellingPricesByHeight: { DEFAULT: 599000 } } },
    });
  });

  it('keeps a label that was typed, and sends no accessories for a bare set', async () => {
    openNewCombo('8212');
    addModule('6FT');
    fireEvent.change(screen.getByPlaceholderText('(auto: from modules)'), { target: { value: 'Raya set' } });
    price();
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ label: 'Raya set', modules: [['6FT']] });
    expect(mocks.create.mock.calls[0]![0]).not.toHaveProperty('accessories');
  });

  it('offers what the Model ticks in Modular and goes on the sofa, and says what is not on sale yet', () => {
    openNewCombo();
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    expect(accessoryCard().getByText(/Choose a model first/)).toBeInTheDocument();

    const model = screen.getByDisplayValue('Choose a model');
    fireEvent.change(model, { target: { value: '8210' } });
    expect(accessoryCard().getByText('RM 190 each')).toBeInTheDocument();
    expect(accessoryCard().queryByText(/SQUARE PILLOW/)).not.toBeInTheDocument(); // not on the sofa
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more AR01' }));
    expect(accessoryCard().queryByText(/applies once its pieces are on sale/)).not.toBeInTheDocument();

    fireEvent.change(model, { target: { value: '8212' } });
    expect(accessoryCard().queryByText('ARM REST 01')).not.toBeInTheDocument();
    expect(accessoryCard().getByText('RM 290 each')).toBeInTheDocument();
    // ticked and priced: the sofa can carry it, whatever its shelf flag says
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB03' }));
    expect(accessoryCard().queryByText(/applies once its pieces are on sale/)).not.toBeInTheDocument();
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB04' }));
    expect(accessoryCard().getByText('Price not set')).toBeInTheDocument();
    expect(accessoryCard().getByText('This combo applies once its pieces are on sale: set a selling price in SKU Master for SB04.')).toBeInTheDocument();

    fireEvent.change(model, { target: { value: 'Annsa' } });
    expect(accessoryCard().getByText(/No sofa accessories are ticked for Annsa/)).toBeInTheDocument();
  });

  it('saves only what is on screen after the model changes', async () => {
    openNewCombo('8210');
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more AR01' }));
    fireEvent.change(screen.getByDisplayValue('TANNAH'), { target: { value: '8212' } });
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB03' }));
    addModule('6FT');
    price();
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0].accessories).toEqual([{ modelId: 'sb03', qty: 1 }]);
  });

  it('will not save a bare set while the accessory card is open and empty', async () => {
    openNewCombo('8212');
    addModule('6FT');
    price();
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    expect(screen.getByRole('alert')).toHaveTextContent('at least one sofa accessory');
    expect(mocks.create).not.toHaveBeenCalled();

    fireEvent.click(accessoryCard().getByRole('button', { name: 'Remove sofa accessories' }));
    expect(screen.queryByRole('group', { name: 'Sofa accessories' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  });

  it('blocks the same modules with the same pieces, not with other pieces', async () => {
    mocks.combos = [combo({ id: 'bare' }), combo({ id: 'one', accessories: [{ modelId: 'sb03', qty: 1 }] })];
    openNewCombo('8212');
    addModule('6FT');
    addModule('7FT');
    price();
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB03' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A combo for these modules and sofa accessories already exists on 8212: 6FT + 7FT.');
    expect(mocks.create).not.toHaveBeenCalled();

    fireEvent.click(accessoryCard().getByRole('button', { name: 'One more SB03' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  });

  it('says so when the lists cannot load, and tries again', () => {
    mocks.listsFail = true;
    openNewCombo('8212');
    fireEvent.click(screen.getByRole('button', { name: 'Add Sofa Accessory' }));
    expect(accessoryCard().getByRole('alert')).toHaveTextContent('Could not load the sofa accessories.');
    fireEvent.click(accessoryCard().getByRole('button', { name: 'Try again' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it('keeps a module when the text beside it is tapped', () => {
    // The Modules field was a <label>: any text in it pressed its first button,
    // which is Module 1's remove.
    openNewCombo('8212');
    addModule('6FT');
    fireEvent.click(screen.getByText('Module 1'));
    fireEvent.click(screen.getByText(/Each slot is an OR-set/));
    expect(screen.getByText('Module 1')).toBeInTheDocument();
  });
});

describe('a combo that includes sofa accessories', () => {
  const withPieces = combo({ id: 'set', label: 'Straight set', accessories: [{ modelId: 'sb03', qty: 3 }, { modelId: 'bc07', qty: 3 }] });

  it('names its pieces on the card, in History and in Edit; a label alone does not', () => {
    mocks.combos = [withPieces, combo({ id: 'typed', baseModel: '8210', label: '7FT + BC07-MF × 3 · SB03 × 3' })];
    render(<SofaComboTab mode="full" />);
    expect(screen.getAllByText(/^Includes/)).toHaveLength(1);
    expect(screen.getByText(/^Includes/)).toHaveTextContent('Includes BACK CUSHION 07-MF × 3 · SAND BACK 03 × 3');

    const card = within(screen.getByText('Straight set').closest('div')!.parentElement!);
    fireEvent.click(card.getByRole('button', { name: 'History' }));
    expect(screen.getByText('8212 · 6FT + 7FT + BC07-MF × 3 · SB03 × 3')).toBeInTheDocument();
  });

  it('shows the pieces read-only in Edit, and an edit leaves them alone', async () => {
    mocks.combos = [withPieces];
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = within(screen.getByText('Edit combo').closest('div')!.parentElement!);
    expect(dialog.getByText('BC07-MF × 3 · SB03 × 3')).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Add Sofa Accessory' })).not.toBeInTheDocument();
    fireEvent.change(dialog.getByDisplayValue('Straight set'), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save new effective row' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0]![0]).toMatchObject({ id: 'set', label: '6FT + 7FT + BC07-MF × 3 · SB03 × 3' });
  });

  it('still names a piece whose accessory was switched off', () => {
    mocks.combos = [combo({ accessories: [{ modelId: 'old', qty: 2 }, { modelId: 'deleted', qty: 1 }] })];
    render(<SofaComboTab mode="view" />);
    expect(screen.getByText(/^Includes/)).toHaveTextContent('Includes accessory × 1 · BACK CUSHION 01 × 2');
  });
});

// Owner 2026-12-25: "the selling price boxes are too small, I cannot see the
// price I put in". Every one of Maintenance's 14 seat heights had a box, in one
// row, for a Model that sells one to six of them.
describe('prices by seat height', () => {
  const rows = () => screen.getAllByRole('textbox', { name: /^Selling price at/ }).map((i) => i.getAttribute('aria-label'));
  const type = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

  it('asks only for the heights the Model sells, and saves what was typed to the sen', async () => {
    openNewCombo();
    expect(screen.getByText(/Choose a model first. Its seat heights show here/)).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('Choose a model'), { target: { value: '8213' } });
    expect(rows()).toEqual(['Selling price at 32"', 'Selling price at 43"']);

    type('Selling price at 32"', '4,990');
    type('Selling price at 43"', 'RM 5490.50');
    type('PWP price at 32"', '3990');
    addModule('6FT');
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    const saved = mocks.create.mock.calls[0]![0];
    expect(saved.sellingPricesByHeight).toMatchObject({ 32: 499000, 43: 549050, DEFAULT: null, Flat: null });
    expect(Object.keys(saved.sellingPricesByHeight).sort()).toEqual([...ALL_HEIGHTS].sort());
    expect(saved.pwpPricesByHeight).toMatchObject({ 32: 399000, 43: null });
  });

  it('opens the other heights on request, and says the Model does not sell them', () => {
    openNewCombo('8212');
    expect(rows()).toEqual(['Selling price at DEFAULT']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 14 seat heights' }));
    expect(rows()).toHaveLength(14);
    expect(rows().slice(0, 3)).toEqual(['Selling price at 20"', 'Selling price at 24"', 'Selling price at 25"']);
    expect(screen.getAllByText('not sold by 8212')).toHaveLength(13);

    type('Selling price at Flat', '4990');
    fireEvent.click(screen.getByRole('button', { name: "Show only 8212's seat heights" }));
    expect(rows()).toEqual(['Selling price at DEFAULT', 'Selling price at Flat']);
    type('Selling price at Flat', ''); // the row stays while it is being changed
    expect(rows()).toEqual(['Selling price at DEFAULT', 'Selling price at Flat']);
  });

  it('refuses something that is not a price', () => {
    openNewCombo('8213');
    addModule('6FT');
    type('Selling price at 43"', '49x0');
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Check the selling price at 43".');
    type('Selling price at 43"', '');
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a selling price for at least one seat height.');
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('lists every height when the Model ticks none in Modular', () => {
    openNewCombo('Annsa');
    expect(rows()).toHaveLength(14);
    expect(screen.queryByText(/^not sold by/)).not.toBeInTheDocument();
  });

  it('keeps an old price at a height the Model stopped selling, on the card and in Edit', async () => {
    mocks.combos = [combo({ id: 'flat', label: 'Old set', sellingPricesByHeight: { Flat: 499000, 24: null } })];
    render(<SofaComboTab mode="full" />);
    const card = within(screen.getByText('Old set').closest('div')!.parentElement!);
    expect(card.getAllByText(/^(DEFAULT|Flat|\d\d"?)$/).map((e) => e.textContent)).toEqual(['DEFAULT', 'Flat']);
    expect(card.getByText('RM 4,990.00')).toBeInTheDocument();

    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    expect(rows()).toEqual(['Selling price at DEFAULT', 'Selling price at Flat']);
    expect(screen.getByRole('textbox', { name: 'Selling price at Flat' })).toHaveValue('4,990.00');
    type('Selling price at Flat', '');
    type('Selling price at DEFAULT', '4990');
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0]![0].sellingPricesByHeight).toMatchObject({ DEFAULT: 499000, Flat: null });
  });
});
