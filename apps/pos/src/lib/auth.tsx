import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { detectRecoveryInUrl } from './recovery';
import {
  setHouzsToken,
  clearHouzsToken,
  getHouzsToken,
  getHouzsStaffId,
  setHouzsStaffId,
} from './houzsSession';
import {
  loginFailureMessage,
  requestPasswordLogin,
  requestPinLogin,
  requestTotpLogin,
  type LoginFailure,
  type LoginOutcome,
} from './houzs-login';

const ENV = import.meta.env as Record<string, string | undefined>;

/** 'houzs' once the auth cutover flips; '2990' (the original Supabase auth) until
 *  then. Mirrors apiClient.ts so the login path and the data path agree. */
const TARGET: '2990' | 'houzs' = ENV.VITE_BACKEND_TARGET === 'houzs' ? 'houzs' : '2990';

/** 2990 pin-login base (unchanged). Houzs derives its own base below. */
const API_URL = ENV.VITE_API_URL;

/** The 2990-mirrored company on Houzs (mirrors apiClient's HOUZS_COMPANY_ID).
 *  Sent as X-Company-Id on the login calls so pin-login / email-login resolve
 *  the staff in the RIGHT company instead of falling back to the login hostname
 *  (which on the Houzs host resolves to company 1 = HOUZS — the wrong roster). */
const HOUZS_COMPANY_ID = ENV.VITE_HOUZS_COMPANY_ID ?? '2';

// Base-URL derivation (Houzs): pin-login is at /api/pos and email login at
// /api/auth — NOT under /api/scm where VITE_HOUZS_API_URL points. So derive the
// shared /api root by stripping a trailing /scm from VITE_HOUZS_API_URL.
// VITE_HOUZS_POS_URL (the /api root) overrides the derivation when set.
function houzsApiRoot(): string | undefined {
  const explicit = ENV.VITE_HOUZS_POS_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const scm = ENV.VITE_HOUZS_API_URL;
  if (!scm) return undefined;
  return scm.replace(/\/+$/, '').replace(/\/scm$/, '');
}

/** The minimal user shape BOTH backends populate. On 2990 it is projected from
 *  the Supabase User; on Houzs it is `{ id: staffId }` from the pin-login /
 *  email-login response. Consumers must only read `.id` / `.email`. */
export interface AuthUser {
  id: string;
  email?: string;
}

const toAuthUser = (u: User | null | undefined): AuthUser | null =>
  u ? { id: u.id, email: u.email ?? undefined } : null;

export interface PinLoginResult {
  error: string | null;
  remainingAttempts?: number;
  retryAfter?: number;
  /** Staff-facing sentence for a refusal (Houzs path). */
  message?: string;
  /** What the refusal was (Houzs path): pairing needed, locked, … */
  failure?: LoginFailure;
  /** Set when the member uses 2FA: finish with completeTotp(challenge, code). */
  totpChallenge?: string;
}

export interface SignInResult {
  error: string | null;
  /** Set when the account uses 2FA: finish with completeTotp(challenge, code). */
  totpChallenge?: string;
}

interface AuthState {
  loading: boolean;
  user: AuthUser | null;
  /** Supabase session — 2990 path only; always null on the Houzs path. */
  session: Session | null;
  recovery: boolean;
  /** True when the signed-in user must set a password before using the app
   *  (Supabase invite onboarding, 2990 only). Always false on Houzs — POS is
   *  PIN-primary there and there is no Supabase-metadata onboarding. */
  needsPasswordSetup: boolean;
  clearRecovery: () => void;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  pinLogin: (staffId: string, pin: string) => Promise<PinLoginResult>;
  /** Houzs only: the 2FA step after pin-login or email login answered
   *  `totp_required` (POST /api/auth/totp/login). */
  completeTotp: (challenge: string, code: string) => Promise<PinLoginResult>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  // Password-recovery is a Supabase-only flow. On Houzs it is disabled (POS is
  // PIN-primary) so the flag is hard-forced false there and no recovery hash is
  // ever honoured. On 2990: snapshot the URL hash synchronously before
  // supabase-js (detectSessionInUrl) strips it; the PASSWORD_RECOVERY event
  // below is the backup signal. Guards route any recovery session to
  // /set-password regardless of where Supabase drops the redirect.
  const [recovery, setRecovery] = useState(() =>
    TARGET === 'houzs' ? false : detectRecoveryInUrl(),
  );

