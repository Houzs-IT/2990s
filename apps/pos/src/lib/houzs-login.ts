// ----------------------------------------------------------------------------
// Houzs ERP sign-in calls for the POS, and what their refusals mean to staff.
//
// Contracts (Houzs ERP PR #6549, backend/src/routes/pos.ts + auth.ts):
//   POST /api/pos/pin-login  { staffId, pin }   (+ X-POS-Device)
//     200 { token, userId, staffId }
//     200 { totp_required: true, challenge, staffId }   member uses 2FA
//     401 device_token_required | device_not_registered  → pair the tablet
//     401 bad_pin · 403 account_disabled | not_pos_role | device_company_mismatch
//     429 { error: 'too_many_attempts', retryAfter }    (seconds; no `scope` in #6549)
//     503 pin_login_unavailable                         (fail-closed guard)
//   POST /api/auth/login { email, password }
//     200 { token, user_id, staffId } | 200 { totp_required: true, challenge }
//   POST /api/auth/totp/login { challenge, code }
//     200 { token, user_id, staffId }  (a POS session when the challenge came from pin-login)
//     401 expired / wrong code · 429 (retryAfter | retryAfterSec) · 503
//
// The production backend without #6549 answers the same success shapes and
// never sends totp_required from pin-login, so every branch here is additive.
// 423 is not sent by #6549 but is handled as "locked, ask an admin" in case a
// proxy or a later backend uses it.
// ----------------------------------------------------------------------------

import { deviceRequiredCode, posDeviceHeaders, type DeviceRequiredCode } from './pos-device';

export type LoginFailure =
  | { kind: 'device_required'; code: DeviceRequiredCode }
  | { kind: 'wrong_pin'; remainingAttempts?: number }
  | { kind: 'too_many'; retryAfter: number | null; scope?: LockScope }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'company_mismatch' }
  | { kind: 'disabled' }
  | { kind: 'not_pos_role' }
  | { kind: 'challenge_expired' }
  | { kind: 'wrong_code' }
  | { kind: 'network' }
  | { kind: 'other'; message: string; status: number };

/** Which attempt-guard key locked, IF the 429 says so. #6549 does not send it
 *  (its 429 is `{ error, retryAfter }`); a later backend may. Only a staff,
 *  2FA or step-up lock can be lifted by an admin's Unlock PIN sign-in; a
 *  device lock (up to 1 h) or a company pause (60 s) only runs out. */
export type LockScope = 'staff' | 'totp' | 'step_up' | 'device' | 'company';
const LOCK_SCOPES: readonly string[] = ['staff', 'totp', 'step_up', 'device', 'company'];

export const lockScopeOf = (body: Record<string, unknown>): LockScope | undefined =>
  LOCK_SCOPES.includes(body.scope as string) ? (body.scope as LockScope) : undefined;

export type LoginOutcome =
  | { ok: true; token: string; staffId: string | null }
  | { ok: 'totp'; challenge: string; staffId: string | null }
  | { ok: false; failure: LoginFailure };

type Body = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Map a refused response to what happened. `door` only matters for 401s,
 *  whose meaning differs between the PIN door and the 2FA step. */
export function classifyFailure(status: number, body: Body, door: 'pin' | 'totp' | 'password'): LoginFailure {
  const device = deviceRequiredCode(status, body);
  if (device) return { kind: 'device_required', code: device };
  const error = str(body.error) ?? '';
  if (status === 423) return { kind: 'locked' };
  if (status === 429) {
    const scope = lockScopeOf(body);
    const retryAfter = num(body.retryAfter) ?? num(body.retryAfterSec);
    return scope ? { kind: 'too_many', retryAfter, scope } : { kind: 'too_many', retryAfter };
  }
  if (status === 503) return { kind: 'unavailable' };
  if (status === 403 && error === 'device_company_mismatch') return { kind: 'company_mismatch' };
  if (status === 403 && error === 'account_disabled') return { kind: 'disabled' };
  if (status === 403 && error === 'not_pos_role') return { kind: 'not_pos_role' };
  if (status === 401 && door === 'pin') {
    const remaining = num(body.remainingAttempts);
    return remaining == null ? { kind: 'wrong_pin' } : { kind: 'wrong_pin', remainingAttempts: remaining };
  }
  if (status === 401 && door === 'totp') {
    return /expired|start again/i.test(error) ? { kind: 'challenge_expired' } : { kind: 'wrong_code' };
  }
  return { kind: 'other', status, message: str(body.message) ?? (error || `Sign-in failed (${status})`) };
}

