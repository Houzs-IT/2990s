import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { SofaComboRule } from '../../lib/products/sofa-combos-queries';

/* Owner 2026-12-25: 「combo need got p1 p2 p3 as well」, with its usual price at Price 2.
   Six levels since 2026-12-27, and at one it has no price for it is not sold as a set. */
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), rule: {} as SofaComboRule, skus: [] as unknown[] }));
const skusAt = (tier: string) => [['2A(LHF)', 200_000], ['L(RHF)', 150_000]].map(([module, sellingPriceSen]) => ({
  code: `TANNAH-${module}`, base_model: 'TANNAH', model_name: 'TANNAH', sell_price_sen: null, seat_height_prices: [{ height: '24', tier, sellingPriceSen }],
}));
vi.mock('../../lib/products/sofa-combos-queries', () => ({
  useSofaCombos: () => ({ data: [mocks.rule], isLoading: false }),
  useCreateSofaCombo: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateSofaCombo: () => ({ mutateAsync: mocks.update, isPending: false }),
  useDeleteSofaCombo: () => ({ mutateAsync: mocks.remove, isPending: false }),
  useSofaComboHistory: () => ({ data: [mocks.rule], isLoading: false }),
}));
vi.mock('../../lib/products/mfg-products-queries', () => ({
  useMfgProducts: () => ({ data: mocks.skus }),
  useMaintenanceConfig: () => ({ data: { data: { sofaSizes: ['24', '28'] } } }),
}));
vi.mock('../../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: [] }) }));

import { SofaComboTab } from './SofaComboTab';

beforeEach(() => {
  vi.resetAllMocks();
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
const BLANK = { sellingPricesByHeight: {}, pwpPricesByHeight: {} };
/** Every level by name, which is how a save goes: Houzs keeps the prices of one that is not named. */
const levels = (over: Record<string, unknown> = {}, blank: unknown = BLANK) => ({ PRICE_1: blank, PRICE_3: blank, PRICE_HTL: blank, PRICE_4: blank, PRICE_FTL: blank, ...over });

describe('Combo Pricing by fabric tier', () => {
  it('keeps the toggle on the Model filter’s row, and what the tier is for beside the count', () => {
    const { container } = render(<SofaComboTab mode="full" />);
    expect(screen.getByRole('group', { name: 'Price tier' }).parentElement).toContainElement(screen.getByLabelText('Model'));
    const count = screen.getByText('1 rule').parentElement;
    expect(count).toHaveTextContent('Used when the fabric is set to Price 2 in Fabrics, and while a sofa has no fabric yet. No price here = not sold in those fabrics.');
    pick(container, 'P5 (FL)');
    expect(count).toHaveTextContent('Used when the fabric is set to Price 5 (FL) in Fabrics. No price here');
  });

  it('shows each tier’s own price, and never another’s where it has none', () => {
    const { container } = render(<SofaComboTab mode="full" />);
    expect(within(container).getByRole('button', { name: 'P2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('RM 2,990.00')).toBeInTheDocument();
    pick(container, 'P5 (FL)');
    expect(screen.getByText('RM 5,990.50')).toBeInTheDocument();
    for (const [short, name] of [['P1', 'Price 1'], ['P3 (HL)', 'Price 3 (HL)'], ['P4 (HTL)', 'Price 4 (HTL)'], ['P6 (FTL)', 'Price 6 (FTL)']] as const) {
      pick(container, short);
      expect(screen.queryByText(/^RM /)).not.toBeInTheDocument();
      expect(within(screen.getByRole('group', { name: `Not sold at ${name}` })).getByText('P2, P5 (FL) only')).toBeInTheDocument();
    }
  });

  it('shows a combo still kept at Price 1 there, and edits it where it is', async () => {
    Object.assign(mocks.rule, { tier: 'PRICE_1', tierPrices: {} });
    mocks.skus = skusAt('PRICE_1');
    render(<SofaComboTab mode="full" />);
    expect(within(screen.getByRole('group', { name: 'Not sold at Price 2' })).getByText('P1 only')).toBeInTheDocument();
    pick(document.body, 'P1');
    expect(screen.getByText('RM 2,990.00')).toBeInTheDocument();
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

  it('takes both hands of every module while Mirror is on (owner 2026-12-25)', async () => {
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: /New Combo/ }));
    const dialog = screen.getByRole('dialog', { name: 'New combo' });
    fireEvent.change(within(dialog).getAllByRole('combobox')[0]!, { target: { value: 'TANNAH' } });
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '2990' } });
    const tick = (code: string) => fireEvent.click(within(dialog).getAllByRole('button', { name: code }).at(-1)!);
    const save = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Create combo' }));
    const mirror = within(dialog).getByRole('switch', { name: /^Mirror LHF ↔ RHF/ });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Module' }));
    fireEvent.click(mirror);
    tick('2A(LHF)');
    expect(within(dialog).getByText('2A(LHF) / 2A(RHF)')).toBeInTheDocument();
    tick('2A(RHF)'); // either hand takes both off again
    expect(within(dialog).queryByText('2A(LHF) / 2A(RHF)')).not.toBeInTheDocument();
    tick('2A(LHF)');
    save(); // one slot stands for one module: Houzs refuses it with two codes
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Each module of a set needs its own slot. With one slot, tick one module only and turn Mirror off.');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Module' }));
    tick('L(RHF)');
    fireEvent.click(mirror);
    save(); // off again: the one way round there is a combo for already
    expect(within(dialog).getByRole('alert')).toHaveTextContent('already exists on TANNAH: 2A(LHF) + L(RHF).');
    fireEvent.click(mirror);
    save();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.create.mock.calls[0]![0].modules).toEqual([['2A(LHF)', '2A(RHF)'], ['L(RHF)', 'L(LHF)']]);
  });

  it('edits the tier it is showing and saves every tier together', async () => {
    const { container } = render(<SofaComboTab mode="full" />);
    pick(container, 'P4 (HTL)');
    fireEvent.click(screen.getByRole('button', { name: 'Set a price' }));
    const dialog = screen.getByText('Edit combo').parentElement!.parentElement!;
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '4,990' } });
    pick(dialog, 'P5 (FL)');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('5,990.50');
    pick(dialog, 'P2');
    expect(screen.getByLabelText('PWP price at 24"')).toHaveValue('1,990.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    const none = { 24: null, 28: null };
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      id: 'c1',
      sellingPricesByHeight: { 24: 299_000, 28: null }, pwpPricesByHeight: { 24: 199_000, 28: null },
      tierPrices: levels({
        PRICE_HTL: { sellingPricesByHeight: { 24: 499_000, 28: null }, pwpPricesByHeight: none },
        PRICE_4: { sellingPricesByHeight: { 24: 599_050, 28: null }, pwpPricesByHeight: none },
      }, { sellingPricesByHeight: none, pwpPricesByHeight: none }),
    })));
  });

  it('keeps the box of a height that is priced at one tier only, whichever tier is shown', () => {
    mocks.rule.tierPrices = { PRICE_4: { sellingPricesByHeight: { 28: 599_050 }, pwpPricesByHeight: {} } };
    const { container } = render(<SofaComboTab mode="full" />);
    const heights = () => screen.getAllByText(/^\d\d"$/).map((e) => e.textContent);
    expect(heights()).toEqual(['24"', '28"']);
    expect(screen.getByText('28"').parentElement).toHaveTextContent('28"No price, not sold');
    pick(container, 'P5 (FL)');
    expect(heights()).toEqual(['24"', '28"']);
    expect(screen.getByText('24"').parentElement).toHaveTextContent('24"No price, not sold');
  });

  it('opens the tier a price it cannot read is in', () => {
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = screen.getByText('Edit combo').parentElement!.parentElement!;
    pick(dialog, 'P5 (FL)');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '59x0' } });
    pick(dialog, 'P1');
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Check the selling price at 24", Price 5 (FL).');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('59x0');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('lists every tier a past version was priced at', () => {
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const entry = screen.getByText('Effective 01/01/2020', { selector: 'strong' }).parentElement!.parentElement!;
    expect(within(entry).getByText('P2').parentElement).toHaveTextContent('RM 2,990.00');
    expect(within(entry).getByText('P5 (FL)').parentElement).toHaveTextContent('RM 5,990.50');
    expect(within(entry).queryByText('P1')).not.toBeInTheDocument();
  });
});

