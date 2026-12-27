import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
// Re-import here for tsc: the runtime setup (test/setup.ts) loads the
// matchers, but its type augmentation isn't in this tsconfig's program.
import '@testing-library/jest-dom/vitest';

// vitest runs with globals:false, so RTL's automatic cleanup never registers.
afterEach(cleanup);

import type { SofaPriceTier } from '@2990s/shared';
import type { FabricLibraryRow, FabricColourRow, ProductFabricRow } from '../lib/queries';
import type { FabricPriceChange } from '../lib/sofa-quick-pick-layout';

const LIB: FabricLibraryRow[] = [
  { id: 'fab-cg', label: 'CG', tier: 'standard', defaultSurcharge: 0, active: true, sortOrder: 1, sofaTier: 'PRICE_1', bedframeTier: 'PRICE_1' },
  { id: 'fab-ez', label: 'EZ', tier: 'premium', defaultSurcharge: 0, active: true, sortOrder: 2, sofaTier: 'PRICE_2', bedframeTier: 'PRICE_2' },
];
const COLOURS: FabricColourRow[] = [
  { fabricId: 'fab-cg', colourId: 'CG-001', label: 'Mint', swatchHex: '#9fd6c2', active: true, sortOrder: 1 },
  // EZ-003 carries a swatch-card name whose prefix is not its code, like
  // BROWNIE-01 / "HOME-01 Cream" in production.
  { fabricId: 'fab-ez', colourId: 'EZ-003', label: 'Grey', cardName: 'HOME-03 Grey', swatchHex: '#b5b5b5', active: true, sortOrder: 1 },
  { fabricId: 'fab-ez', colourId: 'EZ-007', label: 'Sand', swatchHex: '#d2b48c', active: true, sortOrder: 2 },
];

vi.mock('../lib/queries', () => ({
  useFabricLibrary: () => ({ data: LIB, isLoading: false }),
  useFabricColours: () => ({ data: COLOURS, isLoading: false }),
}));
vi.mock('../lib/fabric-series-queries', () => ({
  useFabricSeriesNames: () => ({ data: [], isLoading: false, isError: false }),
}));

import { FabricColourPicker, type FabricSelection } from './FabricColourPicker';

const PRODUCT_FABRICS: ProductFabricRow[] = [
  { fabricId: 'fab-cg', active: true, surcharge: 0 },
  { fabricId: 'fab-ez', active: true, surcharge: 0 },
];
const ADDON_CFG = { sofaTier2Delta: 125, sofaTier3Delta: 250, bedframeTier2Delta: 100, bedframeTier3Delta: 200 };

/* Controlled like the Configurator: the host owns fabricSel so chip taps
   round-trip through onChange / onClear. */
const Host = ({ onSel, levelExtraRM, category = 'SOFA', grid, stepped }: { onSel?: (s: FabricSelection | null) => void; levelExtraRM?: (tier: SofaPriceTier) => FabricPriceChange; category?: 'SOFA' | 'BEDFRAME'; grid?: boolean; stepped?: boolean }) => {
  const [sel, setSel] = useState<FabricSelection | null>(null);
  const update = (next: FabricSelection | null) => { setSel(next); onSel?.(next); };
  return (
    <FabricColourPicker
      productFabrics={PRODUCT_FABRICS}
      fabricId={sel?.fabricId ?? null}
      fabricLabel={sel?.fabricLabel ?? null}
      colourId={sel?.colourId ?? null}
      onChange={update}
      category={category}
      addonConfig={ADDON_CFG}
      {...(levelExtraRM ? { levelExtraRM } : {})}
      optional
      onClear={() => update(null)}
      grid={grid}
      stepped={stepped}
    />
  );
};

