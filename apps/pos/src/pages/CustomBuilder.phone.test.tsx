import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ComponentProps } from 'react';
import { cellsBbox, type Cell, type SofaComboRow, type SofaProductPricing } from '@2990s/shared';
import type { SofaCustomizerData } from '../lib/queries';
import type { SofaAccessoryOption } from '../lib/sofa-accessories';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: null }), isGlobalCurator: () => false }));
vi.mock('../lib/houzs-perms', () => ({ useMaintainAccess: () => ({ canMaintain: false, isLoading: false }) }));
import { CustomBuilder } from './CustomBuilder';
import { useCart, type SofaConfigSnapshot } from '../state/cart';

/* Owner 2026-12-27: below 768px the palette is two windows. Add module stays open and its + joins
   a module to the sofa; a tap picks the whole sofa, and Edit opens its modules. */

beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 767px)', addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => { useCart.setState({ lines: [] }); });
afterEach(cleanup);

const CODES = ['1A(LHF)', '1A(RHF)', '1NA', '2A(LHF)', '2A(RHF)', '2NA', 'CNR', 'L(RHF)'];
const PRICE = 100_000;
const ACCESSORIES: SofaAccessoryOption[] = [
  { modelId: 'bc06', productId: 'p-bc06', code: 'BC06', name: 'BACK CUSHION 06', priceSen: 39_950, role: 'back', armWidthCm: 20 },
  { modelId: 'sb01', productId: 'p-sb01', code: 'SB01', name: 'SAND BACK 01', priceSen: 29_000, role: 'back-support', armWidthCm: 20 },
  { modelId: 'ar01', productId: 'p-ar01', code: 'AR01', name: 'ARM REST 01', priceSen: null, role: 'arm', armWidthCm: 20 },
];
const customizer = (codes = CODES): SofaCustomizerData => ({
  compartments: codes.map((code) => ({
    code, normalizedCode: code, label: code, priceSen: PRICE, imageUrl: null,
    group: code.startsWith('1') ? '1-seater' as const : code.startsWith('2') ? '2-seater' as const : 'Other' as const,
  })),
  sellingRows: [], sizes: ['24'], legHeights: [], specials: [], fabricIds: [],
  accessories: ACCESSORIES, accessoriesNeeded: [], modelId: 'model', modelName: 'TANNAH', modelCode: 'TANNAH',
});
const COMBO: SofaComboRow = {
  id: '1a-2a', baseModel: 'TANNAH', modules: [['1A(LHF)'], ['2A(RHF)']], accessories: [], tier: 'PRICE_2', customerId: null,
  pricesByHeight: { 24: 150_000 }, effectiveFrom: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', deletedAt: null, label: null,
};
const pricing = (combos: SofaComboRow[] = []): SofaProductPricing => ({
  compartments: CODES.map((compartmentId) => ({ compartmentId, active: true, priceSen: PRICE, tierPricesSen: { PRICE_2: PRICE } })),
  bundles: [], reclinerUpgradeSen: 0, seatUpgradeLabel: null, combos, fabricTier: 'PRICE_2', comboHeight: '24', baseModel: 'TANNAH',
});

let cells: Cell[] = [];
function Page({ start = [], ...rest }: Partial<ComponentProps<typeof CustomBuilder>> & { start?: Cell[] }) {
  const [now, setCells] = useState(start);
  cells = now;
  return (
    <CustomBuilder
      productId="mfg-tannah" productName="TANNAH" pricing={pricing()} depth="24" cells={now} setCells={setCells}
      onAdded={() => {}} modelCustomizer={customizer()} baseModel="TANNAH" enabledFabricCodes={[]} {...rest}
    />
  );
}
function open(props: ComponentProps<typeof Page> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const key of ['fabric-library', 'fabric-colours', 'fabric-series-names', 'model-fabric-tier-overrides', 'compartment-fabric-tier-overrides']) client.setQueryData([key], []);
  client.setQueryData(['fabric-tier-addon-config'], { sofaTier2Delta: 0, sofaTier3Delta: 0, bedframeTier2Delta: 0, bedframeTier3Delta: 0 });
  render(<QueryClientProvider client={client}><Page {...props} /></QueryClientProvider>);
}

const sofa = (...codes: string[]): Cell[] => {
  let x = 100;
  return codes.map((moduleId, i) => {
    const cell: Cell = { id: `m${i}`, moduleId, x, y: 190, rot: 0 };
    x += moduleId.startsWith('2NA') ? 142 : moduleId.startsWith('2A') ? 158 : moduleId === '1NA' ? 75 : 95;
    return cell;
  });
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));
const addModule = () => { press('Add module'); return screen.getByRole('dialog', { name: 'Add module' }); };
const touch = (name: string) => {
  const module = screen.getByRole('button', { name });
  fireEvent.pointerDown(module, { pointerId: 1 });
  fireEvent.pointerUp(module, { pointerId: 1 });
};
const codes = () => cells.map((c) => c.moduleId);
const middle = () => { const b = cellsBbox(cells, '24')!; return [b.x + b.w / 2, b.y + b.h / 2]; };

