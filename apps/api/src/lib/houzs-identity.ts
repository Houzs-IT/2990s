// ----------------------------------------------------------------------------
// Who is calling, when the caller holds a HOUZS session.
//
// ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
// Since the 2026-07-21 cutover the POS authenticates against HouzsERP and holds
// only a Houzs-minted token. 2990 and Houzs do not share an identity space
// (2990 keys on auth.users.id, Houzs on its own users table), so `supabaseAuth`
// answers a flat 401 to every POS request. Until now the one route that had to
// accept a POS caller — campaign-promos — solved it by gating on the `Origin`
// header and running everything on the service-role client, and its own header
// is explicit about the cost:
//
//     "It does NOT stop anyone with curl … Do not build anything financially
//      load-bearing on top of it in the meantime."
//
// COMMISSION RATES ARE FINANCIALLY LOAD-BEARING. An Origin header is set by a
// browser and trivially forged by anything else, so gating the payroll config on
// it would mean anyone who can run curl can set the base rate to 100%. That is a
// different class of thing from burning voucher stock.
//
// ── WHAT THIS DOES INSTEAD ──────────────────────────────────────────────────
// Ask Houzs. The caller's own bearer is replayed to Houzs's `/auth/me`; if Houzs
// recognises the session it answers with the real user and their permission
// keys, and we gate on those. No shared secret, no token exchange, no second
// user directory to keep in step — Houzs is already the identity provider for
// every one of these callers, so it is also the right thing to ask.
//
// The cost is one subrequest per authenticated call. Worth it: the alternative
// is an unauthenticated payroll surface.
//
// ── WHAT IT DOES NOT DO ─────────────────────────────────────────────────────
// It does not cache. A permission revoked in Houzs's Team > Positions screen
// must take effect on the next request, not after a TTL — this is the gate on
// every colleague's salary. If the round trip ever becomes a problem, cache the
// NEGATIVE answer, never the positive one.
//
// It does not fall back. A Houzs outage means "cannot establish who is calling",
// which is a 503, not a pass. Failing open on an identity check is how a gate
// stops being a gate.
//
// ── THE ONE CALLER HOUZS IS NOT ASKED ABOUT ─────────────────────────────────
// The AI Connector (lib/ai-tools.ts) does its work through these same routes, as
// the person who connected the app, so what the screens refuse the AI is refused
// too. It has no Houzs session to replay. It marks the Request it builds itself
// (`actingFor`) and `callerOf` reads the mark. The mark is on the object, inside
// this Worker: no header, token or body from outside can set it.
// ----------------------------------------------------------------------------

import type { Env } from '../env';

export interface HouzsCaller {
  /** Houzs `users.id` (integer). Identity for audit stamps. */
  userId: number;
  name: string;
  email: string;
  /** Flat permission keys, including the `*` wildcard held by Owner / IT Admin. */
  permissions: string[];
  /** Houzs's RESOLVED answers (`user.capabilities`). A missing key means "not
   *  answered" (an older Houzs build), never "denied" — read it tri-state. */
  capabilities: Record<string, boolean>;
  /** `user.scm_config_writer` — Houzs's own answer to "may this person write SCM
   *  master data", strictly `=== true` (an older build answers undefined). */
  scmConfigWriter: boolean;
  /** `user.position_name` — the member's Title as Houzs shows it, or null. */
  positionName: string | null;
  /** The session itself. Absent for the AI Connector's own calls: they have none. */
  session?: {
    /** null: signed in with email and password. 'pos': with a PIN. Anything else is a
     *  session for one purpose only (a driver's, or to change a password). */
    origin: string | null;
    /** A Super Admin using "view as" on this member. */
    viewedAs: boolean;
    /** When this member last signed in with email and password, on any device. */
    emailSignInAt: number | null;
  };
}

/** GET / read config, profiles, item-KPI, override levels, payout periods. */
export const HR_READ = 'scm.hr.read';
/** Every write: rates, thresholds, profiles, KPI rules, closing a period. */
export const HR_MANAGE = 'scm.hr.manage';
/** Placing an order in another salesperson's name. */
export const SO_FOR_OTHERS = 'scm.so.attribute_other';
/** Taking an order that has proceeded back to "Order placed". */
export const SO_DATE_OFF = 'scm.so.remove_processing_date';

/** Byte-for-byte the rule Houzs applies (services/permissions.ts): the wildcard,
 *  or an EXACT match. No prefix matching — `scm.hr` does not imply
 *  `scm.hr.manage` over there, and inventing that here would silently widen a
 *  payroll gate. */
export const callerHas = (caller: HouzsCaller | null, required: string): boolean =>
  !!caller && (caller.permissions.includes('*') || caller.permissions.includes(required));

/** The bearer token on this request, or null. */
export const bearerOf = (req: { header: (k: string) => string | undefined }): string | null => {
  const h = req.header('authorization') ?? req.header('Authorization') ?? '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() || null : null;
};

