import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
// Re-import here for tsc: the runtime setup (test/setup.ts) loads the
// matchers, but its type augmentation isn't in this tsconfig's program.
import '@testing-library/jest-dom/vitest';

// vitest runs with globals:false, so RTL's automatic cleanup never registers.
afterEach(cleanup);

import type { SalesStaffRow } from '../lib/queries';

const STAFF: SalesStaffRow[] = [
  { id: 'u1', staffCode: '2990S-003', name: 'Bernard',                initials: 'BE', color: '#8b5cf6' },
  { id: 'u2', staffCode: '2990S-005', name: 'Kah Wai',                initials: 'KW', color: '#a855f7' },
  { id: 'u3', staffCode: 'EMP-0046',  name: 'Kris',                   initials: 'KR', color: '#3b82f6' },
  { id: 'u4', staffCode: '2990S-004', name: 'Ltrey',                  initials: 'LT', color: '#6366f1' },
  { id: 'u5', staffCode: '2990S-006', name: 'Scarlett Chong Kar Yin', initials: 'SY', color: '#ef4444' },
];

const staffResult: { data?: SalesStaffRow[]; error: unknown; refetch: () => void } = {
  data: STAFF, error: null, refetch: vi.fn(),
};
type LoginResult = Record<string, unknown> & { error: string | null | undefined };
const pinLogin = vi.fn<(staffId: string, pin: string) => Promise<LoginResult>>(async () => ({ error: undefined }));
const completeTotp = vi.fn<(challenge: string, code: string) => Promise<LoginResult>>(async () => ({ error: null }));

vi.mock('../lib/queries', () => ({ useShowroomSalesStaff: () => staffResult }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ pinLogin, completeTotp }) }));
// The Houzs build (the deployed one). Mocks only: a made-up ERP host.
vi.mock('../lib/apiClient', () => ({
  IS_HOUZS: true,
  HOUZS_COMPANY_ID: '2',
  houzsApiRoot: () => 'https://erp.example.test/api',
}));
vi.mock('react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="/login">{children}</a>,
}));

import { LockScreen } from './LockScreen';
import { PosDeviceRequiredError, readStoredDevice } from '../lib/pos-device';

const trigger = () => screen.getByRole('button', { name: /select your name|bernard|kah wai|kris|ltrey|scarlett/i });
const listbox = () => screen.getByRole('listbox');