/** "45 s", "15 min", "1 h 5 min". */
export function formatWait(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Where an admin lifts a PIN lock (#6549: POS card › Unlock PIN sign-in). */
export const ADMIN_UNLOCK_PATH = 'Team › your name › POS › Unlock PIN sign-in';

/** The 429 sentence. Generic unless the server names the locked key: an
 *  admin's Unlock PIN sign-in clears only the person's own keys, so the
 *  generic text must not promise it lifts a tablet or showroom lock. */
export function tooManyMessage(retryAfter: number | null, scope?: LockScope): string {
  const wait = retryAfter != null && retryAfter > 0 ? ` (${formatWait(retryAfter)})` : '';
  if (scope === 'device') return `Too many tries on this tablet. Wait for the countdown${wait}; an admin cannot lift a tablet lock.`;
  if (scope === 'company') return `PIN sign-in is paused for the showroom for a moment. Wait for the countdown${wait}.`;
  if (scope === 'staff' || scope === 'totp' || scope === 'step_up') {
    return `Your account is locked after too many tries. Wait for the countdown${wait}, or ask an admin to unlock it under ${ADMIN_UNLOCK_PATH}.`;
  }
  return `Too many tries. Wait for the countdown${wait}. If only your own account is locked, an admin can unlock it under ${ADMIN_UNLOCK_PATH}.`;
}

/** The sentence a salesperson sees for a refusal. */
export function loginFailureMessage(f: LoginFailure): string {
  switch (f.kind) {
    case 'device_required':
      return f.code === 'device_not_registered'
        ? 'This tablet is no longer paired. Pair it again to sign in.'
        : 'This tablet is not paired yet. Pair it to sign in.';
    case 'wrong_pin':
      return f.remainingAttempts ? `Wrong PIN — ${f.remainingAttempts} left` : 'Wrong PIN';
    case 'too_many':
      return tooManyMessage(f.retryAfter, f.scope);
    case 'locked':
      return `PIN sign-in is locked for this account. Ask an admin to unlock it (${ADMIN_UNLOCK_PATH}).`;
    case 'unavailable':
      return 'Sign-in is unavailable right now. Try again in a minute.';
    case 'company_mismatch':
      return "This tablet is paired to another company's terminal. Pair it again.";
    case 'disabled':
      return 'This account is disabled. Ask an admin.';
    case 'not_pos_role':
      return 'This account cannot sign in to the POS with a PIN. Use Email sign-in.';
    case 'challenge_expired':
      return 'The sign-in timed out. Start again.';
    case 'wrong_code':
      return "That code didn't match. Use the current code from your authenticator app, or a backup code.";
    case 'network':
      return 'No connection to the ERP. Check the Wi-Fi and try again.';
    case 'other':
      return f.message;
  }
}

async function post(url: string, payload: unknown, headers: Record<string, string>): Promise<{ status: number; body: Body } | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as Body;
    return { status: res.status, body: body && typeof body === 'object' ? body : {} };
  } catch {
    return null;
  }
}

function success(status: number, body: Body, door: 'pin' | 'totp' | 'password', fallbackStaffId: string | null): LoginOutcome {
  if (status < 200 || status >= 300) return { ok: false, failure: classifyFailure(status, body, door) };
  const staffId = str(body.staffId) ?? fallbackStaffId;
  if (body.totp_required === true) {
    const challenge = str(body.challenge);
    return challenge
      ? { ok: 'totp', challenge, staffId }
      : { ok: false, failure: { kind: 'other', status, message: 'Two-factor sign-in could not start. Try again.' } };
  }
  const token = str(body.token);
  if (!token) return { ok: false, failure: { kind: 'other', status, message: 'session_issue_failed' } };
  return { ok: true, token, staffId };
}

/** POST /api/pos/pin-login with the tablet's device key and company header. */
export async function requestPinLogin(root: string, companyId: string, staffId: string, pin: string): Promise<LoginOutcome> {
  const url = `${root}/pos/pin-login`;
  const r = await post(url, { staffId, pin }, { 'X-Company-Id': companyId, ...posDeviceHeaders(url) });
  if (!r) return { ok: false, failure: { kind: 'network' } };
  return success(r.status, r.body, 'pin', staffId);
}

/** POST /api/auth/login (email + password). */
export async function requestPasswordLogin(root: string, companyId: string, email: string, password: string): Promise<LoginOutcome> {
  const r = await post(`${root}/auth/login`, { email, password }, { 'X-Company-Id': companyId });
  if (!r) return { ok: false, failure: { kind: 'network' } };
  return success(r.status, r.body, 'password', null);
}

/** POST /api/auth/totp/login — finishes a `totp_required` challenge from either door. */
export async function requestTotpLogin(root: string, challenge: string, code: string): Promise<LoginOutcome> {
  const r = await post(`${root}/auth/totp/login`, { challenge, code: code.trim() }, {});
  if (!r) return { ok: false, failure: { kind: 'network' } };
  return success(r.status, r.body, 'totp', null);
}
