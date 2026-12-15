import { useState, type FormEvent } from 'react';
import { HOUZS_COMPANY_ID, houzsApiRoot } from '../lib/apiClient';
import {
  formatPairingCode,
  isPairingCode,
  normalizePairingCode,
  pairDevice,
  readStoredDevice,
  reconnectDevice,
  type PairingReason,
} from '../lib/pos-device';
import styles from './PosAuthPanels.module.css';

// Pair this tablet with a POS Admin terminal (Houzs ERP `X-POS-Device`).
// Shown by the LockScreen when the ERP answers 401 device_token_required /
// device_not_registered, or when an admin opens it to pair ahead of time.
// See lib/pos-device.ts for the contract and why pairing is optional on the
// older backend.

type Props = {
  /** Why the ERP asked; null when opened by hand. */
  reason: PairingReason | null;
  onPaired: (terminalCode: string | null) => void;
  /** Back to the PIN pad (only when pairing is not forced). */
  onCancel?: () => void;
  /** A code from a `?pair=` link, typed in for the person. */
  initialCode?: string;
};

type Reconnect =
  | { state: 'idle' }
  | { state: 'busy' }
  | { state: 'waiting'; terminal: string | null }
  | { state: 'expired'; terminal: string | null };

export function DevicePairing({ reason, onPaired, onCancel, initialCode }: Props) {
  const [code, setCode] = useState(() => normalizePairingCode(initialCode ?? ''));
  const [deviceName, setDeviceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reconnect, setReconnect] = useState<Reconnect>({ state: 'idle' });
  const root = houzsApiRoot()?.replace(/\/+$/, '');
  // A tablet that WAS paired and got displaced can ask for its terminal back.
  const canReconnect = reason === 'device_not_registered' && readStoredDevice() != null;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!root) { setError('VITE_HOUZS_API_URL is not set'); return; }
    if (!isPairingCode(code)) { setError('A pairing code has 8 letters and digits.'); return; }
    setBusy(true);
    setError(null);
    const out = await pairDevice(root, code, deviceName, HOUZS_COMPANY_ID);
    setBusy(false);
    if (out.ok) onPaired(out.terminalCode);
    else setError(out.message);
  };

  const askReconnect = async (step: 'request' | 'claim') => {
    if (!root) return;
    setReconnect({ state: 'busy' });
    setError(null);
    const out = await reconnectDevice(root, step, HOUZS_COMPANY_ID);
    if (out.state === 'paired') { onPaired(out.terminalCode); return; }
    if (out.state === 'waiting') { setReconnect({ state: 'waiting', terminal: out.terminal }); return; }
    if (out.state === 'expired') { setReconnect({ state: 'expired', terminal: out.terminal }); return; }
    setReconnect({ state: 'idle' });
    setError(out.message);
  };

  return (
    <div className={styles.panel} aria-label="Pair this tablet">
      <h2 className={styles.heading}>Pair this tablet</h2>
      <p className={styles.text}>
        {reason === 'device_company_mismatch'
          ? "This tablet is paired to another company's terminal. Pair it again."
          : reason === 'device_not_registered'
          ? 'This tablet is no longer paired with a POS terminal, so PIN sign-in is closed here.'
          : reason === 'device_token_required'
            ? 'PIN sign-in only works on a paired tablet. Pair it once; it stays paired after sign-out.'
            : 'Pair this tablet with its POS terminal. It stays paired after sign-out.'}
      </p>
      <ol className={styles.steps}>
        <li>An admin opens Houzs ERP (company 2990) › POS Admin › Terminals.</li>
        <li>They press Pair device on this tablet&apos;s terminal.</li>
        <li>Type the 8-character code here within 15 minutes.</li>
      </ol>
      <p className={styles.warn} role="note">
        Use the code made for a 2990 terminal. A code for another company&apos;s terminal will be used up and that
        terminal disconnected.
      </p>

      <form className={styles.panel} onSubmit={onSubmit}>
        <label className={styles.field}>
          Pairing code
          <input
            className={styles.code}
            value={formatPairingCode(code)}
            onChange={(e) => setCode(normalizePairingCode(e.target.value))}
            placeholder="XXXX-XXXX"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
            maxLength={9}
            disabled={busy}
            aria-label="Pairing code"
          />
        </label>
        <label className={styles.field}>
          Tablet name (optional)
          <input
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="e.g. KL showroom counter"
            maxLength={80}
            autoComplete="off"
            disabled={busy}
            aria-label="Tablet name"
          />
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          <button type="submit" className={styles.primary} disabled={busy || !isPairingCode(code)}>
            {busy ? 'Pairing…' : 'Pair tablet'}
          </button>
          {onCancel && (
            <button type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {canReconnect && (
        <>
          <div className={styles.divider} />
          <p className={styles.text}>
            Was this tablet paired before? It may have been replaced by another device. You can ask
            for its terminal back; an admin approves it in POS Admin › Terminals.
          </p>
          {reconnect.state === 'waiting' && (
            <p className={styles.ok} role="status">
              Waiting for approval{reconnect.terminal ? ` of terminal ${reconnect.terminal}` : ''} in POS Admin › Terminals.
            </p>
          )}
          {reconnect.state === 'expired' && (
            <p className={styles.error} role="status">
              The reconnect request{reconnect.terminal ? ` for terminal ${reconnect.terminal}` : ''} expired. Ask again.
            </p>
          )}
          <div className={styles.actions}>
            {reconnect.state === 'waiting' ? (
              <button type="button" className={styles.secondary} onClick={() => void askReconnect('claim')}>
                Check again
              </button>
            ) : (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => void askReconnect('request')}
                disabled={reconnect.state === 'busy'}
              >
                {reconnect.state === 'busy' ? 'Asking…' : 'Ask to reconnect'}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
