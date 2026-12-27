// Local-simulation stand-ins for what Products › Special Add-ons, Fabrics and Maintenance
// save, by Houzs's rules (its routes maintenance-config, upgrade-prices, addons and
// fabric-tier-addon). Fictional data only; never calls fetch. What is saved goes into the
// fixtures in place, as Modular's saves do in ./api, so that every screen reads it.
import { todayMY } from '@2990s/shared';
import { getSimulationSnapshot } from './api';
import * as fixtures from './fixtures';

const KEY = '2990:mobile-simulation:product-lists:v1';
type Row = Record<string, any>;
interface ListsStore {
  serial: number;
  /** Every version of the option lists: { id, config, effectiveFrom, notes, createdAt }. */
  versions: Row[];
  addons: Row[];
  /** What changed on which day: { id, kind, ref, startsOn, changes }. */
  prices: Row[];
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const now = () => new Date().toISOString();
const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});
const refuse = (error: string, reason: string, status = 400) => json({ error, reason, simulation: true }, status);

const START = clone({ maintenance: fixtures.maintenance, addons: fixtures.addons, tierFees: fixtures.tierFees, fabrics: fixtures.fabrics }) as Row;
const PRICED = ['sellingPriceSen', 'optionGroups', 'compartmentPrices'];
const pick = (row: Row, keys: readonly string[]): Row => Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));

/** Two past changes, so that History has something to show. */
function seed(): ListsStore {
  const before = clone(START.maintenance);
  before.divanHeights = before.divanHeights.map((o: Row) => (o.value === '10' ? { ...o, sellingPriceSen: 9000 } : o));
  return {
    serial: 100,
    versions: [
      { id: 'sim-lists-1', config: before, effectiveFrom: '2020-01-01', notes: '', createdAt: '2020-01-01T00:00:00.000Z' },
      { id: 'sim-lists-2', config: START.maintenance, effectiveFrom: '2026-09-15', notes: '', createdAt: '2026-09-15T01:00:00.000Z' },
    ],
    addons: START.addons,
    prices: [{ id: 'sim-price-1', kind: 'amounts', ref: '', startsOn: '2026-09-15', changes: { sofaTier2Delta: START.tierFees.sofaTier2Delta } }],
  };
}

let memory: ListsStore | undefined;
function store(): ListsStore {
  if (memory) return memory;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) memory = JSON.parse(raw) as ListsStore;
  } catch { /* corrupt or unavailable: start fresh */ }
  memory ??= seed();
  apply(memory);
  return memory;
}
function save(s: ListsStore) {
  apply(s);
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* in-memory still works */ }
}
export function resetProductLists(): void {
  memory = undefined;
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  store();
}

/* ── the option lists ─────────────────────────────────────────────────────── */

/** Of two saved in the same millisecond, the second is the newer: a test saves that fast. */
const newestFirst = (s: ListsStore) => [...s.versions].reverse().sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt));
const listsOn = (s: ListsStore, day: string) => newestFirst(s).find((v) => v.effectiveFrom <= day)!;

function renameCompartment(s: ListsStore, from: string, to: string): Response {
  const has = (code: string) => s.versions.some((v) => v.config.sofaCompartments.some((e: string | Row) => (typeof e === 'string' ? e : e.value) === code));
  if (has(to)) return refuse('code_exists', `"${to}" is already a compartment code.`);
  if (!/^[^()\s]+(\([^()\s]*\))*$/.test(to)) return refuse('invalid_code', 'A compartment code cannot contain spaces, e.g. 1A(LHF) or Console.');
  if (fixtures.products.some((p) => p.code.endsWith(`-${from}`))) return refuse('in_use', `"${from}" is still used by this company's SKUs, documents or stock.`, 409);
  for (const { config } of s.versions) {
    config.sofaCompartments = config.sofaCompartments.map((e: string | Row) => (e === from ? to : typeof e === 'object' && e.value === from ? { ...e, value: to } : e));
    const { [from]: meta, ...rest } = config.sofaCompartmentMeta;
    config.sofaCompartmentMeta = meta ? { ...rest, [to]: meta } : rest;
  }
  save(s);
  return json({ ok: true, applied: true });
}

/* ── prices by the day they start ─────────────────────────────────────────── */

const SINCE = '2000-01-01';
/** What everything cost before anything was changed here. */
const startPrices = (): Row[] => [
  { kind: 'amounts', ref: '', startsOn: SINCE, changes: { ...START.tierFees, sofaTier2Delta: 100 } },
  ...START.fabrics.map((f: Row) => ({ kind: 'series', ref: f.id, startsOn: SINCE, changes: pick(f, ['sofaTier', 'bedframeTier']) })),
  ...(fixtures.specialAddons as Row[]).map((a) => ({ kind: 'special', ref: a.code, startsOn: SINCE, changes: pick(a, PRICED) })),
];

