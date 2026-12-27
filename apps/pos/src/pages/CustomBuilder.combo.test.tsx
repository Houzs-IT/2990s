import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { matchComboSubset, type Cell, type SofaProductPricing } from '@2990s/shared';
import { useCart } from '../state/cart';
import type { SofaAccessoryOption, PlacedAccessory } from '../lib/sofa-accessories';
import type { SofaComboRule } from '../lib/products/sofa-combos-queries';

const state = vi.hoisted(() => ({
  canMaintain: true,
  combos: {
    data: [] as SofaComboRule[] | undefined,
    isPending: false,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  readCombos: vi.fn(),
  create: vi.fn(),
  saveShared: vi.fn(),
  savePersonal: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ supabase: {} }));
// The real hook's role + Houzs resolved-permission rules are covered in
// houzs-perms.test.tsx. Here the canvas must consume that answer and nothing
// else: Houzs reports the owner's own POS role as "sales".
vi.mock('../lib/houzs-perms', () => ({
  useMaintainAccess: () => ({ canMaintain: state.canMaintain, isLoading: false }),
}));
vi.mock('../lib/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/queries')>()),
  useCreateSofaQuickPick: () => ({ mutateAsync: state.saveShared, isPending: false }),
}));
vi.mock('../lib/personal-quick-picks', () => ({ useAddPersonalQuickPick: () => ({ mutateAsync: state.savePersonal, isPending: false }) }));
vi.mock('../lib/products/sofa-combos-queries', () => ({
  useSofaCombos: (filters: unknown) => {
    state.readCombos(filters);
    return state.combos;
  },
  useCreateSofaCombo: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateSofaCombo: () => ({ isPending: false }),
}));
vi.mock('../lib/products/mfg-products-queries', () => ({
  useMfgProducts: () => ({ data: undefined }),
  useMaintenanceConfig: () => ({ data: { data: { sofaSizes: ['24', '28', { value: '26', active: false }] } } }),
}));
vi.mock('../lib/products/product-models-queries', () => ({ useProductModels: () => ({ data: undefined }) }));

import { CustomBuilder } from './CustomBuilder';
import { cellsFromComboModules } from '../lib/sofa-combo-cells';

beforeAll(() => {
  if (!('ResizeObserver' in window)) {
    Object.defineProperty(window, 'ResizeObserver', {
      writable: true,
      value: class { observe() {} unobserve() {} disconnect() {} },
    });
  }
  const proto = window.HTMLDialogElement?.prototype;
  if (proto && typeof proto.close !== 'function') {
    proto.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
    proto.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  }
});

