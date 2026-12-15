// ----------------------------------------------------------------------------
// Own POS PIN change on Houzs: POST /api/pos/set-pin.
//
// Houzs ERP PR #6549 (backend/src/routes/pos.ts `set-pin`) wants proof:
//   { pin, current_pin }                                 the usual case
//   { pin, confirm_password, confirm_code? }             no PIN set yet / forgot it
// Answers:
//   200 { ok: true }
//   428 { error: 'step_up_required', needs_code }        password (+ 2FA code) wanted
//   401 { error: 'bad_pin' }                             current PIN wrong
//   422 { error: 'step_up_failed' }                      password or code wrong
//   429 { error: 'too_many_attempts', retryAfter? }      locked
//   503 pin_check_unavailable | step_up_unavailable      try later
//   403 impersonation_not_allowed
// The production backend without #6549 takes { pin } and ignores the rest, so
// sending the proof is harmless there.
// ----------------------------------------------------------------------------

import { authedFetchRaw, posApiBase } from './apiClient';
import { ADMIN_UNLOCK_PATH, formatWait } from './houzs-login';

export type PinProof =
  | { mode: 'current_pin'; currentPin: string }
  | { mode: 'password'; password: string; code?: string };

export type SetPinOutcome =
  | { ok: true }
  | { ok: false; kind: 'step_up'; needsCode: boolean; message: string }
  | { ok: false; kind: 'refused'; message: string };

export function setPinBody(pin: string, proof: PinProof): Record<string, string> {
  if (proof.mode === 'current_pin') return { pin, current_pin: proof.currentPin };
  const body: Record<string, string> = { pin, confirm_password: proof.password };
  if (proof.code?.trim()) body.confirm_code = proof.code.trim();
  return body;
}

type Body = { error?: unknown; message?: unknown; needs_code?: unknown; retryAfter?: unknown };

export function interpretSetPin(status: number, body: Body, proof: PinProof): SetPinOutcome {
  if (status >= 200 && status < 300) return { ok: true };
  const error = typeof body.error === 'string' ? body.error : '';
  const refused = (message: string): SetPinOutcome => ({ ok: false, kind: 'refused', message });
  if (status === 428) {
    const needsCode = body.needs_code === true;
    return {
      ok: false,
      kind: 'step_up',
      needsCode,
      message: proof.mode === 'current_pin'
        ? `You have no PIN yet, so confirm with your Houzs ERP password${needsCode ? ' and 2FA code' : ''}.`
        : needsCode ? 'Enter the code from your authenticator app too.' : 'Enter your Houzs ERP password.',
    };
  }
  if (status === 401 && error === 'bad_pin') return refused('Your current PIN is wrong.');
  if (status === 422) return refused('Your password or 2FA code is not correct.');
  if (status === 429) {
    const wait = typeof body.retryAfter === 'number' && body.retryAfter > 0 ? formatWait(body.retryAfter) : 'a few minutes';
    return refused(`Locked after too many tries. Try again in ${wait}. If it stays locked, ask an admin to unlock it (${ADMIN_UNLOCK_PATH}).`);
  }
  if (status === 423) return refused(`PIN changes are locked for this account. Ask an admin to unlock it (${ADMIN_UNLOCK_PATH}).`);
  if (status === 503) return refused('PIN checks are unavailable right now. Try again in a minute.');
  if (status === 403 && error === 'impersonation_not_allowed') return refused('Sign in as yourself to change your PIN.');
  if (status === 400 && error === 'no_staff_row') return refused('This account has no staff record. Ask an admin.');
  if (status === 400 && error === 'pin_invalid') return refused('PIN must be 6 digits.');
  const detail = typeof body.message === 'string' ? body.message : error;
  return refused(`Could not update PIN (${status})${detail ? `: ${detail}` : ''}`);
}

/** POST /api/pos/set-pin with the proof. Throws only when there is no session. */
export async function submitPinChange(pin: string, proof: PinProof): Promise<SetPinOutcome> {
  const res = await authedFetchRaw('/pos/set-pin', { method: 'POST', body: JSON.stringify(setPinBody(pin, proof)) }, posApiBase());
  const body = (await res.json().catch(() => ({}))) as Body;
  return interpretSetPin(res.status, body && typeof body === 'object' ? body : {}, proof);
}
