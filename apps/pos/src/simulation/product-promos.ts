// Local-simulation stand-ins for what Products › Delivery fee, PWP & Promo and Campaign
// Promos save. Fictional data only; never calls fetch. What is saved goes into the fixtures
// themselves, so the selling screens and the order checks of ./api.ts go by it too.
import { computeSoDeliveryFee, deliveryTargetMatchesAnyLine, parseRuleTargets } from '@2990s/shared';
import * as fixtures from './fixtures';

type Row = Record<string, any>;
const KEY = '2990:mobile-simulation:product-promos:v1';

/** Everything these pages change. There are no special delivery fees to begin with. */
const lists: Record<'rules' | 'gifts' | 'freeItems' | 'vouchers' | 'specialFees', Row[]> = {
  rules: fixtures.pwpRules, gifts: fixtures.modelGifts, freeItems: fixtures.freeItemCampaigns, vouchers: fixtures.campaigns, specialFees: [],
};
const written = () => JSON.stringify({ fees: fixtures.deliveryFees, ...lists });
const ORIGINAL = written();
function read(text: string) {
  const saved = JSON.parse(text) as Row;
  Object.assign(fixtures.deliveryFees, saved.fees);
  for (const [name, list] of Object.entries(lists)) list.splice(0, list.length, ...(saved[name] ?? []));
}
const save = () => { try { localStorage.setItem(KEY, written()); } catch { /* memory still works */ } };
try {
  const saved = localStorage.getItem(KEY);
  if (saved) read(saved);
} catch { /* unavailable or corrupt: as at the start */ }

export function resetProductPromos(): void { read(ORIGINAL); save(); }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-pos-simulation': 'local-only' },
});
const missing = () => json({ error: 'not_found', reason: 'Not in the demo data any more.' }, 404);

/** Adds a row, changes the one with this id, or takes it out (`row` null). undefined: no such row. */
function put(list: Row[], id: string | undefined, row: Row | null): Row | undefined {
  const at = id ? list.findIndex((r) => r.id === id) : list.length;
  if (at < 0) return undefined;
  const after = row && { ...list[at], ...row, id: id ?? `demo-${Date.now()}-${list.length}` };
  const [before] = list.splice(at, 1, ...(after ? [after] : []));
  save();
  return after ?? before;
}

/** null = not an address of these pages: the simulation answers it as before. `redemptions`
 *  are the home vouchers its orders used. */
export function productPromosDispatch(path: string, method: string, body: Row, params: URLSearchParams, redemptions: Row[]): Response | null {
  const [, page, id, action] = path.split('/');
  const now = new Date().toISOString();

  if (page === 'delivery-fees' && id === 'special') {
    if (method === 'GET') return json(lists.specialFees);
    const { id: which, ...fee } = body;
    const done = method === 'DELETE' ? put(lists.specialFees, action, null) : put(lists.specialFees, which, { ...fee, label: fee.label ?? null });
    return done ? json({ ok: true, id: done.id }) : missing();
  }
  if (path === '/delivery-fees' && method === 'PATCH') {
    Object.assign(fixtures.deliveryFees, body);
    save();
    return json({ ok: true });
  }

  if (page === 'pwp-rules' && method !== 'GET') {
    const rule = put(lists.rules, id, method === 'DELETE' ? null : { ...(id ? {} : { createdAt: now }), ...body, updatedAt: now });
    return rule ? json(method === 'DELETE' ? { ok: true } : { rule }, id ? 200 : 201) : missing();
  }

  if (page === 'model-free-gifts' && method !== 'GET') {
    const modelId = method === 'DELETE' ? id : body.modelId;
    const model = fixtures.models.find((m) => m.id === modelId);
    if (!model) return missing();
    const others = lists.gifts.filter((g) => g.modelId !== modelId);
    const row = { modelId, modelName: model.name, modelCode: model.model_code, category: model.category, gifts: body.gifts, updatedAt: now };
    lists.gifts.splice(0, lists.gifts.length, ...others, ...(method === 'DELETE' ? [] : [row]));
    save();
    return json({ ok: true });
  }

  if (page === 'free-item-campaigns') {
    if (method === 'GET') return json(params.get('active') === '1' ? lists.freeItems.filter((c) => c.active) : lists.freeItems);
    const campaign = put(lists.freeItems, id, method === 'DELETE' ? null : body);
    return campaign ? json({ ok: true, id: campaign.id }) : missing();
  }

  if (path === '/campaign-promos/redemptions') {
    return json({ redemptions: redemptions.filter((r) => !params.get('campaignId') || r.campaign_id === params.get('campaignId')).reverse() });
  }
  if (page === 'campaign-promos' && !action) {
    const wire = (c: Row) => {
      const stockUsed = redemptions.filter((r) => r.campaign_id === c.id && r.status !== 'RELEASED').length;
      return { ...c, stockUsed, remaining: Math.max(0, c.stockTotal - stockUsed) };
    };
    if (method === 'GET') return json({ campaigns: lists.vouchers.filter((c) => c.active || params.get('activeOnly') !== '1').map(wire) });
    const before = lists.vouchers.find((c) => c.id === id);
    if (before && body.stockTotal < wire(before).stockUsed) return json({ error: 'stock_below_used', reason: 'More are used already.' }, 409);
    const campaign = put(lists.vouchers, id, { ...(id ? {} : { createdAt: now }), ...body, updatedAt: now });
    return campaign ? json({ campaign: wire(campaign) }, id ? 200 : 201) : missing();
  }
  return null;
}

/** What an order pays for its delivery, in RM: Houzs's own sum, special fees included. */
export function orderDeliveryFee(order: Row): number {
  const lines = ((order.items ?? []) as Row[]).filter((l) => !l.variants?.freeItem).map((l) => {
    const product = fixtures.products.find((p) => p.code === l.itemCode);
    return {
      category: String(l.itemGroup ?? '').toUpperCase(), modelId: product?.model_id ?? null, sizeCode: product?.size_code ?? null,
      builtCompartments: ((l.variants?.cells ?? []) as Row[]).map((c) => String(c.moduleId)),
    };
  });
  const combos = new Map(fixtures.combos.map((c) => [c.id, c.modules]));
  return computeSoDeliveryFee({
    categoryIds: lines.map((l) => l.category.toLowerCase()).filter((c) => ['sofa', 'mattress', 'bedframe'].includes(c)),
    specialModels: lists.specialFees.filter((fee) => deliveryTargetMatchesAnyLine(lines, parseRuleTargets(fee.target), combos))
      .map((fee) => ({ standaloneFee: fee.standaloneFee, crossCategoryFollowupFee: fee.crossCatFollowupFee })),
    isCrossCategoryFollowup: Boolean(order.crossCategorySourceDocNo),
    additionalFee: Number(order.additionalDeliveryFee ?? 0),
  }, fixtures.deliveryFees).total;
}
