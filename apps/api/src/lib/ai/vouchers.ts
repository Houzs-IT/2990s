// Voucher campaigns: Products › Campaign Promos, for the AI Connector.

import { z } from 'zod';
import { MAINTAIN, Refusal, anyone, but, change, changed, filled, opensMaintain, pick, read, rm, same, sent, type Kit, type Tool } from './kit';

interface Campaign { id: string; name: string; valueCenti: number; stockTotal: number; stockUsed: number; remaining: number; minPurchaseQty: number; maxPerOrder: number; terms: string; active: boolean }
const campaigns = async (k: Kit): Promise<Campaign[]> => (await k.get<{ campaigns: Campaign[] }>('/campaign-promos')).campaigns;
const stockArg = z.number().int().min(0).max(1_000_000);

export const VOUCHER_TOOLS: Tool[] = [
  read({
    name: 'voucher_campaigns', title: 'See voucher campaigns', area: 'Promotions and vouchers', who: but('campaigns that are off', 'those who can open Maintain'), may: anyone,
    about: 'Each campaign\'s value, stock left, minimum purchase and terms, and whether it is on.',
    args: {},
    run: async (k) => ({
      campaigns: (await campaigns(k)).filter((c) => c.active || opensMaintain(k.caller)).map((c) => filled({
        id: c.id, name: c.name, value: rm(c.valueCenti), on: c.active ? 'On' : 'Off', stock: c.stockTotal, used: c.stockUsed, left: c.remaining,
        minimum_items: c.minPurchaseQty, most_per_order: c.maxPerOrder, terms: c.terms,
      })),
    }),
  }),
  read({
    name: 'vouchers_used', title: 'See vouchers used', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Which orders used a voucher, when, and through which sales person. Customer names are shortened.',
    hint: 'The newest 500 only. "Held" is a voucher taken for an order that never arrived; "given back" is one released to stock.',
    args: {
      campaign: z.string().trim().min(1).max(120).optional().describe('Only this campaign, by its name'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'),
    },
    run: async (k, a) => {
      const list = await campaigns(k);
      const only = a.campaign ? pick(list, a.campaign, (c) => [c.name, c.id], 'campaign') : null;
      const { redemptions } = await k.get<{ redemptions: Array<Record<string, unknown>> }>(`/campaign-promos/redemptions${only ? `?campaignId=${only.id}` : ''}`);
      const day = (r: Record<string, unknown>) => new Date(Date.parse(String(r.created_at)) + 8 * 3_600_000).toISOString().slice(0, 10);
      const state: Record<string, string> = { APPLIED: 'Used', RESERVED: 'Held', RELEASED: 'Given back' };
      const found = redemptions.filter((r) => (!a.from || day(r) >= a.from) && (!a.to || day(r) <= a.to));
      const used = found.filter((r) => r.status === 'APPLIED');
      return {
        used: used.length, value_used: rm(used.reduce((n, r) => n + Number(r.applied_centi ?? 0), 0)),
        vouchers: found.map((r) => filled({
          order: r.so_doc_no, campaign: list.find((c) => c.id === r.campaign_id)?.name, state: state[String(r.status)] ?? r.status, value: rm(r.applied_centi),
          sales_person: r.redeemed_by_name, customer: r.customer_name, date: day(r),
        })),
      };
    },
  }),
  change({
    name: 'create_voucher', title: 'Create a voucher campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Sets up a new campaign, switched off. A person switches it on in Products, Campaign Promos.',
    args: {
      name: z.string().trim().min(1).max(120), value_rm: z.number().min(1).max(100_000).describe('What one voucher takes off, in RM'), stock: stockArg.min(1),
      minimum_items: z.number().int().min(0).max(100).optional().describe('Items an order needs to use it. 0 = none'),
      most_per_order: z.number().int().min(1).max(100).optional().describe('1 if left out'), terms: z.string().max(8000).optional(),
    },
    plan: async (k, a) => {
      if ((await campaigns(k)).some((c) => same(c.name, a.name))) throw new Refusal(`There is already a campaign called ${a.name}.`);
      const body = { name: a.name, valueCenti: Math.round(a.value_rm * 100), stockTotal: a.stock, minPurchaseQty: a.minimum_items ?? 0, maxPerOrder: a.most_per_order ?? 1, terms: a.terms ?? '', active: false };
      return {
        title: `Create the voucher campaign ${a.name}`, note: 'It is saved switched off. Someone has to switch it on in Products, Campaign Promos.',
        lines: changed([
          { what: 'Value', from: '', to: rm(body.valueCenti) }, { what: 'Stock', from: '', to: String(body.stockTotal) }, { what: 'Minimum items', from: '', to: String(body.minPurchaseQty) },
          { what: 'Most per order', from: '', to: String(body.maxPerOrder) }, { what: 'Terms', from: '', to: body.terms },
        ]),
        calls: [{ method: 'POST', path: '/campaign-promos', body }],
      };
    },
  }),
  change({
    name: 'edit_voucher', title: 'Edit a voucher campaign', area: 'Promotions and vouchers', who: MAINTAIN, may: opensMaintain,
    about: 'Changes a campaign\'s name, stock, limits or terms, or switches it off. Never its value, and never on.',
    hint: 'stock is the total ever issued, used ones included: to add 20 to a campaign of 50, send 70.',
    args: {
      campaign: z.string().trim().min(1).max(120).describe('The campaign, by its name'), name: z.string().trim().min(1).max(120).optional(), stock: stockArg.optional(),
      minimum_items: z.number().int().min(0).max(100).optional(), most_per_order: z.number().int().min(1).max(100).optional(), terms: z.string().max(8000).optional(),
      switch_off: z.boolean().optional().describe('true switches it off'),
    },
    plan: async (k, a) => {
      const c = pick(await campaigns(k), a.campaign, (x) => [x.name, x.id], 'campaign');
      const lines = changed([
        { what: 'Name', from: c.name, to: a.name ?? c.name }, { what: 'Stock', from: String(c.stockTotal), to: String(a.stock ?? c.stockTotal) },
        { what: 'Minimum items', from: String(c.minPurchaseQty), to: String(a.minimum_items ?? c.minPurchaseQty) },
        { what: 'Most per order', from: String(c.maxPerOrder), to: String(a.most_per_order ?? c.maxPerOrder) },
        { what: 'Terms', from: c.terms, to: a.terms ?? c.terms }, { what: 'Campaign', from: c.active ? 'On' : 'Off', to: a.switch_off || !c.active ? 'Off' : 'On' },
      ]);
      if (!lines.length) throw new Refusal('Nothing to change: it already says this.');
      if (a.stock !== undefined && a.stock < c.stockUsed) throw new Refusal(`${c.stockUsed} have been used already, so the stock cannot be below that.`);
      return {
        title: `Edit the voucher campaign ${c.name}`, lines, note: c.active && !a.switch_off ? 'This campaign is on, so the change counts at once.' : undefined,
        calls: [{
          method: 'PATCH', path: `/campaign-promos/${c.id}`,
          body: sent({ name: a.name, stockTotal: a.stock, minPurchaseQty: a.minimum_items, maxPerOrder: a.most_per_order, terms: a.terms, active: a.switch_off ? false : undefined }),
        }],
      };
    },
  }),
];