  useEffect(() => {
    // ── Houzs path ─────────────────────────────────────────────────────────
    // No Supabase involved: rehydrate the in-memory user from the persisted
    // {token, staffId} record (houzsSession.ts). No auth-state listener — the
    // token store is the single source and only login/logout mutate it.
    if (TARGET === 'houzs') {
      const token = getHouzsToken();
      const staffId = getHouzsStaffId();
      if (token && staffId) setUser({ id: staffId });
      setLoading(false);
      return;
    }

    // ── 2990 path (unchanged Supabase auth) ────────────────────────────────
    let cancelled = false;

    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setSession(data.session);
      setUser(toAuthUser(data.session?.user));
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(newSession);
      setUser(toAuthUser(newSession?.user));
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    if (TARGET === 'houzs') {
      const root = houzsApiRoot();
      if (!root) return { error: 'VITE_HOUZS_API_URL is not set' };
      const out = await requestPasswordLogin(root, HOUZS_COMPANY_ID, email, password);
      if (out.ok === 'totp') return { error: null, totpChallenge: out.challenge };
      if (!out.ok) return { error: loginFailureMessage(out.failure) };
      // Identity: the POS keys everything (staff lookup, cart-sync) on user.id =
      // scm.staff.id. The Houzs login returns it as staffId (Houzs-ERP#1001) —
      // the old FLAGged fallback chain (userId/id) could only ever inject the
      // WRONG key (an integer user id) into the staff-keyed stores, and the ''
      // default was a silent half-login: token minted, app unusable, next
      // reload dead-ends on the sales-only PIN LockScreen (the post-flip
      // owner/ops lockout of 2026-07-22). Fail LOUD instead.
      const id = out.staffId ?? '';
      if (!id) return { error: 'no_staff_identity' };
      setHouzsToken(out.token);
      setHouzsStaffId(id);
      setUser({ id, email });
      return { error: null };
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? error.message : null };
  };

  const pinLogin = async (staffId: string, pin: string): Promise<PinLoginResult> => {
    if (TARGET === 'houzs') {
      const root = houzsApiRoot();
      if (!root) return { error: 'VITE_HOUZS_API_URL is not set' };
      // Carries X-POS-Device when this tablet is paired (pos-device.ts). The
      // backend without #6549 ignores it; with #6549 an unpaired tablet gets
      // 401 device_token_required and the LockScreen offers pairing.
      return adoptHouzsOutcome(await requestPinLogin(root, HOUZS_COMPANY_ID, staffId, pin), staffId);
    }

    // ── 2990 path (unchanged) ───────────────────────────────────────────────
    if (!API_URL) return { error: 'VITE_API_URL is not set' };
    const res = await fetch(`${API_URL}/pos/pin-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staffId, pin }),
    });
    const body = await res.json().catch(() => ({})) as {
      error?: string; remainingAttempts?: number; retryAfter?: number;
      tokenHash?: string; email?: string;
    };
    if (!res.ok) {
      return {
        error: body.error ?? `pin_login_failed_${res.status}`,
        remainingAttempts: body.remainingAttempts,
        retryAfter: body.retryAfter,
      };
    }
    if (!body.tokenHash || !body.email) {
      return { error: 'session_issue_failed' };
    }
    // Use token_hash flow — body.tokenHash is the hashed_token from
    // admin.generateLink. The plain `token` field expects a 6-digit OTP code,
    // not the hash, which is why the previous version returned
    // "Token has expired or is invalid".
    const { error: otpErr } = await supabase.auth.verifyOtp({
      token_hash: body.tokenHash,
      type: 'magiclink',
    });
    return { error: otpErr?.message ?? null };
  };

  const completeTotp = async (challenge: string, code: string): Promise<PinLoginResult> => {
    const root = houzsApiRoot();
    if (TARGET !== 'houzs' || !root) return { error: 'totp_unavailable' };
    return adoptHouzsOutcome(await requestTotpLogin(root, challenge, code), null);
  };

  /** Store a Houzs session (staffId echoed by the server is authoritative,
   *  else the one we sent: same scm.staff.id space) or report the refusal. */
  const adoptHouzsOutcome = (out: LoginOutcome, sentStaffId: string | null): PinLoginResult => {
    if (out.ok === 'totp') return { error: null, totpChallenge: out.challenge };
    if (!out.ok) {
      const f = out.failure;
      return {
        error: f.kind,
        failure: f,
        message: loginFailureMessage(f),
        retryAfter: f.kind === 'too_many' ? f.retryAfter ?? undefined : undefined,
        remainingAttempts: f.kind === 'wrong_pin' ? f.remainingAttempts : undefined,
      };
    }
    const id = out.staffId ?? sentStaffId;
    if (!id) return { error: 'no_staff_identity', message: 'This account has no staff record. Ask an admin.' };
    setHouzsToken(out.token);
    setHouzsStaffId(id);
    setUser({ id });
    return { error: null };
  };

  const signOut = async () => {
    if (TARGET === 'houzs') {
      clearHouzsToken();
      setUser(null);
      return;
    }
    await supabase.auth.signOut();
  };

  const clearRecovery = () => setRecovery(false);

  // 2990: the Supabase invite metadata flag drives the first-time SetPassword
  // redirect. Houzs has no such metadata → never pending.
  const needsPasswordSetup =
    TARGET === 'houzs'
      ? false
      : session?.user?.user_metadata?.password_set === false;

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        session,
        recovery,
        needsPasswordSetup,
        clearRecovery,
        signIn,
        pinLogin,
        completeTotp,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthState => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
};
