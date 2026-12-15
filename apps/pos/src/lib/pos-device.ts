// ----------------------------------------------------------------------------
// POS tablet pairing (Houzs ERP `X-POS-Device`).
//
// Houzs ERP PR #6549 (security audit ERP-01) closes the PIN door to anything
// that is not a PAIRED terminal: `GET /api/pos/sales-staff` and
// `POST /api/pos/pin-login` answer 401 `device_token_required` /
// `device_not_registered` without a valid `X-POS-Device` header.
//
// The pairing itself is the ERP's existing terminal pairing
// (backend/src/routes/pos-device.ts, already in production):
//   1. POS Admin › Terminals issues an 8-character code (15 minutes).
//   2. The tablet sends it to `POST /api/pos-device/pair` and gets back a
//      64-hex device token (plus an offline bundle we do not use).
//   3. Every /api/pos call carries the token as `X-POS-Device`.
// If the terminal is later paired on ANOTHER device, this tablet's token
// becomes the terminal's `prev_token_hash`; it can then ask for the terminal
// back (`/reconnect/request`), an admin approves it in POS Admin › Terminals,
// and the tablet claims a fresh token (`/reconnect/claim`).
//
// BACKWARD COMPATIBLE BY CONSTRUCTION. Pairing is never required up front:
// the production backend without #6549 ignores the header, so an unpaired
// tablet keeps signing in exactly as before. The app only shows the pairing
// screen when the backend itself answers 401 `device_token_required` /
// `device_not_registered` (or when an admin opens it on purpose to pre-pair).
//
// STORAGE. The token is a device credential, not a person's: it survives
// sign-out and staff switches. It is kept in localStorage (the only storage a
// PWA keeps across restarts), bound to the ERP origin it was issued by so it
// is never sent to any other host, never rendered, never logged, and only
// attached to the /api/pos and /api/pos-device routes that read it.
// ----------------------------------------------------------------------------

const STORE_KEY = 'houzs-pos-device';

/** Same alphabet as the ERP (scm/shared/pos-pairing.ts): no 0/O, 1/I. */
export const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIRING_LENGTH = 8;

/** The two 401 codes the ERP's pairedTerminal() answers with. */
export const DEVICE_REQUIRED_CODES = ['device_token_required', 'device_not_registered'] as const;
export type DeviceRequiredCode = (typeof DEVICE_REQUIRED_CODES)[number];
/** Why the pairing screen is shown: a 401 above, or 403 device_company_mismatch
 *  (the tablet holds a key for another company's terminal). */
export type PairingReason = DeviceRequiredCode | 'device_company_mismatch';

export interface StoredDevice {
  token: string;
  /** Origin of the ERP API that issued the token; the header goes nowhere else. */
  origin: string;
  /** Terminal code from the pairing bundle, for the "Paired as …" line. */
  terminalCode: string | null;
  pairedAt: string;
}

export const isDeviceToken = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** "h7k2-9qpd " -> "H7K29QPD" (drops anything outside the alphabet). */
export function normalizePairingCode(raw: string): string {
  return raw.toUpperCase().split('').filter((ch) => PAIRING_ALPHABET.includes(ch)).join('').slice(0, PAIRING_LENGTH);
}

export const isPairingCode = (raw: string): boolean => normalizePairingCode(raw).length === PAIRING_LENGTH;

/** "H7K29QPD" -> "H7K2-9QPD" for the screen. */
export function formatPairingCode(raw: string): string {
  const n = normalizePairingCode(raw);
  return n.length > 4 ? `${n.slice(0, 4)}-${n.slice(4)}` : n;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function readStoredDevice(): StoredDevice | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredDevice> | null;
    if (!v || !isDeviceToken(v.token) || typeof v.origin !== 'string') return null;
    return {
      token: v.token,
      origin: v.origin,
      terminalCode: typeof v.terminalCode === 'string' ? v.terminalCode : null,
      pairedAt: typeof v.pairedAt === 'string' ? v.pairedAt : '',
    };
  } catch {
    return null;
  }
}

