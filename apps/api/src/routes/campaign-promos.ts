// ----------------------------------------------------------------------------
// /campaign-promos — fixed-value marketing vouchers (migration 0212).
//
// ── AUTHORIZATION (security audit 2026-12-15, S2990-01) ─────────────────────
// This route used to be gated on the `Origin` header alone, and the old header
// here said so plainly: "anyone who can forge a header can create campaigns and
// drain voucher stock". That was confirmed live — a forged Origin read every
// campaign and the redemption ledger. A campaign's `valueCenti` becomes a real
// discount on a Houzs order, so this is financially load-bearing.
//
// `Origin` is NOT an authorization signal and is no longer consulted here. The
// gate is the one commission.ts and marketing.ts already use: the caller's own
// HOUZS bearer is replayed to Houzs `/auth/me` (lib/houzs-identity.ts), and
// every handler answers only to a session Houzs recognises:
//
//   · any verified Houzs session — list campaigns, read the (masked) ledger,
//     claim / confirm a voucher, release a still-RESERVED claim (the cart's
//     own rollback when the Houzs order fails);
//   · a campaign ADMIN (see canAdministerCampaigns) — create or edit a
//     campaign, and release an APPLIED redemption (the ledger's Release
//     button, which returns stock that was really spent).
//
// No Houzs → 503, never a pass (houzs-identity.ts: failing open on an identity
// check is how a gate stops being a gate).
//
// Everything still runs on the SERVICE-ROLE client, because no RLS policy can
// see a Houzs identity — so `toWire` and the zod schemas remain the only things
// between these tables and the caller. Whitelist columns; never spread a row.
// ----------------------------------------------------------------------------
import { Hono, type Context } from 'hono';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { SALES_VIEW_ALL_CAP } from '@2990s/shared/marketing-access';
import { bearerOf, resolveHouzsCaller, houzsCompanyMembership, type HouzsCaller } from '../lib/houzs-identity';
import type { Env, Variables } from '../env';

export const campaignPromos = new Hono<{ Bindings: Env; Variables: Variables }>();

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

/** May this caller create / edit campaigns and release SPENT vouchers?
 *
 *  The same people the POS shows the editable Campaign Promos tab to
 *  (Products.tsx useProductsMode → 'full'): Owner / IT Admin (`*`), anyone Houzs
 *  resolves as an SCM config writer, or a director (the `scm.sales.viewAll`
 *  capability — the server-side fact behind the POS's sales_director role,
 *  which the server cannot see directly). */
export const canAdministerCampaigns = (caller: HouzsCaller): boolean =>
  caller.permissions.includes('*')
  || caller.scmConfigWriter
  || caller.capabilities[SALES_VIEW_ALL_CAP] === true;

type Gate = { ok: true; caller: HouzsCaller } | { ok: false; res: Response };

/** Resolve the Houzs caller; optionally require campaign-admin rights. */
async function gate(c: Ctx, need: 'member' | 'admin'): Promise<Gate> {
  const token = bearerOf(c.req);
  const r = await resolveHouzsCaller(token, c.env.HOUZS_API_ROOT, c.env.HOUZS_COMPANY_ID);
  if (!r.ok) return { ok: false, res: c.json({ error: 'unauthenticated', reason: r.reason }, r.status) };
  /* /auth/me is company-agnostic, so a valid session is not yet a 2990 member
     (review of #890, S4). Require a grant for HOUZS_COMPANY_ID. */
  const membership = await houzsCompanyMembership(token as string, c.env.HOUZS_API_ROOT as string, c.env.HOUZS_COMPANY_ID);
  if (membership === 'unknown') {
    return { ok: false, res: c.json({ error: 'unavailable', reason: 'could not confirm company membership' }, 503) };
  }
  if (membership === 'not_member') {
    return { ok: false, res: c.json({ error: 'forbidden', reason: 'not_a_2990_member' }, 403) };
  }
  if (need === 'admin' && !canAdministerCampaigns(r.caller)) {
    return { ok: false, res: c.json({ error: 'forbidden', reason: 'campaign_admin_only' }, 403) };
  }
  return { ok: true, caller: r.caller };
}

