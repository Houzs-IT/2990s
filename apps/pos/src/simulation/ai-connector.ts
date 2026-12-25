// Local-simulation stand-in for 2990's /ai-connector API, kept in memory. Fictional
// people only. The director persona runs it, Marketing may look things up, and Demo
// Sales is not allowed. /ai-connect?request=demo opens the "Allow?" page (demo-code:
// asked by a program on this computer; demo-old: signed in too long ago). Marketing
// signs in with a PIN there: any but 000000 is right. Never calls fetch.

import type { SimulationPersona } from './marketing';

type Row = Record<string, any>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const person = (userId: number, name: string, title: string, level: string | null, manager = false): Row =>
  ({ userId, name, title, level, manager, setByName: level ? 'Director' : null, setAt: level ? ago(9000) : null });
const tool = (area: string, kind: string, name: string, title: string, about: string, who = 'Those who can open Maintain', removes = false): Row => ({ name, title, area, kind, removes, about, who, on: true });
const call = (at: number, userId: number, kind: string, title: string, what: string, status: string, over: Row = {}): Row =>
  ({ id: `sim-call-${at}`, at: ago(at), userId, app: userId === 2 ? 'ChatGPT' : 'Claude', kind, title, what, status, note: null, lines: [], ...over });

const seed = () => ({
  paused: false, defaultLevel: 'off', updatedByName: null as string | null,
  people: [person(1, 'Director', 'Sales Director', null, true), person(2, 'Marketing', 'Sales Marketing', 'read'), person(3, 'Demo Sales', 'Sales Executive', null)] as Row[],
  apps: [
    { id: 'sim-app-1', userId: 1, app: 'Claude', createdAt: ago(20_000), lastUsedAt: ago(12) },
    { id: 'sim-app-2', userId: 2, app: 'ChatGPT', createdAt: ago(4_000), lastUsedAt: null },
  ] as Row[],
  tools: [
    tool('My orders', 'read', 'find_orders', 'Find orders', 'Customer orders with their total, what is paid, dates and stage. Each person sees the orders Houzs lets them see.', 'Everyone allowed'),
    tool('My orders', 'change', 'record_payment', 'Record a payment', 'Records money collected from the customer on an order, with its slip or receipt.', 'Everyone allowed'),
    tool('My orders', 'change', 'swap_order_sofa', 'Exchange a sofa', 'Exchanges a sofa on an order for another layout, seat size, fabric or model.', 'Everyone allowed'),
    tool('Selling', 'read', 'price_check', 'Work out a price', 'What a set of items comes to, worked out as the tablet does it. Nothing is saved.', 'Everyone allowed'),
    tool('Selling', 'change', 'create_order', 'Place an order', "Places a customer's order, with everything the tablet's handover asks.", 'Everyone allowed, except the marketing account'),
    tool('Selling', 'change', 'delete_quote', 'Delete a saved quote', 'Takes a quote off the list of saved quotes.', 'Everyone allowed', true),
    tool('Products and stories', 'read', 'list_products', 'Look up products', 'The sofas, mattresses, bedframes and dining sets, each with its series and whether its story is written.', 'Everyone allowed (products not on the POS yet: only Marketing, and those who can open Maintain)'),
    tool('Products and stories', 'change', 'set_series', 'Put products in a series', 'Moves one or more products into Signature, Beyond, Atelier or Non-series.', 'Marketing, and those who can open Maintain'),
    tool('Showrooms and launches', 'read', 'showroom_displays', 'See what is on display', 'Every piece on the floor at each showroom: layout, fabric, colour, size, quantity and remarks.', 'Marketing, and those who can open Maintain'),
    tool('Commission', 'read', 'commission_rules', 'Read the commission rules', 'The rates, targets, KPI items, override and who is on the scheme.', 'Those who can open Commission'),
  ] as Row[],
  calls: [
    call(3, 1, 'change', 'Put products in a series', "Put 2 products in 2990's Beyond", 'waiting', { lines: [{ what: 'ELKE', from: "2990's Signature", to: "2990's Beyond" }, { what: 'HOOLU', from: 'Non-series', to: "2990's Beyond" }] }),
    call(12, 1, 'read', 'Look up products', 'category: Sofa · series: Signature', 'done'),
    call(60, 1, 'change', 'Write a product story', 'Write the story of HOOLU', 'done', { lines: [{ what: 'Seat, short text', from: '', to: 'Deep and calm, for long evenings at home.' }] }),
    call(95, 2, 'change', 'Put products in a series', 'products: ["ELKE"] · series: Beyond', 'refused', { note: 'This account may look things up here, but not change them. Whoever manages the AI Connector can allow changes, in the POS.' }),
    call(3000, 1, 'change', 'Change what a series says', "Change what 2990's Beyond says", 'cancelled', { note: 'The person said no', lines: [{ what: 'Tone', from: 'Calm', to: 'Bold' }] }),
    call(4000, 2, 'read', 'Connected', '', 'done'),
  ] as Row[],
});
let store = seed();
export const resetAiConnector = (): void => { store = seed(); };

