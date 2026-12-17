import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import type { Cell, SofaProductPricing } from '@2990s/shared';
import type { FabricColourRow, FabricLibraryRow, SofaCustomizerData } from '../lib/queries';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: null }), isGlobalCurator: () => false }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: false, isLoading: false }) }));
import { CustomBuilder } from './CustomBuilder';
import { useCart, type SofaConfigSnapshot } from '../state/cart';

// Modular › Complete without arms (owner 2026-12-12): a Model whose sofas
// stand without an arm at each end can be ordered as built.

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

const PRODUCT_ID = 'mfg-uborr';
const PRICING: SofaProductPricing = {
  compartments: [
    { compartmentId: '1NA', active: true, priceSen: 99_000 },
    { compartmentId: 'L(RHF)', active: true, priceSen: 149_000 },
    { compartmentId: '1A(LHF)', active: true, priceSen: 149_000 },
    { compartmentId: '1A(RHF)', active: true, priceSen: 149_000 },
  ],
  bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, combos: [],
};
const FABRICS: FabricLibraryRow[] = [
  { id: 'cloud', label: 'Cloud Grey', tier: 'standard', defaultSurcharge: 0,
    active: true, sortOrder: 0, sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1' },
];
const COLOURS: FabricColourRow[] = [
  { fabricId: 'cloud', colourId: 'CG-001', label: 'Stone', swatchHex: '#aaa', active: true, sortOrder: 0 },
];
const customizer = (armsOptional?: boolean): SofaCustomizerData => ({
  compartments: PRICING.compartments.map((c) => ({
    code: c.compartmentId, normalizedCode: c.compartmentId, label: c.compartmentId,
    priceSen: c.priceSen, imageUrl: null,
    group: c.compartmentId.startsWith('L') ? 'L-Shape' : '1-seater',
  })),
  sellingRows: [], sizes: ['24'], legHeights: [], specials: [], fabricIds: ['CG-001'],
  accessories: [], accessoriesNeeded: [], ...(armsOptional === undefined ? {} : { armsOptional }),
  modelId: 'uborr-model', modelName: 'Uborr', modelCode: 'UBORR',
});
// Uborr's RM 2,990 set: two armless seats and a chaise, no arm on the left.
const armlessSet = (): Cell[] => [
  { id: 'a', moduleId: '1NA', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1NA', x: 175, y: 100, rot: 0 },
  { id: 'c', moduleId: 'L(RHF)', x: 250, y: 100, rot: 0 },
];
// Two arms pressed into each other.
const collidingArms = (): Cell[] => [
  { id: 'a', moduleId: '1A(RHF)', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1A(LHF)', x: 195, y: 100, rot: 0 },
];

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
    productId: PRODUCT_ID, productName: 'Uborr', pricing: PRICING, depth: '24',
    cells: [], setCells, onAdded: vi.fn(),
    modelCustomizer: customizer(), modelCustomizerState: 'ready', ...overrides,
  };
  render(<QueryClientProvider client={client}><CustomBuilder {...props} /></QueryClientProvider>);
  return { setCells };
}

describe('CustomBuilder · Complete without arms', () => {
  it('asks for an arm at each end while the Model is off', () => {
    mount({ cells: armlessSet() });
    expect(screen.getByRole('button', { name: 'Resolve · Left end has no arm' })).toBeDisabled();
  });

  it('orders the armless sofa as built once the Model is on', () => {
    const { setCells } = mount({ cells: armlessSet(), modelCustomizer: customizer(true) });
    const add = screen.getByRole('button', { name: 'Add to cart' });
    expect(add).toBeEnabled();
    expect(screen.queryByText('Left end has no arm')).not.toBeInTheDocument();

    fireEvent.click(add);
    const lines = useCart.getState().lines;
    expect(lines).toHaveLength(1);
    const config = lines[0]!.config as SofaConfigSnapshot;
    expect(config.cells?.map((c) => c.moduleId)).toEqual(['1NA', '1NA', 'L(RHF)']);
    expect(config.total).toBe(3470);
    // Laid out as the salesperson built it — never rewritten.
    expect(setCells).not.toHaveBeenCalled();
  });

  it('still refuses arms that collide', () => {
    mount({ cells: collidingArms(), modelCustomizer: customizer(true) });
    expect(screen.getByRole('button', { name: 'Resolve · Arms colliding' })).toBeDisabled();
  });
});