describe('Add module on a phone', () => {
  it('stays open while modules are added, and counts them', () => {
    open();
    const win = addModule();
    expect(within(win).getByRole('status')).toHaveTextContent('Empty room');
    press('More: 1A(LHF)');
    press('More: 1NA');
    press('More: 1NA');
    expect(within(win).getByRole('status')).toHaveTextContent('3 modules · Right end has no arm');
    expect(within(win).getByText('Provisional')).toBeInTheDocument();
    press('More: 1A(RHF)');
    expect(within(win).getByRole('status')).toHaveTextContent(/^4 modules$/);
    expect(within(win).getByText('Total')).toBeInTheDocument();
    expect(within(win).getByText('4,000')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^1-seater/ })).toHaveTextContent('4');
    press('Fewer: 1NA');
    expect(codes()).toEqual(['1A(LHF)', '1NA', '1A(RHF)']);
    press('Done');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    press('Add to cart');
    expect((useCart.getState().lines[0]!.config as SofaConfigSnapshot).total).toBe(3000);
  });

  it('puts what joins nowhere in free space, picked, with the pill', () => {
    open({ start: sofa('1A(LHF)', '1A(RHF)') });
    addModule();
    tab(/^2-seater/);
    press('More: 2A(LHF)');
    const pill = screen.getByRole('group', { name: '2A(LHF) module' });
    expect(within(pill).queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
    fireEvent.click(within(pill).getByRole('button', { name: 'Remove 2A(LHF)' }));
    expect(codes()).toEqual(['1A(LHF)', '1A(RHF)']);
  });

  // 2A + 1A is rewritten to 1A + 2A so that their combo's price is found.
  it('rewrites a finished sofa for its combo only once the window closes', () => {
    open({ pricing: pricing([COMBO]) });
    const win = addModule();
    tab(/^2-seater/);
    press('More: 2A(LHF)');
    tab(/^1-seater/);
    press('More: 1A(RHF)');
    expect(codes()).toEqual(['2A(LHF)', '1A(RHF)']);
    expect(within(win).getByText('2,000')).toBeInTheDocument();
    press('Done');
    expect(codes()).toEqual(['1A(LHF)', '2A(RHF)']);
    expect(screen.getByText('Total RM 1,500')).toBeInTheDocument();
  });

  it('gives accessories their place, or says why there is none', () => {
    open();
    addModule();
    tab(/^Others/);
    const row = (name: string) => screen.getByText(name).parentElement!;
    expect(row('BACK CUSHION 06')).toHaveTextContent('Add a module first');
    tab(/^1-seater/);
    press('More: 1A(LHF)');
    tab(/^Others/);
    expect(row('BACK CUSHION 06')).toHaveTextContent('Along the backRM 399.50 · BC06');
    expect(row('SAND BACK 01')).toHaveTextContent('Add a back cushion first');
    expect(row('ARM REST 01')).toHaveTextContent('On an open endPrice not set · AR01');
    expect(screen.getByRole('button', { name: 'More: ARM REST 01' })).toBeDisabled();
    press('More: BACK CUSHION 06');
    press('More: SAND BACK 01');
    expect(row('SAND BACK 01')).toHaveTextContent('One behind each cushion');
    press('More: BACK CUSHION 06');
    // − takes the cushion that has nothing behind it, so the back support stays.
    press('Fewer: BACK CUSHION 06');
    expect(screen.getByRole('button', { name: 'Fewer: SAND BACK 01' })).toBeEnabled();
  });

  it('shows a sofa sold by its length under Others and Sofa accessory', () => {
    open({ modelCustomizer: customizer(['4FT', '7FT']), pricing: { ...pricing(), compartments: ['4FT', '7FT'].map((compartmentId) => ({ compartmentId, active: true, priceSen: PRICE, tierPricesSen: { PRICE_2: PRICE } })) } });
    addModule();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Others', 'Sofa accessory']);
    expect(screen.getByText('213 cm base')).toBeInTheDocument();
  });
});