const admin = (c: Ctx): SupabaseClient =>
  createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/* Wire shape. Columns are whitelisted rather than spread — the service-role
   client bypasses RLS, so this function is the only thing standing between the
   table and the internet. `remaining` is derived so callers never have to do
   the subtraction (and can't get it wrong). */
const toWire = (r: Record<string, unknown>) => ({
  id:              String(r.id),
  name:            String(r.name ?? ''),
  valueCenti:      Number(r.value_centi ?? 0),
  stockTotal:      Number(r.stock_total ?? 0),
  stockUsed:       Number(r.stock_used ?? 0),
  remaining:       Math.max(0, Number(r.stock_total ?? 0) - Number(r.stock_used ?? 0)),
  minPurchaseQty:  Number(r.min_purchase_qty ?? 0),
  maxPerOrder:     Number(r.max_per_order ?? 1),
  terms:           String(r.terms ?? ''),
  active:          Boolean(r.active),
  createdAt:       String(r.created_at ?? ''),
  updatedAt:       String(r.updated_at ?? ''),
});

const upsertSchema = z.object({
  name:           z.string().min(1).max(120),
  valueCenti:     z.number().int().positive(),
  stockTotal:     z.number().int().min(0),
  minPurchaseQty: z.number().int().min(0).default(0),
  maxPerOrder:    z.number().int().min(1).default(1),
  terms:          z.string().max(8000).default(''),
  active:         z.boolean().default(false),
});

// ── GET / — list campaigns. ?activeOnly=1 for the cart; admin tab omits it. ──
campaignPromos.get('/', async (c) => {
  const g = await gate(c, 'member');
  if (!g.ok) return g.res;
  const sb = admin(c);
  let q = sb.from('campaign_promos').select('*').order('created_at', { ascending: false });
  if (c.req.query('activeOnly') === '1') q = q.eq('active', true);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ campaigns: (data ?? []).map(toWire) });
});

campaignPromos.post('/', async (c) => {
  const g = await gate(c, 'admin');
  if (!g.ok) return g.res;
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = upsertSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 422);
  }
  const v = parsed.data;
  const { data, error } = await admin(c)
    .from('campaign_promos')
    .insert({
      name: v.name, value_centi: v.valueCenti, stock_total: v.stockTotal,
      min_purchase_qty: v.minPurchaseQty, max_per_order: v.maxPerOrder,
      terms: v.terms, active: v.active,
    })
    .select('*')
    .maybeSingle();
  if (error) return c.json({ error: 'create_failed', reason: error.message }, 500);
  return c.json({ campaign: toWire((data ?? {}) as Record<string, unknown>) }, 201);
});

/* PATCH — partial. stock_used is deliberately NOT patchable: the ledger is the
   only thing allowed to move it, so a stray edit can't silently un-spend
   vouchers that were really issued. Replenish by RAISING stockTotal. */
campaignPromos.patch('/:id', async (c) => {
  const g = await gate(c, 'admin');
  if (!g.ok) return g.res;
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = upsertSchema.partial().safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 422);
  }
  const v = parsed.data;
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (v.name           !== undefined) patch.name             = v.name;
  if (v.valueCenti     !== undefined) patch.value_centi      = v.valueCenti;
  if (v.stockTotal     !== undefined) patch.stock_total      = v.stockTotal;
  if (v.minPurchaseQty !== undefined) patch.min_purchase_qty = v.minPurchaseQty;
  if (v.maxPerOrder    !== undefined) patch.max_per_order    = v.maxPerOrder;
  if (v.terms          !== undefined) patch.terms            = v.terms;
  if (v.active         !== undefined) patch.active           = v.active;

  const { data, error } = await admin(c)
    .from('campaign_promos').update(patch).eq('id', c.req.param('id')).select('*').maybeSingle();
  if (error) {
    // 0212's CHECK (stock_used <= stock_total) fires when someone tries to cut
    // stock below what has already gone out. That's a refusal, not a bug.
    const conflict = /campaign_promos_stock_sane/.test(error.message);
    return c.json(
      { error: conflict ? 'stock_below_used' : 'update_failed', reason: error.message },
      conflict ? 409 : 500,
    );
  }
  if (!data) return c.json({ error: 'not_found' }, 404);
  return c.json({ campaign: toWire(data as Record<string, unknown>) });
});

