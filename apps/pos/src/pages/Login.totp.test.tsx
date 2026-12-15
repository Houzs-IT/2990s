import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

afterEach(cleanup);

// Mocks only: no real accounts.
const signIn = vi.fn();
const completeTotp = vi.fn();
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null, loading: false, recovery: false, signIn, completeTotp }) }));
vi.mock('../lib/supabase', () => ({ supabase: { auth: {} } }));
vi.mock('../lib/apiClient', () => ({ IS_HOUZS: true, houzsApiRoot: () => 'https://erp.example.test/api' }));
vi.mock('react-router', () => ({ Navigate: () => null, useLocation: () => ({ state: null }) }));
vi.mock('@2990s/design-system', () => ({
  Button: ({ children, type, disabled }: { children: React.ReactNode; type?: 'submit' | 'button'; disabled?: boolean }) => (
    <button type={type} disabled={disabled}>{children}</button>
  ),
}));

import { Login } from './Login';

describe('Login with 2FA (Houzs)', () => {
  it('asks for the code after totp_required and finishes the challenge', async () => {
    signIn.mockResolvedValueOnce({ error: null, totpChallenge: 'ch-7' });
    completeTotp.mockResolvedValueOnce({ error: null });
    const { container } = render(<Login />);
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: 'seller@example.test' } });
    fireEvent.change(container.querySelector('input[type="password"]')!, { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const code = await screen.findByLabelText('Authenticator code');
    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => expect(completeTotp).toHaveBeenCalledWith('ch-7', '123456'));
  });

  it('an expired challenge goes back to the form with the reason', async () => {
    signIn.mockResolvedValueOnce({ error: null, totpChallenge: 'ch-8' });
    completeTotp.mockResolvedValueOnce({ error: 'challenge_expired', failure: { kind: 'challenge_expired' }, message: 'The sign-in timed out. Start again.' });
    const { container } = render(<Login />);
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: 'seller@example.test' } });
    fireEvent.change(container.querySelector('input[type="password"]')!, { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.change(await screen.findByLabelText('Authenticator code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('The sign-in timed out. Start again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});
