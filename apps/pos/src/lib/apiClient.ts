// ----------------------------------------------------------------------------
// The ONE place the POS talks to its backend API.
//
// Every query module used to declare its own `authedFetch` + `API_URL`. Those
// copies drifted into 8 different implementations (some missed the FormData /
// multipart guard, some threw on an empty 204 body, some had no API_URL check).
// This module is the single, correct superset — and the SEAM that the P4/P5
// backend swap (POS -> Houzs) flips in ONE place instead of across ~30 files.
//
// TWO TARGETS, selected at build time by `VITE_BACKEND_TARGET`:
//   · '2990' (DEFAULT, unset === '2990') — the original path. base = VITE_API_URL,
//     bearer = the Supabase session access_token. Byte-identical to before.
//   · 'houzs' — base = VITE_HOUZS_API_URL (…/api/scm), bearer = the Houzs POS
//     session token from houzsSession.ts, and EVERY request carries
//     `X-Company-Id` (default '2', the 2990-mirrored company). The header is
//     MANDATORY on Houzs: without it companyContext falls back to the login
//     hostname and a POS request on the Houzs host resolves to company 1 (HOUZS)
//     — i.e. the WRONG catalogue, silently (verified 2026-07-18).
//
// Nothing changes for anyone until VITE_BACKEND_TARGET is set to 'houzs' (staging
// first, then the timed prod cutover). The 'houzs' branch is dark until then.
// ----------------------------------------------------------------------------

import { supabase } from './supabase';
import { clearHouzsSessionPass, getHouzsSessionPass, getHouzsToken, setHouzsSessionPass } from './houzsSession';
import { noteRefusal } from './houzs-refused';
import { posDeviceHeaders } from './pos-device';

const ENV = import.meta.env as Record<string, string | undefined>;

/** 'houzs' once the cutover flips; '2990' (the original backend) until then. */
const TARGET: '2990' | 'houzs' = ENV.VITE_BACKEND_TARGET === 'houzs' ? 'houzs' : '2990';

/** True on the Houzs target. Exported for the few pre-auth callers that must
 *  branch on it (e.g. the pin-login staff picker, which hits /api/pos, not the
 *  authed /api/scm seam). */
export const IS_HOUZS = TARGET === 'houzs';

/** The 2990-mirrored company on Houzs. `companies.id` = 2; the code '2990' also
 *  resolves, but the numeric id is what companyContext validates first. */
export const HOUZS_COMPANY_ID = ENV.VITE_HOUZS_COMPANY_ID ?? '2';

/** The Houzs /api ROOT — for the PRE-AUTH /api/pos + /api/auth routes that sit
 *  OUTSIDE the /api/scm sub-app VITE_HOUZS_API_URL points at. Strips a trailing
 *  /scm; VITE_HOUZS_POS_URL overrides. Mirrors auth.tsx's private houzsApiRoot;
 *  only meaningful on the houzs target. */
export function houzsApiRoot(): string | undefined {
  const explicit = ENV.VITE_HOUZS_POS_URL;
  if (explicit) return explicit;
  const scm = ENV.VITE_HOUZS_API_URL;
  return scm ? scm.replace(/\/scm$/, '') : undefined;
}

/** API base for the active target. On '2990' this is the same VITE_API_URL every
 *  query module used before; on 'houzs' it is the Houzs SCM sub-app base. */
export const API_URL: string | undefined = TARGET === 'houzs' ? ENV.VITE_HOUZS_API_URL : ENV.VITE_API_URL;

if (!API_URL) {
  // Fail loud at import time — same posture as the old per-file copies.
  // eslint-disable-next-line no-console
  console.warn(`[apiClient] API base is not set for target '${TARGET}'`);
}

/** Base for the AUTHED /pos routes (verify-pin, set-pin). On Houzs those live at
 *  /api/pos — OUTSIDE the /api/scm base `API_URL` points at — so use the /api
 *  root (houzsApiRoot); on 2990 everything is under the one flat `API_URL`. Pass
 *  this as authedFetchRaw's `baseOverride`. (pin-login/sales-staff are pre-auth
 *  and already handled via houzsApiRoot in auth.tsx.) */
export function posApiBase(): string | undefined {
  return IS_HOUZS ? houzsApiRoot() : API_URL;
}

/** The bearer token for the active target: Houzs POS session token on 'houzs',
 *  the Supabase session access_token on '2990'. Returns null when not signed in.
 *
 *  EXPORTED for the one caller that must talk to 2990's API while holding a
 *  HOUZS session — the OPEX Commission scheme (lib/commission-api.ts). It cannot
 *  use authedFetchRaw's baseOverride: that stamps X-Company-Id on the Houzs
 *  target, and 2990's CORS allowHeaders is ['authorization', 'content-type',
 *  'x-client-info'] — the PREFLIGHT fails and the browser reports a generic
 *  network error. Same trap campaign-promo-queries.ts documents. */
