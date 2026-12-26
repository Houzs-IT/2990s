import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { todayMY } from '@2990s/shared';

const LATER = '2099-01-01';
let api: typeof import('./api');
/** As when the page is loaded again: only what is in localStorage is still there. */
const reload = async () => { vi.resetModules(); api = await import('./api'); };
const send = async (path: string, method = 'GET', body?: unknown) => {
  const res = await api.handleSimulationRequest(`/api/scm${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};
const lists = async (day = '') => (await send(`/maintenance-config/resolved?scope=master${day && `&asOf=${day}`}`)).body;
const divan10 = (config: { divanHeights: { value: string; sellingPriceSen?: number }[] }) => config.divanHeights.find((d) => d.value === '10')!.sellingPriceSen;

beforeEach(async () => { localStorage.clear(); await reload(); });
afterEach(() => localStorage.clear());

describe('the option lists of the practice version', () => {
  const saved = (config: { divanHeights: { value: string }[] }, sellingPriceSen: number) =>
    ({ ...config, divanHeights: config.divanHeights.map((d) => (d.value === '10' ? { ...d, sellingPriceSen } : d)) });

  it('keep a change of today, and one of a later day until its day', async () => {
    const now = (await lists()).data;
    await send('/maintenance-config/changes', 'POST', { scope: 'master', config: saved(now, 19000), effectiveFrom: todayMY() });
    await send('/maintenance-config/changes', 'POST', { scope: 'master', config: saved(now, 29000), effectiveFrom: LATER });
    await reload();
    expect(await lists()).toMatchObject({ hasPendingPriceChange: true, pendingEffectiveFrom: LATER, effectiveFrom: todayMY() });
    expect([divan10((await lists()).data), divan10((await lists(LATER)).data)]).toEqual([19000, 29000]);
    // The newest day first, and only that one waits.
    const { history } = (await send('/maintenance-config/history?scope=master')).body;
    expect(history.map((h: { isPending: boolean }) => h.isPending)).toEqual([true, false, false, false]);
    expect((await send(`/maintenance-config/changes/${history[0].id}`, 'DELETE')).status).toBe(204);
    expect((await lists()).hasPendingPriceChange).toBe(false);
  });

  it('rename a compartment only when nothing uses it and the new code is free', async () => {
    const rename = (from: string, to: string) => send('/maintenance-config/sofa-compartments/rename', 'POST', { from, to });
    const config = (await lists()).data;
    await send('/maintenance-config/changes', 'POST', { scope: 'master', config: { ...config, sofaCompartments: [...config.sofaCompartments, 'NEW1'] }, effectiveFrom: todayMY() });
    expect((await rename('2NA', '2NB')).body.error).toBe('in_use');
    expect((await rename('NEW1', '2NA')).body.error).toBe('code_exists');
    expect((await rename('NEW1', 'NEW 2')).body.error).toBe('invalid_code');
    expect((await rename('NEW1', 'NEW2')).status).toBe(200);
    expect((await lists()).data.sofaCompartments.slice(-1)).toEqual(['NEW2']);
  });
});

describe('the add-ons of the practice version', () => {
  it('keep an order add-on, and refuse to delete one that is on an order', async () => {
    const row = { id: 'dispose-wardrobe', label: 'Dispose old wardrobe', kind: 'flat', price: 200, perFloorItem: null, unit: null, enabled: true, showAtHandover: true, serviceSku: null, sortOrder: 9 };
    expect((await send('/addons', 'POST', row)).status).toBe(201);
    expect((await send('/addons', 'POST', row)).status).toBe(409);
    await send('/addons/dispose-wardrobe', 'PATCH', { price: 210 });
    await reload();
    const mine = async () => (await send('/addons')).body.addons.find((a: { id: string }) => a.id === 'dispose-wardrobe');
    expect((await mine()).price).toBe(210);
    expect((await send('/addons/dispose-wardrobe', 'DELETE')).status).toBe(200);
    expect(await mine()).toBeUndefined();

    const order = await send('/mfg-sales-orders', 'POST', {
      debtorName: 'Demo Customer', phone: '+60120000000', address1: '1 Demo Lane', customerState: 'Selangor', city: 'Petaling Jaya', postcode: '47300', paymentMethod: 'cash', depositSen: 309000,
      items: [{ itemCode: 'AKKA-FIRM MATT (K)', itemGroup: 'mattress', qty: 1, unitPriceSen: 299000, variants: { sizeId: 'king' } }], addons: [{ id: 'dispose-mattress', qty: 1 }],
    });
    expect(order.status).toBe(201);
    expect(await send('/addons/dispose-mattress', 'DELETE')).toMatchObject({ status: 409, body: { reason: 'still referenced by existing orders' } });
  });

  it('write down what a fabric add-on was and is, and start a later one on its day', async () => {
    await send('/fabric-tier-addon', 'PATCH', { sofaTier2Delta: 190 });
    expect((await send('/upgrade-prices', 'POST', { kind: 'amounts', ref: '', startsOn: todayMY(), changes: { sofaTier2Delta: 1 } })).status).toBe(400);
    await send('/upgrade-prices', 'POST', { kind: 'amounts', ref: '', startsOn: LATER, changes: { sofaTier2Delta: 290 } });
    await reload();
    expect((await send('/fabric-tier-addon')).body.sofaTier2Delta).toBe(190);
    const { prices, changes } = (await send('/upgrade-prices')).body;
    expect(prices.at(-1)).toMatchObject({ from: LATER, addonConfig: { sofaTier2Delta: 290 } });
    expect(changes.slice(-2)).toMatchObject([
      { startsOn: todayMY(), waiting: false, was: { sofaTier2Delta: 125 }, now: { sofaTier2Delta: 190 } },
      { startsOn: LATER, waiting: true, was: { sofaTier2Delta: 190 }, now: { sofaTier2Delta: 290 } },
    ]);
    expect((await send(`/upgrade-prices/${changes.at(-1).id}`, 'DELETE')).status).toBe(200);
    expect((await send(`/upgrade-prices/${changes.at(-2).id}`, 'DELETE')).status).toBe(409);
  });

  it('give a sofa with a corner amounts of its own, and take them back', async () => {
    const own = async () => (await send('/fabric-tier-addon/compartment-special')).body;
    await send('/fabric-tier-addon/compartment-special', 'PUT', { compartmentId: 'CNR', tier2Delta: 250, tier3Delta: null });
    expect(await own()).toEqual([{ compartmentId: 'CNR', tier2Delta: 250, tier3Delta: null }]);
    await send('/fabric-tier-addon/compartment-special/CNR', 'DELETE');
    expect(await own()).toEqual([]);
  });
});
