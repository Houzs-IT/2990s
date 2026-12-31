import { describe, expect, it } from 'vitest';
import { commissionReport, type CommissionInputs } from '@2990s/shared/pos/commission-report';
import type { CommissionLine } from './commission-kpi-units';

/* The whole report around the day sofa sets start to count (owner 2026-12-31):
   one 2-seater in WEAVE twice, on an order of 15 December and on one of the 16th. */
const line: CommissionLine = {
  itemCode: '5159-2S', qty: 2, totalCenti: 600_000, specialSurchargeCenti: 0, itemGroup: 'sofa', buildKey: null,
  fabricId: 'WEA', specialCodes: [], specialChoices: {}, compartmentCode: '2S',
};
const order = (docNo: string, soDate: string) => ({
  docNo, soDate, salespersonId: 'amy', goodsCenti: 600_000, totalCenti: 600_000, goodsKnown: true, deliveryFee: null,
});
const config = {
  baseBps: 100, personalKpiThresholdCenti: 5_000_000, personalKpiBonusBps: 50, showroomKpiThresholdCenti: 40_000_000,
  showroomKpiBonusBps: 50, overrideBaseBps: 50, overrideKpiBonusBps: 50, overrideMode: 'showroom',
};

const report = (over: Partial<CommissionInputs> = {}) => commissionReport({
  from: '2026-12-01', to: '2026-12-31', config, levels: [], targets: [], credits: [], locked: null,
  profiles: [{ staffId: 'amy', staffName: 'Amy', staffCode: 'A', tier: 'sales', showroomId: 'r', showroomName: 'Room', active: true, countsTowardGroup: true }],
  activeItems: [{
    id: 'weave', flagType: 'fabric', ref: 'WEA', refs: ['WEA'], label: 'WEAVE', bonusCenti: 5_000, qtyTiers: [],
    countsAsRevenue: false, active: true, effectiveFrom: '2026-12-01',
  }],
  orders: [order('OLD', '2026-12-15'), order('NEW', '2026-12-16')],
  lines: new Map([['OLD', [line]], ['NEW', [line]]]),
  catalog: [{ code: '5159-2S', category: 'SOFA', modelId: null }],
  prices: [{
    from: '2000-01-01', fabrics: [], modelOverrides: [], compartmentOverrides: [], specialAddons: [], addonConfig: null,
  }],
  naming: { options: { product: [], category: [], fabric: [], special: [] }, ready: { product: false, category: false, fabric: false, special: false } },
  ...over,
} as unknown as CommissionInputs);

describe('a report across the start date', () => {
  it('pays the order of the 15th once and the one of the 16th for each sofa set', () => {
    const row = report().showrooms[0]!.rows[0]!;
    expect(row.itemKpiCenti).toBe(15_000);
    expect(row.kpiDetail[0]).toMatchObject({ qty: 3, orders: [{ docNo: 'OLD', qty: 1 }, { docNo: 'NEW', qty: 2 }] });
    expect(report().baselines.map((b) => [b.docNo, b.kpiUnits])).toEqual([['NEW', { weave: 2 }], ['OLD', { weave: 1 }]]);
  });

  it('takes nothing back from a closed period whose order kept the count it was closed with', () => {
    const kept = { docNo: 'OLD', staffId: 'amy', goodsCenti: 500_000, excludedCenti: 0, kpiUnits: { weave: 1 } };
    const old = order('OLD', '2026-12-15');
    const r = report({ from: '2026-12-16', orders: [], locked: { baselines: new Map([['OLD', kept]]), orders: [old], changed: [old] } });
    expect(r.carry!.changes).toEqual([expect.objectContaining({ docNo: 'OLD', goodsCenti: 100_000, kpiUnits: {} })]);
  });
});
