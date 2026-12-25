// Home voucher campaigns: Products › Campaign Promos, for the AI Connector. There is no way to
// delete one, here as on the screen: the ledger is the only record of who used what (2026-08-18).

import { DEFAULT_VOUCHER_TERMS } from '@2990s/shared/pos/promotions';
import { z } from 'zod';
import { MAINTAIN, Refusal, anyone, but, change, changed, day, dayOf, filled, mustChange, name, onOff, opensMaintain, pick, read, rm, same, sen, sent, words, type Kit, type Tool } from './kit';
import { openOrder } from './orders';

interface Campaign { id: string; name: string; valueCenti: number; stockTotal: number; stockUsed: number; remaining: number; minPurchaseQty: number; terms: string; active: boolean }
const campaigns = async (k: Kit): Promise<Campaign[]> => (await k.get<{ campaigns: Campaign[] }>('/campaign-promos')).campaigns;
interface Used { id: string; campaign_id: string; status: string; applied_centi: number; so_doc_no: string | null; customer_name: string | null; redeemed_by_name: string | null; release_reason: string | null; created_at: string }
const ledger = async (k: Kit, params: Record<string, string> = {}): Promise<Used[]> => (await k.get<{ redemptions: Used[] }>(`/campaign-promos/redemptions?${new URLSearchParams(params)}`)).redemptions;
const STATE: Record<string, string> = { APPLIED: 'Used', RESERVED: 'Held', RELEASED: 'Given back' };

const campaignArg = name('The campaign, by its name', 120);
const stockArg = z.number().int().min(0).max(1_000_000);
const itemsArg = z.number().int().min(0).max(100).optional().describe('Items an order needs to use it. 0 is none');
const valueArg = z.number().min(1).max(100_000).describe('What one voucher takes off an order, in RM');

