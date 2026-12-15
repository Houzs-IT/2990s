import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

afterEach(cleanup);

// Mocks only: no real accounts or PINs.
const submitPinChange = vi.fn();
vi.mock('../lib/pos-pin-change', () => ({ submitPinChange: (...a: unknown[]) => submitPinChange(...a) }));
vi.mock('../lib/apiClient', () => ({
  IS_HOUZS: true,
  API_URL: 'https://erp.example.test/api/scm',
  authedFetchRaw: vi.fn(),
  posApiBase: () => 'https://erp.example.test/api',
}));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 's1' }, loading: false }) }));
vi.mock('../lib/staff', () => ({ useStaff: () => ({ data: { name: 'Test Seller', role: 'sales' }, isLoading: false }) }));
vi.mock('../lib/houzs-perms', () => ({ useCanChangePin: () => true }));
vi.mock('react-router', () => ({ Navigate: () => null, useNavigate: () => vi.fn() }));
vi.mock('@2990s/design-system', () => ({
  Button: ({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { fullWidth?: boolean; size?: string; variant?: string }) => {
    const { fullWidth: _f, size: _s, variant: _v, ...rest } = p;
    return <button {...rest}>{children}</button>;
  },
}));

import { ChangePin } from './ChangePin';

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fillNew = (pin = '222222') => {
  fill('New PIN', pin);
  fill('Confirm PIN', pin);
};

describe('ChangePin on Houzs (ERP #6549 set-pin proof)', () => {
  afterEach(() => submitPinChange.mockReset());

  it('sends the current PIN with the new one', async () => {
    submitPinChange.mockResolvedValueOnce({ ok: true });
    render(<ChangePin />);
    fill('Current PIN', '111111');
    fillNew();
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(await screen.findByText('PIN updated')).toBeInTheDocument();
    expect(submitPinChange).toHaveBeenCalledWith('222222', { mode: 'current_pin', currentPin: '111111' });
  });

  it('on 428 step-up switches to the password proof and asks for the 2FA code', async () => {
    submitPinChange.mockResolvedValueOnce({ ok: false, kind: 'step_up', needsCode: true, message: 'You have no PIN yet, so confirm with your Houzs ERP password and 2FA code.' });
    render(<ChangePin />);
    fill('Current PIN', '111111');
    fillNew();
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/no PIN yet/);
    expect(screen.queryByLabelText('Current PIN')).not.toBeInTheDocument();

    submitPinChange.mockResolvedValueOnce({ ok: true });
    fill('Houzs ERP password', 'pw');
    fill('2FA code', '123456');
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(await screen.findByText('PIN updated')).toBeInTheDocument();
    expect(submitPinChange).toHaveBeenLastCalledWith('222222', { mode: 'password', password: 'pw', code: '123456' });
  });

  it('shows a refusal (wrong PIN, lock, outage) as an error', async () => {
    submitPinChange.mockResolvedValueOnce({ ok: false, kind: 'refused', message: 'Your current PIN is wrong.' });
    render(<ChangePin />);
    fill('Current PIN', '999999');
    fillNew();
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your current PIN is wrong.');
  });

  it('asks for the current PIN before calling the ERP', () => {
    render(<ChangePin />);
    fillNew();
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/current 6-digit PIN/);
    expect(submitPinChange).not.toHaveBeenCalled();
  });
});
