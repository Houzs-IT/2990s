import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router';
import type { QuoteRow } from '../lib/quotes';

const mocks = vi.hoisted(() => ({
  isPhone: true,
  remove: vi.fn<(id: string) => Promise<void>>(),
  freeCodes: vi.fn<(cartLineKey: string) => void>(),
}));
const quote = (id: string, name: string): QuoteRow => ({
  id, customer_name: name, customer_phone: null, customer_email: null, created_by: 'staff', showroom_id: 'kl',
  cart: [
    { key: `${id}-bed`, qty: 1, config: { kind: 'flat', productId: 'bed', productName: 'Bed', total: 2990, summary: 'King' } },
    { key: `${id}-pillow`, qty: 2, config: { kind: 'flat', productId: 'pillow', productName: 'Pillow', total: 0, summary: 'Free gift' } },
  ],
  addons: null, subtotal: 2990, addon_total: 0, total: 2990, pricing_version: '1', expires_at: null,
  promoted_to_order_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
});
// The list stays as it was: after a delete it is still the old one until Houzs has answered.
const QUOTES = [quote('q1', 'Tan Mei Ling'), quote('q2', 'Lee Kah Wai')];

vi.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.isPhone }));
vi.mock('../lib/quotes', () => ({
  useQuotes: () => ({ data: QUOTES, isLoading: false, error: null }),
  useDeleteQuote: () => ({ mutateAsync: mocks.remove, isPending: false }),
}));
vi.mock('../lib/products/pwp-queries', () => ({ useFreePwpCodes: () => ({ mutate: mocks.freeCodes }) }));
vi.mock('../lib/cart-display', () => ({
  cartLineTitle: (config: { productName: string }) => config.productName,
  useMfgCatalogIndex: () => new Map(),
}));
vi.mock('../components/Topbar', () => ({ Topbar: () => null }));

import { Quotes } from './Quotes';

const open = () => render(<MemoryRouter><Quotes /></MemoryRouter>);
const bin = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Delete quote for ${name}` }));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const deleted = () => mocks.remove.mock.calls.map(([id]) => id);

beforeEach(() => {
  vi.useFakeTimers();
  mocks.isPhone = true;
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.freeCodes.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the bin on a phone', () => {
  it('takes the quote off the list at once, and frees its codes and deletes it when Undo is gone', async () => {
    open();
    bin('Tan Mei Ling');
    expect(screen.queryByText('Tan Mei Ling')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Deleted the quote for Tan Mei Ling');

    await wait(5999);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await wait(1);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(mocks.freeCodes).not.toHaveBeenCalled();
    expect(deleted()).toEqual([]);
    await wait(100);
    expect(mocks.freeCodes.mock.calls).toEqual([['q1-bed'], ['q1-pillow']]);
    expect(deleted()).toEqual(['q1']);
    expect(screen.queryByText('Tan Mei Ling')).not.toBeInTheDocument();
  });

  it('Undo shows it again, and nothing is deleted later or on leaving', async () => {
    const page = open();
    bin('Tan Mei Ling');
    await wait(5000);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Tan Mei Ling')).toBeInTheDocument();
    await wait(10_000);
    page.unmount();
    expect(mocks.freeCodes).not.toHaveBeenCalled();
    expect(deleted()).toEqual([]);
  });

  it('deletes it at once when the page is left, and once only', async () => {
    const page = open();
    bin('Tan Mei Ling');
    page.unmount();
    expect(mocks.freeCodes).toHaveBeenCalledTimes(2);
    expect(deleted()).toEqual(['q1']);
    await wait(10_000);
    expect(deleted()).toEqual(['q1']);
  });

  it('on a second quote deletes the first at once; Undo is for the second', async () => {
    open();
    bin('Tan Mei Ling');
    await wait(2000);
    bin('Lee Kah Wai');
    expect(deleted()).toEqual(['q1']);
    await wait(5000); // the first one's six seconds are over, the second's are not
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await wait(10_000);
    expect(deleted()).toEqual(['q1']);
    expect(screen.getByText('Lee Kah Wai')).toBeInTheDocument();
    expect(screen.queryByText('Tan Mei Ling')).not.toBeInTheDocument();
  });

  it('shows it again, and says so, when it could not be deleted', async () => {
    mocks.remove.mockRejectedValue(new Error('offline'));
    open();
    bin('Tan Mei Ling');
    await wait(6100);
    expect(screen.getByText('Tan Mei Ling')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Could not delete the quote for Tan Mei Ling');
  });

  it('leaves the second one its Undo when the first could not be deleted', async () => {
    mocks.remove.mockRejectedValue(new Error('offline'));
    open();
    bin('Tan Mei Ling');
    bin('Lee Kah Wai');
    await wait(1000);
    expect(screen.getByText('Tan Mei Ling')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Lee Kah Wai')).toBeInTheDocument();
  });
});

it('a phone counts the pieces of a quote as the cart does, a tablet its lines', () => {
  const page = open();
  expect(screen.getAllByText('3 pieces')).toHaveLength(2);
  page.unmount();
  mocks.isPhone = false;
  open();
  expect(screen.getAllByText('2 pieces')).toHaveLength(2);
});

it('a tablet asks first, and deletes at once', () => {
  mocks.isPhone = false;
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  open();
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]!);
  expect(confirm).toHaveBeenCalledWith('Delete quote for Tan Mei Ling?');
  expect(deleted()).toEqual([]);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]!);
  expect(deleted()).toEqual(['q1']);
  expect(mocks.freeCodes).toHaveBeenCalledTimes(2);
});
