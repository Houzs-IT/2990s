import { describe, expect, it } from 'vitest';
import type { ItemKpiFlag } from '@2990s/shared/hr-commission';
import { orderFigures, type CommissionLine, type UnitContext } from './commission-kpi-units';
import { planDeliveryFeeRemoval } from './delivery-fee-removal';

/* What a removed delivery fee does to the goods commission and targets read:
   goods less the item-KPI exclusion, both from each line's total after discount. */
const line = (itemCode: string, itemGroup: string, totalCenti: number, over: Partial<CommissionLine> = {}): CommissionLine => ({
  itemCode, itemGroup, totalCenti, qty: 1, specialSurchargeCenti: 0, buildKey: null, fabricId: null,
  specialCodes: [], specialChoices: {}, compartmentCode: null, ...over,
});
const ctx: UnitContext = { categoryOf: (c) => (c.startsWith('SOFA') ? 'SOFA' : 'MATTRESS'), fabricAddonMyr: () => 125 };
const rule = (over: Partial<ItemKpiFlag>): ItemKpiFlag => ({
  flagType: 'product', ref: '', refs: [], bonusCenti: 5_000, countsAsRevenue: false, qtyTiers: [], effectiveFrom: null, ...over,
} as ItemKpiFlag);

const commissionable = (goods: CommissionLine[], feeRM: number, removed: boolean, flags: ItemKpiFlag[] = []) => {
  const plan = removed ? planDeliveryFeeRemoval(feeRM, goods.map((l, i) => ({ key: String(i), lineTotalCenti: l.totalCenti }))) : null;
  const net = goods.map((l, i) => ({ ...l, totalCenti: l.totalCenti - (plan?.discountByLineKey[String(i)] ?? 0) }));
  const goodsCenti = net.reduce((s, l) => s + l.totalCenti, 0);
  const lines = [...net, line('SVC-DELIVERY', 'service', feeRM * 100)];
  const { figures } = orderFigures({ docNo: 'SO-1', salespersonId: 's', goodsCenti }, lines, flags, ctx);
  return { goods: figures.goodsCenti - figures.excludedCenti, kpi: figures.kpiUnits };
};

describe('commission after a removed delivery fee', () => {
  const mattress = line('MATT-K', 'mattress', 378_000);

  it('product 3,780, fee 250: commission is paid on 3,780 charged and 3,530 removed', () => {
    expect(commissionable([mattress], 250, false).goods).toBe(378_000);
    expect(commissionable([mattress], 250, true).goods).toBe(353_000);
  });

  it('a fabric KPI keeps its bonus and the whole fee still comes off', () => {
    const sofa = line('SOFA-3S', 'sofa', 312_500, { fabricId: 'EM' });
    const flags = [rule({ flagType: 'fabric', ref: 'EM', refs: ['EM'] })];
    const charged = commissionable([sofa], 250, false, flags);
    const removed = commissionable([sofa], 250, true, flags);
    expect(charged.goods - removed.goods).toBe(25_000);
    expect(removed.kpi).toEqual(charged.kpi);
  });

  /* The item is paid by its fixed bonus, not the percentage, so the share of the
     fee that lands on it (here a tenth) does not reduce commission. */
  it('the share landing on a product KPI item does not reduce commission', () => {
    const flags = [rule({ ref: 'PILLOW', refs: ['PILLOW'] })];
    const goods = [mattress, line('PILLOW', 'accessories', 42_000)];
    const lost = commissionable(goods, 250, false, flags).goods - commissionable(goods, 250, true, flags).goods;
    expect(lost).toBe(22_500);
  });
});
