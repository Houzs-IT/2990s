// ----------------------------------------------------------------------------
// Houzs, as the person who connected the app (owner 2026-12-25: every button of the POS).
//
// Orders, products and prices are there, so most of the POS's buttons are its APIs. The
// connector works them with a session of its own that Houzs gives it for this person
// (../ai-connector.ts › linkHouzs): it opens what the POS opens and nothing else, their
// permissions are looked at on every call, and what it does is recorded as an AI's.
//
// A no comes back as words for the person. Anything that is not a clear no is an Error,
// never a Refusal: a save may have gone through and only its answer been lost.
// ----------------------------------------------------------------------------

import { REQUIRED_VARIANT_AXES_BY_CATEGORY } from '@2990s/shared/so-variant-rule';
import type { Env } from '../../env';
import { Refusal, rm, type Call, type Picture } from './kit';

export const OPEN_THE_POS = 'Please open the POS (pos.2990shome.com), signed in as yourself, then ask again. This app works through that sign-in, and it has none right now.';
const LOOK_FOR = 30_000;
const SAVE_FOR = 60_000;

const rootOf = (env: Env): string => env.HOUZS_API_ROOT.replace(/\/+$/, '');
const addressOf = (env: Env, path: string): string => (path.startsWith('~/') ? `${rootOf(env)}${path.slice(1)}` : `${rootOf(env)}/scm${path}`);

export interface Houzs {
  get: <T>(path: string) => Promise<T>;
  picture: (path: string) => Promise<Picture>;
  send: <T>(call: Call) => Promise<T>;
}