const ID: Record<SimulationPersona, number> = { director: 1, marketing: 2, sales: 3 };

export function aiConnectorDispatch(path: string, method: string, body: Row, params: URLSearchParams, persona: SimulationPersona): Response | null {
  if (!path.startsWith('/ai-connector/')) return null;
  const rest = path.slice('/ai-connector'.length);
  const me = store.people.find((p) => p.userId === ID[persona])!;
  const level = me.level ?? (me.manager ? 'change' : store.defaultLevel);
  const name = (id: number) => store.people.find((p) => p.userId === id)?.name ?? 'Staff';

  if (rest === '/me') return json({ name: me.name, manager: me.manager, level, paused: store.paused, address: 'https://api.example.test/mcp', apps: store.apps.filter((x) => x.userId === me.userId) });
  if (rest === '/consent') {
    const id = String(params.get('request') ?? body.request ?? '');
    if (!id.startsWith('demo')) return json({ error: 'not_found', reason: 'This request has ended, or was answered already. Start again from the app.' }, 404);
    const proof = persona === 'marketing' ? 'pin' : id === 'demo-old' ? 'signIn' : null;
    if (method === 'POST') return body.allow && proof === 'pin' && body.pin === '000000' ? json({ error: 'wrong_pin', reason: 'That is not your PIN.' }, 403) : json({ redirect: '/ai-connector' });
    return json({ name: me.name, app: id === 'demo-code' ? 'Claude Code' : 'Claude', returnsTo: id === 'demo-code' ? 'localhost' : 'claude.ai', level, paused: store.paused, proof });
  }
  if (rest === '/tools' && method === 'GET') return json({ tools: store.tools.map((t) => ({ ...t, yours: me.manager || t.who.startsWith('Everyone allowed') || (persona === 'marketing' && t.who.startsWith('Marketing')) })) });
  if (rest === '/activity') {
    const who = me.manager ? Number(params.get('who') ?? 0) : me.userId;
    const show = params.get('show');
    const calls = store.calls.filter((c) => (!who || c.userId === who) && (show !== 'changes' || c.kind === 'change') && (show !== 'refused' || ['refused', 'failed'].includes(c.status)));
    return json({ more: false, calls: calls.map(({ lines, ...c }) => ({ ...c, planned: lines.length > 0, name: name(c.userId) })) });
  }
  const opened = /^\/activity\/([^/]+)\/lines$/.exec(rest);
  if (opened) return json({ lines: store.calls.find((c) => c.id === opened[1])?.lines ?? [] });
  const app = /^\/apps\/([^/]+)\/disconnect$/.exec(rest);
  if (app) { store.apps = store.apps.filter((x) => x.id !== app[1] || !(me.manager || x.userId === me.userId)); return json({ ok: true }); }

  if (!me.manager) return json({ error: 'forbidden', reason: 'Only the Owner and Super Admin can change this.' }, 403);
  if (rest === '/people' && method === 'GET') return json({ paused: store.paused, defaultLevel: store.defaultLevel, updatedAt: null, updatedByName: store.updatedByName, apps: store.apps, people: store.people });
  if (rest === '/settings') { Object.assign(store, body, { updatedByName: me.name }); return json({ ok: true }); }
  const who = store.people.find((p) => rest === `/people/${p.userId}`);
  if (who) { Object.assign(who, { level: body.level, setByName: body.level ? me.name : null }); return json({ ok: true }); }
  if (rest === '/tools') { store.tools.forEach((t) => { if (t.area === body.area && t.kind === body.kind) t.on = body.on; }); return json({ ok: true }); }
  const switched = store.tools.find((t) => rest === `/tools/${t.name}`);
  if (switched) { switched.on = body.on; return json({ ok: true }); }
  return null;
}
