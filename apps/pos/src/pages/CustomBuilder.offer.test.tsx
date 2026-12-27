import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import type { Cell, SofaComboRow, SofaProductPricing } from '@2990s/shared';
import type { SofaCustomizerData } from '../lib/queries';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: null }), isGlobalCurator: () => false }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: false, isLoading: false }) }));
import { CustomBuilder } from './CustomBuilder';
import { useCart, type SofaConfigSnapshot } from '../state/cart';

/* Owner 2026-12-25, with 9081 as the example: 30" and 36" are on in Modular and so
   is every compartment, but at 36" only the 2S has a price. So at 36" only the 2S
   can be picked, unless a combo at 36" prices the others together: then they show
   as only sold in a set, so the salesperson can build that combo. */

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
beforeEach(() => { useCart.setState({ lines: [] }); });
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

const ON = ['1NA', '2S', '1A(LHF)', '1A(RHF)', '2A(LHF)', '2A(RHF)', '2NA', 'L(LHF)', 'L(RHF)'];
const customizer = (codes = ON): SofaCustomizerData => ({
  compartments: codes.map((code) => ({
    code, normalizedCode: code, label: code, priceSen: 0, imageUrl: null,
    group: code.startsWith('L') ? 'L-Shape' as const : code.startsWith('2') ? '2-seater' as const : '1-seater' as const,
  })),
  sellingRows: [], sizes: ['30', '36'], legHeights: [], specials: [], fabricIds: [],
  accessories: [], accessoriesNeeded: [], modelId: 'model-9081', modelName: '9081', modelCode: '9081',
});
const pricingAt = (height: string, prices: Record<string, number>, combos: SofaComboRow[] = []): SofaProductPricing => ({
  compartments: Object.entries(prices).map(([compartmentId, rm]) => ({ compartmentId, active: true, priceSen: rm * 100, tierPricesSen: { PRICE_2: rm * 100 } })),
  bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, combos, fabricTier: 'PRICE_2', comboHeight: height, baseModel: '',
});
const setOf = (id: string, modules: string[][], prices: Record<string, number>): SofaComboRow => ({
  id, baseModel: '9081', modules, accessories: [], tier: 'PRICE_2', customerId: null,
  pricesByHeight: Object.fromEntries(Object.entries(prices).map(([h, rm]) => [h, rm * 100])),
  effectiveFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', deletedAt: null, label: null,
});
const ONE_TWO = setOf('1a-2a', [['1A(LHF)', '1A(RHF)'], ['2A(LHF)', '2A(RHF)']], { 36: 3990 });