/** `key`: their session there, or a Refusal. `ended`: Houzs no longer knows it. */
export function houzsAs(env: Env, key: () => Promise<string>, ended: () => Promise<void>): Houzs {
  const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> => {
    const plain = body !== undefined && !(body instanceof FormData || body instanceof Uint8Array);
    let res: Response;
    try {
      res = await fetch(addressOf(env, path), {
        method, signal: AbortSignal.timeout(method === 'GET' ? LOOK_FOR : SAVE_FOR),
        headers: { authorization: `Bearer ${await key()}`, 'X-Company-Id': env.HOUZS_COMPANY_ID, ...(plain ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body === undefined ? {} : { body: plain ? JSON.stringify(body) : body as FormData | Uint8Array<ArrayBuffer> }),
      });
    } catch (e) {
      if (e instanceof Refusal) throw e;
      if (method === 'GET') throw new Refusal('Houzs ERP did not answer. Please try again in a moment.', 'no_answer');
      throw new Error(`Houzs did not answer ${method} ${path}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    if (res.ok) return res;
    if (res.status === 401) {
      await ended();
      throw new Refusal(OPEN_THE_POS, 'houzs_signed_out');
    }
    const said = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status >= 500 && method !== 'GET') throw new Error(`Houzs answered ${res.status} to ${method} ${path}: ${JSON.stringify(said).slice(0, 300)}`);
    throw new Refusal(inWords(res.status, said), typeof said.error === 'string' ? said.error : undefined, said);
  };
  return {
    get: async <T>(path: string) => (await ask('GET', path)).json() as Promise<T>,
    picture: async (path) => {
      const res = await ask('GET', path);
      return { name: path.split('/').at(-1) ?? 'photo', type: res.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg', data: new Uint8Array(await res.arrayBuffer()) };
    },
    send: async <T>(call: Call) => (await ask(call.method, call.path, call.body, call.headers)).json().catch(() => ({})) as Promise<T>,
  };
}

/* ── a no, in words ───────────────────────────────────────────────────────── */

const LOCKED = 'The processing date of this order has passed, so its dates and items are locked. Customer, address and payment can still be updated.';
const STARTED = 'This order already has a delivery order or an invoice';
/** What Houzs says only in code, in the words the POS uses for it (its describeSoActionError, describePosHandoffError and TbcLineEditor). */
const KNOWN: Record<string, string> = {
  so_locked_processing: LOCKED, SO_PROCESSING_LOCKED: LOCKED,
  so_identity_locked: `${STARTED}, so its customer and address are locked. A payment can still be recorded.`,
  so_has_children: `${STARTED}, so its items are locked.`, so_has_downstream: `${STARTED}, so nothing more can be added to it.`,
  processing_date_remove_forbidden: 'Only a Super Admin can take the processing date off an order.',
  processing_delivery_must_pair: 'The processing date and the delivery date go together: set both, or neither.',
  processing_date_unpaid: 'A processing date can only be set once at least 30% of the order is paid. Record the deposit first.',
  delivery_date_needs_address: 'A delivery date needs a full delivery address first: address, postcode, city and state.',
  so_total_below_original: 'That would bring the bill below the original order total. It can only stay the same or go up.',
  so_version_conflict: 'Someone else changed this order just now. Look it up again first.', so_version_required: 'Someone else changed this order just now. Look it up again first.',
  so_edit_lease_conflict: 'Someone else is saving this order. Wait a minute, then try again.',
  so_sofa_no_other_main: 'A sofa cannot share an order with a mattress or a bedframe.',
  state_change_conflicts_line_warehouse: 'The new state would move an item to another warehouse, but a purchase or delivery order was already made from the old one. The office has to change that first.',
  free_and_pwp_exclusive: 'One item cannot be both a free item and a PWP reward.', free_item_not_eligible: 'That free item campaign does not cover this item.',
  pwp_line_locked: 'This is a PWP item. The coordinator handles it.', pwp_code_rejected: 'That PWP code was used already, or it does not cover this item.',
  pwp_swap_out_of_range: 'A PWP reward can only be exchanged within what its promotion covers.',
  pwp_reward_unpriced: 'That item has no PWP price yet. Set it in SKU Master first.', product_unpriced: 'That product has no selling price yet. Set it in SKU Master first.',
  pwp_trigger_cross_order: 'This item gave a voucher that another order has used, so the coordinator handles the exchange.',
  pwp_reward_sofa_revert_unsupported: 'The voucher this item gave has paid for a sofa, so the coordinator handles the exchange.',
  sofa_set_not_priced_in_fabric: 'This sofa was sold as a set, and the set has no price in that fabric. Set one in Combo Pricing, or choose a fabric at the same price.',
  discount_exceeds_new_price: 'The discount on this sofa is more than its price in that fabric. The coordinator handles this change.',
  idempotency_in_flight: 'This is still being saved. Wait a moment and look at the order list. Do not send it again.',
  idempotency_outcome_unknown: 'It is not certain whether this was saved. Look at the order list before anything else, and do not send it again.',
  unknown_item_code: 'Houzs has no product under that code.', pos_ai_session_scope: 'The connector may not do that in Houzs.',
};
const FIELDS: Record<string, string> = {
  size_code: 'the size', compartment: 'the compartment', divan_height: 'the divan height', total_height: 'the total height', gap: 'the gap',
  leg_height: 'the leg height', seat_size: 'the seat size', specials: 'the special add-on', fabric: 'the fabric',
};
const AXES: Record<string, string> = Object.fromEntries(Object.values(REQUIRED_VARIANT_AXES_BY_CATEGORY).flat().map((a) => [a.key, a.label.toLowerCase()]));

interface Problem { code: string; message?: string; line?: string }
/** What a person can read, not a code and not a database's own words. */
const readable = (v: unknown): string | null => (typeof v === 'string' && /\s/.test(v) && !/violates|duplicate key|relation|column|syntax/i.test(v) ? v : null);

export function inWords(status: number, b: Record<string, unknown>): string {
  const code = typeof b.error === 'string' ? b.error : '';
  if (Array.isArray(b.problems) && b.problems.length) {
    return (b.problems as Problem[]).map((p) => `${p.line ? `${p.line}: ` : ''}${KNOWN[p.code] ?? p.message ?? p.code}`).join(' ');
  }
  if (code === 'variants_incomplete') {
    const missing = (b.offenders as Array<{ itemCode?: string; missing?: string[] }> | undefined) ?? [];
    return `Some items still have choices to confirm: ${missing.map((o) => `${o.itemCode ?? 'an item'} needs ${(o.missing ?? []).map((k) => AXES[k] ?? k).join(', ')}`).join('; ')}. Fill those in first.`;
  }
  if (code === 'pricing_drift') return `Houzs prices ${String(b.itemCode ?? 'this item')} at ${rm(b.server)}, not ${rm(b.client)}. Nothing was saved. Check the price in the Catalog and propose it again.`;
  if (code === 'variant_not_allowed') {
    const pool = Array.isArray(b.allowed) && b.allowed.length ? ` It comes in: ${b.allowed.join(', ')}.` : '';
    return `${String(b.itemCode ?? 'This product')} is not made with ${FIELDS[String(b.field)] ?? 'that option'} "${String(b.value ?? '')}".${pool}`;
  }
  const said = KNOWN[code] ?? readable(b.message) ?? readable(b.reason) ?? readable(b.error);
  if (said) return said;
  if (status === 403) return 'This account may not do that in Houzs.';
  if (status === 404) return 'Houzs does not have that any more. Look it up again.';
  return `Houzs refused it${code ? ` (${code.replace(/_/g, ' ').toLowerCase()})` : ` (${status})`}.`;
}