describe('the room on a phone', () => {
  it('picks the whole sofa with a tap, and one module after Edit', () => {
    open({ start: sofa('1A(LHF)', '1NA', '1A(RHF)') });
    touch('1NA module');
    const whole = screen.getByRole('group', { name: 'Whole sofa' });
    expect(within(whole).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Rotate left', 'Rotate right', 'Edit']);
    fireEvent.click(within(whole).getByRole('button', { name: 'Rotate right' }));
    expect(cells.map((c) => c.rot)).toEqual([90, 90, 90]);
    fireEvent.click(within(whole).getByRole('button', { name: 'Rotate left' }));
    expect(cells.map((c) => c.rot)).toEqual([0, 0, 0]);
    press('Edit');
    const one = screen.getByRole('group', { name: '1NA module' }); // the one that was tapped
    fireEvent.click(within(one).getByRole('button', { name: 'Rotate left' }));
    expect(cells.map((c) => c.rot)).toEqual([0, 270, 0]);
    fireEvent.click(within(one).getByRole('button', { name: 'Rotate right' }));
    press('Done');
    expect(screen.getByRole('group', { name: 'Whole sofa' })).toBeInTheDocument();
  });

  it('gives a picked accessory its code, its colour and a bin', () => {
    open({ start: sofa('1A(LHF)', '1A(RHF)'), initialAccessories: [{ id: 'cushion', modelId: 'bc06', cellId: 'm0', slot: 0 }] });
    const cushion = screen.getByLabelText(/^BACK CUSHION 06/);
    fireEvent.pointerDown(cushion, { pointerId: 1 });
    fireEvent.pointerUp(cushion, { pointerId: 1 });
    const pill = screen.getByRole('group', { name: 'BACK CUSHION 06 on the sofa' });
    expect(pill).toHaveTextContent('BC06');
    expect(within(pill).getByRole('button', { name: 'Colour of BACK CUSHION 06 on the sofa' })).toBeInTheDocument();
    fireEvent.click(within(pill).getByRole('button', { name: 'Remove BACK CUSHION 06' }));
    expect(screen.queryByLabelText(/^BACK CUSHION 06/)).not.toBeInTheDocument();
    expect(codes()).toEqual(['1A(LHF)', '1A(RHF)']);
  });

  it('has a bin for the whole sofa only while there are two', () => {
    const two = [...sofa('1A(LHF)', '1A(RHF)'), { id: 'stool', moduleId: 'STOOL', x: 100, y: 20, rot: 0 as const }];
    open({ start: two });
    touch('STOOL module');
    press('Remove whole sofa');
    expect(codes()).toEqual(['1A(LHF)', '1A(RHF)']);
    touch('1A(LHF) module');
    expect(screen.queryByRole('button', { name: 'Remove whole sofa' })).not.toBeInTheDocument();
  });

  it('keeps the sofa in the middle when the room grows and shrinks', () => {
    open({ start: sofa('2A(LHF)', '2NA', '2A(RHF)') }); // 458cm, from 100
    const [x, y] = middle();
    press('Expand room');
    expect(middle()).toEqual([x! + 150, y! + 120]);
    press('Shrink room');
    expect(middle()).toEqual([x, y]);
  });

  it('grows by itself for a sofa that needs it, and then says why it cannot shrink', () => {
    open({ start: sofa('2A(LHF)', '2NA', '2NA', '1NA').map((c) => ({ ...c, x: c.x - 60 })) });
    addModule();
    tab(/^2-seater/);
    press('More: 2A(RHF)');
    expect(cellsBbox(cells, '24')!.w).toBe(675);
    press('Close add module');
    press('Shrink room');
    expect(screen.getByRole('status')).toHaveTextContent('The sofa does not fit the small room.');
    expect(screen.getByRole('button', { name: 'Shrink room' })).toBeInTheDocument();
  });

  it('brings a sofa back that lies outside the room', () => {
    open({ start: sofa('1A(LHF)', '1A(RHF)').map((c) => ({ ...c, x: c.x + 500 })) });
    expect(cellsBbox(cells, '24')).toMatchObject({ x: 410, w: 190 });
  });

  it('works without a finger: Enter picks, the arrows move', () => {
    open({ start: sofa('1A(LHF)', '1A(RHF)') });
    const module = screen.getByRole('button', { name: '1A(RHF) module' });
    fireEvent.keyDown(module, { key: 'Enter' });
    expect(screen.getByRole('group', { name: 'Whole sofa' })).toBeInTheDocument();
    fireEvent.keyDown(module, { key: 'ArrowRight' });
    expect(cells.map((c) => c.x)).toEqual([110, 205]);
  });
});

describe('Marketing on a phone', () => {
  it('lays out a sofa without a price, a voucher or Fabric & options', () => {
    open({ start: sofa('1A(LHF)', '2NA', 'L(RHF)'), layoutOnly: { railBlock: <div>Marketing rail</div> } });
    expect(screen.getByText('Marketing rail')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Fabric & options/ })).not.toBeInTheDocument();
    const win = addModule();
    expect(within(win).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.queryByText(/RM|Total|Provisional|TBC/)).not.toBeInTheDocument();
    press('Done');
    expect(codes()).toEqual(['1A(LHF)', '2NA', 'L(RHF)']); // never rewritten for a combo
  });
});