export async function bearerToken(): Promise<string | null> {
  if (TARGET === 'houzs') return getHouzsToken();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Headers every Houzs request must carry beyond auth + content-type. Empty on
 *  the 2990 path. */
function targetHeaders(): Record<string, string> {
  return TARGET === 'houzs' ? { 'X-Company-Id': HOUZS_COMPANY_ID } : {};
}

/** The signed pass belongs only to the configured Houzs origin. Cross-origin
 *  base overrides (including 2990's API) must neither receive nor replace it. */
function sessionPassOrigin(url: string): string | null {
  if (!IS_HOUZS || !API_URL) return null;
  try {
    const target = new URL(url);
    const trusted = new URL(API_URL);
    return target.origin === trusted.origin ? trusted.origin : null;
  } catch {
    return null;
  }
}

/**
 * Low-level authed fetch: attaches the active target's bearer + mandatory
 * headers (X-Company-Id on Houzs) and returns the raw Response WITHOUT throwing
 * on a non-2xx status. Use this when the caller needs the response body on an
 * error (e.g. PIN-verify's remainingAttempts, the SO action foot-strip's
 * SoApiError) or the raw Response — i.e. the cases `authedFetch<T>` can't serve
 * because it collapses errors into a thrown string. This is the ONE place the
 * token + company header are sourced, so ported callers keep a single seam.
 *
 * - Throws `not_authenticated` when there is no token (same posture as before),
 *   and throws when the API base is unset. Everything else (status handling) is
 *   the caller's job.
 * - content-type: application/json is stamped ONLY for string bodies. FormData
 *   (multipart photo upload) must keep the browser's boundary-aware header —
 *   overriding it breaks the multipart parse on the Worker (PR #98).
 */
export async function authedFetchRaw(path: string, init?: RequestInit, baseOverride?: string): Promise<Response> {
  const base = baseOverride ?? API_URL;
  if (!base) throw new Error(`API base is not set for target '${TARGET}'`);
  const token = await bearerToken();
  if (!token) throw new Error('not_authenticated');
  const url = `${base}${path}`;
  const passOrigin = sessionPassOrigin(url);
  const pass = passOrigin ? getHouzsSessionPass(token, passOrigin) : null;
  const isStringBody = typeof init?.body === 'string';
  const headers = new Headers(init?.headers);
  // This credential is owned by the session store, including when a caller
  // supplies a Headers object or uses different casing for a base override.
  headers.delete('X-Session-Pass');
  for (const [name, value] of Object.entries(targetHeaders())) headers.set(name, value);
  // The paired tablet's device key rides on every /api/pos + /api/pos-device
  // call to the ERP origin it was issued by (Houzs ERP #6549). Nothing else
  // gets it; an unpaired tablet simply sends none (pos-device.ts).
  if (IS_HOUZS) for (const [name, value] of Object.entries(posDeviceHeaders(url))) headers.set(name, value);
  headers.set('authorization', `Bearer ${token}`);
  if (pass) headers.set('X-Session-Pass', pass);
  if (isStringBody) headers.set('content-type', 'application/json');
  const res = await fetch(url, {
    /* HTTP cache OFF by default (2026-08-24). Houzs stamps
       `cache-control: private, max-age=60` on the LIST endpoints the POS both
       reads and edits — `GET /mfg-products` (their mfg-products.ts:210, added
       2026-07-24) and `GET /product-models` (:213). TanStack invalidates after
       a write and refetches, but a fetch with the default cache mode is served
       straight from that still-fresh browser copy WITHOUT hitting the network,
       and neither does an F5 — so an edit that DID persist reads back as if it
       never happened. Reported as "填了价钱刷新就不见了": sofa selling prices
       written from the SKU Master grid vanished on reload for a minute.

       Safe to disable wholesale: TanStack Query is already the POS's cache
       layer (staleTime / refetchInterval decide WHEN a request goes out), so
       no-store changes only WHICH copy answers it, not how many are made. It
       also inoculates us against the next route Houzs decides to cache —
       nothing in this repo compiles against theirs, so that lands silently.

       `...init` follows, so a caller that genuinely wants the browser cache can
       still pass its own `cache`. */
    cache: 'no-store',
    ...init,
    // Custom credential headers can survive cross-origin redirects. Our API
    // endpoints respond directly, so refuse a redirect when carrying a pass.
    ...(pass ? { redirect: 'error' as const } : {}),
    headers: Object.fromEntries(headers.entries()),
  });
  if (IS_HOUZS) await noteRefusal(res, url, init?.method ?? 'GET');
  if (passOrigin && (!res.url || sessionPassOrigin(res.url) === passOrigin)) {
    if (res.status === 401 || res.status === 403) {
      clearHouzsSessionPass(token, passOrigin);
    } else if (res.ok) {
      // Expired/revoked passes fall back to normal bearer validation SERVER-side;
      // that response supplies the renewed pass. Never retry or authorize here.
      const renewed = res.headers.get('X-Session-Pass');
      if (renewed) setHouzsSessionPass(token, passOrigin, renewed);
    }
  }
  return res;
}

/**
 * Fetch an API path against the active backend with the caller's bearer attached.
 *
 * - content-type: application/json is stamped ONLY for string bodies. FormData
 *   (multipart photo upload) must keep the browser's boundary-aware header —
 *   overriding it breaks the multipart parse on the Worker (PR #98).
 * - 204 and empty bodies resolve to `undefined` so `authedFetch<void>` callers
 *   (DELETE etc.) succeed instead of throwing on `JSON.parse('')` (PR #98).
 * - `asSent` gets the answer's own text, for whoever keeps it (last-answer.ts).
 */
export async function authedFetch<T>(path: string, init?: RequestInit, baseOverride?: string, asSent?: (text: string) => void): Promise<T> {
  const res = await authedFetchRaw(path, init, baseOverride);
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.stringify(await res.json()); } catch { detail = await res.text(); }
    throw new Error(`${res.status} ${res.statusText}: ${detail}`);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  const answer = JSON.parse(text) as T;
  asSent?.(text);
  return answer;
}