/* POST /:id/claim — reserve one voucher. Delegates to claim_campaign_promo(),
   where the stock re-check and the increment are ONE statement, so two
   salespeople cannot both take the last one. Returns 409 when sold out or
   inactive — callers MUST treat that as a refusal and not apply the discount.

   This is phase 1 of two. The order goes to Houzs next; call /confirm on
   success or /release on failure. A row left RESERVED is a claim whose order
   never landed — sweep those, don't assume they were spent. */
campaignPromos.post('/:id/claim', async (c) => {
  const g = await gate(c, 'member');
  if (!g.ok) return g.res;
  let body: Record<string, unknown> = {};
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { /* body optional */ }

  const { data, error } = await admin(c).rpc('claim_campaign_promo', {
    p_campaign_id:      c.req.param('id'),
    p_applied_centi:    Math.max(0, Math.trunc(Number(body.appliedCenti ?? 0))),
    /* Both identity fields come from the verified Houzs session, never the
       request body (S2990-01; review of #890, S4). redeemed_by is the Houzs
       users.id, prefixed so it can never be mistaken for a 2990 staff uuid
       (the column is TEXT for exactly this — see 0212). */
    p_redeemed_by:      `houzs:${g.caller.userId}`,
    p_redeemed_by_name: g.caller.name || null,
  });
  if (error) {
    if (/campaign_unavailable/.test(error.message)) {
      return c.json({ error: 'campaign_unavailable', reason: 'sold out or inactive' }, 409);
    }
    return c.json({ error: 'claim_failed', reason: error.message }, 500);
  }
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!row) return c.json({ error: 'claim_failed', reason: 'no row returned' }, 500);
  return c.json({
    redemptionId:  String(row.id),
    appliedCenti:  Number(row.applied_centi ?? 0),
    termsSnapshot: String(row.terms_snapshot ?? ''),
  }, 201);
});

/* POST /redemptions/:id/confirm — phase 2. Stamp the Houzs doc no + customer
   snapshot once the order actually landed. Customer details are copied rather
   than referenced because that record lives in Houzs; there is nothing here to
   join to, and copying is what removes the sales team's manual matching. */
campaignPromos.post('/redemptions/:id/confirm', async (c) => {
  const g = await gate(c, 'member');
  if (!g.ok) return g.res;
  let body: Record<string, unknown> = {};
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { /* optional */ }
  const soDocNo = String(body.soDocNo ?? '').trim();
  if (!soDocNo) return c.json({ error: 'so_doc_no_required' }, 400);

  const { data, error } = await admin(c)
    .from('campaign_promo_redemptions')
    .update({
      status: 'APPLIED',
      so_doc_no: soDocNo,
      customer_name:  body.customerName  ? String(body.customerName)  : null,
      customer_phone: body.customerPhone ? String(body.customerPhone) : null,
      /* applied_centi is deliberately NOT settable here. It is fixed at claim
         time, where claim_campaign_promo() clamps it to the campaign's own
         value_centi — one enforcement point instead of two. The POS already
         knows the final figure before it claims (it runs the split first, then
         claims, then submits), and Houzs's drift gate stops the order total
         from silently differing. Accepting it again here would reopen the cap with
         no campaign row in hand to check against. */
      updated_at: new Date().toISOString(),
    })
    .eq('id', c.req.param('id'))
    .eq('status', 'RESERVED')   // never resurrect a RELEASED claim
    .select('id')
    .maybeSingle();
  if (error) return c.json({ error: 'confirm_failed', reason: error.message }, 500);
  if (!data) return c.json({ error: 'not_reserved', reason: 'already confirmed, released, or unknown' }, 409);
  return c.json({ ok: true });
});