describe('LockScreen staff picker', () => {
  it('does NOT publish the roster until asked — the whole point of the change', () => {
    render(<LockScreen />);
    // Closed: nobody's name is on the showroom-floor screen.
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Bernard')).not.toBeInTheDocument();
    expect(screen.queryByText('Scarlett Chong Kar Yin')).not.toBeInTheDocument();
    expect(screen.getByText('Select your name')).toBeInTheDocument();
  });

  it('opens to the full list and closes again on the same control', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    expect(within(listbox()).getAllByRole('option')).toHaveLength(5);
    fireEvent.click(trigger());
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('filters by name', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.change(screen.getByLabelText(/filter staff/i), { target: { value: 'ka' } });
    const names = within(listbox()).getAllByRole('option').map((o) => o.textContent);
    // "Kah Wai" and "Scarlett Chong **Ka**r Yin" — substring, not prefix.
    expect(names.some((n) => n?.includes('Kah Wai'))).toBe(true);
    expect(names.some((n) => n?.includes('Scarlett'))).toBe(true);
    expect(names.some((n) => n?.includes('Bernard'))).toBe(false);
  });

  it('filters by staff code — the only thing that separates two same-first-names', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.change(screen.getByLabelText(/filter staff/i), { target: { value: 'emp-0046' } });
    const opts = within(listbox()).getAllByRole('option');
    expect(opts).toHaveLength(1);
    expect(opts[0]).toHaveTextContent('Kris');
  });

  it('says so when nothing matches, instead of an empty box', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.change(screen.getByLabelText(/filter staff/i), { target: { value: 'zzz' } });
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.getByText(/no one matches/i)).toBeInTheDocument();
  });

  it('choosing a name closes the panel, shows it on the trigger, and arms the PIN pad', () => {
    render(<LockScreen />);
    // The pad is dead until an account is chosen — unchanged from the card grid.
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
    expect(screen.getByText('Select your name first')).toBeInTheDocument();

    fireEvent.click(trigger());
    fireEvent.click(within(listbox()).getByRole('option', { name: /kris/i }));

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger()).toHaveTextContent('Kris');
    expect(trigger()).toHaveTextContent('EMP-0046');
    expect(screen.getByRole('button', { name: '1' })).toBeEnabled();
    expect(screen.getByText('6-digit PIN')).toBeInTheDocument();
  });

  it('Escape closes without choosing', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByLabelText(/filter staff/i), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('Select your name')).toBeInTheDocument();
  });

  it('arrow keys + Enter pick without a pointer (desktop counter)', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    const filter = screen.getByLabelText(/filter staff/i);
    // The FIRST arrow key arms the highlight at row 0 rather than stepping —
    // otherwise opening and pressing Down would skip Bernard entirely.
    fireEvent.keyDown(filter, { key: 'ArrowDown' });  // arm -> 0 (Bernard)
    fireEvent.keyDown(filter, { key: 'ArrowDown' });  // 0 -> 1 (Kah Wai)
    fireEvent.keyDown(filter, { key: 'ArrowDown' });  // 1 -> 2 (Kris)
    fireEvent.keyDown(filter, { key: 'Enter' });
    expect(trigger()).toHaveTextContent('Kris');
  });

  it('Enter before any arrow key picks NOBODY — no invisible default', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByLabelText(/filter staff/i), { key: 'Enter' });
    // Still open, still nothing chosen: row 0 was never a selection, only a
    // rendering artefact of where a highlight would start.
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getByText('Select your name')).toBeInTheDocument();
  });

  it('the filter is discarded on close, so the next person opens to the full list', () => {
    render(<LockScreen />);
    fireEvent.click(trigger());
    fireEvent.change(screen.getByLabelText(/filter staff/i), { target: { value: 'kris' } });
    fireEvent.click(within(listbox()).getByRole('option', { name: /kris/i }));
    fireEvent.click(trigger());
    expect(within(listbox()).getAllByRole('option')).toHaveLength(5);
  });
});

// ── Houzs ERP #6549: pairing, 2FA and lock messages ──────────────────────────

const pickAndType = (pin = '123456') => {
  fireEvent.click(trigger());
  fireEvent.click(within(listbox()).getByRole('option', { name: /kris/i }));
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }));
};