/** Houzs's foldUpgradePrices: every price from each day on, and what changed when. */
function fold(s: ListsStore, until = '9999-12-31') {
  const items = new Map<string, Row>();
  const of = (kind: string, id: string, blank: Row) => [...items.values()].filter((i) => i.kind === kind).map((i) => ({ [id]: i.ref, ...blank, ...i.fields }));
  const own = (kind: string, id: string) => of(kind, id, { tier2Delta: null, tier3Delta: null }).filter((o: Row) => o.tier2Delta !== null || o.tier3Delta !== null);
  const prices: Row[] = [];
  const changes: Row[] = [];
  const rows = [...startPrices(), ...s.prices].filter((r) => r.startsOn <= until).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  rows.forEach((r, i) => {
    const key = `${r.kind}:${r.ref}`;
    const before = items.get(key)?.fields ?? {};
    const moved = Object.keys(r.changes).filter((k) => JSON.stringify(r.changes[k]) !== JSON.stringify(before[k] ?? null));
    if (r.startsOn !== SINCE && moved.length) {
      changes.push({
        id: r.id, kind: r.kind, ref: r.ref, startsOn: r.startsOn, waiting: r.startsOn > todayMY(),
        was: Object.fromEntries(moved.map((k) => [k, before[k] ?? null])), now: pick(r.changes, moved),
      });
    }
    items.set(key, { kind: r.kind, ref: r.ref, fields: { ...before, ...r.changes } });
    if (rows[i + 1]?.startsOn !== r.startsOn) {
      prices.push({
        from: r.startsOn, addonConfig: items.get('amounts:')!.fields, fabrics: of('series', 'id', {}), specialAddons: of('special', 'code', {}),
        modelOverrides: own('model', 'modelId'), compartmentOverrides: own('compartment', 'compartmentId'),
      });
    }
  });
  return { prices, changes };
}
const pricesToday = (s: ListsStore): Row => fold(s, todayMY()).prices.at(-1)!;

/** One row for an item and a day, with only what differs from the day before. */
function setPrice(s: ListsStore, kind: string, ref: string, startsOn: string, changes: Row) {
  const mine = (r: Row) => r.kind === kind && r.ref === ref;
  const before = Object.assign({}, ...[...startPrices(), ...s.prices].filter((r) => mine(r) && r.startsOn < startsOn).sort((a, b) => a.startsOn.localeCompare(b.startsOn)).map((r) => r.changes)) as Row;
  const same = s.prices.find((r) => mine(r) && r.startsOn === startsOn);
  const next = { ...same?.changes, ...changes };
  for (const k of Object.keys(next)) if (JSON.stringify(next[k]) === JSON.stringify(before[k] ?? null)) delete next[k];
  s.prices = [
    ...s.prices.filter((r) => r !== same),
    ...(Object.keys(next).length ? [{ id: same?.id ?? `sim-price-${s.serial++}`, kind, ref, startsOn, changes: next }] : []),
  ];
}

/** Puts what counts today into the fixtures. */
function apply(s: ListsStore) {
  Object.assign(fixtures.maintenance, clone(listsOn(s, todayMY()).config));
  (fixtures.addons as Row[]).splice(0, fixtures.addons.length, ...clone(s.addons));
  const live = pricesToday(s);
  Object.assign(fixtures.tierFees, live.addonConfig);
  for (const f of fixtures.fabrics as Row[]) Object.assign(f, pick(live.fabrics.find((x: Row) => x.id === f.id) ?? {}, ['sofaTier', 'bedframeTier']));
}

/* ── the addresses ────────────────────────────────────────────────────────── */

