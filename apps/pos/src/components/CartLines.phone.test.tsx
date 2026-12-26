import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { CartLine } from '../state/cart';

const mocks = vi.hoisted(() => ({ isPhone: true }));
vi.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.isPhone }));
vi.mock('../lib/queries', () => ({
  useCatalog: () => ({ data: [] }),
  useMfgCatalog: () => ({ data: [] }),
  useActiveFreeItemCampaigns: () => ({ data: [] }),
  useSofaCombos: () => ({ data: [] }),
  sizeIdToMfgCode: () => null,
}));
vi.mock('../lib/quotes', () => ({
  useSaveQuote: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useUpdateQuote: () => ({ mutateAsync: async () => ({}), isPending: false }),
}));
vi.mock('../lib/products/pwp-queries', () => ({ useFreePwpCodes: () => ({ mutate: vi.fn() }) }));

import { useCart } from '../state/cart';
import { CartContents } from './CartContents';
import { CustomerOrderSheet } from './CustomerOrderSheet';

const LINES: CartLine[] = [
  { key: 'sofa', qty: 1, config: { kind: 'sofa', productId: 's', productName: 'Booqit', depth: '28', total: 4740, summary: 'Custom' } },
  { key: 'sofa~cushion', qty: 3, config: {
    kind: 'flat', productId: 'c', productName: 'Back cushion', category: 'FABRIC_ACCESSORY',
    accessoryOfKey: 'sofa', accessoryPerSofa: 3, total: 135, summary: 'Sofa accessory · CG / Sand',
  } },
  { key: 'gift', qty: 2, config: {
    kind: 'flat', productId: 'g', productName: 'Pillow', category: 'ACCESSORY',
    isFreeGift: true, freeGiftTriggerKey: 'bed', freeGiftCampaign: null, total: 0, summary: 'Free gift',
  } },
];
const sheet = () => render(<MemoryRouter><CustomerOrderSheet open onClose={() => {}} /></MemoryRouter>);
const cart = (onContinue = vi.fn()) => {
  render(<MemoryRouter><CartContents variant="page" onContinue={onContinue} /></MemoryRouter>);
  return onContinue;
};
/** Which of the three lines' buttons of this name can be tapped. */
const works = (name: string) => screen.getAllByRole('button', { name }).map((b) => !(b as HTMLButtonElement).disabled);

beforeEach(() => { mocks.isPhone = true; useCart.setState({ lines: LINES, sourceQuoteId: null }); });
afterEach(cleanup);

describe('customer order window', () => {
  it('locks a sofa’s cushion on a phone, as the Cart does', () => {
    sheet();
    expect(works('Decrease')).toEqual([true, false, true]);
    expect(works('Increase')).toEqual([true, false, false]);
    expect(works('Remove')).toHaveLength(2);
  });

  it('is as it was on a tablet', () => {
    mocks.isPhone = false;
    sheet();
    expect(works('Decrease')).toEqual([true, true, true]);
    expect(works('Remove')).toHaveLength(3);
    expect(screen.getAllByText('Free gift')).toHaveLength(2);
  });

  it('says "Free gift" once on a phone, and still names the campaign when there is one', () => {
    const { unmount } = sheet();
    expect(screen.getAllByText('Free gift')).toHaveLength(1);
    unmount();
    useCart.setState({ lines: [{ ...LINES[2]!, config: { ...LINES[2]!.config, freeGiftCampaign: 'Raya' } as CartLine['config'] }] });
    sheet();
    expect(screen.getByText('Free gift')).toBeInTheDocument();
    expect(screen.getByText('Raya')).toBeInTheDocument();
  });
});

describe('Cart page', () => {
  it('has the subtotal and the next step in the bar on a phone', () => {
    const onContinue = cart();
    const bar = screen.getByRole('group', { name: 'Subtotal and next step' });
    expect(bar).toHaveTextContent('RM5,145');
    fireEvent.click(within(bar).getByRole('button', { name: 'Continue to handover' }));
    expect(onContinue).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('button', { name: 'Continue to handover' })).toHaveLength(1);
    expect(screen.getAllByText('Free gift')).toHaveLength(1);
  });

  it('has no bar on a tablet, and none when the cart is empty', () => {
    mocks.isPhone = false;
    cart();
    expect(screen.queryByRole('group', { name: 'Subtotal and next step' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to handover' })).toBeInTheDocument();
    cleanup();
    mocks.isPhone = true;
    useCart.setState({ lines: [] });
    cart();
    expect(screen.queryByRole('group', { name: 'Subtotal and next step' })).not.toBeInTheDocument();
  });

  it('says the quote is saved, though saving empties the cart', async () => {
    cart();
    fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
    fireEvent.change(screen.getByLabelText('Customer name *'), { target: { value: 'Lee Kah Wai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
    expect(await screen.findByText(/Quote saved/)).toBeInTheDocument();
    expect(screen.getByText('Cart is empty.')).toBeInTheDocument();
  });
});
