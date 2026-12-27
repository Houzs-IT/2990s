import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { VoucherButton, VoucherTab, type Voucher } from './Voucher';

afterEach(cleanup);

/** A product page that takes PWP-GOOD and refuses every other code. */
function Page({ onApply = vi.fn(), tab, ...given }: Partial<Voucher> & { onApply?: (code: string) => void; tab?: boolean }) {
  const [input, setInput] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const Shown = tab ? VoucherTab : VoucherButton;
  return (
    <Shown voucher={{
      input, code, error, applied: code != null, checking: false, ready: null, note: 'Applied · RM 1,490',
      onInput: (text) => { setInput(text); setError(null); },
      remove: () => { setCode(null); setInput(''); },
      apply: async (given) => {
        const next = given ?? input;
        onApply(next);
        if (next === 'PWP-GOOD') setCode(next); else setError('No such PWP code.');
      },
      ...given,
    }} />
  );
}
const ticket = () => screen.getByRole('button', { name: /^PWP & Promo Voucher/ });
const card = () => screen.queryByRole('dialog', { name: 'PWP & Promo Voucher' });

describe('the ticket on a phone', () => {
  it('says a refusal in the card, which stays open, and closes once a code is on', () => {
    render(<Page />);
    fireEvent.click(ticket());
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Insert PWP Code'), { target: { value: 'PWP-BAD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(card()).toContainElement(screen.getByRole('alert'));
    expect(screen.getByRole('alert')).toHaveTextContent('No such PWP code.');

    fireEvent.change(screen.getByLabelText('Insert PWP Code'), { target: { value: 'PWP-GOOD' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(card()).not.toBeInTheDocument();
    expect(ticket()).toHaveAccessibleName('PWP & Promo Voucher, PWP-GOOD applied');
  });

  it('shows the code and Remove when it is opened again', () => {
    render(<Page />);
    fireEvent.click(ticket());
    fireEvent.change(screen.getByLabelText('Insert PWP Code'), { target: { value: 'PWP-GOOD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    fireEvent.click(ticket());
    expect(card()).toHaveTextContent('PWP-GOODApplied · RM 1,490');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(ticket()).toHaveAccessibleName('PWP & Promo Voucher');
    expect(screen.getByLabelText('Insert PWP Code')).toHaveValue('');
  });

  it('puts a code from this cart on with one tap', () => {
    const onApply = vi.fn();
    render(<Page onApply={onApply} ready={{ code: 'PWP-GOOD', from: 'AKKA-FIRM' }} />);
    expect(ticket()).toHaveAccessibleName('PWP & Promo Voucher, one code ready');
    fireEvent.click(ticket());
    expect(card()).toHaveTextContent('From AKKA-FIRM');
    fireEvent.click(screen.getByRole('button', { name: /Auto Fill/ }));
    expect(onApply).toHaveBeenCalledExactlyOnceWith('PWP-GOOD');
    expect(card()).not.toBeInTheDocument();
  });

  // A sofa's code leaves it when the layout changes; one on a size without a PWP price does nothing.
  it('has no tick for a code that is not in the total', () => {
    render(<Page code="PWP-GOOD" applied={false} note="This size has no PWP price set." />);
    expect(ticket()).toHaveAccessibleName('PWP & Promo Voucher');
    fireEvent.click(ticket());
    expect(card()).toHaveTextContent('PWP-GOODThis size has no PWP price set.');
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
  });
});

describe('the Promo tab of a sofa', () => {
  it('keeps the field, with the code that is on under it', () => {
    render(<Page tab />);
    const field = screen.getByLabelText('Insert PWP Code');
    fireEvent.change(field, { target: { value: 'PWP-BAD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('alert')).toHaveTextContent('No such PWP code.');
    fireEvent.change(field, { target: { value: 'PWP-GOOD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(field).toHaveValue('');
    expect(screen.getByText('PWP-GOOD')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove this code' }));
    expect(screen.queryByText('PWP-GOOD')).not.toBeInTheDocument();
  });
});