/* Owner 2026-12-25: 「为什么我 set P2 的价钱的时候，P1 也会 set？然后我一点掉 P1 的
   时候，我连 P2 的价钱都会被 delete that combo」. 8212's set was priced at P2 only. */
describe('each tier on its own', () => {
  const SET = '2A(LHF) + L(RHF)';
  const leatherOnly = () => {
    mocks.rule.sellingPricesByHeight = { 24: null };
    mocks.rule.pwpPricesByHeight = {};
  };
  const bin = () => screen.queryByRole('button', { name: 'Delete' });
  const openDelete = () => { fireEvent.click(bin()!); return within(screen.getByRole('dialog', { name: 'Delete combo price' })); };

  it('is not on P2 when only leather is priced, and says where it is', () => {
    leatherOnly();
    const { container } = render(<SofaComboTab mode="full" />);
    expect(screen.queryByText('Effective 01/01/2020')).not.toBeInTheDocument(); // no card
    expect(bin()).not.toBeInTheDocument();
    const note = within(screen.getByRole('group', { name: 'Not sold at Price 2' }));
    expect(note.getByText(SET)).toBeInTheDocument();
    expect(note.getByText('P5 (FL) only')).toBeInTheDocument();
    pick(container, 'P1');
    expect(screen.getByRole('group', { name: 'Not sold at Price 1' })).toBeInTheDocument();

    pick(container, 'P5 (FL)');
    expect(screen.getByText('RM 5,990.50')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /^Not sold at/ })).not.toBeInTheDocument();
  });

  it('has nothing to delete at a tier where it has no price', () => {
    mocks.rule.tierPrices = {};
    const { container } = render(<SofaComboTab mode="full" />);
    expect(bin()).toBeInTheDocument();
    for (const other of ['P1', 'P3 (HL)', 'P4 (HTL)', 'P5 (FL)', 'P6 (FTL)']) {
      pick(container, other);
      expect(bin()).not.toBeInTheDocument();
    }
  });

  it('sets the missing price from that line, at the tier on screen', () => {
    leatherOnly();
    render(<SofaComboTab mode="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Set a price' }));
    const dialog = screen.getByText('Edit combo').parentElement!.parentElement!;
    expect(within(dialog).getByRole('button', { name: 'P2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('');
    pick(dialog, 'P5 (FL)');
    expect(screen.getByLabelText('Selling price at 24"')).toHaveValue('5,990.50');
  });

  it('deletes P2 and leaves the other tiers', async () => {
    render(<SofaComboTab mode="full" />);
    const dialog = openDelete();
    expect(dialog.getByText(/Its Price 5 \(FL\) stays\. Price 2 fabrics then pay for each piece on its own, and so does a sofa with no fabric chosen yet\. A piece with no price there is then not sold\./)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete Price 2 only' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith({
      id: 'c1', pricesByHeight: {}, sellingPricesByHeight: {}, pwpPricesByHeight: {},
      tierPrices: levels({ PRICE_4: { sellingPricesByHeight: { 24: 599_050 }, pwpPricesByHeight: {} } }),
      label: null, effectiveFrom: '2020-01-01', notes: null,
    });
    expect(mocks.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('deletes P5 and leaves P2, and says what leather then pays', async () => {
    const { container } = render(<SofaComboTab mode="full" />);
    pick(container, 'P5 (FL)');
    const dialog = openDelete();
    expect(dialog.getByText('Its Price 2 stays. Price 5 (FL) fabrics then pay for each piece on its own. A piece with no price there is then not sold.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete Price 5 (FL) only' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      sellingPricesByHeight: { 24: 299_000 }, pwpPricesByHeight: { 24: 199_000 }, tierPrices: levels(),
    })));
  });

  it('deletes the combo with its only price', async () => {
    mocks.rule.tierPrices = {};
    render(<SofaComboTab mode="full" />);
    const dialog = openDelete();
    expect(dialog.queryByRole('button', { name: /only$/ })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete the combo' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(mocks.rule));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('deletes every tier only when that is what is pressed', async () => {
    render(<SofaComboTab mode="full" />);
    const dialog = openDelete();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(openDelete().getByRole('button', { name: 'Delete the combo, every price' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(mocks.rule));
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('stays open and says so when it could not delete', async () => {
    mocks.update.mockRejectedValue(new Error('offline'));
    render(<SofaComboTab mode="full" />);
    const dialog = openDelete();
    fireEvent.click(dialog.getByRole('button', { name: 'Delete Price 2 only' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Not deleted. offline');
  });

  it('shows a new combo at the tier it was priced at', async () => {
    mocks.create.mockResolvedValue({});
    const { container } = render(<SofaComboTab mode="full" />);
    const pageTier = () => within(screen.getAllByRole('group', { name: 'Price tier' })[0]!)
      .getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'New Combo' }));
    fireEvent.change(screen.getByDisplayValue('Choose a model'), { target: { value: 'TANNAH' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Module' }));
    fireEvent.click(screen.getByRole('button', { name: '1NA' }));
    pick(screen.getByText('New combo').parentElement!.parentElement!, 'P3 (HL)');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '4990' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create combo' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(pageTier()).toBe('P3 (HL)'));

    // One priced on the page's own tier leaves the page where it is.
    pick(container, 'P2');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    pick(screen.getByText('Edit combo').parentElement!.parentElement!, 'P3 (HL)');
    fireEvent.change(screen.getByLabelText('Selling price at 24"'), { target: { value: '3990' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new effective row' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(pageTier()).toBe('P2');
  });

  it('gives a viewer the line without the button', () => {
    leatherOnly();
    render(<SofaComboTab mode="view" />);
    expect(screen.getByRole('group', { name: 'Not sold at Price 2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set a price' })).not.toBeInTheDocument();
  });
});
