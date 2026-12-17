// ----------------------------------------------------------------------------
// ChangePin — a passcode-login staff member changes their OWN 6-digit POS PIN
// (self-service, WS2 2026-05-31). Passcode roles (sales / sales_executive /
// outlet_manager) have a PIN; anyone else is bounced to the catalog. Calls
// POST /pos/set-pin on Houzs, PATCH /pos/my-pin on 2990 (server scopes to the
// caller).
// Reuses the SetPassword card styling.
//
// Houzs ERP #6549: set-pin needs proof — the current PIN, or (no PIN yet /
// forgotten) the account password plus the 2FA code when 2FA is on. A 428
// step_up_required switches the form to the password proof. See
// lib/pos-pin-change.ts for the contract.
// ----------------------------------------------------------------------------
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Button } from '@2990s/design-system';
import { API_URL, authedFetchRaw, IS_HOUZS, posApiBase } from '../lib/apiClient';
import { submitPinChange, type PinProof } from '../lib/pos-pin-change';
import { useAuth } from '../lib/auth';
import { useStaff } from '../lib/staff';
import { useCanChangePin } from '../lib/houzs-perms';
import styles from './SetPassword.module.css';

export const ChangePin = () => {
  const { user, loading } = useAuth();
  const { data: staff, isLoading: staffLoading } = useStaff();
  // Before the early returns below — hooks must not sit behind a branch.
  const canChangePin = useCanChangePin();
  const navigate = useNavigate();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Houzs proof: current PIN by default; password (+ code) when there is none.
  const [proofMode, setProofMode] = useState<PinProof['mode']>('current_pin');
  const [currentPin, setCurrentPin] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (loading || staffLoading) return <div className={styles.shell}>Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  // Only people who can actually PIN-login have a PIN to change — Houzs's
  // /pos/pin-login refuses anyone whose position slug isn't "sales…".
  if (staff && !canChangePin) return <Navigate to="/catalog" replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(pin)) { setError('PIN must be 6 digits.'); return; }
    if (pin !== confirm) { setError("PINs don't match."); return; }
    if (!API_URL) { setError('VITE_API_URL is not set'); return; }

    if (IS_HOUZS) {
      if (proofMode === 'current_pin' && !/^\d{6}$/.test(currentPin)) { setError('Enter your current 6-digit PIN.'); return; }
      if (proofMode === 'password' && !password) { setError('Enter your Houzs ERP password.'); return; }
      const proof: PinProof = proofMode === 'current_pin'
        ? { mode: 'current_pin', currentPin }
        : { mode: 'password', password, code };
      setSubmitting(true);
      setNotice(null);
      try {
        const out = await submitPinChange(pin, proof);
        if (out.ok) {
          setDone(true);
          setTimeout(() => navigate('/catalog'), 800);
        } else if (out.kind === 'step_up') {
          setProofMode('password');
          setNeedsCode(out.needsCode);
          setNotice(out.message);
        } else {
          setError(out.message);
        }
      } catch (err) {
        setError(String((err as Error).message ?? err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      // 2990 target: PATCH /pos/my-pin { pin }, scoped to the caller.
      const res = await authedFetchRaw('/pos/my-pin', { method: 'PATCH', body: JSON.stringify({ pin }) }, posApiBase());
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw new Error(`Could not update PIN (${res.status})${t ? `: ${t}` : ''}`);
      }
      setDone(true);
      setTimeout(() => navigate('/catalog'), 800);
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <main className={styles.shell}>
        <div className={styles.card}>
          <div className={styles.brand}>
            <span className="t-eyebrow">2990's · POS</span>
            <h1 className="t-h2">PIN updated</h1>
            <p className="t-body fg-muted">Use your new PIN next time you sign in. Taking you back…</p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.shell}>
      <form className={styles.card} onSubmit={onSubmit}>
        <div className={styles.brand}>
          <span className="t-eyebrow">2990's · POS</span>
          <h1 className="t-h2">Change your PIN</h1>
          <p className="t-body fg-muted">
            Signed in as <strong>{staff?.name ?? user.email}</strong>. Pick a new 6-digit PIN for signing in to POS.
          </p>
        </div>

        {IS_HOUZS && proofMode === 'current_pin' && (
          <label className={styles.field}>
            <span className="t-eyebrow">Current PIN</span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
              autoComplete="current-password"
              placeholder="6 digits"
              disabled={submitting}
              aria-label="Current PIN"
            />
          </label>
        )}

        {IS_HOUZS && proofMode === 'password' && (
          <>
            <label className={styles.field}>
              <span className="t-eyebrow">Houzs ERP password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                disabled={submitting}
                aria-label="Houzs ERP password"
              />
            </label>
            {needsCode && (
              <label className={styles.field}>
                <span className="t-eyebrow">2FA code</span>
                <input
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
                  autoComplete="one-time-code"
                  maxLength={20}
                  disabled={submitting}
                  aria-label="2FA code"
                />
              </label>
            )}
          </>
        )}

        {IS_HOUZS && (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => { setProofMode(proofMode === 'current_pin' ? 'password' : 'current_pin'); setNotice(null); setError(null); }}
            disabled={submitting}
          >
            {proofMode === 'current_pin' ? 'No PIN yet, or forgot it? Use your ERP password' : 'Use my current PIN instead'}
          </button>
        )}

        <label className={styles.field}>
          <span className="t-eyebrow">New PIN</span>
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            autoComplete="new-password"
            placeholder="6 digits"
            required
            disabled={submitting}
          />
        </label>

        <label className={styles.field}>
          <span className="t-eyebrow">Confirm PIN</span>
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))}
            autoComplete="new-password"
            placeholder="Re-enter PIN"
            required
            disabled={submitting}
          />
        </label>

        {notice && <p className={styles.notice} role="status">{notice}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}

        <Button type="submit" disabled={submitting} fullWidth size="lg">
          {submitting ? 'Saving…' : 'Update PIN'}
        </Button>
        <Button type="button" variant="ghost" fullWidth onClick={() => navigate(-1)}>
          Cancel
        </Button>
      </form>
    </main>
  );
};