export const VOUCHER_TOOLS: Tool[] = [
  read({
    name: 'voucher_campaigns', title: 'See voucher campaigns', area: 'Promotions and vouchers', who: but('campaigns that are off', 'those who can open Maintain'), may: anyone,
    about: 'Each campaign\'s value, stock left, minimum purchase and terms, and whether it is on.',
    hint: 'An order takes one voucher.',
    args: {},
    run: async (k) => ({
      campaigns: (await campaigns(k)).filter((c) => c.active || opensMaintain(k.caller)).map((c) => filled({
        id: c.id, name: c.name, value: rm(c.valueCenti), on: onOff(c.active), stock: c.stockTotal, used: c.stockUsed, left: c.remaining, minimum_items: c.minPurchaseQty, terms: c.terms,
      })),
    }),
  }),
  read({
    name: 'vouchers_used', title: 'See vouchers used', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Which orders used a voucher, when, and through which sales person. Customer names are shortened.',
    hint: 'The newest 500 only. "Held" is a voucher taken for an order that never arrived; "Given back" is one released to stock.',
    args: { campaign: campaignArg.optional(), from: day('The first day').optional(), to: day('The last day').optional() },
    run: async (k, a) => {
      const list = await campaigns(k);
      const only = a.campaign ? pick(list, a.campaign, (c) => [c.name, c.id], 'campaign') : null;
      const found = (await ledger(k, only ? { campaignId: only.id } : {})).filter((r) => (!a.from || dayOf(r.created_at) >= a.from) && (!a.to || dayOf(r.created_at) <= a.to));
      const used = found.filter((r) => r.status === 'APPLIED');
      return {
        used: used.length, value_used: rm(used.reduce((n, r) => n + Number(r.applied_centi ?? 0), 0)),
        vouchers: found.map((r) => filled({
          order: r.so_doc_no, voucher_id: r.so_doc_no || r.status === 'RELEASED' ? '' : r.id, campaign: list.find((c) => c.id === r.campaign_id)?.name, state: STATE[r.status] ?? r.status, value: rm(r.applied_centi),
          sales_person: r.redeemed_by_name, customer: r.customer_name, date: dayOf(r.created_at), why_given_back: r.release_reason,
        })),
      };
    },
  }),
  change({
    name: 'create_voucher', title: 'Create a voucher campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Sets up a new campaign. It is saved switched off unless on is true.',
    args: {
      name: name('What salespeople see, e.g. "RM 500 Home Voucher"', 120), value_rm: valueArg, stock: stockArg.min(1).describe('How many there are'), minimum_items: itemsArg,
      terms: words(8000, 'The usual five if left out').optional(), on: z.boolean().optional().describe('true: salespeople can use it at once'),
    },
    plan: async (k, a) => {
      if ((await campaigns(k)).some((c) => same(c.name, a.name))) throw new Refusal(`There is already a campaign called ${a.name}.`);
      const body = { name: a.name, valueCenti: sen(a.value_rm), stockTotal: a.stock, minPurchaseQty: a.minimum_items ?? 0, maxPerOrder: 1, terms: a.terms ?? DEFAULT_VOUCHER_TERMS, active: a.on ?? false };
      return {
        title: `Create the voucher campaign ${a.name}`, note: body.active ? 'Salespeople can use it at once.' : 'It is saved switched off. Switch it on with edit_voucher.',
        lines: changed([
          { what: 'Value', from: '', to: rm(body.valueCenti) }, { what: 'Stock', from: '', to: String(body.stockTotal) }, { what: 'Minimum items', from: '', to: String(body.minPurchaseQty) },
          { what: 'Campaign', from: '', to: onOff(body.active) }, { what: 'Terms', from: '', to: body.terms },
        ]),
        calls: [{ method: 'POST', path: '/campaign-promos', body }],
      };
    },
  }),
  change({
    name: 'edit_voucher', title: 'Edit a voucher campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Changes a campaign\'s name, value, stock, minimum or terms, or switches it on or off.',
    hint: 'stock is the total ever issued, used ones included: to add 20 to a campaign of 50, send 70.',
    args: { campaign: campaignArg, name: name('The new name', 120).optional(), value_rm: valueArg.optional(), stock: stockArg.optional(), minimum_items: itemsArg, terms: words(8000).optional(), on: z.boolean().optional() },
    plan: async (k, a) => {
      const c = pick(await campaigns(k), a.campaign, (x) => [x.name, x.id], 'campaign');
      const value = a.value_rm === undefined ? c.valueCenti : sen(a.value_rm);
      const lines = mustChange([
        { what: 'Name', from: c.name, to: a.name ?? c.name }, { what: 'Value', from: rm(c.valueCenti), to: rm(value) }, { what: 'Stock', from: String(c.stockTotal), to: String(a.stock ?? c.stockTotal) },
        { what: 'Minimum items', from: String(c.minPurchaseQty), to: String(a.minimum_items ?? c.minPurchaseQty) }, { what: 'Terms', from: c.terms, to: a.terms ?? c.terms }, { what: 'Campaign', from: onOff(c.active), to: onOff(a.on ?? c.active) },
      ]);
      if (a.stock !== undefined && a.stock < c.stockUsed) throw new Refusal(`${c.stockUsed} have been used already, so the stock cannot be below that.`);
      const on = a.on ?? c.active;
      return {
        title: `Edit the voucher campaign ${c.name}`, lines,
        note: [on ? (c.active ? 'This campaign is on, so the change counts at once.' : 'Salespeople can use it at once.') : '', value !== c.valueCenti || (a.terms !== undefined && a.terms !== c.terms) ? 'Vouchers used already keep the value and terms they were used at.' : ''].filter(Boolean).join(' ') || undefined,
        calls: [{ method: 'PATCH', path: `/campaign-promos/${c.id}`, body: sent({ name: a.name, valueCenti: a.value_rm === undefined ? undefined : value, stockTotal: a.stock, minPurchaseQty: a.minimum_items, terms: a.terms, active: a.on }) }],
      };
    },
  }),
  change({
    name: 'release_voucher', title: 'Give a used voucher back to stock', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Puts one voucher back in its campaign\'s stock, for an order that was cancelled or one that never arrived.',
    hint: 'Cancelling an order does not give its voucher back by itself.',
    args: { voucher: name('The order that used it, or the voucher_id vouchers_used gives for one that is held', 80), reason: words(300, 'Why').optional() },
    plan: async (k, a) => {
      const [list, all, exact] = await Promise.all([campaigns(k), ledger(k), ledger(k, { docNo: a.voucher.toUpperCase() })]);
      const out = [...new Map([...all, ...exact].map((r) => [r.id, r])).values()];
      const r = pick(out, a.voucher, (x) => [x.so_doc_no, x.id], 'voucher that was used or held');
      if (r.status === 'RELEASED') throw new Refusal('That voucher was given back already.');
      const order = r.so_doc_no ? await openOrder(k, r.so_doc_no).catch(() => null) : null;
      const doc = r.so_doc_no;
      return {
        title: `Give back ${doc ? `the voucher ${doc} used` : 'a voucher held for an order that never arrived'}`,
        lines: [
          { what: list.find((c) => c.id === r.campaign_id)?.name ?? 'Voucher', from: [`${rm(r.applied_centi)} ${doc ? `used on ${doc}` : 'held'}`, r.customer_name, `on ${dayOf(r.created_at)}`, r.redeemed_by_name ? `by ${r.redeemed_by_name}` : ''].filter(Boolean).join(', '), to: 'Given back' },
          ...changed([{ what: 'Why', from: '', to: a.reason ?? '' }]),
        ],
        note: doc && order?.so.status !== 'CANCELLED' ? `${order ? `${doc} is not cancelled` : `${doc} could not be looked up`}. Give its voucher back only once the order really is cancelled in Houzs ERP: its discount stays on it.` : undefined,
        run: async (d) => {
          const { ok } = await d.send<{ ok?: boolean }>({ method: 'POST', path: `/campaign-promos/redemptions/${r.id}/release`, body: { reason: `${a.reason || 'released through the AI Connector'} (was ${r.status})` } });
          if (ok === false) throw new Refusal('That voucher was given back already.');
        },
      };
    },
  }),
];