export type IdentityResult =
  | { ok: true; caller: HouzsCaller }
  /** The token is absent or Houzs does not recognise it. */
  | { ok: false; status: 401; reason: string }
  /** Houzs could not be reached, or is not configured. Not the caller's fault,
   *  and NOT a pass. */
  | { ok: false; status: 503; reason: string };

const acting = new WeakMap<Request, HouzsCaller>();

/** Mark a request this Worker makes to its own routes as this person's. */
export const actingFor = (req: Request, caller: HouzsCaller): Request => {
  acting.set(req, caller);
  return req;
};

/** Who is behind a request to one of our routes. */
export const callerOf = async (
  c: { req: { raw: Request; header: (k: string) => string | undefined }; env: Env },
): Promise<IdentityResult> => {
  const caller = acting.get(c.req.raw);
  return caller ? { ok: true, caller } : resolveHouzsCaller(bearerOf(c.req), c.env.HOUZS_API_ROOT, c.env.HOUZS_COMPANY_ID);
};

/**
 * Resolve the Houzs caller behind this request.
 *
 * `apiRoot` is the Houzs `/api` root (e.g. https://erp.houzscentury.com/api) —
 * the root, not the `/scm` sub-app, because `/auth/me` sits outside it.
 */
export async function resolveHouzsCaller(
  token: string | null,
  apiRoot: string | undefined,
  companyId: string | undefined,
): Promise<IdentityResult> {
  if (!apiRoot) {
    return { ok: false, status: 503, reason: 'HOUZS_API_ROOT is not configured on this Worker' };
  }
  if (!token) return { ok: false, status: 401, reason: 'no bearer token' };

  let res: Response;
  try {
    res = await fetch(`${apiRoot.replace(/\/$/, '')}/auth/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
        // /auth/me is company-agnostic; sent for consistency with every other
        // call the POS makes, and harmless if absent.
        ...(companyId ? { 'X-Company-Id': companyId } : {}),
      },
    });
  } catch (e) {
    return {
      ok: false, status: 503,
      reason: `could not reach Houzs to verify the session: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  // 401/403 from Houzs is a real answer about this token: not authenticated.
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: 401, reason: 'Houzs did not recognise this session' };
  }
  // Anything else non-OK is Houzs having a problem, not a verdict on the caller.
  if (!res.ok) {
    return { ok: false, status: 503, reason: `Houzs /auth/me answered ${res.status}` };
  }

  let body: {
    user?: {
      id?: unknown; name?: unknown; email?: unknown; permissions?: unknown;
      capabilities?: unknown; scm_config_writer?: unknown; position_name?: unknown;
      session_origin?: unknown; impersonator?: unknown; last_login_at?: unknown;
    };
  };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    return { ok: false, status: 503, reason: 'Houzs /auth/me returned a body that is not JSON' };
  }

  const u = body.user;
  // Houzs writes this time in UTC, with or without saying so.
  const last = typeof u?.last_login_at === 'string' ? u.last_login_at.replace(' ', 'T') : '';
  const emailSignInAt = Date.parse(/(Z|[+-]\d\d(:?\d\d)?)$/.test(last) ? last : `${last}Z`);
  if (!u || typeof u.id !== 'number') {
    return { ok: false, status: 401, reason: 'Houzs returned no user for this session' };
  }
  /* An unreadable permission list is NOT an empty one. Empty means "holds
     nothing", which is a legitimate answer that produces a clean 403 upstream;
     unreadable means we do not know, and guessing "nothing" here would be
     indistinguishable from a real refusal while actually being a Houzs
     contract change. */
  if (!Array.isArray(u.permissions)) {
    return { ok: false, status: 503, reason: 'Houzs returned no permission list for this session' };
  }

  /* Keep only real booleans — anything else reads as "not answered", the same
     direction as a missing key (mirrors the POS's lib/houzs-perms.ts). */
  const capabilities: Record<string, boolean> = {};
  if (u.capabilities && typeof u.capabilities === 'object') {
    for (const [k, v] of Object.entries(u.capabilities as Record<string, unknown>)) {
      if (typeof v === 'boolean') capabilities[k] = v;
    }
  }

  return {
    ok: true,
    caller: {
      userId: u.id,
      name: typeof u.name === 'string' ? u.name : '',
      email: typeof u.email === 'string' ? u.email : '',
      permissions: u.permissions.filter((p): p is string => typeof p === 'string'),
      capabilities,
      scmConfigWriter: u.scm_config_writer === true,
      positionName: typeof u.position_name === 'string' ? u.position_name : null,
      session: {
        origin: u.session_origin == null ? null : String(u.session_origin),
        viewedAs: u.impersonator != null, emailSignInAt: Number.isFinite(emailSignInAt) ? emailSignInAt : null,
      },
    },
  };
}