/* POST /redemptions/:id/release — put the voucher back. Idempotent: a row
   already RELEASED returns ok:false rather than refunding stock twice.

   TWO CALLERS, BOTH DELIBERATE:
     · voucher-submit.ts, when the Houzs order fails after the claim.
     · the admin ledger's Release button, by hand.

   ⚠️ There is NO release-on-cancel, and there cannot be one on this side. An
   earlier version of this comment said the flow mirrored `pwpVoucherReleased`;
   it does not. That one lives INSIDE the SO cancel handler
   (mfg-sales-orders.ts:7001), which for POS orders runs in Houzs — and Houzs
   has never heard of campaign_promo_redemptions and has no route back here (no
   sync in either direction since the 2026-07-21 cutover). So a cancelled order
   leaves its row APPLIED and its stock spent until a human releases it. The
   admin ledger says so on screen; don't "fix" it with a client-side hook that
   only fires when the POS happens to be the thing doing the cancelling. */
campaignPromos.post('/redemptions/:id/release', async (c) => {
  const g = await gate(c, 'member');
  if (!g.ok) return g.res;
  let body: Record<string, unknown> = {};
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { /* optional */ }
  /* A RESERVED claim may be released by any signed-in member — that is the
     cart rolling back its own failed order (voucher-submit.ts), and it must not
     depend on who is holding the tablet. An APPLIED one is stock that was
     really spent on a real order; returning it is the admin ledger's call. */
  const isAdmin = canAdministerCampaigns(g.caller);
  /* The RESERVED-only rule is enforced INSIDE the RPC (p_only_reserved), in
     the same UPDATE that flips the status — so a claim confirmed to APPLIED
     between a check here and the release cannot slip through (review of
     #890, S4: the old read-then-release was a race). */
  const { data, error } = await admin(c).rpc('release_campaign_promo', {
    p_redemption_id: c.req.param('id'),
    p_reason: body.reason ? String(body.reason) : null,
    p_only_reserved: !isAdmin,
  });
  if (error) return c.json({ error: 'release_failed', reason: error.message }, 500);
  if (!data && !isAdmin) {
    // Nothing released. Say why: a spent (APPLIED) voucher is admin-only.
    const { data: row } = await admin(c)
      .from('campaign_promo_redemptions').select('status').eq('id', c.req.param('id')).maybeSingle();
    if ((row as { status?: string } | null)?.status === 'APPLIED') {
      return c.json({ error: 'forbidden', reason: 'campaign_admin_only' }, 403);
    }
  }
  return c.json({ ok: Boolean(data) });
});

// ── GET /redemptions — the ledger. ?campaignId= to scope, ?docNo= to look up. ──
campaignPromos.get('/redemptions', async (c) => {
  const g = await gate(c, 'member');
  if (!g.ok) return g.res;
  const sb = admin(c);
  let q = sb
    .from('campaign_promo_redemptions')
    .select('id, campaign_id, status, applied_centi, so_doc_no, customer_name, customer_phone, redeemed_by_name, terms_snapshot, released_at, release_reason, created_at')
    .order('created_at', { ascending: false })
    .limit(500);
  const campaignId = c.req.query('campaignId');
  const docNo = c.req.query('docNo');
  if (campaignId) q = q.eq('campaign_id', campaignId);
  if (docNo) q = q.eq('so_doc_no', docNo);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  // Every signed-in member may read the ledger, so it still never sends a whole
  // name or phone: enough to tell two rows apart, not to call anyone.
  const redemptions = (data ?? []).map((r) => ({
    ...r,
    customer_name: maskName(r.customer_name),
    customer_phone: maskPhone(r.customer_phone),
  }));
  return c.json({ redemptions });
});

/** "Tan Ah Kow" -> "Tan A. K."; one word ("陈大文", "Muthu") -> "陈…" */
export const maskName = (v: unknown): string | null => {
  const words = String(v ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const first = (w: string) => [...w][0]; // whole character, not half an emoji
  if (words.length === 1) return `${first(words[0]!)}…`;
  return [words[0], ...words.slice(1).map((w) => `${first(w)}.`)].join(' ');
};

/** "+60 12-345 6789" -> "•••6789" */
export const maskPhone = (v: unknown): string | null => {
  const digits = String(v ?? '').replace(/\D/g, '');
  return digits ? `•••${digits.slice(-4)}` : null;
};
