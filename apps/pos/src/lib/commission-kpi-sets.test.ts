import { describe, expect, it } from 'vitest';
import type { ItemKpiFlag } from '@2990s/shared/hr-commission';
import {
  addOrderUnits, orderFigures, settleKpiTallies, type CommissionLine, type KpiTallies, type UnitContext,
} from './commission-kpi-units';

/* A KPI item on a sofa pays once for each SOFA SET, on orders dated 2026-12-16
   or later (owner 2026-12-31). The numbered cases are the brief's own table. */

const ctx: UnitContext = {
  categoryOf: (code) => (code.startsWith('BF') ? 'BEDFRAME' : code.startsWith('PILLOW') ? 'FABRIC_ACCESSORY' : 'SOFA'),
  fabricAddonMyr: () => 190,
  specialPricesCenti: ({ codes }) => Object.fromEntries(codes.map((c) => [c, 49_000])),
};
const fabric = (id: string, ref: string): ItemKpiFlag => ({ id, flagType: 'fabric', ref, bonusCenti: 5_000 });
const latex: ItemKpiFlag = {
  id: 'latex', flagType: 'special', ref: 'Latex Seat', bonusCenti: 5_000,
  qtyTiers: [{ aboveQty: 4, bonusCenti: 7_000 }, { aboveQty: 9, bonusCenti: 10_000 }],
};
const FLAGS: ItemKpiFlag[] = [
  fabric('weave', 'WEA'), fabric('embrace', 'EM'), fabric('homely', 'BROWNIE'), latex,
  { id: 'bed', flagType: 'category', ref: 'BEDFRAME', bonusCenti: 4_000 },
];
const LATEX = { specialCodes: ['Latex Seat'] };

const line = (itemCode: string, fabricId: string | null, over: Partial<CommissionLine> = {}): CommissionLine => ({
  itemCode, qty: 1, totalCenti: 300_000, specialSurchargeCenti: 0, itemGroup: 'sofa', buildKey: null,
  fabricId, specialCodes: [], specialChoices: {},
  compartmentCode: itemCode.includes('-') ? itemCode.slice(itemCode.indexOf('-') + 1) : null, ...over,
});

const figures = (lines: CommissionLine[], soDate: string | null = '2026-12-16') =>
  orderFigures({ docNo: 'D', salespersonId: 's1', goodsCenti: 0, soDate }, lines, FLAGS, ctx).figures;
const counts = (lines: CommissionLine[], soDate?: string) => figures(lines, soDate).kpiUnits;
/** What a period holding these orders pays one salesperson, in RM. */
const pays = (...orders: CommissionLine[][]): number => {
  const t: KpiTallies = new Map();
  orders.forEach((o, i) => addOrderUnits(t, 's1', `D${i}`, counts(o), new Map(FLAGS.map((f) => [f.id!, f]))));
  return settleKpiTallies(t.get('s1'), (f) => f.ref).bonusCenti / 100;
};

const twoA = (f: string | null, over = {}) => line('KABBIN-2A(LHF)', f, over);
const chaise = (f: string | null, over = {}) => line('KABBIN-L(RHF)', f, over);

describe('the brief', () => {
  it.each<[number, string, number, CommissionLine[]]>([
    [1, 'one WEAVE sofa, 2A + L on two lines', 50, [twoA('WEA'), chaise('WEA')]],
    [2, 'one WEAVE sofa, one line with a layout', 50, [line('SOFA 5576', 'WEA')]],
    [3, '5159 2S in WEAVE on two lines', 100, [line('5159-2S', 'WEA'), line('5159-2S', 'WEA')]],
    [4, '5159 2S in WEAVE, one line, quantity 2', 100, [line('5159-2S', 'WEA', { qty: 2 })]],
    [5, 'KABBIN 2A + L and 5159 1S, both EMBRACE', 100, [twoA('EM'), chaise('EM'), line('5159-1S', 'EM')]],
    [6, 'one WEAVE sofa and one in ordinary fabric', 50, [line('5159-2S', 'WEA'), line('5159-2S', 'PLAIN')]],
    [7, 'one WEAVE sofa with Latex Seat', 100, [twoA('WEA', LATEX), chaise('WEA', LATEX)]],
    [8, 'one WEAVE sofa and one HOMELY sofa', 100, [line('5159-2S', 'WEA'), line('5159-2S', 'BROWNIE')]],
  ])('%i. %s', (_n, _what, rm, lines) => expect(pays(lines)).toBe(rm));

  it('9. five Latex Seat sets in a period, two of them on one order', () => {
    const one = [line('5159-2S', null, LATEX)];
    expect(pays([...one, ...one], one, one, one)).toBe(350);
  });

  it('10. test 3 dated 2026-12-15 still pays once for the order', () => {
    const lines = [line('5159-2S', 'WEA'), line('5159-2S', 'WEA')];
    expect(counts(lines, '2026-12-15')).toEqual({ weave: 1 });
    expect(counts(lines, '2026-12-16T00:00:00+08:00')).toEqual({ weave: 2 });
  });
});

