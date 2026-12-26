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

  it('says nothing about a range on a free order', () => {
    render(<Host subtotal={0} />);
    expect(screen.getByText('free order')).toBeInTheDocument();
    expect(screen.queryByText(/^Total collected must/)).toBeNull();
  });
});