const clients: QueryClient[] = [];
beforeEach(() => {
  state.canMaintain = true;
  state.combos.data = [];
  state.combos.isPending = false;
  state.combos.isLoading = false;
  state.combos.isError = false;
  state.combos.isFetching = false;
  state.combos.refetch.mockReset();
  state.readCombos.mockClear();
  state.create.mockReset().mockResolvedValue({ id: 'new-combo' });
  state.saveShared.mockReset().mockResolvedValue({ id: 'shared' });
  state.savePersonal.mockReset().mockResolvedValue({ id: 'personal' });
  useCart.setState({ lines: [] });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

const PRICING: SofaProductPricing = {
  compartments: [
    { compartmentId: '1A(LHF)', active: true, priceSen: 119_900 },
    { compartmentId: '2A(RHF)', active: true, priceSen: 195_363 },
  ],
  bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, combos: [],
};
const closedCells = (): Cell[] => [
  { id: 'a', moduleId: '1A(LHF)', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '2A(RHF)', x: 195, y: 100, rot: 0 },
];

type Props = ComponentProps<typeof CustomBuilder>;
function mount(overrides: Partial<Props> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  clients.push(client);
  client.setQueryData(['fabric-library'], []);
  client.setQueryData(['fabric-colours'], []);
  client.setQueryData(['fabric-tier-addon-config'], {
    sofaTier2Delta: 0, sofaTier3Delta: 0, bedframeTier2Delta: 0, bedframeTier3Delta: 0,
  });
  client.setQueryData(['model-fabric-tier-overrides'], []);
  client.setQueryData(['compartment-fabric-tier-overrides'], []);
  let props: Props = {
    productId: '', productName: 'TANNAH', baseModel: 'TANNAH', pricing: PRICING,
    depth: '24', cells: closedCells(), setCells: vi.fn(), onAdded: vi.fn(), ...overrides,
  };
  const tree = () => <QueryClientProvider client={client}><CustomBuilder {...props} /></QueryClientProvider>;
  const view = render(tree());
  return {
    ...view,
    rerender: (next: Partial<Props> = {}) => { props = { ...props, ...next }; view.rerender(tree()); },
    open: () => {
      fireEvent.click(within(view.container.querySelector('footer')!).getByRole('button', { name: 'Add to Combo Price' }));
      return screen.getByRole('dialog', { name: 'Add to Combo Price' });
    },
  };
}

const customizer = (over: Partial<NonNullable<Props['modelCustomizer']>> = {}): NonNullable<Props['modelCustomizer']> => ({
  compartments: [], sellingRows: [], sizes: ['24', '28'], legHeights: [], specials: [], fabricIds: [], accessories: [], accessoriesNeeded: [],
  modelId: 'model', modelName: 'TANNAH', modelCode: '8210', ...over,
});
const selling = (dialog: HTMLElement, height = '24"') => within(dialog).getByRole('textbox', { name: `Selling price at ${height}` });
const type = (dialog: HTMLElement, value: string, height?: string) => fireEvent.change(selling(dialog, height), { target: { value } });
const press = (dialog: HTMLElement, name: string) => fireEvent.click(within(dialog).getByRole('button', { name }));
const tierOf = (dialog: HTMLElement) => within(within(dialog).getByRole('group', { name: 'Price tier' }))
  .getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')!.textContent;

describe('Customize · Add to Combo Price', () => {
  it('is Combo Pricing’s form, filled in from the canvas', () => {
    const dialog = mount({ baseModel: '8210', modelCustomizer: customizer() }).open();
    expect(within(dialog).getByLabelText('Model')).toHaveValue('TANNAH');
    expect(within(dialog).getByRole('group', { name: 'Modules (2 slots)' })).toHaveTextContent('1A(LHF) + 2A(RHF)');
    expect(within(dialog).getByRole('group', { name: 'Sofa accessories' })).toHaveTextContent('None');
    expect(selling(dialog)).toHaveValue('3,152.63');
    // the heights the Model sells, one to a row, with a PWP price beside each
    expect(within(dialog).getAllByRole('textbox', { name: /^PWP price at/ }).map((i) => i.getAttribute('aria-label')))
      .toEqual(['PWP price at 24"', 'PWP price at 28"']);
    expect(state.readCombos).toHaveBeenCalledWith({ baseModel: '8210', customerId: null });
  });

  it('keeps pricing creation hidden from an ordinary salesperson', () => {
    state.canMaintain = false;
    mount();
    expect(screen.queryAllByRole('button', { name: 'Add to Combo Price' })).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'Save as Quick Pick' }).length).toBeGreaterThan(0);
  });

  it('offers the selected 37-inch depth even when it is absent from the maintenance pool', () => {
    const dialog = mount({
      depth: '37', cells: cellsFromComboModules([['1A(LHF)'], ['2A(RHF)']], '37'),
    }).open();
    expect(selling(dialog, '37"')).toHaveValue('3,152.63');
  });

  it('excludes recliner upgrades and other add-ons from the reusable module price', () => {
    const cells = closedCells();
    cells[0]!.recliners = [{ seatIdx: 0, open: false }];
    const dialog = mount({
      cells, pricing: { ...PRICING, reclinerUpgradeSen: 99_000 },
      legSurchargeRm: 100, extraAmountRm: 200,
    }).open();
    expect(selling(dialog)).toHaveValue('3,152.63');
  });

  it.each([
    ['empty build', { cells: [] }],
    ['open build', { cells: closedCells().slice(0, 1) }],
    ['missing model', { baseModel: '  ' }],
    ['Marketing layout', { layoutOnly: {} }],
    ['two separate sofas', { cells: [
      ...closedCells(),
      ...closedCells().map((cell) => ({ ...cell, id: cell.id + '-second', y: cell.y + 300 })),
    ] }],
  ] satisfies [string, Partial<Props>][])('does not create a combo for %s', (_label, props) => {
    mount(props);
    expect(screen.queryAllByRole('button', { name: 'Add to Combo Price' })).toHaveLength(0);
  });

  it.each([
    ['selling prices are loading', { sellingDataReady: false }],
    ['model options are loading', { modelCustomizerState: 'pending' }],
    ['model options failed', { modelCustomizerState: 'error' }],
  ] satisfies [string, Partial<Props>][])('waits while %s, then seeds the loaded price', (_label, pending) => {
    const view = mount({
      ...pending,
      pricing: {
        ...PRICING,
        compartments: PRICING.compartments.map((row) => ({ ...row, priceSen: 0 })),
      },
    });
    expect(screen.queryAllByRole('button', { name: 'Add to Combo Price' })).toHaveLength(0);
    expect(screen.queryByRole('dialog', { name: 'Add to Combo Price' })).not.toBeInTheDocument();

    view.rerender({ sellingDataReady: true, modelCustomizerState: 'ready', pricing: PRICING });
    expect(selling(view.open())).toHaveValue('3,152.63');
  });

  it('saves a leather sofa’s price for leather only, not as every fabric’s combo price', async () => {
    const leather = (over: Partial<SofaProductPricing>) => mount({
      pricing: {
        ...PRICING, fabricTier: 'PRICE_4',
        compartments: PRICING.compartments.map((row) => ({ ...row, tierPricesSen: { PRICE_4: 400_000 } })), ...over,
      },
    }).open();
    let dialog = leather({});
    expect(tierOf(dialog)).toBe('P5 (FL)');
    expect(selling(dialog)).toHaveValue('8,000.00');
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    const none = { sellingPricesByHeight: { 24: null, 28: null } };
    expect(state.create.mock.calls[0]![0]).toMatchObject({
      tier: 'PRICE_2', ...none,
      tierPrices: { PRICE_1: none, PRICE_3: none, PRICE_HTL: none, PRICE_4: { sellingPricesByHeight: { 24: 800_000, 28: null } }, PRICE_FTL: none },
    });
    cleanup();
    // Where a module has no price in that fabric, what the others add up to is no price for
    // the sofa: it starts blank, and still at the fabric's own level.
    dialog = leather({ compartments: PRICING.compartments.map((row, i) => ({ ...row, tierPricesSen: { PRICE_2: 200_000, ...(i ? {} : { PRICE_4: 400_000 }) } })) });
    expect(tierOf(dialog)).toBe('P5 (FL)');
    expect(selling(dialog)).toHaveValue('');
    type(dialog, '5990');
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    expect(state.create.mock.calls[1]![0]).toMatchObject({ ...none, tierPrices: { PRICE_4: { sellingPricesByHeight: { 24: 599_000, 28: null } } } });
  });

  it('sets Price 1 to 6 and the PWP price together (owner 2026-12-25)', async () => {
    const dialog = mount().open();
    type(dialog, '2,990');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'PWP price at 24"' }), { target: { value: '1990' } });
    for (const [tier, value] of [['P1', '2790'], ['P3 (HL)', '4990'], ['P4 (HTL)', '5490'], ['P5 (FL)', '5990'], ['P6 (FTL)', '6490']] as const) {
      press(dialog, tier);
      expect(selling(dialog)).toHaveValue('');
      type(dialog, value);
    }
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    expect(state.create.mock.calls[0]![0]).toMatchObject({
      tier: 'PRICE_2', sellingPricesByHeight: { 24: 299_000 }, pwpPricesByHeight: { 24: 199_000 },
      tierPrices: {
        PRICE_1: { sellingPricesByHeight: { 24: 279_000 } },
        PRICE_3: { sellingPricesByHeight: { 24: 499_000 } },
        PRICE_HTL: { sellingPricesByHeight: { 24: 549_000 } },
        PRICE_4: { sellingPricesByHeight: { 24: 599_000 } },
        PRICE_FTL: { sellingPricesByHeight: { 24: 649_000 } },
      },
    });
  });

  it('saves the current modules and entered selling amount in sen, then closes', async () => {
    const dialog = mount().open();
    type(dialog, '2990.75');
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    const payload = state.create.mock.calls[0]![0];
    expect(payload).toMatchObject({
      baseModel: 'TANNAH', modules: [['1A(LHF)'], ['2A(RHF)']], tier: 'PRICE_2',
      sellingPricesByHeight: { '24': 299075, '28': null },
    });
    expect(payload).not.toHaveProperty('pricesByHeight');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add to Combo Price' })).not.toBeInTheDocument());
  });

  it('blocks a duplicate instead of writing another effective price row', async () => {
    state.combos.data = [{
      id: 'existing', baseModel: 'TANNAH', modules: [['2A(RHF)'], ['1A(LHF)']], tier: 'PRICE_1',
      customerId: null, pricesByHeight: {}, sellingPricesByHeight: { '24': 299000 },
      label: null, effectiveFrom: '2026-10-01', deletedAt: null, notes: '',
      createdAt: '2026-10-01', updatedAt: '2026-10-01', createdBy: null,
    }];
    let dialog = mount().open();
    press(dialog, 'Create combo');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/already exists/i);
    cleanup();
    // One way round of a combo that sells both ways round: a second row there would
    // price left and right apart.
    state.combos.data[0]!.modules = [['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)']];
    dialog = mount().open();
    press(dialog, 'Create combo');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('already exists on TANNAH: 1A(LHF) / 1A(RHF) + 2A(LHF) / 2A(RHF).');
    expect(state.create).not.toHaveBeenCalled();
  });

  it.each([
    ['', 'Enter a selling price for at least one seat height.'],
    ['-1', 'Check the selling price at 24".'],
    ['29x0', 'Check the selling price at 24".'],
  ])('rejects an invalid selling amount %j', (price, message) => {
    const dialog = mount().open();
    type(dialog, price);
    press(dialog, 'Create combo');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(message);
    expect(state.create).not.toHaveBeenCalled();
  });

  it('leaves the price of a sofa that has none blank, not at RM 0', () => {
    const dialog = mount({ pricing: { ...PRICING, compartments: PRICING.compartments.map((row) => ({ ...row, priceSen: 0 })) } }).open();
    expect(selling(dialog)).toHaveValue('');
  });

  it.each(['loading', 'error'] as const)('blocks creation while duplicate checks are %s', (status) => {
    state.combos.data = undefined;
    state.combos.isPending = status === 'loading';
    state.combos.isLoading = status === 'loading';
    state.combos.isError = status === 'error';
    const dialog = mount().open();
    const create = within(dialog).getByRole('button', { name: 'Create combo' });
    expect(create).toBeDisabled();
    fireEvent.click(create);
    expect(state.create).not.toHaveBeenCalled();
    if (status === 'error') {
      press(dialog, 'Try again');
      expect(state.combos.refetch).toHaveBeenCalledOnce();
    }
  });

  it('retains the entered price when creation fails so it can be retried', async () => {
    state.create.mockRejectedValueOnce(new Error('Permission denied'));
    const dialog = mount().open();
    type(dialog, '2990');
    press(dialog, 'Create combo');
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent(/Permission denied/));
    expect(selling(dialog)).toHaveValue('2990');
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
  });
});