describe('a sofa built in the POS: its pieces share a buildKey', () => {
  const build = (key: string, over = {}) => [twoA('WEA', { buildKey: key, ...over }), chaise('WEA', { buildKey: key, totalCenti: 0, ...over })];
  it('is one set, and two builds or a quantity of 2 are two', () => {
    expect(counts(build('a'))).toEqual({ weave: 1 });
    expect(counts([...build('a'), ...build('b')])).toEqual({ weave: 2 });
    expect(counts(build('a', { qty: 2 }))).toEqual({ weave: 2 });
  });
});

describe('a sofa keyed in the ERP: loose pieces', () => {
  it('two of every piece are two sets, on two lines or as a quantity', () => {
    expect(counts([twoA('WEA'), chaise('WEA'), twoA('WEA'), chaise('WEA')])).toEqual({ weave: 2 });
    expect(counts([twoA('WEA', { qty: 2 }), chaise('WEA', { qty: 2 })])).toEqual({ weave: 2 });
  });

  it('a repeated middle piece is still one set', () => {
    expect(counts([line('X-1A(LHF)', 'WEA'), line('X-1NA', 'WEA', { qty: 2 }), line('X-1A(RHF)', 'WEA')])).toEqual({ weave: 1 });
  });

  it('only the set that carries the add-on counts, and only its price leaves goods', () => {
    const f = figures([twoA('PLAIN', LATEX), chaise('PLAIN', LATEX), twoA('PLAIN'), chaise('PLAIN')]);
    expect(f.kpiUnits).toEqual({ latex: 1 });
    expect(f.excludedCenti).toBe(49_000);
  });

  it('one sofa whose second piece has no colour yet is one set', () => {
    expect(counts([twoA('WEA', LATEX), chaise(null, LATEX)])).toEqual({ weave: 1, latex: 1 });
  });

  it('a 7FT base and a 6FT one of one model are one sofa; two 7FT are two', () => {
    expect(counts([line('8212-7FT', 'WEA'), line('8212-6FT', 'WEA')])).toEqual({ weave: 1 });
    expect(counts([line('8212-7FT', 'WEA'), line('8212-7FT', 'WEA')])).toEqual({ weave: 2 });
  });

  it('two sizes sold whole, a 2-seater and a 1-seater, are two sofas', () => {
    expect(counts([line('5159-2S', 'WEA'), line('5159-1S', 'WEA')])).toEqual({ weave: 2 });
  });
});

describe('what does not change', () => {
  it('KPI item sales are the charge of every set, once', () => {
    expect(figures([line('5159-2S', 'WEA'), line('5159-2S', 'WEA')]).excludedCenti).toBe(38_000);
    expect(figures([line('5159-2S', 'WEA', { qty: 2 })]).excludedCenti).toBe(38_000);
  });

  it('a KPI item on something other than a sofa still counts once for the order', () => {
    expect(counts([line('BF-Q', null, { qty: 3, itemGroup: 'bedframe' }), line('BF-K', null, { itemGroup: 'bedframe' })])).toEqual({ bed: 1 });
  });

  it('a pillow in the fabric and a sofa at RM 0 count nothing', () => {
    expect(counts([line('PILLOW-L', 'WEA', { itemGroup: 'fabric_accessory' }), line('5159-2S', 'WEA', { totalCenti: 0 })])).toEqual({});
  });

  it('an order before the start date keeps its old figures to the sen', () => {
    const lines = [twoA('PLAIN', LATEX), chaise('PLAIN', LATEX), twoA('PLAIN'), chaise('PLAIN')];
    expect(figures(lines, '2026-12-15')).toMatchObject({ kpiUnits: { latex: 1 }, excludedCenti: 98_000 });
  });
});
