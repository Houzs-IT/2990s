import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { cellBbox, type Cell, type SofaProductPricing } from '@2990s/shared';
import type { FabricColourRow, FabricLibraryRow, SofaCustomizerData } from '../lib/queries';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: null }), isGlobalCurator: () => false }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: false, isLoading: false }) }));
import { CustomBuilder } from './CustomBuilder';
import { useCart, type SofaConfigSnapshot } from '../state/cart';

// Modular › Mix seat sizes (owner 2026-12-31): 8213 as 1B(LHF) 36" with L(RHF) 32".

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
Element.prototype.setPointerCapture ??= () => undefined;
beforeEach(() => { useCart.setState({ lines: [] }); });
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

const PRODUCT_ID = 'mfg-8213';
const at = (b: number, l: number) => [
  { compartmentId: '1B(LHF)', active: true, priceSen: b }, { compartmentId: 'L(RHF)', active: true, priceSen: l },
];
const PRICING: SofaProductPricing = {
  compartments: at(149_000, 189_000), compartmentsAt: (size) => (size === '36' ? at(169_000, 209_000) : at(149_000, 189_000)),
  bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, combos: [],
};
const FABRICS: FabricLibraryRow[] = [
  { id: 'cloud', label: 'Cloud Grey', tier: 'standard', defaultSurcharge: 0,
    active: true, sortOrder: 0, sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1' },
];
const COLOURS: FabricColourRow[] = [
  { fabricId: 'cloud', colourId: 'CG-001', label: 'Stone', swatchHex: '#aaa', active: true, sortOrder: 0 },
];
const customizer = (mixedSizes?: boolean): SofaCustomizerData => ({
  compartments: PRICING.compartments.map((c) => ({
    code: c.compartmentId, normalizedCode: c.compartmentId, label: c.compartmentId,
    priceSen: c.priceSen, imageUrl: null,
    group: c.compartmentId.startsWith('L') ? 'L-Shape' : '1-seater',
  })),
  sellingRows: [], sizes: ['32', '36'], legHeights: [], specials: [], fabricIds: ['CG-001'],
  accessories: [], accessoriesNeeded: [], ...(mixedSizes ? { mixedSizes } : {}),
  modelId: 'm-8213', modelName: '8213', modelCode: '8213',
});
const sofa = (size?: string): Cell[] => {
  const first: Cell = { id: 'a', moduleId: '1B(LHF)', x: 100, y: 100, rot: 0, ...(size ? { depth: size } : {}) };
  return [first, { id: 'b', moduleId: 'L(RHF)', x: 100 + cellBbox(first, '32')!.w, y: 100, rot: 0 }];
};

type Props = ComponentProps<typeof CustomBuilder>;
function mount(overrides: Partial<Props>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  clients.push(client);
  client.setQueryData(['fabric-library'], FABRICS);
  client.setQueryData(['fabric-colours'], COLOURS);
  client.setQueryData(['fabric-series-names'], []);
  client.setQueryData(['product', PRODUCT_ID, 'fabrics'], []);
  client.setQueryData(['fabric-tier-addon-config'], {
    sofaTier2Delta: 100, sofaTier3Delta: 200, bedframeTier2Delta: 100, bedframeTier3Delta: 200,
  });
  client.setQueryData(['model-fabric-tier-overrides'], []);
  client.setQueryData(['compartment-fabric-tier-overrides'], []);
  const setCells = vi.fn();
  const props: Props = {
    toolbarTarget: null,
    productId: PRODUCT_ID, productName: '8213', pricing: PRICING, depth: '32',
    cells: [], setCells, onAdded: vi.fn(),
    modelCustomizer: customizer(), modelCustomizerState: 'ready', ...overrides,
  };
  render(<QueryClientProvider client={client}><CustomBuilder {...props} /></QueryClientProvider>);
  return { setCells };
}

describe('CustomBuilder · Mix seat sizes', () => {
  it('sells each compartment at its own size, and says which is which', () => {
    mount({ cells: sofa('36'), modelCustomizer: customizer(true) });
    expect(screen.getByText('36″ + 32″ seat')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    const config = useCart.getState().lines[0]!.config as SofaConfigSnapshot;
    expect(config.total).toBe(3580);
    expect(config.cells?.map((c) => [c.moduleId, c.depth ?? config.depth])).toEqual([['1B(LHF)', '36'], ['L(RHF)', '32']]);
  });

  it('gives a compartment another size from its own buttons', () => {
    const { setCells } = mount({ cells: sofa(), modelCustomizer: customizer(true) });
    fireEvent.pointerDown(document.querySelector('[class*="cellArt"]')!, { pointerId: 1 });
    const chips = screen.getByRole('group', { name: 'Seat size of 1B(LHF)' });
    fireEvent.click(within(chips).getByRole('button', { name: '36"' }));
    const change = setCells.mock.calls.at(-1)![0] as (now: Cell[]) => Cell[];
    expect(change(sofa()).map((c) => c.depth)).toEqual(['36', undefined]);
  });

  it('has no such buttons while the Model is off', () => {
    mount({ cells: sofa() });
    expect(screen.queryByRole('group', { name: /^Seat size of/ })).not.toBeInTheDocument();
  });
});