describe('FabricColourPicker — colour KIV (Loo 2026-06-12)', () => {
  it('selecting a fabric series auto-picks its first colour (unchanged)', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host onSel={(s) => seen.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    expect(seen.at(-1)).toMatchObject({ fabricId: 'fab-ez', colourId: 'EZ-003', sofaTier: 'PRICE_2' });
  });

  it('the KIV chip only renders once a fabric is selected', () => {
    render(<Host />);
    expect(screen.queryByRole('button', { name: /KIV/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    expect(screen.getByRole('button', { name: /KIV/ })).toBeInTheDocument();
  });

  it('tapping KIV keeps the fabric (tier rides for the Δ) and nulls the colour', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host onSel={(s) => seen.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    fireEvent.click(screen.getByRole('button', { name: /KIV/ }));
    expect(seen.at(-1)).toMatchObject({
      fabricId: 'fab-ez', fabricLabel: 'EZ', sofaTier: 'PRICE_2',
      colourId: null, colourLabel: null, colourHex: null,
    });
    expect(screen.getByRole('button', { name: /KIV/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('picking a swatch after KIV re-fills the colour', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host onSel={(s) => seen.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    fireEvent.click(screen.getByRole('button', { name: /KIV/ }));
    fireEvent.click(screen.getByRole('button', { name: 'EZ-007 Sand' }));
    expect(seen.at(-1)).toMatchObject({ fabricId: 'fab-ez', colourId: 'EZ-007' });
    expect(screen.getByRole('button', { name: /KIV/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('"Confirm later" on the fabric row still clears everything (KIV ≠ no fabric)', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host onSel={(s) => seen.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm later/ }));
    expect(seen.at(-1)).toBeNull();
    // No fabric → the colour-row KIV chip is gone too.
    expect(screen.queryByRole('button', { name: /KIV/ })).not.toBeInTheDocument();
  });
});

describe('FabricColourPicker — swatch-card names (owner 2026-12-03)', () => {
  it('shows the card name, not code + colour, and saves it as the colour name', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host onSel={(s) => seen.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    expect(screen.getByText('HOME-03 Grey')).toBeInTheDocument();
    expect(screen.queryByText('EZ-003 Grey')).not.toBeInTheDocument();
    expect(seen.at(-1)).toMatchObject({ colourId: 'EZ-003', colourLabel: 'HOME-03 Grey' });
  });

  it('falls back to code + colour when a colour has no card name', () => {
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: /EZ/ }));
    expect(screen.getByText('EZ-007 Sand')).toBeInTheDocument();
  });
});

describe('FabricColourPicker — a sofa or a bedframe priced by its fabric (owner 2026-12-25)', () => {
  const EXTRA: Record<SofaPriceTier, FabricPriceChange> = { PRICE_1: 0, PRICE_2: 0, PRICE_3: -200, PRICE_HTL: 'unsold', PRICE_4: 1000, PRICE_FTL: 'unsold' };
  const chip = (name: RegExp) => screen.getByRole('button', { name });
  const withTiers = (cg: SofaPriceTier | null, ez: Array<SofaPriceTier | null>, run: () => void) => {
    const [cg1, ez3, ez7] = COLOURS;
    Object.assign(cg1!, { sofaPriceTier: cg }); Object.assign(ez3!, { sofaPriceTier: ez[0] }); Object.assign(ez7!, { sofaPriceTier: ez[1] });
    try { run(); } finally { for (const c of COLOURS) { delete c.sofaPriceTier; delete c.bedframePriceTier; } }
  };

  it('says everything a fabric adds: the add-on and what the sofa itself costs more', () => {
    withTiers('PRICE_4', ['PRICE_4', 'PRICE_3'], () => {
      render(<Host levelExtraRM={(tier) => EXTRA[tier]} />);
      expect(chip(/^CG/)).toHaveTextContent('+RM 1,000');
      // EZ is a +RM125 add-on; one of its colours is leather, one half leather.
      expect(chip(/^EZ/)).toHaveTextContent('−RM 75 – +RM 1,125');
      fireEvent.click(chip(/^EZ/));
      expect(chip(/^EZ\s*\+/)).toHaveTextContent('+RM 1,125');
    });
  });

  it('promises no amount before there is a sofa to work it on', () => {
    withTiers('PRICE_4', ['PRICE_2', 'PRICE_2'], () => {
      render(<Host levelExtraRM={(tier) => (tier === 'PRICE_4' ? 'varies' : 0)} />);
      expect(chip(/^CG/)).toHaveTextContent('Changes the sofa price');
      expect(chip(/^EZ/)).toHaveTextContent('+RM 125');
    });
  });

  // Owner 2026-12-27: a blank price is not sold, so the chip says so before it is picked.
  it('says a fabric has no price, and leaves such a colour out of its series’ range', () => {
    withTiers('PRICE_HTL', ['PRICE_4', 'PRICE_FTL'], () => {
      render(<Host levelExtraRM={(tier) => EXTRA[tier]} />);
      expect(chip(/^CG/)).toHaveTextContent('No price');
      expect(chip(/^EZ/)).toHaveTextContent('+RM 1,125');
      expect(chip(/^EZ/)).not.toHaveTextContent('–');
    });
  });

  it('goes by the bedframe’s own level of the fabric on a bedframe', () => {
    withTiers('PRICE_HTL', ['PRICE_2', 'PRICE_2'], () => {
      Object.assign(COLOURS[0]!, { bedframePriceTier: 'PRICE_4' });
      render(<Host category="BEDFRAME" levelExtraRM={(tier) => EXTRA[tier]} />);
      expect(chip(/^CG/)).toHaveTextContent('+RM 1,000');
    });
  });
});

describe('FabricColourPicker — in a window of a phone (owner 2026-12-27)', () => {
  it('shows the colours of the series that is chosen, KIV first', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host grid onSel={(s) => seen.push(s)} />);
    expect(screen.queryByText('Colour')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^EZ/ }));
    expect(seen.at(-1)).toMatchObject({ fabricId: 'fab-ez', colourId: 'EZ-003' });
    expect(screen.getAllByRole('button').flatMap((b) => b.getAttribute('aria-label') ?? []))
      .toEqual(['Colour to confirm later', 'HOME-03 Grey', 'EZ-007 Sand']);
    fireEvent.click(screen.getByRole('button', { name: 'Colour to confirm later' }));
    expect(seen.at(-1)).toMatchObject({ fabricId: 'fab-ez', colourId: null });
    fireEvent.click(screen.getByRole('button', { name: /^Confirm later/ }));
    expect(seen.at(-1)).toBeNull();
    expect(screen.queryByText('Colour')).not.toBeInTheDocument();
  });
});

describe('FabricColourPicker — stepped, in a window of its own (owner 2026-12-27)', () => {
  it('shows a fabric\'s colours in a box named after it, once it is chosen', () => {
    const seen: Array<FabricSelection | null> = [];
    render(<Host stepped onSel={(s) => seen.push(s)} />);
    expect(screen.getByText('Choose a fabric to see its colours.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^EZ/ }));
    expect(screen.getByRole('region', { name: 'EZ colours' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'HOME-03 Grey' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'EZ-007 Sand' }));
    expect(seen.at(-1)).toMatchObject({ fabricId: 'fab-ez', colourId: 'EZ-007', colourLabel: 'EZ-007 Sand' });
  });
});