// Owner 2026-12-25: 「我可以选择加一个 toggle，就是镜像它的 LHF」. The Uborr and Pllao sets had
// been made twice by hand, one combo for each side.
describe('Add to Combo Price · Mirror', () => {
  const mirror = (dialog: HTMLElement) => within(dialog).queryByRole('switch', { name: /^Mirror LHF ↔ RHF/ });
  const savedModules = async (dialog: HTMLElement) => {
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    return state.create.mock.calls[0]![0].modules;
  };

  it('is off to start with, and saves the sofa this way round only', async () => {
    const dialog = mount().open();
    expect(mirror(dialog)).toHaveAttribute('aria-checked', 'false');
    expect(dialog).toHaveTextContent('Sells at this price this way round only.');
    expect(await savedModules(dialog)).toEqual([['1A(LHF)'], ['2A(RHF)']]);
  });

  it('adds every module’s other hand when it is on', async () => {
    const dialog = mount().open();
    fireEvent.click(mirror(dialog)!);
    expect(within(dialog).getByRole('group', { name: 'Modules (2 slots)' })).toHaveTextContent('1A(LHF) / 1A(RHF) + 2A(LHF) / 2A(RHF)');
    expect(dialog).toHaveTextContent('Sells at this price built either way round.');
    const modules = await savedModules(dialog);
    expect(modules).toEqual([['1A(LHF)', '1A(RHF)'], ['2A(RHF)', '2A(LHF)']]);
    expect(matchComboSubset(['2A(LHF)', '1A(RHF)'], modules)).not.toBeNull();
  });

  it.each([[['1A(LHF)', '1NA', '1A(RHF)']], [['4FT']]])('is not offered for %j, the same set the other way round, and says so', (modules) => {
    const dialog = mount({ cells: cellsFromComboModules(modules.map((m) => [m]), '24') }).open();
    expect(mirror(dialog)).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('The mirrored sofa is the same set, so it sells at this price too.');
  });
});