/** null = not an address of these pages: the simulation answers it as before. */
export function productListsDispatch(path: string, method: string, body: Row, params: URLSearchParams): Response | null {
  const s = store();
  const [, , id = ''] = path.split('/').map(decodeURIComponent);
  const today = todayMY();

  if (path === '/maintenance-config/resolved') {
    const day = params.get('asOf') || today;
    const v = listsOn(s, day);
    const later = newestFirst(s).filter((x) => x.effectiveFrom > day).at(-1)?.effectiveFrom ?? null;
    return json({ data: v.config, effectiveFrom: v.effectiveFrom, hasPendingPriceChange: !!later, pendingEffectiveFrom: later });
  }
  if (path === '/maintenance-config/history') {
    return json({ history: newestFirst(s).map((v) => ({ ...v, scope: 'master', createdBy: null, isPending: v.effectiveFrom > today })) });
  }
  if (path === '/maintenance-config/changes' && method === 'POST') {
    const v = { id: `sim-lists-${s.serial++}`, config: clone(body.config), effectiveFrom: body.effectiveFrom, notes: body.notes ?? '', createdAt: now() };
    s.versions = [...s.versions, v];
    save(s);
    return json({ ...v, scope: 'master' }, 201);
  }
  if (path.startsWith('/maintenance-config/changes/') && method === 'DELETE') {
    s.versions = s.versions.filter((v) => v.id !== path.split('/')[3]);
    save(s);
    return json(null, 204);
  }
  if (path === '/maintenance-config/sofa-compartments/rename') return renameCompartment(s, body.from, body.to);
  if (path.startsWith('/maintenance-config/sofa-compartments/')) return refuse('not_kept', 'The practice version keeps no photos.', 501);

  if (path === '/addons' && method === 'POST') {
    if (s.addons.some((a) => a.id === body.id)) return refuse('duplicate_id', 'an order add-on with this id already exists', 409);
    s.addons = [...s.addons, { defaultQty: 1, ...body }];
    save(s);
    return json({ addon: body }, 201);
  }
  if (/^\/addons\/[^/]+$/.test(path) && method !== 'GET') {
    const addon = s.addons.find((a) => a.id === id);
    if (!addon) return refuse('not_found', 'Demo add-on not found.', 404);
    if (method === 'DELETE' && getSimulationSnapshot().orders.some((o) => o.items.some((l) => l.item_code === addon.serviceSku))) return refuse('in_use', 'still referenced by existing orders', 409);
    s.addons = method === 'DELETE' ? s.addons.filter((a) => a !== addon) : s.addons.map((a) => (a === addon ? { ...a, ...body } : a));
    save(s);
    return json({ ok: true });
  }

  if (path === '/upgrade-prices' && method === 'GET') return json(fold(s));
  if (path === '/upgrade-prices' && method === 'POST') {
    if (body.startsOn <= today) return refuse('start_date_not_later', 'The start date has to be a later day than today.');
    setPrice(s, body.kind, body.ref, body.startsOn, body.changes);
    save(s);
    return json({ ok: true });
  }
  if (path.startsWith('/upgrade-prices/') && method === 'DELETE') {
    if (!s.prices.some((r) => r.id === id && r.startsOn > today)) return refuse('not_waiting', 'This change has already started, or someone cancelled it.', 409);
    s.prices = s.prices.filter((r) => r.id !== id);
    save(s);
    return json({ ok: true });
  }
  if (path === '/fabric-tier-addon' && method === 'PATCH') {
    setPrice(s, 'amounts', '', today, body);
    save(s);
    return json({ ok: true });
  }
  const own = /^\/fabric-tier-addon\/(special|compartment-special)(?:\/(.+))?$/.exec(path);
  if (own) {
    const [kind, key, live] = own[1] === 'special' ? ['model', 'modelId', pricesToday(s).modelOverrides] : ['compartment', 'compartmentId', pricesToday(s).compartmentOverrides];
    if (method === 'GET') {
      return json(live.map((o: Row) => { const m = (fixtures.models as Row[]).find((x) => x.id === o.modelId); return m ? { ...o, modelName: m.name, modelCode: m.model_code, category: m.category } : o; }));
    }
    setPrice(s, kind, method === 'DELETE' ? decodeURIComponent(own[2]!) : body[key], today, method === 'DELETE' ? { tier2Delta: null, tier3Delta: null } : pick(body, ['tier2Delta', 'tier3Delta']));
    save(s);
    return json({ ok: true });
  }
  if (/^\/fabric-library\/[^/]+\/tier$/.test(path) && method === 'PATCH') {
    setPrice(s, 'series', id, today, { [body.field]: body.tier });
    save(s);
    return json({ ok: true });
  }

  // Special Add-ons themselves are in ./api. Houzs writes down the day of each new price.
  if (path === '/special-addons' && method === 'POST') { setPrice(s, 'special', body.code, SINCE, pick(body, PRICED)); save(s); }
  if (/^\/special-addons\/[^/]+$/.test(path) && method === 'PATCH') {
    const code = (getSimulationSnapshot().specialAddons ?? fixtures.specialAddons as Row[]).find((a) => a.id === id)?.code;
    if (code) { setPrice(s, 'special', code, today, pick(body, PRICED)); save(s); }
  }
  return null;
}
