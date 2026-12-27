import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../../lib/so-maintenance/so-dropdown-options-queries', () => ({
  useSoDropdownValues: (_category: string, fallback: unknown) => fallback,
  usePaymentMethodLabels: () => ({ cash: 'Cash', merchant: 'Merchant' }),
}));
vi.mock('../SlipUploadStep', () => ({ SlipUploadStep: () => null }));
import { ConfirmPaymentStep } from './ConfirmPaymentStep';

type Form = Parameters<typeof ConfirmPaymentStep>[0]['form'];

afterEach(cleanup);

const Host = ({ subtotal = 2990, form: start = {} }: { subtotal?: number; form?: Partial<Form> }) => {
  const [form, setForm] = useState({
    amountPaid: 0, paymentPreset: 'full', paymentMethod: 'cash', approvalCode: '', extraPayments: [], paymentRecorded: false, ...start,
  } as unknown as Form);
  return (
    <ConfirmPaymentStep
      form={form} update={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
      subtotal={subtotal} addonTotal={0} deliveryFeeTotal={0}
    />
  );
};

const amount = () => screen.getAllByRole('spinbutton')[0]!;
const RANGE = 'Total collected must be between RM 1,495 (50% deposit) and RM 2,990 (full total).';

describe('the amount paid', () => {
  it('says the range once the amount is outside it', () => {
    render(<Host />);
    expect(screen.queryByText(RANGE)).toBeNull(); // the whole total, filled in on opening
    fireEvent.change(amount(), { target: { value: '1494' } });
    expect(screen.getByText(RANGE)).toBeInTheDocument();
    fireEvent.change(amount(), { target: { value: '1495' } });
    expect(screen.queryByText(RANGE)).toBeNull();
    fireEvent.change(amount(), { target: { value: '2991' } });
    expect(screen.getByText(RANGE)).toBeInTheDocument();
  });

  it('counts every payment of a split', () => {
    const half = { uid: 'a', method: 'cash', amount: 1000, approvalCode: '', merchantProvider: null, installmentMonths: null, slipUploadSessionId: null };
    render(<Host form={{ amountPaid: 495, paymentPreset: 'custom', extraPayments: [half] as Form['extraPayments'] }} />);
    expect(screen.queryByText(RANGE)).toBeNull();
    fireEvent.change(amount(), { target: { value: '494' } });
    expect(screen.getByText(RANGE)).toBeInTheDocument();
  });

  /** Which of the three buttons is lit, and the amount beside it. */
  const paying = () => [screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent!.split(' ·')[0]), (amount() as HTMLInputElement).value].flat();
  const pressed = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('follows the total while the payment is not confirmed', () => {
    const { rerender } = render(<Host subtotal={3780} />);
    expect(paying()).toEqual(['Full payment', '3780']);
    rerender(<Host subtotal={3280} />);
    expect(paying()).toEqual(['Full payment', '3280']);
    pressed(/^50% deposit/);
    rerender(<Host subtotal={3780} />);
    expect(paying()).toEqual(['50% deposit', '1890']);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays at what was received once it is confirmed, and says what is still to collect', () => {
    const recorded = { amountPaid: 3780, paymentTotal: 3780, paymentRecorded: true };
    const { rerender } = render(<Host subtotal={3780} form={recorded} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<Host subtotal={4780} form={recorded} />);
    expect(screen.queryAllByRole('button', { pressed: true })).toEqual([]);
    expect(amount()).toHaveValue(3780);
    expect(screen.getByRole('status')).toHaveTextContent('The total was RM 3,780 and is now RM 4,780. RM 1,000 is still to collect. Check the amount, then confirm the payment again.');
    rerender(<Host subtotal={3280} form={recorded} />);
    expect(screen.getByRole('status')).toHaveTextContent('The total was RM 3,780 and is now RM 3,280. RM 500 too much was collected.');
    pressed(/^Full payment/);
    expect(paying()).toEqual(['Full payment', '3280']);
  });

  it('says so too when the total moved while another step was open', () => {
    render(<Host subtotal={4780} form={{ amountPaid: 3780, paymentTotal: 3780, paymentRecorded: true }} />);
    expect(amount()).toHaveValue(3780);
    expect(screen.getByRole('status')).toHaveTextContent('RM 1,000 is still to collect.');
  });

  it('says nothing about a range on a free order', () => {
    render(<Host subtotal={0} />);
    expect(screen.getByText('free order')).toBeInTheDocument();
    expect(screen.queryByText(/^Total collected must/)).toBeNull();
  });
});