const cushion: SofaAccessoryOption = { modelId: 'bc06', productId: 'sku-bc06', code: 'BC06', name: 'Back cushion', role: 'back', priceSen: 25025, armWidthCm: 20 };
const pieces: PlacedAccessory[] = [
  { id: 'p1', modelId: 'bc06', cellId: 'a', slot: 0 },
  { id: 'p2', modelId: 'bc06', cellId: 'b', slot: 0 },
];
const withAccessories: Partial<Props> = {
  initialAccessories: pieces,
  modelCustomizer: customizer({ sizes: ['24'], accessories: [cushion] }),
};

describe('sofa accessories saved and priced with the sofa', () => {
  it('seeds and saves the whole sofa + accessory package, keeping its quantities', async () => {
    const dialog = mount(withAccessories).open();
    expect(selling(dialog)).toHaveValue('3,653.13');
    expect(within(dialog).getByRole('group', { name: 'Sofa accessories' })).toHaveTextContent('BC06 × 2');
    type(dialog, '3300.25');
    press(dialog, 'Create combo');
    await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
    expect(state.create.mock.calls[0]![0]).toMatchObject({
      accessories: [{ modelId: 'bc06', qty: 2 }], sellingPricesByHeight: { '24': 330025 }, label: '1A(LHF) + 2A(RHF) + BC06 × 2',
    });
  });

  // Owner 2026-12-25: 「我 save quick pick 的话是 save 给全部人的」.
  it.each([
    ['for everyone when they may edit Products', true, 'Save for everyone'],
    ['under “Yours” for anyone else', false, 'Save to “Yours”'],
  ] as const)('saves the exact accessory layout %s', async (_who, canMaintain, button) => {
    state.canMaintain = canMaintain;
    const view = mount(withAccessories);
    fireEvent.click(within(view.container.querySelector('footer')!).getByRole('button', { name: 'Save as Quick Pick' }));
    press(screen.getByRole('dialog', { name: 'Save as Quick Pick' }), button);
    const [save, other] = canMaintain ? [state.saveShared, state.savePersonal] : [state.savePersonal, state.saveShared];
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0].layout).toEqual({ cells: closedCells(), accessories: pieces });
    expect(other).not.toHaveBeenCalled();
  });

  it('charges covered pieces once and leaves extra pieces at their exact selling price', () => {
    const pricing: SofaProductPricing = { ...PRICING, baseModel: 'TANNAH', fabricTier: 'PRICE_1', combos: [{
      id: 'package', baseModel: 'TANNAH', modules: [['1A(LHF)'], ['2A(RHF)']], accessories: [{ modelId: 'bc06', qty: 1 }],
      customerId: null, tier: 'PRICE_1', pricesByHeight: { '24': 300025 }, effectiveFrom: '2020-01-01',
    }] };
    mount({ ...withAccessories, pricing });
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    const lines = useCart.getState().lines;
    expect(lines).toHaveLength(3);
    expect(lines[0]!.config.total).toBe(3000.25);
    expect(lines.slice(1).map((line) => [line.qty, line.config.total])).toEqual([[1, 0], [1, 250.25]]);
    expect(lines.reduce((sum, line) => sum + line.qty * line.config.total, 0)).toBe(3250.5);
    useCart.getState().setQty(lines[0]!.key, 2);
    expect(useCart.getState().lines.reduce((sum, line) => sum + line.qty * line.config.total, 0)).toBe(6501);
    useCart.getState().remove(lines[0]!.key);
    expect(useCart.getState().lines).toHaveLength(0);
  });
});
