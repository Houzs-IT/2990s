import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const viewport = { phone: true };
vi.mock('../../hooks/useMediaQuery', () => ({ useMediaQuery: () => viewport.phone }));
vi.mock('../../lib/lead-times', () => ({ useCartLeadDays: () => ({ days: 14 }) }));
import { TargetDateStep } from './TargetDateStep';

type Form = Parameters<typeof TargetDateStep>[0]['form'];

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 27, 12) }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const Host = ({ dates }: { dates: Partial<Form> }) => {
  const [form, setForm] = useState({ deliveryDate: '', deliveryDateLater: false, processDate: '', ...dates } as Form);
  return (
    <>
      <TargetDateStep form={form} update={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
      <output>{`${form.deliveryDate} / ${form.processDate}`}</output>
    </>
  );
};

describe('processing date on phones', () => {
  it('is picked from a calendar, from today to the delivery day', () => {
    viewport.phone = true;
    render(<Host dates={{ deliveryDate: '2027-01-16' }} />);
    const field = screen.getByRole('button', { name: 'Processing date (factory start), Choose a date' });
    fireEvent.click(field);

    const calendar = screen.getByRole('dialog', { name: 'Choose processing date' });
    expect(calendar).toHaveTextContent('Delivery 16 Jan 2027');
    expect(screen.getByRole('button', { name: '26 Dec 2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '27 Dec 2026' })).toBeEnabled();
    fireEvent.click(calendar.querySelector('[aria-label="Next month"]')!);
    expect(screen.getByRole('button', { name: '17 Jan 2027' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '4 Jan 2027' }));

    expect(calendar).not.toBeInTheDocument();
    expect(field).toHaveTextContent('4 Jan 2027');
    expect(screen.getByRole('status')).toHaveTextContent('2027-01-16 / 2027-01-04');
  });

  it('is cleared when the delivery day moves before it', () => {
    viewport.phone = true;
    render(<Host dates={{ deliveryDate: '2027-01-16', processDate: '2027-01-14' }} />);
    fireEvent.click(screen.getByRole('button', { name: '12' }));
    expect(screen.getByRole('status')).toHaveTextContent('2027-01-12 /');
    expect(screen.getByRole('button', { name: /^Processing date/ })).toHaveTextContent('Choose a date');
  });

  it('stays the date input on tablets', () => {
    viewport.phone = false;
    render(<Host dates={{ deliveryDate: '2027-01-16' }} />);
    const input = screen.getByLabelText(/^Processing date/);
    expect(input).toHaveAttribute('type', 'date');
    expect(input).toHaveAttribute('max', '2027-01-16');
  });
});