/** Persist a token for `apiRoot`'s origin. Refuses anything that is not a token. */
export function storeDevice(apiRoot: string, token: string, terminalCode: string | null): boolean {
  const origin = originOf(apiRoot);
  if (!origin || !isDeviceToken(token)) return false;
  const value: StoredDevice = { token, origin, terminalCode, pairedAt: new Date().toISOString() };
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function forgetDevice(): void {
  try { localStorage.removeItem(STORE_KEY); } catch { /* no-op */ }
}

/** The device token to send to `url`, or null when none is stored for that origin. */
export function deviceTokenFor(url: string): string | null {
  const stored = readStoredDevice();
  if (!stored) return null;
  return originOf(url) === stored.origin ? stored.token : null;
}

/** True for the ERP routes that read `X-POS-Device`: /api/pos/* and /api/pos-device/*. */
export function isPosDeviceRoute(url: string): boolean {
  try {
    return /\/api\/pos(-device)?\//.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** `{ 'X-POS-Device': token }` for a /api/pos URL on the paired origin, else `{}`. */
export function posDeviceHeaders(url: string): Record<string, string> {
  if (!isPosDeviceRoute(url)) return {};
  const token = deviceTokenFor(url);
  return token ? { 'X-POS-Device': token } : {};
}

/** Does this response mean "pair this tablet first"? */
export function deviceRequiredCode(status: number, body: unknown): DeviceRequiredCode | null {
  if (status !== 401 || !body || typeof body !== 'object') return null;
  const err = (body as { error?: unknown }).error;
  return (DEVICE_REQUIRED_CODES as readonly string[]).includes(err as string) ? (err as DeviceRequiredCode) : null;
}

/** Thrown by pre-auth /api/pos reads when the backend wants a paired tablet.
 *  The message deliberately does NOT start with "401": session-recovery.ts
 *  treats that as an expired sign-in and would bounce to /login. */
export class PosDeviceRequiredError extends Error {
  readonly code: PairingReason;
  constructor(code: PairingReason) {
    super('pos_device_required');
    this.name = 'PosDeviceRequiredError';
    this.code = code;
  }
}

export const isPosDeviceRequiredError = (e: unknown): e is PosDeviceRequiredError =>
  e instanceof PosDeviceRequiredError;

// ── Pairing + reconnect calls ───────────────────────────────────────────────

export type PairOutcome =
  | { ok: true; terminalCode: string | null }
  | { ok: false; message: string };

type PairBody = {
  token?: unknown;
  error?: unknown;
  reason?: unknown;
  status?: unknown;
  terminal?: unknown;
  bundle?: { terminal?: { code?: unknown }; company?: { id?: unknown } };
};

const reasonOr = (body: PairBody, fallback: string): string =>
  typeof body.reason === 'string' && body.reason ? body.reason : fallback;

/** Keep the token only if the pairing bundle is for `companyId` (when the
 *  bundle says). A terminal of another company would answer every PIN login
 *  with 403 `device_company_mismatch`, so refuse it here instead. */
function acceptToken(apiRoot: string, body: PairBody, companyId: string): PairOutcome {
  if (!isDeviceToken(body.token)) return { ok: false, message: 'The ERP did not return a device key. Try again.' };
  const company = body.bundle?.company?.id;
  if (company != null && String(company) !== String(companyId)) {
    return { ok: false, message: 'That code is for a terminal of another company. Ask for a code from a 2990 terminal in POS Admin › Terminals.' };
  }
  const code = body.bundle?.terminal?.code;
  const terminalCode = typeof code === 'string' ? code : null;
  if (!storeDevice(apiRoot, body.token, terminalCode)) {
    return { ok: false, message: 'This tablet could not save the device key (storage is blocked). Check the browser settings.' };
  }
  return { ok: true, terminalCode };
}

/** Shown in POS Admin › Terminals beside the device name. */
const PLATFORM = 'pos-2990-pwa';

/** Redeem a POS Admin pairing code. */
export async function pairDevice(apiRoot: string, rawCode: string, deviceName: string, companyId: string): Promise<PairOutcome> {
  if (!isPairingCode(rawCode)) return { ok: false, message: 'A pairing code has 8 letters and digits.' };
  let res: Response;
  try {
    res = await fetch(`${apiRoot}/pos-device/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: normalizePairingCode(rawCode),
        device_name: deviceName.trim() || undefined,
        platform: PLATFORM,
      }),
    });
  } catch {
    return { ok: false, message: 'No connection to the ERP. Check the Wi-Fi and try again.' };
  }
  const body = (await res.json().catch(() => ({}))) as PairBody;
  if (res.ok) return acceptToken(apiRoot, body, companyId);
  if (res.status === 400) return { ok: false, message: reasonOr(body, 'A pairing code has 8 letters and digits.') };
  if (res.status === 404) return { ok: false, message: reasonOr(body, 'This code is not valid any more. Ask for a new one in POS Admin › Terminals.') };
  if (res.status === 429) return { ok: false, message: 'Too many tries. Wait a few minutes, then try again.' };
  return { ok: false, message: `Pairing failed (${res.status}). Try again, or ask an admin for a new code.` };
}

export type ReconnectOutcome =
  | { state: 'waiting'; terminal: string | null }
  | { state: 'paired'; terminalCode: string | null }
  /** The request lapsed (24 h) or was never recorded: ask again. */
  | { state: 'expired'; terminal: string | null }
  | { state: 'not_eligible'; message: string }
  | { state: 'error'; message: string };

/** Ask for this tablet's terminal back (after it was paired elsewhere), or
 *  claim it once POS Admin approved. Both send the OLD token: the ERP finds
 *  the terminal by `prev_token_hash`. */
export async function reconnectDevice(apiRoot: string, step: 'request' | 'claim', companyId: string): Promise<ReconnectOutcome> {
  const token = deviceTokenFor(apiRoot);
  if (!token) return { state: 'not_eligible', message: 'This tablet has no earlier pairing. Enter a pairing code instead.' };
  let res: Response;
  try {
    res = await fetch(`${apiRoot}/pos-device/reconnect/${step}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-POS-Device': token },
      body: '{}',
    });
  } catch {
    return { state: 'error', message: 'No connection to the ERP. Check the Wi-Fi and try again.' };
  }
  const body = (await res.json().catch(() => ({}))) as PairBody;
  if (res.status === 404) return { state: 'not_eligible', message: reasonOr(body, 'This tablet cannot ask for its terminal back. Enter a new pairing code.') };
  if (!res.ok) return { state: 'error', message: reasonOr(body, `Reconnect failed (${res.status}).`) };
  const terminal = typeof body.terminal === 'string' ? body.terminal : null;
  if (body.status === 'approved' && body.token != null) {
    const accepted = acceptToken(apiRoot, body, companyId);
    return accepted.ok ? { state: 'paired', terminalCode: accepted.terminalCode } : { state: 'error', message: accepted.message };
  }
  // The ERP's phases are none | waiting | approved (pos-reconnect.ts). Only
  // `waiting` is waiting; `none` (lapsed after 24 h) or anything else means
  // the request is gone and must be asked again.
  if (body.status === 'waiting') return { state: 'waiting', terminal };
  return { state: 'expired', terminal };
}

/** A pre-auth GET on /api/pos (the sign-in staff list) with the company and
 *  device headers. Throws PosDeviceRequiredError when the backend wants a
 *  paired tablet; any other status is returned for the caller to judge. */
export async function fetchPairedPos(url: string, companyId: string): Promise<Response> {
  const res = await fetch(url, { headers: { 'X-Company-Id': companyId, ...posDeviceHeaders(url) } });
  if (res.status === 401 || res.status === 403) {
    const body = (await res.clone().json().catch(() => ({}))) as unknown;
    const code = deviceRequiredCode(res.status, body);
    if (code) throw new PosDeviceRequiredError(code);
    if (res.status === 403 && (body as { error?: unknown } | null)?.error === 'device_company_mismatch') {
      throw new PosDeviceRequiredError('device_company_mismatch');
    }
  }
  return res;
}
