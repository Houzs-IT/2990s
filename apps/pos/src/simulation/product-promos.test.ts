import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSimulationSnapshot, handleSimulationRequest, resetSimulation } from './api';
import { resetProductPromos } from './product-promos';

const ask = async (path: string, method = 'GET', body?: unknown) => {
  const res = await handleSimulationRequest(`http://localhost/api/scm${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
beforeEach(() => { localStorage.clear(); resetSimulation(); resetProductPromos(); });
afterEach(resetProductPromos);

const order = (extra: Record<string, unknown> = {}) => ({
  debtorName: 'Demo Customer', phone: '+60120000000', paymentMethod: 'cash', depositSen: 200000, applyDeliveryFee: true, ...extra,
  items: [{ itemCode: 'AKKA-FIRM MATT (K)', itemGroup: 'mattress', qty: 1, unitPriceSen: 299000, variants: { sizeId: 'king' } }],
});
const deliveryOf = async (extra?: Record<string, unknown>) => {
  const { docNo } = (await ask('/mfg-sales-orders', 'POST', order(extra))).body;
  return getSimulationSnapshot().orders.find((o) => o.salesOrder.doc_no === docNo)!.items.find((i) => i.item_code === 'SVC-DELIVERY')?.total_sen;
};

describe('what the Products pages save in the practice version', () => {
  it('charges an order the new base fee, and a product its own', async () => {
    await ask('/delivery-fees', 'PATCH', { baseFee: 275 });
    expect((await ask('/delivery-fees')).body).toMatchObject({ baseFee: 275, crossCategoryFee: 125 });
    expect(await deliveryOf()).toBe(27500);

    const fee = { target: [{ modelId: 'demo-model-akka', scope: 'variant', sizeCodes: ['K'] }], standaloneFee: 500, crossCatFollowupFee: 250 };
    const { id } = (await ask('/delivery-fees/special', 'PUT', fee)).body;
    expect((await ask('/delivery-fees/special')).body).toEqual([{ ...fee, id, label: null }]);
    expect(await deliveryOf()).toBe(50000);
    expect(await deliveryOf({ crossCategorySourceDocNo: 'DEMO-SO-0000' })).toBe(25000);

    await ask(`/delivery-fees/special/${id}`, 'DELETE');
    expect(await deliveryOf()).toBe(27500);
  });

  it('keeps a rule that was switched off, and forgets one that was removed', async () => {
    await ask('/pwp-rules/demo-pwp-rule', 'PATCH', { active: false });
    const [rule] = (await ask('/pwp-rules')).body.rules;
    expect(rule).toMatchObject({ active: false, triggerEligibleModelIds: ['demo-model-akka'], qtyPerTrigger: 1 });
    await ask('/pwp-rules/demo-pwp-rule', 'DELETE');
    expect((await ask('/pwp-rules')).body.rules).toEqual([]);
    expect((await ask('/pwp-rules/demo-pwp-rule', 'PATCH', { active: true })).status).toBe(404);
  });

  it('gives the cart only the free items that are on', async () => {
    const { id } = (await ask('/free-item-campaigns', 'POST', { name: 'Lucky Draw', active: false, maxFreeQty: 1, eligible: [] })).body;
    const names = async (path: string) => (await ask(path)).body.map((c: { name: string }) => c.name);
    expect(await names('/free-item-campaigns')).toHaveLength(2);
    expect(await names('/free-item-campaigns?active=1')).not.toContain('Lucky Draw');
    await ask(`/free-item-campaigns/${id}`, 'PATCH', { active: true });
    expect(await names('/free-item-campaigns?active=1')).toContain('Lucky Draw');
  });

  it('checks an order against the gifts as they are now', async () => {
    const gift = { itemCode: 'CONTOUR-PILLOW', itemGroup: 'accessory', qty: 2, unitPriceSen: 0, variants: { freeGift: { giftProductId: 'mfg-demo-pillow' } } };
    const withGift = () => { const o = order(); return ask('/mfg-sales-orders', 'POST', { ...o, items: [...o.items, gift] }); };
    expect((await withGift()).status).toBe(201);
    await ask('/model-free-gifts', 'PUT', { modelId: 'demo-model-akka', gifts: [{ giftProductId: 'mfg-demo-pillow', qty: 1, campaignName: null }] });
    expect((await withGift()).body.error).toBe('free_gift_not_eligible');
  });

  it('counts the vouchers its orders used, and takes no quantity below them', async () => {
    const { campaign } = (await ask('/campaign-promos', 'POST', { name: 'RM 50 Home Voucher', valueCenti: 5000, stockTotal: 3, minPurchaseQty: 0, maxPerOrder: 1, terms: '', active: false })).body;
    const claim = () => ask(`/campaign-promos/${campaign.id}/claim`, 'POST', { appliedCenti: 5000 });
    await ask('/pos-cart', 'PUT', { lines: [{ key: 'mattress', qty: 1, config: { productId: 'mfg-demo-akka-k', kind: 'size', total: 2990 } }], sourceQuoteId: null });
    expect((await claim()).body.error).toBe('campaign_unavailable'); // still off
    expect((await ask('/campaign-promos?activeOnly=1')).body.campaigns).toHaveLength(1);
    await ask(`/campaign-promos/${campaign.id}`, 'PATCH', { active: true });

    const { redemptionId } = (await claim()).body;
    await ask(`/campaign-promos/redemptions/${redemptionId}/confirm`, 'POST', { soDocNo: 'DEMO-SO-0000', customerName: 'Demo Customer' });
    const now = async () => (await ask('/campaign-promos')).body.campaigns.find((c: { id: string }) => c.id === campaign.id);
    expect(await now()).toMatchObject({ stockUsed: 1, remaining: 2 });
    expect((await ask(`/campaign-promos/${campaign.id}`, 'PATCH', { stockTotal: 0 })).body.error).toBe('stock_below_used');
    expect((await ask(`/campaign-promos/redemptions?campaignId=${campaign.id}`)).body.redemptions).toHaveLength(1);
    expect((await ask('/campaign-promos/redemptions?campaignId=demo-home-100')).body.redemptions).toHaveLength(0);

    await ask(`/campaign-promos/redemptions/${redemptionId}/release`, 'POST', { reason: 'cancelled' });
    expect(await now()).toMatchObject({ stockUsed: 0, remaining: 3 });
  });
});