// Side by side at 36": each seat is 30cm wider than at 24".
const oneTwo = (): Cell[] => [
  { id: 'a', moduleId: '1A(LHF)', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '2A(RHF)', x: 225, y: 100, rot: 0 },
];
const oneOne = (): Cell[] => [
  { id: 'a', moduleId: '1A(LHF)', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1A(RHF)', x: 225, y: 100, rot: 0 },
];

type Props = ComponentProps<typeof CustomBuilder>;
function mount(overrides: Partial<Props>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  clients.push(client);
  client.setQueryData(['fabric-library'], []);
  client.setQueryData(['fabric-colours'], []);
  client.setQueryData(['fabric-series-names'], []);
  client.setQueryData(['fabric-tier-addon-config'], {
    sofaTier2Delta: 0, sofaTier3Delta: 0, bedframeTier2Delta: 0, bedframeTier3Delta: 0,
  });
  client.setQueryData(['model-fabric-tier-overrides'], []);
  client.setQueryData(['compartment-fabric-tier-overrides'], []);
  const setCells = vi.fn();
  let props: Props = {
    toolbarTarget: null, productId: 'mfg-9081', productName: '9081', pricing: pricingAt('36', { '2S': 2990 }), depth: '36',
    cells: [], setCells, onAdded: vi.fn(), modelCustomizer: customizer(), modelCustomizerState: 'ready', ...overrides,
  };
  const tree = () => <QueryClientProvider client={client}><CustomBuilder {...props} /></QueryClientProvider>;
  const view = render(tree());
  return { setCells, rerender: (next: Partial<Props>) => { props = { ...props, ...next }; view.rerender(tree()); } };
}
/** The modules on offer, with what each card says it costs. */
const offered = () => Object.fromEntries(ON.flatMap((code) => {
  const card = screen.queryByText(code)?.closest('button');
  return card ? [[code, /RM\s?[\d,]+|Only sold in a set/.exec(card.textContent ?? '')?.[0].replace(/^RM\s/, 'RM') ?? null]] : [];
}));

const SET = 'Only sold in a set';
describe('Custom build · what can be picked at a seat size', () => {
  it('shows only the 2S at 36", the one compartment with a price there', () => {
    mount({});
    expect(offered()).toEqual({ '2S': 'RM2,990' });
  });

  it('brings back the ones a combo prices together at 36", as only sold in a set', () => {
    mount({ pricing: pricingAt('36', { '2S': 2990 }, [ONE_TWO]) });
    expect(offered()).toEqual({ '2S': 'RM2,990', '1A(LHF)': SET, '1A(RHF)': SET, '2A(LHF)': SET, '2A(RHF)': SET });
  });

  it('follows the seat size', () => {
    const view = mount({ pricing: pricingAt('30', { '2S': 2790, '1NA': 1390 }, [ONE_TWO]), depth: '30' });
    expect(offered()).toEqual({ '1NA': 'RM1,390', '2S': 'RM2,790' });
    view.rerender({ pricing: pricingAt('36', { '2S': 2990 }, [ONE_TWO]), depth: '36' });
    expect(Object.keys(offered())).toEqual(['2S', '1A(LHF)', '1A(RHF)', '2A(LHF)', '2A(RHF)']);
  });

  it('says so when nothing is priced at the seat size, and waits for the combos before saying it', () => {
    const view = mount({ pricing: pricingAt('36', {}), sellingDataReady: false });
    expect(screen.getByText('Loading modules…')).toBeInTheDocument();
    expect(screen.queryByText(/has a price/)).not.toBeInTheDocument();
    view.rerender({ sellingDataReady: true });
    expect(screen.queryByText('Loading modules…')).not.toBeInTheDocument();
    expect(screen.getByText('No module has a price at 36″ yet. Try another fabric or seat size.')).toBeInTheDocument();
  });

  it('leaves Marketing’s layout alone: it buys, so everything on in Modular shows', () => {
    mount({ layoutOnly: {}, pricing: pricingAt('36', {}) });
    expect(Object.keys(offered())).toEqual(ON);
  });
});

describe('Custom build · nothing goes into the cart without a price', () => {
  it('sells the pieces of a set once they make it, at its price', () => {
    mount({ pricing: pricingAt('36', { '2S': 2990 }, [ONE_TWO]), cells: oneTwo() });
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    const lines = useCart.getState().lines;
    expect(lines).toHaveLength(1);
    expect((lines[0]!.config as SofaConfigSnapshot).total).toBe(3990);
  });

  it('refuses pieces of a set until it is whole, and says what is still missing', () => {
    mount({ pricing: pricingAt('36', { '2S': 2990 }, [ONE_TWO]), cells: oneOne() });
    const button = screen.getByRole('button', { name: 'Resolve · Add 2A to finish the set' });
    expect(button).toBeDisabled();
    expect(screen.getByText('1A(LHF) and 1A(RHF) are only sold in a set. Add 2A for 1A + 2A.')).toBeInTheDocument();
    expect(screen.queryByText('Total')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(useCart.getState().lines).toHaveLength(0);
  });

  it('refuses modules left on the canvas from a seat size that had prices for them', () => {
    mount({ cells: oneTwo() });
    expect(screen.getByRole('button', { name: 'Resolve · 2 modules have no price' })).toBeDisabled();
    expect(screen.getByText('1A(LHF) and 2A(RHF) have no price at 36″.')).toBeInTheDocument();
  });

  it('says nothing about prices while the combos are still loading', () => {
    mount({ pricing: pricingAt('36', {}), cells: oneTwo(), sellingDataReady: false });
    expect(screen.queryByText(/no price/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
  });

  /* 1A + 2NA + L is rewritten to the 3+L's usual 2A + 1NA + L so a combo on that
     breakdown matches. Not when that would bring in a module with no price. */
  it('never swaps a priced build for modules that cannot be sold at this seat size', () => {
    const threePlusL: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 100, y: 100, rot: 0 },
      { id: 'b', moduleId: '2NA', x: 195, y: 100, rot: 0 },
      { id: 'c', moduleId: 'L(RHF)', x: 337, y: 100, rot: 0 },
    ];
    const prices = { '1A(LHF)': 1390, '2NA': 1990, 'L(RHF)': 2090 };
    const kept = mount({ depth: '24', pricing: pricingAt('24', prices), cells: threePlusL });
    expect(kept.setCells).not.toHaveBeenCalled();
    cleanup();
    const swapped = mount({ depth: '24', pricing: pricingAt('24', { ...prices, '2A(LHF)': 2090, '1NA': 990 }), cells: threePlusL });
    expect(swapped.setCells).toHaveBeenCalled();
  });
});
