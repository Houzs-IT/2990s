// POS → Backend SO handover (Task #70 · Phase 2 of 2990S-PORTAL-PLAN.md §7.2).
//
// The POS confirm screen captures the customer + address + emergency contact +
// target date + payment + cart, then forwards the whole thing to the Backend's
// manufacturing sales order endpoint (POST /mfg-sales-orders) so the order
// coordinator can pick it up. Replaces the prototype's localStorage-bridge
// hand-off and the legacy POS-only retail /orders flow for B2B/handover orders.
//
// Body shape contract (camelCase — API maps to snake_case):
//   debtorName, email, customerType, salespersonId, phone,
//   address1, address2, city, postcode, customerState, buildingType,
//   emergencyContactName, emergencyContactPhone, emergencyContactRelationship,
//   targetDate, customerDeliveryDate, internalExpectedDd, paymentMethod,
//   items: [...]
//
// On success the server returns { docNo: 'SO-NNNNNN' } and the caller
// navigates to the handover thank-you screen with that docNo. On failure the
// API returns { error, reason } which we surface verbatim — the Handover page
// renders it under the StepFooter.
//
// Mirrors the pattern in apps/backend/src/lib/flow-queries.ts:
// `useCreateMfgSalesOrder` (camelCase POST + 201 → { docNo }).

import { useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { resolveItemCodes, type PosHandoffPayload, type SoLineResolution } from '@2990s/shared/pos/so-items';
import { authedFetchRaw } from './apiClient';
import { fetchMfgCatalog } from './queries';
import type { CartLine } from '../state/cart';

/* What an order is made of is @2990s/shared/pos/so-items: the AI Connector sends the same one. */
export {
  buildDeliveryFeeCartInputs, cartLineToSoItem, cartLinesToSoItems, inferItemGroup, isFreeItemConfig, pickSoItemCode, pickSoSkuName, readSoMoney,
  soMoneyPayload, soProcessingDatePayload,
} from '@2990s/shared/pos/so-items';
export type { PosHandoffItem, PosHandoffPayload, SoLineResolution } from '@2990s/shared/pos/so-items';

/* ─── Types ─────────────────────────────────────────────────────────── */

export interface SoCreatedResponse {
  /** SO doc no, e.g. "SO-009042". HOUZS pattern, server-generated. */
  docNo: string;
}

export interface PosHandoffError {
  /** Machine-readable error string from the API (e.g. 'customer_name_required',
   *  'insert_failed', 'items_insert_failed'). */
  error: string;
  /** Optional underlying reason — usually a Postgres / Supabase error message. */
  reason?: string;
  /** Some 409s (e.g. variants_incomplete) explain themselves via `message`
   *  instead of `reason` — surface either. */
  message?: string;
  /** variants_incomplete detail: which lines miss which variant axes. Keys are
   *  the Backend canonical names (seatHeight / legHeight / gap / …). */
  offenders?: Array<{ id?: string; itemCode: string; group: string; missing: string[] }>;
  /** pricing_drift detail — which line drifted and by how much (sen). */
  itemCode?: string;
  client?: number;
  server?: number;
  /** pricing_drift: index into the payload's `items[]`. The server has always
   *  sent it; the type omitted it, so the handover could name the offending
   *  SKU but not point at the cart line. The drift-fix flow needs the line.
   *  Payload items are built from the cart in order and service rows are
   *  appended AFTER, so an index < lines.length maps 1:1 onto a cart line. */
  lineIdx?: number;
  /** variant_not_allowed detail (apps/api/src/lib/allowed-options-check.ts):
   *  WHICH variant axis the line carried that the Model's allowed_options pool
   *  rejects, the offending value, and the pool it had to be in. Surfaced so
   *  sales can Edit the line to an allowed option instead of staring at the
   *  bare code (the 2026-06-08 handover failure showed only the error name). */
  field?: string;
  value?: string;
  allowed?: string[];
  /** validation_failed detail (Houzs so-save-problems.ts) — server aggregates
   *  every failing check into one array so the caller can render them all at
   *  once instead of fix-one-then-hit-the-next. */
  problems?: Array<{
    code: string;
    message?: string;
    line?: string;
    field?: string;
    facts?: Record<string, unknown>;
  }>;
}

/** Human-friendly labels for the allowed-options axes the API gates on. Keep in
 *  step with the `field` values returned by checkAllowedOptions (server). */
const VARIANT_FIELD_LABELS: Record<string, string> = {
  size_code:    'size',
  compartment:  'compartment',
  divan_height: 'divan height',
  total_height: 'total height',
  gap:          'gap',
  leg_height:   'leg height',
  seat_size:    'seat size',
  specials:     'special add-on',
  fabric:       'fabric',
};

export class PosHandoffApiError extends Error {
  payload: PosHandoffError;
  status: number;
  constructor(status: number, payload: PosHandoffError) {
    super(payload.reason ?? payload.message ?? payload.error ?? `POST /mfg-sales-orders failed (${status})`);
    this.status = status;
    this.payload = payload;
  }
}

/** One human line for the StepFooter error strip. `variants_incomplete`
 *  offenders read as "LOTTI-1A(LHF): missing seatHeight, legHeight" so sales
 *  can fix the line (Edit in cart) instead of staring at a bare error code —
 *  the 2026-06-04 handover failure showed only "variants_incomplete". */
export const describePosHandoffError = (payload: PosHandoffError): string => {
  /* validation_failed (Houzs aggregated 422) — unpack the problems array so the
     salesperson sees each per-line/per-field issue at once rather than "N things
     need fixing". */
  if (payload.error === 'validation_failed' && Array.isArray(payload.problems) && payload.problems.length > 0) {
    const lines = payload.problems.map((p) => {
      const where = p.line ? `${p.line}: ` : '';
      const label = p.field ? ` (${p.field})` : '';
      return `${where}${p.message ?? p.code}${label}`;
    });
    return `Order placement failed: ${payload.message ?? 'validation_failed'} — ${lines.join('; ')}`;
  }

  /* A price was taken off after the item went into the cart: Houzs says which
     item has none in this fabric, and those words are enough. */
  if (payload.error === 'not_priced' && payload.reason) return payload.reason;

  /* Owner-rule 409s that reach the handover surface — matched to Houzs's server
     error codes so the salesperson sees the same copy the drawer shows. */
  if (payload.error === 'so_locked_processing') {
    return 'The processing date has passed — items and dates are locked. Customer, address and payment can still be updated.';
  }
  if (payload.error === 'processing_date_remove_forbidden') {
    return 'Only an admin can clear a Processing Date once it is set. Ask a coordinator or owner.';
  }
  if (payload.error === 'so_identity_locked') {
    return 'This order already has a delivery or invoice — the customer identity can no longer be changed.';
  }
  if (payload.error === 'free_and_pwp_exclusive') {
    return 'A Free Item and a PWP reward can\'t be applied to the same line. Remove one before saving.';
  }
  if (payload.error === 'free_item_not_eligible') {
    return 'This free item isn\'t eligible for the campaign selected. Pick a different item or campaign.';
  }
  /* Houzs idempotency middleware — the bare codes read like a system fault to a
     salesperson mid-handover. Say what to DO instead: key_reused is now
     self-healing (the hook rotates the intent nonce), while in_flight and
     outcome_unknown must never be answered with another submit. */
  if (payload.error === 'idempotency_key_reused') {
    return 'That submit was already recorded under different details. Press Confirm once more — this attempt will go through.';
  }
  if (payload.error === 'idempotency_in_flight') {
    return 'This order is still being processed. Wait a moment, then check the order list before submitting again — don\'t re-send it.';
  }
  if (payload.error === 'idempotency_outcome_unknown') {
    return 'We couldn\'t confirm whether this order was created. Do NOT submit again — check the order list first, and ask a coordinator if it isn\'t there.';
  }

  if (payload.error === 'state_change_conflicts_line_warehouse') {
    return 'The new State would move a line to a different warehouse, but a PO / DO is already cut against the old one. Cancel the affected downstream doc (or move each line explicitly) before changing the State.';
  }

  /* variant_not_allowed names the offending axis + value + the Model's allowed
     pool, so sales can Edit the line to a valid option (the 2026-06-08 failure
     showed only "variant_not_allowed" — nobody could tell WHICH variant). The
     server (allowed-options-check.ts) always sends field + value; allowed +
     itemCode are best-effort. */
  if (payload.error === 'variant_not_allowed' && payload.field) {
    const label = VARIANT_FIELD_LABELS[payload.field] ?? payload.field;
    const where = payload.itemCode ? `${payload.itemCode}: ` : '';
    const pool = (payload.allowed ?? []).length > 0
      ? ` — allowed: ${payload.allowed!.join(', ')}`
      : '';
    return `Order placement failed: variant_not_allowed — ${where}`
      + `this Model doesn't allow ${label} "${payload.value ?? ''}"${pool}.`
      + ` Edit the line and pick an allowed option.`;
  }
  const detail = payload.reason ?? payload.message;
  const offenders = (payload.offenders ?? [])
    .map((o) => `${o.itemCode}: missing ${o.missing.join(', ')}`)
    .join('; ');
  /* pricing_drift names the offending line + both figures, so sales can see
     WHICH item the server re-priced differently (the 2026-06-05 PWP failure
     showed only the bare one-liner). Sen → whole RM for the strip. */
  const drift = payload.error === 'pricing_drift' && payload.itemCode
    ? ` (${payload.itemCode}: tablet RM ${Math.round((payload.client ?? 0) / 100).toLocaleString('en-MY')}`
      + ` vs server RM ${Math.round((payload.server ?? 0) / 100).toLocaleString('en-MY')})`
    : '';
  return `Order placement failed: ${payload.error}`
    + (detail ? ` — ${detail}` : '')
    + (offenders ? ` (${offenders})` : '')
    + drift;
};

/* ─── Item marshalling ──────────────────────────────────────────────── */

/** Each cart line's bookable code and names, read from Houzs's catalogue. */
export const fetchItemCodeMap = (lines: CartLine[]): Promise<SoLineResolution> => resolveItemCodes(lines, (params) => fetchMfgCatalog({ ...params }));

/* ─── Mutation ───────────────────────────────────────────────────────── */

/** Idempotency key for ONE submit attempt: the order intent's nonce bound to the
 *  exact bytes we are about to POST.
 *
 *  Houzs's middleware stores a claim keyed by (principal, company, key, route)
 *  together with a hash of the request body, and POST /mfg-sales-orders never
 *  calls markIdempotencyNoWrite — so the claim survives a REJECTED submit too.
 *  A key that is stable per intent therefore wedges the moment the salesperson
 *  corrects anything: same key + different body = idempotency_key_reused 409,
 *  on that submit and every one after it, until the tablet reloads (the
 *  2026-07-28 "Payment recorded · RM 2,000" failure).
 *
 *  Folding the body into the key keeps the property the key exists for — a
 *  double-tap or a retry of the SAME payload replays the first response instead
 *  of minting a duplicate SO — while a corrected payload gets a fresh claim,
 *  which is exactly what it is: a different write. 69 printable ASCII chars,
 *  inside the middleware's 200-char limit. */
export const posHandoffIdempotencyKey = async (intentId: string, body: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${intentId}.${hex.slice(0, 32)}`;
};

const submitHandoff = async (payload: PosHandoffPayload, intentId?: string): Promise<SoCreatedResponse> => {
  // Hash the SAME string we send — the server hashes the received bytes, so the
  // key must be derived from the body, never from a re-serialisation of it.
  const body = JSON.stringify(payload);
  const res = await authedFetchRaw('/mfg-sales-orders', {
    method: 'POST',
    headers: intentId
      ? { 'Idempotency-Key': await posHandoffIdempotencyKey(intentId, body) }
      : undefined,
    body,
  });

  if (!res.ok) {
    let body: PosHandoffError = { error: `http_${res.status}` };
    try {
      body = (await res.json()) as PosHandoffError;
    } catch {
      // body wasn't JSON — keep the http_NNN error code. The thrown message
      // will at least surface the status to the user.
    }
    throw new PosHandoffApiError(res.status, body);
  }
  return (await res.json()) as SoCreatedResponse;
};

/** Mutation hook — POST the full POS handover payload to /mfg-sales-orders and
 *  return the new SO docNo on success. The caller (Handover.tsx) handles
 *  navigation to the thank-you screen; this hook just owns the network call
 *  + auth. */
export const usePosHandoffToSo = () => {
  // Nonce for this order INTENT. posHandoffIdempotencyKey folds it together with
  // the payload bytes, so a double-tap or a retry of the SAME submit replays the
  // first response instead of minting a duplicate SO (the motivating case: a
  // cold-Hyperdrive 503 then a re-submit), while a corrected payload submits
  // under its own key instead of dying on idempotency_key_reused. The nonce (not
  // just the hash) keeps two genuinely separate orders that happen to marshal
  // byte-identical from replaying each other's docNo. Reset on success so the
  // next order starts clean. The 2990 target has no such middleware and ignores
  // the header harmlessly.
  const intentRef = useRef<string | null>(null);
  return useMutation<SoCreatedResponse, Error, PosHandoffPayload>({
    mutationFn: (payload) => {
      intentRef.current ??= crypto.randomUUID();
      return submitHandoff(payload, intentRef.current);
    },
    onSuccess: () => {
      intentRef.current = null;
    },
    onError: (err) => {
      // Belt-and-braces: a key_reused 409 means this intent's key is already
      // held by different data, so it can never succeed again. Rotate the nonce
      // so the next Confirm isn't wedged until the tablet reloads.
      if (err instanceof PosHandoffApiError && err.payload.error === 'idempotency_key_reused') {
        intentRef.current = crypto.randomUUID();
      }
    },
  });
};