describe('LockScreen with Houzs ERP #6549', () => {
  afterEach(() => {
    staffResult.data = STAFF;
    staffResult.error = null;
    pinLogin.mockReset().mockImplementation(async () => ({ error: undefined }));
    completeTotp.mockReset().mockImplementation(async () => ({ error: null }));
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('shows no pairing screen while the backend does not ask (production before #6549)', () => {
    render(<LockScreen />);
    expect(screen.queryByRole('heading', { name: /pair this tablet/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pair this tablet' })).toBeInTheDocument();
  });

  it('shows the pairing screen when the staff list answers 401 device_token_required', () => {
    staffResult.data = undefined;
    staffResult.error = new PosDeviceRequiredError('device_token_required');
    render(<LockScreen />);
    expect(screen.getByRole('heading', { name: /pair this tablet/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Pairing code')).toBeInTheDocument();
    // Forced: no way back to a PIN pad that cannot work.
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument();
  });

  it('shows the pairing screen when pin-login answers device_not_registered', async () => {
    pinLogin.mockResolvedValueOnce({ error: 'device_required', failure: { kind: 'device_required', code: 'device_not_registered' } });
    render(<LockScreen />);
    pickAndType();
    expect(await screen.findByRole('heading', { name: /pair this tablet/i })).toBeInTheDocument();
    expect(screen.getByText(/no longer paired/i)).toBeInTheDocument();
  });

  it('pairs with a code, stores the key and goes back to the staff list', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ token: 'e'.repeat(64), bundle: { terminal: { code: 'T-09' }, company: { id: 2 } } })));
    vi.stubGlobal('fetch', fetchMock);
    render(<LockScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Pair this tablet' }));
    fireEvent.change(screen.getByLabelText('Pairing code'), { target: { value: 'h7k2-9qpd' } });
    expect(screen.getByLabelText('Pairing code')).toHaveValue('H7K2-9QPD');
    fireEvent.click(screen.getByRole('button', { name: 'Pair tablet' }));
    expect(await screen.findByRole('button', { name: /paired as T-09/i })).toBeInTheDocument();
    expect(readStoredDevice()?.terminalCode).toBe('T-09');
    expect(staffResult.refetch).toHaveBeenCalled();
    expect(screen.getByText('Select your name')).toBeInTheDocument();
  });

  it('asks for the 2FA code after a right PIN and finishes at completeTotp', async () => {
    pinLogin.mockResolvedValueOnce({ error: null, totpChallenge: 'ch-1' });
    render(<LockScreen />);
    pickAndType();
    const code = await screen.findByLabelText('Authenticator code');
    fireEvent.change(code, { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => expect(completeTotp).toHaveBeenCalledWith('ch-1', '654321'));
  });

  it('keeps the 2FA prompt open with the reason on a wrong code', async () => {
    pinLogin.mockResolvedValueOnce({ error: null, totpChallenge: 'ch-1' });
    completeTotp.mockResolvedValueOnce({ error: 'wrong_code', message: "That code didn't match." });
    render(<LockScreen />);
    pickAndType();
    fireEvent.change(await screen.findByLabelText('Authenticator code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't match.");
  });

  it('429: locks the pad, counts down, and only offers admin unlock for your own account', async () => {
    pinLogin.mockResolvedValueOnce({ error: 'too_many', retryAfter: 900, failure: { kind: 'too_many', retryAfter: 900 } });
    render(<LockScreen />);
    pickAndType();
    expect(await screen.findByText(/too many tries\. wait for the countdown \(15 min\)\. if only your own account is locked/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
  });

  it('429 with scope device: says an admin cannot lift it', async () => {
    pinLogin.mockResolvedValueOnce({ error: 'too_many', retryAfter: 3600, failure: { kind: 'too_many', retryAfter: 3600, scope: 'device' } });
    render(<LockScreen />);
    pickAndType();
    expect(await screen.findByText(/an admin cannot lift a tablet lock/i)).toBeInTheDocument();
  });

  it('sales-staff 403 device_company_mismatch shows the pairing screen with "Pair it again"', () => {
    staffResult.data = undefined;
    staffResult.error = new PosDeviceRequiredError('device_company_mismatch');
    render(<LockScreen />);
    expect(screen.getByText("This tablet is paired to another company's terminal. Pair it again.")).toBeInTheDocument();
    expect(screen.getByLabelText('Pairing code')).toBeInTheDocument();
  });

  it('pin-login 403 device_company_mismatch also goes to pairing', async () => {
    pinLogin.mockResolvedValueOnce({ error: 'company_mismatch', failure: { kind: 'company_mismatch' } });
    render(<LockScreen />);
    pickAndType();
    expect(await screen.findByText(/another company's terminal\. Pair it again/)).toBeInTheDocument();
  });

  it('503 shows the server-mapped try-later sentence', async () => {
    pinLogin.mockResolvedValueOnce({ error: 'unavailable', message: 'Sign-in is unavailable right now. Try again in a minute.' });
    render(<LockScreen />);
    pickAndType();
    expect(await screen.findByText(/try again in a minute/i)).toBeInTheDocument();
  });
});
