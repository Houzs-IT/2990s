import { useState, type FormEvent } from 'react';
import styles from './PosAuthPanels.module.css';

// The 2FA step after a sign-in answered `totp_required` (Houzs ERP #6549 for
// PIN logins; email login already did). The caller finishes it at
// POST /api/auth/totp/login through useAuth().completeTotp.

type Props = {
  name?: string;
  /** Resolve to null on success, or the sentence to show. */
  onSubmit: (code: string) => Promise<string | null>;
  onCancel: () => void;
};

export function TotpPrompt({ name, onSubmit, onCancel }: Props) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    const message = await onSubmit(trimmed);
    setBusy(false);
    if (message) {
      setError(message);
      setCode('');
    }
  };

  return (
    <form className={styles.panel} onSubmit={submit} aria-label="Two-factor code">
      <h2 className={styles.heading}>Enter your 2FA code</h2>
      <p className={styles.text}>
        {name ? `${name}, your` : 'Your'} account uses two-factor sign-in. Enter the 6-digit code from your
        authenticator app, or a backup code.
      </p>
      <label className={styles.field}>
        Code
        <input
          className={styles.code}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={20}
          disabled={busy}
          aria-label="Authenticator code"
          autoFocus
        />
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={busy || !code.trim()}>
          {busy ? 'Checking…' : 'Verify'}
        </button>
        <button type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
