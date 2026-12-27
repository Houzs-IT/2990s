import { describe, it, expect } from 'vitest';
import {
  BUNDLES,
  detectBundle,
  familySignature,
  groupSofas,
  cellEffectiveBbox,
  cellBbox,
  cellsBbox,
  centerCellsWithin,
  moduleFootprint,
  findModule,
  classifySofaCompartment,
  isAccessoryModule,
  isWideArmSeat,
  computeSofaPrice,
  analyzeSofa,
  hasArmConflict,
  findSnap,
  cellsToPoSkus,
  summarizeSofaCells,
  describeSofaLine,
  fabricSurchargeFor,
  fabricColourSuffix,
  sofaModuleSellingPricesFromSkus,
  mirrorCode,
  mirrorModules,
  canMirror,
  SNAP_CM,
  representativeArtCode,
  lCapEdgeOf,
  cellEdges,
  EDGE_W,
  EDGE_N,
  EDGE_E,
  EDGE_S,
  orderSofaCellsLeftToRight,
  headrestBackTarget,
  headrestSeatRect,
  type Cell,
  type Depth,
  type SofaProductPricing,
} from '../sofa-build';

/**
 * PORT_DESIGN §5.3 acceptance tests for sofa-build pure functions.
 * analyzeSofa + findSnap tests live alongside their implementation in step B.
 */

/* Every money field on SofaProductPricing is SEN as of 2026-08-17 (ported from
   Houzs, who moved on 2026-08-14). The fixtures below are still written in
   ringgit for readability and converted here, so a reader can compare them
   against the assertions without doing arithmetic. Combo `pricesByHeight` is
   NOT wrapped — it was always authored in centi, which IS sen, and is now
   carried through unconverted. */
const RM = (ringgit: number): number => ringgit * 100;

const pricing = (overrides: Partial<SofaProductPricing> = {}): SofaProductPricing => ({
  reclinerUpgradeSen: RM(200),
  compartments: [
    { compartmentId: '1A(LHF)',  active: true, priceSen: RM(1500) },
    { compartmentId: '1A(RHF)',  active: true, priceSen: RM(1500) },
    { compartmentId: '1NA',   active: true, priceSen: RM(1200) },
    { compartmentId: '2A(LHF)',  active: true, priceSen: RM(2400) },
    { compartmentId: '2A(RHF)',  active: true, priceSen: RM(2400) },
    { compartmentId: '2NA',   active: true, priceSen: RM(2200) },
    { compartmentId: 'CNR',   active: true, priceSen: RM(1800) },
    { compartmentId: 'L(RHF)',   active: true, priceSen: RM(1900) },
    { compartmentId: 'L(LHF)',   active: true, priceSen: RM(1900) },
    { compartmentId: 'Console', active: true, priceSen: RM(800)  },
  ],
  bundles: [
    { bundleId: '1S',  active: true, priceSen: RM(1400) },
    { bundleId: '2S',  active: true, priceSen: RM(2300) },
    { bundleId: '3S',  active: true, priceSen: RM(3500) },
    { bundleId: '2+L', active: true, priceSen: RM(4000) },
    { bundleId: '3+L', active: true, priceSen: RM(4500) },
  ],
  ...overrides,
});

/* Case 1 — bundle auto-detect for the canonical 5 signatures. */
describe('detectBundle', () => {
  it('matches 1A+2NA+L → 3+L', () => {
    expect(detectBundle(['1A(LHF)', '2NA', 'L(RHF)'])?.id).toBe('3+L');
  });
  it('matches 1A → 1S, 2A → 2S, 1A+2A → 3S, 2A+L → 2+L', () => {
    expect(detectBundle(['1A(LHF)'])?.id).toBe('1S');
    expect(detectBundle(['2A(RHF)'])?.id).toBe('2S');
    expect(detectBundle(['1A(LHF)', '2A(RHF)'])?.id).toBe('3S');
    expect(detectBundle(['2A(LHF)', 'L(LHF)'])?.id).toBe('2+L');
  });
  it('returns null when no signature matches', () => {
    expect(detectBundle(['1NA', '1NA'])).toBeNull();
  });
  // 2.5-Seater is a Quick-Pick-only widened 2-seater (Loo 2026-05-23). It must
  // exist in BUNDLES (so the POS quick-pick list renders it) but must NEVER be
  // auto-detected from a custom build — there is no 2.5A module to compose, so
  // its signature '2.5A' is unreachable. These guard that contract.
  it('exposes a 2.5S bundle labelled 2.5-Seater', () => {
    const b = BUNDLES.find((x) => x.id === '2.5S');
    expect(b?.label).toBe('2.5-Seater');
  });
  it('never auto-detects 2.5S from real modules', () => {
    expect(detectBundle(['2A(LHF)'])?.id).toBe('2S');           // wider-looking 2-seater still maps to 2S
    expect(detectBundle(['2A(LHF)', '2A(RHF)'])?.id).not.toBe('2.5S');
    expect(detectBundle(['1A(LHF)', '1NA', '2A(RHF)'])?.id).not.toBe('2.5S');
  });
});

/* F3 — per-seat upgrade label suffix on the cart/order summary. */
describe('summarizeSofaCells upgrade suffix', () => {
  const cell = (moduleId: string, recliners: { seatIdx: number; open: boolean }[]): Cell =>
    ({ id: 'c1', moduleId, x: 0, y: 0, rot: 0, recliners });

  it('appends "+ N <label>" when seats are upgraded and a label is given', () => {
    const cells = [cell('2A(LHF)', [{ seatIdx: 0, open: false }, { seatIdx: 1, open: true }])];
    expect(summarizeSofaCells(cells, '24', 'Power slide')).toBe('2-Seater + 2 Power slide');
  });
  it('omits the suffix when no label is passed (back-compat)', () => {
    const cells = [cell('1A(LHF)', [{ seatIdx: 0, open: false }])];
    expect(summarizeSofaCells(cells, '24')).toBe('1-Seater');
  });
  it('omits the suffix when no seat is upgraded', () => {
    const cells = [cell('1A(LHF)', [])];
    expect(summarizeSofaCells(cells, '24', 'Headrest')).toBe('1-Seater');
  });
  it('drops accessories before signing', () => {
    expect(familySignature(['1A(LHF)', 'Console', '2A(RHF)'])).toBe('1A+2A');
    expect(detectBundle(['1A(LHF)', 'Console', '2A(RHF)'])?.id).toBe('3S');
  });
});

/* Loo 2026-06-04 — every multi-module sofa line must surface its compartment
 * make-up. A bundle-matched group used to collapse to the bare commercial
 * label ("2 + L"), hiding WHAT the sofa is built from, while non-matching
 * builds (e.g. Booqit's 1B+CNR+2A) showed "Custom (1B+2A+CNR)". The bundle
 * label now carries the same parenthesised family signature. */
describe('summarizeSofaCells compartment breakdown', () => {
  it('appends the compartment make-up to a multi-module bundle match (2+L)', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
    ];
    expect(summarizeSofaCells(cells, '24')).toBe('2 + L (2A+L)');
  });

  it('appends the make-up to a closed 3-seater', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',     x: 95,  y: 0, rot: 0 },
      { id: 'c', moduleId: '1A(RHF)', x: 170, y: 0, rot: 0 },
    ];
    expect(summarizeSofaCells(cells, '24')).toBe('3-Seater (1A+1A+1NA)');
  });

  it('keeps the bare label for a single-module bundle (whole-piece 2-Seater)', () => {
    const cells: Cell[] = [{ id: 'a', moduleId: '2A(LHF)', x: 0, y: 0, rot: 0 }];
    expect(summarizeSofaCells(cells, '24')).toBe('2-Seater');
  });

  it('keeps the Custom fallback for non-matching builds (Booqit corner)', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1B(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'CNR',     x: 115, y: 0, rot: 0 },
      { id: 'c', moduleId: '2A(RHF)', x: 220, y: 0, rot: 0 },
    ];
    expect(summarizeSofaCells(cells, '24')).toBe('Custom (1B+2A+CNR)');
  });

  it('upgrade suffix appends after the breakdown', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0, y: 0, rot: 0, recliners: [{ seatIdx: 0, open: false }] },
      { id: 'b', moduleId: 'L(RHF)', x: 158, y: 0, rot: 0 },
    ];
    expect(summarizeSofaCells(cells, '24', 'Power slide')).toBe('2 + L (2A+L) + 1 Power slide');
  });
});

/* Invoice/order line description (Track 2 §8.1 decomposition rule). Single-piece
 * bundles show the name; multi-piece decompose to oriented module ids. Reads the
 * stored order_items.config (bundleId for Quick-Pick, cells for Custom Build). */
describe('describeSofaLine', () => {
  const cell = (
    moduleId: string,
    x: number,
    recliners: { seatIdx: number; open: boolean }[] = [],
  ): Cell => ({ id: `${moduleId}@${x}`, moduleId, x, y: 0, rot: 0, recliners });

  it('quick-pick single-piece bundles show the bundle name', () => {
    expect(describeSofaLine({ bundleId: '1S' })).toBe('1-Seater');
    expect(describeSofaLine({ bundleId: '2S' })).toBe('2-Seater');
    expect(describeSofaLine({ bundleId: '2.5S' })).toBe('2.5-Seater');
  });

  it('quick-pick multi-piece bundles decompose to oriented module ids', () => {
    expect(describeSofaLine({ bundleId: '3S' })).toBe('1A(LHF) + 2A(RHF)');
    expect(describeSofaLine({ bundleId: '2+L' })).toBe('2A(LHF) + L(RHF)');
  });

  it('quick-pick console bundle (2WC) shows 1A(LHF) + Console + 1A(RHF) (F6)', () => {
    expect(describeSofaLine({ bundleId: '2WC' })).toBe('1A(LHF) + Console + 1A(RHF)');
  });

  it('quick-pick power-slide combo (2PS) shows its bundle name (F7)', () => {
    expect(describeSofaLine({ bundleId: '2PS' })).toBe('2-Seater + 2 Power slide');
  });

  it('quick-pick corner bundle (CORNER) shows 1A(LHF) + CNR + 2A(RHF) (F4)', () => {
    expect(describeSofaLine({ bundleId: 'CORNER' })).toBe('1A(LHF) + CNR + 2A(RHF)');
  });

  it('custom single-piece keeps the name and appends "+ N <upgrade>"', () => {
    const cells = [cell('2A(LHF)', 0, [{ seatIdx: 0, open: false }, { seatIdx: 1, open: true }])];
    expect(describeSofaLine({ cells, depth: '24', seatUpgradeLabel: 'Power slide' }))
      .toBe('2-Seater + 2 Power slide');
  });

  it('custom multi-piece lists its oriented cell ids left-to-right', () => {
    const cells = [cell('2A(RHF)', 95), cell('1A(LHF)', 0)];
    expect(describeSofaLine({ cells, depth: '24' })).toBe('1A(LHF) + 2A(RHF)');
  });

  it('custom with a console lists the accessory inline (not collapsed to a bundle)', () => {
    const cells = [cell('1A(LHF)', 0), cell('Console', 95), cell('1A(RHF)', 140)];
    expect(describeSofaLine({ cells, depth: '24' })).toBe('1A(LHF) + Console + 1A(RHF)');
  });

  it('falls back gracefully when neither bundleId nor cells are present', () => {
    expect(describeSofaLine({})).toBe('Sofa');
  });

  // F3: an auto-included headrest (non-footrest upgrade) shows "+ N Headrest" on a
  // quick-pick line, N = the bundle's seat count. Opt-in power upgrades (footrest)
  // are NOT auto-appended on quick-pick (they're added per seat in Custom Build).
  it('appends "+ N Headrest" for a non-footrest upgrade (N = bundle seat count)', () => {
    const hr = { seatUpgradeLabel: 'Headrest', seatUpgradeFootrest: false };
    expect(describeSofaLine({ bundleId: '1S', ...hr })).toBe('1-Seater + 1 Headrest');
    expect(describeSofaLine({ bundleId: '2S', ...hr })).toBe('2-Seater + 2 Headrest');
    expect(describeSofaLine({ bundleId: '2.5S', ...hr })).toBe('2.5-Seater + 2 Headrest');
  });
  it('does NOT auto-append a footrest (opt-in power) upgrade on quick-pick', () => {
    expect(describeSofaLine({ bundleId: '2S', seatUpgradeLabel: 'Power slide', seatUpgradeFootrest: true }))
      .toBe('2-Seater');
  });
});

// F1: STOOL is a placeable accessory module in Custom Build (was in the DB
// compartment_library but absent from SOFA_MODULES → previously dead).
describe('STOOL accessory module', () => {
  it('is a placeable accessory module (group Accessory, accessory=true)', () => {
    const m = findModule('STOOL');
    expect(m?.accessory).toBe(true);
    expect(m?.group).toBe('Accessory');
  });
});

describe('length-sold bare bases (8210: 7FT / 6FT / 5FT / 4FT)', () => {
  it('are bare bases at the length they are sold as, at every seat depth', () => {
    const want: Record<string, [number, number]> = { '7FT': [213, 5], '6FT': [183, 4], '5FT': [152, 3], '4FT': [122, 2] };
    for (const [id, [cm, lines]] of Object.entries(want)) {
      const m = findModule(id)!;
      expect(m.bare).toBe(true);
      expect(m.designLines).toBe(lines);
      expect(m.group).toBe('By length');
      expect(classifySofaCompartment(id)).toBe('By length');
      expect(moduleFootprint(m, 0, '24').w).toBe(cm);
      expect(moduleFootprint(m, 0, '32').w).toBe(cm); // a 3S would grow 60cm here
      expect(moduleFootprint(m, 90, '28')).toEqual({ w: 95, h: cm });
      // no arms of their own; the back is where back cushions go
      expect(cellEdges({ moduleId: id, x: 0, y: 0, rot: 0 })).toEqual(['open', 'back', 'open', 'front']);
    }
  });

  it('are a whole sofa with or without clip-on arms', () => {
    const lone: Cell[] = [{ id: 'a', moduleId: '7FT', x: 0, y: 0, rot: 0 }];
    expect(analyzeSofa(lone, '24')).toMatchObject({ closed: true, reason: null });
    expect(analyzeSofa(lone, '24', { extraArms: [{ cellId: 'a', edge: EDGE_W, widthCm: 20 }] }).closed).toBe(true);
    // two bases end to end make one longer sofa
    const two: Cell[] = [...lone, { id: 'b', moduleId: '4FT', x: 213, y: 0, rot: 0 }];
    expect(groupSofas(two, '24')).toHaveLength(1);
    expect(analyzeSofa(two, '24').closed).toBe(true);
    // an armless seat next to one still needs its arm
    const mixed: Cell[] = [...lone, { id: 'c', moduleId: '1NA', x: 213, y: 0, rot: 0 }];
    expect(analyzeSofa(mixed, '24').closed).toBe(false);
  });

  it('draw with their own art, and a renamed variant keeps the shape', () => {
    expect(representativeArtCode('6FT')).toBe('6FT');
    expect(findModule('5FT(EXTEND)')).toMatchObject({ w: 152, bare: true });
    expect(classifySofaCompartment('5FT(EXTEND)')).toBe('By length');
  });
});

/* 8212 is sold as a straight 7FT with a 6FT turned to make the L, cushions and
 * sand backs included, at one price (owner 2026-12-25). The same layouts and
 * prices are pinned in Houzs, which re-prices the order with its own copy of
 * this file: backend/tests/sofaLengthPieces.test.ts. */
describe('two bare bases turned into an L', () => {
  const seven: Cell = { id: 'a', moduleId: '7FT', x: 200, y: 200, rot: 0 }; // 213 × 95
  // Every way a turned 6FT (95 × 183) sits against it.
  const layouts = ([90, 270] as const).flatMap((rot) => ([
    ['off its right end', { x: 413, y: 200 }],
    ['off its left end', { x: 105, y: 200 }],
    ['in front, at the right', { x: 318, y: 295 }],
    ['in front, at the left', { x: 200, y: 295 }],
  ] as const).map(([where, at]) => ({ where, rot, cells: [seven, { id: 'b', moduleId: '6FT', ...at, rot }] as Cell[] })));

  it.each(layouts)('are one whole sofa: 6FT $where, turned $rot', ({ cells }) => {
    expect(groupSofas(cells, 'DEFAULT')).toHaveLength(1);
    expect(groupSofas(cells, '32')).toHaveLength(1); // the length does not grow with the seat
    expect(analyzeSofa(cells, 'DEFAULT')).toMatchObject({ closed: true, reason: null });
  });

  it.each([{ where: 'end to end', rot: 0, cells: [seven, { id: 'b', moduleId: '6FT', x: 413, y: 200, rot: 0 }] as Cell[] }, ...layouts])(
    'sell at the price of their set, pieces included: 6FT $where, turned $rot',
    ({ cells }) => {
      const pieces = ['a', 'a', 'b'].flatMap((cellId, i) => [
        { id: `cushion${i}`, modelId: 'cushion', cellId, priceSen: 29_000 },
        { id: `support${i}`, modelId: 'support', cellId, priceSen: 39_000 },
      ]);
      const priced = computeSofaPrice(cells, 'DEFAULT', {
        compartments: [{ compartmentId: '7FT', active: true, priceSen: 189_000 }, { compartmentId: '6FT', active: true, priceSen: 169_000 }],
        bundles: [], reclinerUpgradeSen: 0, baseModel: '8212', fabricTier: 'PRICE_1', accessories: pieces,
        combos: [{
          id: 'set', baseModel: '8212', modules: [['6FT'], ['7FT']], accessories: [{ modelId: 'cushion', qty: 3 }, { modelId: 'support', qty: 3 }],
          tier: 'PRICE_1', customerId: null, pricesByHeight: { DEFAULT: 499_000 }, effectiveFrom: '2026-12-17',
        }],
      });
      expect(priced.total).toBe(499_000);
      expect(priced.groups.flatMap((g) => g.comboMatchedAccessoryIds)).toHaveLength(6);
    },
  );

  it('read left to right whichever side the L is on', () => {
    const order = (x: number) => orderSofaCellsLeftToRight([seven, { id: 'b', moduleId: '6FT', x, y: 200, rot: 90 }], 'DEFAULT').map((c) => c.moduleId);
    expect(order(413)).toEqual(['7FT', '6FT']);
    expect(order(105)).toEqual(['6FT', '7FT']);
  });

  it('stay two sofas when they are apart, or meet only at a corner', () => {
    const at = (x: number, y: number): Cell[] => [seven, { id: 'b', moduleId: '6FT', x, y, rot: 90 }];
    expect(groupSofas(at(423, 200), 'DEFAULT')).toHaveLength(2);
    expect(groupSofas(at(413, 295), 'DEFAULT')).toHaveLength(2);
  });

  it('do not join the front of a seat that has a back', () => {
    const cells: Cell[] = [seven, { id: 'b', moduleId: '1NA', x: 413, y: 200, rot: 90 }];
    expect(groupSofas(cells, 'DEFAULT')).toHaveLength(2);
  });
});

describe('the base with round corners (8212: CURVE)', () => {
  const m = findModule('CURVE')!;
  const curve: Cell = { id: 'a', moduleId: 'CURVE', x: 200, y: 200, rot: 0 };
  // The 6FT it is sold with, turned, against each side of it the L can be on.
  const layouts = ([90, 270] as const).flatMap((rot) => ([
    ['off its right end', { x: 200 + m.w, y: 200 }],
    ['off its left end', { x: 200 - 95, y: 200 }],
    ['in front, at the right', { x: 200 + m.w - 95, y: 200 + m.d }],
    ['in front, at the left', { x: 200, y: 200 + m.d }],
  ] as const).map(([where, at]) => ({ where, rot, cells: [curve, { id: 'b', moduleId: '6FT', ...at, rot }] as Cell[] })));

  it('is a whole sofa on its own, the same size at every seat', () => {
    expect(classifySofaCompartment('CURVE')).toBe('By length');
    expect(representativeArtCode('CURVE')).toBe('CURVE');
    expect(moduleFootprint(m, 0, '43')).toEqual({ w: m.w, h: m.d });
    expect(analyzeSofa([curve], 'DEFAULT')).toMatchObject({ closed: true, reason: null });
  });

  it.each(layouts)('sells as one sofa at the price of its set: 6FT $where, turned $rot', ({ cells }) => {
    const priced = computeSofaPrice(cells, 'DEFAULT', {
      compartments: [{ compartmentId: 'CURVE', active: true, priceSen: 209_000 }, { compartmentId: '6FT', active: true, priceSen: 169_000 }],
      bundles: [], reclinerUpgradeSen: 0, baseModel: '8212', fabricTier: 'PRICE_2',
      combos: [{
        id: 'set', baseModel: '8212', modules: [['6FT'], ['CURVE']], tier: 'PRICE_1', customerId: null, effectiveFrom: '2026-12-17',
        pricesByHeight: {}, tierPrices: { PRICE_2: { pricesByHeight: { DEFAULT: 499_000 }, pwpPricesByHeight: {} } },
      }],
    });
    expect(priced.groups).toHaveLength(1);
    expect(priced.total).toBe(499_000);
    expect(analyzeSofa(cells, 'DEFAULT')).toMatchObject({ closed: true, reason: null });
  });
});

/* F5: depth widened beyond 24/28. Plan-view width grows 2.5cm per inch per
 * cushion, anchored on the existing 24″=base / 28″=+10cm/cushion behaviour. */
describe('moduleFootprint depth scaling', () => {
  it('widens 2.5cm per inch per cushion (24 base, 28 +10, 30 +15, 32 +20)', () => {
    const m = findModule('2A(LHF)')!; // w 158cm, 2 cushions
    expect(moduleFootprint(m, 0, '24').w).toBe(158);
    expect(moduleFootprint(m, 0, '28').w).toBe(178);
    expect(moduleFootprint(m, 0, '30').w).toBe(188);
    expect(moduleFootprint(m, 0, '32').w).toBe(198);
  });
});

/* Case 2 — groupSofas separates non-touching cells. */
describe('groupSofas', () => {
  it('puts two distant sofas in separate groups', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,    y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 158,  y: 0, rot: 0 },
      { id: 'c', moduleId: '1A(LHF)', x: 1000, y: 0, rot: 0 }, // far away
      { id: 'd', moduleId: '1A(RHF)', x: 1095, y: 0, rot: 0 },
    ];
    const groups = groupSofas(cells, '24');
    expect(groups).toHaveLength(2);
    const [g1, g2] = groups.sort((a, b) => (a[0]!.x - b[0]!.x));
    expect(g1!.map((c) => c.id).sort()).toEqual(['a', 'b']);
    expect(g2!.map((c) => c.id).sort()).toEqual(['c', 'd']);
  });

  it('joins cells touching within 2cm tolerance', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 159, y: 0, rot: 0 }, // 1cm gap, within tolerance
    ];
    expect(groupSofas(cells, '24')).toHaveLength(1);
  });

  it('does not join cells separated by more than 2cm', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 165, y: 0, rot: 0 }, // 7cm gap
    ];
    expect(groupSofas(cells, '24')).toHaveLength(2);
  });

  // A module's FRONT (seating side) and BACK (backrest) can never join to
  // another module — there's no panel to attach to. Two pieces touching ONLY at
  // a front edge (or back-to-back) are two separate sofas, not one "Whole sofa".
  it('does NOT join cells that only touch at a FRONT edge', () => {
    const cells: Cell[] = [
      // A faces up (rot 0) → its right edge (E) is 'open'.
      { id: 'a', moduleId: '1A(LHF)', x: 0,  y: 0, rot: 0 },
      // B faces left (rot 90) → its left edge (W) is 'front'. A's E abuts B's W.
      { id: 'b', moduleId: '1A(LHF)', x: 95, y: 0, rot: 90 },
    ];
    expect(groupSofas(cells, '24')).toHaveLength(2);
  });

  it('does NOT join cells that only touch BACK-to-BACK', () => {
    const cells: Cell[] = [
      // A faces down (rot 0) → its top edge (N) is 'back'.
      { id: 'a', moduleId: '1A(LHF)', x: 0, y: 95, rot: 0 },
      // B faces up (rot 180) → its bottom edge (S) is 'back'. A's N abuts B's S.
      { id: 'b', moduleId: '1A(LHF)', x: 0, y: 0,  rot: 180 },
    ];
    expect(groupSofas(cells, '24')).toHaveLength(2);
  });
});

/* Case 3 — cellEffectiveBbox extends FOOTREST 35cm when recliner open, on every rotation. */
describe('cellEffectiveBbox footrest extension', () => {
  const open = (): Cell['recliners'] => [{ seatIdx: 0, open: true }];
  const closed = (): Cell['recliners'] => [{ seatIdx: 0, open: false }];

  it('rot=0 extends 35cm down (+h)', () => {
    const cell: Cell = { moduleId: '1A(LHF)', x: 100, y: 200, rot: 0, recliners: open() };
    const b = cellEffectiveBbox(cell, '24')!;
    expect(b).toEqual({ x: 100, y: 200, w: 95, h: 95 + 35 });
  });
  it('rot=90 extends 35cm left (-x, +w)', () => {
    const cell: Cell = { moduleId: '1A(LHF)', x: 100, y: 200, rot: 90, recliners: open() };
    // rotated footprint: w=95→h, h=95→w → still 95×95 here, but the 35cm extends in -x.
    const b = cellEffectiveBbox(cell, '24')!;
    expect(b).toEqual({ x: 100 - 35, y: 200, w: 95 + 35, h: 95 });
  });
  it('rot=180 extends 35cm up (-y, +h)', () => {
    const cell: Cell = { moduleId: '1A(LHF)', x: 100, y: 200, rot: 180, recliners: open() };
    const b = cellEffectiveBbox(cell, '24')!;
    expect(b).toEqual({ x: 100, y: 200 - 35, w: 95, h: 95 + 35 });
  });
  it('rot=270 extends 35cm right (+w)', () => {
    const cell: Cell = { moduleId: '1A(LHF)', x: 100, y: 200, rot: 270, recliners: open() };
    const b = cellEffectiveBbox(cell, '24')!;
    expect(b).toEqual({ x: 100, y: 200, w: 95 + 35, h: 95 });
  });
  it('does not extend when no recliner is open', () => {
    const cell: Cell = { moduleId: '1A(LHF)', x: 100, y: 200, rot: 0, recliners: closed() };
    const b = cellEffectiveBbox(cell, '24')!;
    expect(b.h).toBe(95);
  });
});

/* Case 4 — computeSofaPrice: bundle is canonical when shape matches + active,
   à la carte only when no bundle signature applies or the row is disabled. */
describe('computeSofaPrice basis selection', () => {
  it('uses bundle price when shape matches an active bundle', () => {
    // 3+L à la carte: 1500 + 2200 + 1900 = 5600; bundle 4500 wins regardless.
    const cells: Cell[] = [
      { moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { moduleId: '2NA',  x: 95,  y: 0, rot: 0 },
      { moduleId: 'L(RHF)',  x: 237, y: 0, rot: 0 },
    ];
    const result = computeSofaPrice(cells, '24', pricing());
    expect(result.groups).toHaveLength(1);
    const g = result.groups[0]!;
    expect(g.basis).toBe('bundle');
    expect(g.bundle?.id).toBe('3+L');
    expect(g.bundlePrice).toBe(RM(4500));
    expect(g.aLaCarteTotal).toBe(RM(5600));
    expect(g.finalPrice).toBe(RM(4500));
    expect(result.total).toBe(RM(4500));
  });

  it('still uses bundle price when à la carte happens to sum to less', () => {
    // Bundle is the canonical retail for the shape (set by management in SKU
    // master). Even if the sum of individual compartments comes out cheaper
    // — e.g. one compartment is priced at 0 placeholder — we charge the
    // posted bundle price, not the lower sum.
    const p = pricing({
      bundles: [
        { bundleId: '1S',  active: true, priceSen: RM(1400) },
        { bundleId: '2S',  active: true, priceSen: RM(2300) },
        { bundleId: '3S',  active: true, priceSen: RM(3500) },
        { bundleId: '2+L', active: true, priceSen: RM(4000) },
        { bundleId: '3+L', active: true, priceSen: RM(9999) },
      ],
    });
    const cells: Cell[] = [
      { moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { moduleId: '2NA',  x: 95,  y: 0, rot: 0 },
      { moduleId: 'L(RHF)',  x: 237, y: 0, rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', p).groups[0]!;
    expect(g.basis).toBe('bundle');
    expect(g.bundlePrice).toBe(RM(9999));
    expect(g.aLaCarteTotal).toBe(RM(5600));
    expect(g.finalPrice).toBe(RM(9999));
  });

  it('falls back to à la carte when bundle is inactive', () => {
    const p = pricing({
      bundles: [
        { bundleId: '1S',  active: true,  priceSen: RM(1400) },
        { bundleId: '2S',  active: true,  priceSen: RM(2300) },
        { bundleId: '3S',  active: true,  priceSen: RM(3500) },
        { bundleId: '2+L', active: true,  priceSen: RM(4000) },
        { bundleId: '3+L', active: false, priceSen: RM(4500) }, // disabled
      ],
    });
    const cells: Cell[] = [
      { moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { moduleId: '2NA',  x: 95,  y: 0, rot: 0 },
      { moduleId: 'L(RHF)',  x: 237, y: 0, rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', p).groups[0]!;
    expect(g.basis).toBe('a_la_carte');
  });
});

/* Case 4b — combo override applies to a SUBSET, extras stay at full price,
   and only when the combo is strictly cheaper than the matched subset's own
   à-la-carte sum (HOOKKA `comboMatches` 1:1).

   UNIT NOTE (rewritten 2026-08-17): the combo dialog stores prices in CENTI
   (`Math.round(rm * 100)`), so `pricesByHeight` here is in CENTI — matching
   production. CENTI *is* SEN, and groupPrice now works in sen throughout, so
   the combo price is carried through UNCONVERTED. It used to be divided by 100
   here, which is what rounded part-ringgit combo prices away.
   Combo "2+L" = [{2A(LHF),2A(RHF)},{L(LHF),L(RHF)}]. Subset à-la-carte for a
   2A + L pair = RM 2400 + RM 1900 = RM 4300; combo 380000 centi = RM 3800
   (< 4300 → applies). Assertions use RM() so they stay readable in ringgit. */
describe('computeSofaPrice combo override (HOOKKA subset 1:1)', () => {
  // Every module at Price 2, the level these builds are sold at.
  const atPrice2 = (p: SofaProductPricing): SofaProductPricing => ({
    ...p, compartments: p.compartments.map((c) => ({ ...c, tierPricesSen: { PRICE_2: c.priceSen } })),
  });
  const comboPricing = (over: Partial<SofaProductPricing> = {}) =>
    atPrice2(pricing({
      baseModel: '',
      fabricTier: 'PRICE_2',
      comboHeight: '24',
      combos: [
        {
          id: 'cmb',
          baseModel: '',
          modules: [['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)']],
          tier: 'PRICE_2',
          customerId: null,
          pricesByHeight: { '24': 380000 }, // CENTI — RM 3800
          label: null,
          effectiveFrom: '2026-01-01',
          deletedAt: null,
        },
      ],
      ...over,
    }));

  it('applies combo to the matched subset and keeps extras at full price', () => {
    // 2A + L cover the combo (subset à-la-carte 4300 MYR, combo RM 3800). An
    // extra 1NA (1200) sits apart so it forms its OWN group at à-la-carte —
    // proving extras never ride the combo. The combo group base = RM 3800.
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,    y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158,  y: 0, rot: 0 },
      // far-away standalone extra (separate group)
      { id: 'c', moduleId: '1NA',    x: 2000, y: 0, rot: 0 },
    ];
    const result = computeSofaPrice(cells, '24', comboPricing());
    const comboGroup = result.groups.find((g) => g.basis === 'combo')!;
    expect(comboGroup).toBeTruthy();
    // SEN — RM(3800) is 380000, the raw centi carried straight through. NOT
    // 3800 (a stray ÷100) and NOT 38 (a double-÷100).
    expect(comboGroup.comboPrice).toBe(RM(3800));
    expect(comboGroup.comboSubsetALaCarte).toBe(RM(4300));
    expect(comboGroup.comboExtrasALaCarte).toBe(RM(0)); // both cells in the combo group are matched
    expect(comboGroup.finalPrice).toBe(RM(3800));
    // standalone 1NA priced à-la-carte (1200), never folded into the combo.
    const extraGroup = result.groups.find((g) => g.basis === 'a_la_carte')!;
    expect(extraGroup.finalPrice).toBe(RM(1200));
  });

  /* REGRESSION — the defect this port fixes (found 2026-08-17 by diffing this
     file against Houzs's copy, which fixed it on 2026-08-14).

     A combo priced at RM 3152.63 is stored as 315263 centi. The old code ran
     `Math.round(comboPriceCenti / 100)` to reach whole MYR, turning that into
     RM 3153.00 — the customer was overcharged 37 sen, and margin was computed
     against a rounded revenue while cost stayed exact. Houzs reports 23 of 163
     production combo prices carry part-ringgit values, so this was live money.

     The sen must now survive end to end. */
  it('keeps a part-ringgit combo price exactly (no rounding to whole ringgit)', () => {
    const p = comboPricing({
      combos: [
        {
          id: 'cmb-part-ringgit',
          baseModel: '',
          modules: [['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)']],
          tier: 'PRICE_2',
          customerId: null,
          pricesByHeight: { '24': 315263 }, // CENTI — RM 3152.63
          label: null,
          effectiveFrom: '2026-01-01',
          deletedAt: null,
        },
      ],
    });
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', p).groups[0]!;
    expect(g.basis).toBe('combo');
    // 315263 sen exactly. The old behaviour produced 315300 (RM 3153.00).
    expect(g.comboPrice).toBe(315263);
    expect(g.finalPrice).toBe(315263);
    expect(g.finalPrice).not.toBe(315300);
  });

  /* Standalone unit-consistency proof (Commander 2026-05-28). Compartments at
     RM 990 + RM 990; combo pricesByHeight['24'] = 180000 centi (= RM 1800).
     subsetSum = RM 1980; 1980 − 1800 = 180 > 0 → combo applies. basePrice must
     be 180000 sen — never 1800 (a stray ÷100) or 18 (a double-÷100).
     Uses the same 2A(LHF) + L(RHF) geometry at height '24' the other combo cases
     prove forms one connected group. */
  it('carries combo centi straight through (RM 990 + RM 990 vs RM 1800 combo)', () => {
    const p = atPrice2(pricing({
      baseModel: '',
      fabricTier: 'PRICE_2',
      comboHeight: '24',
      compartments: [
        { compartmentId: '2A(LHF)', active: true, priceSen: RM(990) },
        { compartmentId: '2A(RHF)', active: true, priceSen: RM(990) },
        { compartmentId: 'L(LHF)',  active: true, priceSen: RM(990) },
        { compartmentId: 'L(RHF)',  active: true, priceSen: RM(990) },
      ],
      // Drop bundles so the test isolates the combo vs à-la-carte unit path
      // (a 2+L bundle would otherwise compete for basis selection).
      bundles: [],
      combos: [
        {
          id: 'cmb-990',
          baseModel: '',
          modules: [['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)']],
          tier: 'PRICE_2',
          customerId: null,
          pricesByHeight: { '24': 180000 }, // CENTI — RM 1800
          label: null,
          effectiveFrom: '2026-01-01',
          deletedAt: null,
        },
      ],
    }));
    const g = computeSofaPrice(
      [
        { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
        { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
      ],
      '24',
      p,
    ).groups[0]!;
    expect(g.basis).toBe('combo');
    expect(g.comboSubsetALaCarte).toBe(RM(1980)); // 990 + 990, whole-MYR
    expect(g.comboPrice).toBe(RM(1800));          // 180000 centi ÷ 100 = RM 1800
    expect(g.finalPrice).toBe(RM(1800));          // NOT 180000, NOT 18
  });

  /* Audit 2026-06-11 C1 — combo match on a MIRRORED build whose modules are
     priced on ONE hand only. The subset-sum must use the SAME mirror fallback
     as the à-la-carte loop; before the fix subsetSum missed the mirrored
     cells, so comboExtrasALaCarte re-charged them ON TOP of the combo price
     (customer paid combo + module twice). */
  it('mirrored one-hand-priced build pays the combo price ONLY (no double charge)', () => {
    // Only the LHF hands carry a master price; RHF rows are absent.
    const oneHand = comboPricing({
      compartments: [
        { compartmentId: '2A(LHF)', active: true, priceSen: RM(2400) },
        { compartmentId: 'L(LHF)',  active: true, priceSen: RM(1900) },
      ],
      bundles: [],
    });
    // Un-flipped build: 2A(LHF) + L(RHF) (L resolves via mirror → L(LHF)).
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
    ];
    // Its mirror: L(LHF) + 2A(RHF) (2A resolves via mirror → 2A(LHF)).
    const mirrored: Cell[] = [
      { id: 'a', moduleId: 'L(LHF)',  x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 95, y: 0, rot: 0 },
    ];
    for (const build of [cells, mirrored]) {
      const g = computeSofaPrice(build, '24', oneHand).groups[0]!;
      expect(g.basis).toBe('combo');
      expect(g.comboPrice).toBe(RM(3800));
      // Subset à-la-carte resolves BOTH cells via the mirror fallback…
      expect(g.comboSubsetALaCarte).toBe(RM(4300)); // 2400 + 1900
      // …so no matched cell leaks into "extras" (the double-charge bug).
      expect(g.comboExtrasALaCarte).toBe(RM(0));
      expect(g.finalPrice).toBe(RM(3800)); // combo ONLY — was 5700 / 6200 pre-fix
    }
  });

  it('extra module WITHIN the same connected group stays at full price', () => {
    // 2A + L + a touching 1NA all in ONE group. Combo covers {2A, L}; the 1NA
    // is an extra inside the group → group base = combo 3800 + 1NA full 1200.
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',    x: 158, y: 0, rot: 0 },
      { id: 'c', moduleId: 'L(RHF)',  x: 233, y: 0, rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', comboPricing()).groups[0]!;
    expect(g.basis).toBe('combo');
    expect(g.comboPrice).toBe(RM(3800));          // RM 3800, whole-MYR
    expect(g.comboSubsetALaCarte).toBe(RM(4300)); // 2A 2400 + L 1900
    expect(g.comboExtrasALaCarte).toBe(RM(1200)); // the 1NA extra at full price
    expect(g.finalPrice).toBe(RM(3800 + 1200));
  });

  it('always-combo: combo applied even when dearer than the subset (Chairman 2026-05-30, Q2)', () => {
    // Q2 ruling — the Master Account combo price is the canonical price for a
    // matched set: apply it whenever it matches (price > 0), even if the matched
    // subset's à-la-carte sum is lower. The former "cheaper-only" guard was
    // removed. Here combo RM 9999 (999900 centi) is dearer than the 4300 MYR
    // subset, yet it still applies.
    const g = computeSofaPrice(
      [
        { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
        { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
      ],
      '24',
      comboPricing({
        combos: [
          {
            id: 'cmb', baseModel: '', modules: [['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)']],
            tier: 'PRICE_2', customerId: null, pricesByHeight: { '24': 999900 }, // CENTI — RM 9999
            label: null, effectiveFrom: '2026-01-01', deletedAt: null,
          },
        ],
      }),
    ).groups[0]!;
    expect(g.basis).toBe('combo');
    expect(g.comboPrice).toBe(RM(9999));          // RM 9999, whole-MYR — applied despite being dearer
    expect(g.comboSubsetALaCarte).toBe(RM(4300)); // the cheaper à-la-carte sum is recorded but not preferred
  });

  it('OR-alternative within a slot — RHF variant covers the slot too', () => {
    const g = computeSofaPrice(
      [
        { id: 'a', moduleId: '2A(RHF)', x: 0,   y: 0, rot: 0 },
        { id: 'b', moduleId: 'L(LHF)',  x: 158, y: 0, rot: 0 },
      ],
      '24',
      comboPricing(),
    ).groups[0]!;
    expect(g.basis).toBe('combo');
    expect(g.comboPrice).toBe(RM(3800)); // RM 3800, whole-MYR
  });
});

/* An unpriced module takes its other hand's price, however it reaches the engine.

   The POS palette lists every ALLOWED module and stamped `modulePrices[norm] ?? 0`,
   so unpriced modules arrived present-and-zero, while the server's map drops them
   (`if (sen <= 0) continue`). The engine read a zero row as a price, so the same
   build was RM 990 on the POS and RM 1,980 on the server — the `pricing_drift`
   refusal on UBORR (2026-08-17). Zero is unpriced in the engine itself since
   fabric tiers (2026-12-25), where a module priced at a dearer tier only has a
   row with no Price 1. */
describe('computeSofaPrice — an unpriced module takes its other hand\'s price', () => {
  // UBORR: L(LHF) priced at RM 990, L(RHF) and STOOL unpriced.
  // L is w:95, so x:95 puts the second chaise flush against the first — one
  // connected group. A gap here would split them and the test would pass for
  // the wrong reason.
  const cells: Cell[] = [
    { id: 'a', moduleId: 'L(LHF)', x: 0,  y: 0, rot: 0 },
    { id: 'b', moduleId: 'L(RHF)', x: 95, y: 0, rot: 0 },
  ];
  const base = (compartments: SofaProductPricing['compartments']) =>
    pricing({ compartments, bundles: [], combos: [], baseModel: '', comboHeight: '24' });

  it('when it has no row (what the server sends)', () => {
    const g = computeSofaPrice(cells, '24', base([
      { compartmentId: 'L(LHF)', active: true, priceSen: RM(990) },
      // L(RHF) deliberately not listed
    ])).groups[0]!;
    expect(g.aLaCarteTotal).toBe(RM(1980));
  });

  it('when its row says 0', () => {
    const g = computeSofaPrice(cells, '24', base([
      { compartmentId: 'L(LHF)', active: true, priceSen: RM(990) },
      { compartmentId: 'L(RHF)', active: true, priceSen: 0 },
    ])).groups[0]!;
    expect(g.aLaCarteTotal).toBe(RM(1980));
  });
});

/* Case 5 — recliner extras add on top regardless of basis. */
describe('computeSofaPrice recliner extras', () => {
  it('adds reclinerUpgradePrice × seatCount on top of bundle base', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0,
        recliners: [{ seatIdx: 0, open: false }] },
      { id: 'b', moduleId: '2NA',  x: 95,  y: 0, rot: 0,
        recliners: [{ seatIdx: 0, open: true }, { seatIdx: 1, open: false }] },
      { id: 'c', moduleId: 'L(RHF)',  x: 237, y: 0, rot: 0 }, // L-Shape ineligible for recliner
    ];
    const g = computeSofaPrice(cells, '24', pricing()).groups[0]!;
    expect(g.basis).toBe('bundle');
    expect(g.reclinerCount).toBe(3); // 1 + 2, L ineligible
    expect(g.reclinerExtra).toBe(RM(600)); // 3 × 200
    expect(g.finalPrice).toBe(RM(4500 + 600));
  });

  it('adds recliner extras on top of à la carte base too', () => {
    // 1A pair: bundle is 2300 (2S), à la carte 1500+1500=3000 → bundle still wins for 2S.
    // Use 1NA pair instead — no signature match → à la carte basis.
    const cells: Cell[] = [
      { id: 'a', moduleId: '1NA', x: 0,  y: 0, rot: 0,
        recliners: [{ seatIdx: 0, open: true }] },
      { id: 'b', moduleId: '1NA', x: 75, y: 0, rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', pricing()).groups[0]!;
    expect(g.basis).toBe('a_la_carte');
    expect(g.aLaCarteTotal).toBe(RM(2400)); // 1200 × 2
    expect(g.reclinerCount).toBe(1);
    expect(g.finalPrice).toBe(RM(2400 + 200));
  });
});

/* Case 6 — multi-group totals + accessory pricing under documented quirk. */
describe('computeSofaPrice multi-group + accessory', () => {
  it('sums independent groups in the total', () => {
    const cells: Cell[] = [
      // group 1: 2S → bundle 2300
      { moduleId: '2A(LHF)', x: 0,    y: 0, rot: 0 },
      // group 2: 1S → bundle 1400, 500cm away
      { moduleId: '1A(LHF)', x: 1000, y: 0, rot: 0 },
    ];
    const result = computeSofaPrice(cells, '24', pricing());
    // 2A(LHF) alone signature "2A" → 2S bundle (2300 < 2400 à la carte) wins.
    // 1A(LHF) alone signature "1A" → 1S bundle (1400 < 1500) wins.
    // Non-touching, so groupSofas yields 2 groups summed into total.
    expect(result.groups).toHaveLength(2);
    expect(result.total).toBe(RM(2300 + 1400));
  });

  it('preserves prototype quirk: bundle replaces base, accessory contribution drops', () => {
    // 3+L group with a console wedged in. Signature ignores accessory, so bundle still detects.
    // À la carte = 1500 (1A(LHF)) + 2200 (2NA) + 1900 (L(RHF)) + 800 (Console) = 6400.
    // Bundle 3+L price = 4500 → wins. Console's 800 is dropped under documented quirk.
    const cells: Cell[] = [
      { moduleId: '1A(LHF)', x: 0,    y: 0,  rot: 0 },
      { moduleId: 'Console', x: 95,  y: 0,  rot: 0 },
      { moduleId: '2NA',  x: 140,  y: 0,  rot: 0 },
      { moduleId: 'L(RHF)',  x: 282,  y: 0,  rot: 0 },
    ];
    const g = computeSofaPrice(cells, '24', pricing()).groups[0]!;
    expect(g.basis).toBe('bundle');
    expect(g.finalPrice).toBe(RM(4500)); // 800 console contribution dropped, intentional
  });
});

/* Case 7 — analyzeSofa: closed sofas + violation reasons. */
describe('analyzeSofa closure', () => {
  it('treats 2A(LHF) + 2A(RHF) back-to-back as a closed 2-seater', () => {
    const group: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 158, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.violations).toEqual([]);
    expect(r.closed).toBe(true);
    expect(r.reason).toBeNull();
    expect(r.leftArm).toBe(true);
    expect(r.rightArm).toBe(true);
  });

  it('treats 1A(LHF) + 1NA + 1A(RHF) as a closed 3-seater', () => {
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',  x: 95,  y: 0, rot: 0 },
      { id: 'c', moduleId: '1A(RHF)', x: 170, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.violations).toEqual([]);
    expect(r.closed).toBe(true);
  });

  it('treats 1A(LHF) + 2NA + L(RHF) as a closed 3+L (L outer cap acts as arm)', () => {
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2NA',  x: 95,  y: 0, rot: 0 },
      { id: 'c', moduleId: 'L(RHF)',  x: 237, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.violations).toEqual([]);
    expect(r.closed).toBe(true);
    expect(r.rightArm).toBe(true); // L(RHF)'s E edge counts as cap
  });

  it('treats 2A(LHF) + L(RHF) as a closed 2+L', () => {
    const group: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
    ];
    expect(analyzeSofa(group, '24').closed).toBe(true);
  });

  it('rejects a lone 1NA with "No arms on either end"', () => {
    const r = analyzeSofa([{ id: 'a', moduleId: '1NA', x: 0, y: 0, rot: 0 }], '24');
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('No arms on either end');
  });

  it('closes an armless run with a clip-on arm at each open end', () => {
    const group: Cell[] = [
      { id: 'a', moduleId: '1NA', x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA', x: 75, y: 0, rot: 0 },
    ];
    expect(analyzeSofa(group, '24').reason).toBe('No arms on either end');
    const one = analyzeSofa(group, '24', { extraArms: [{ cellId: 'a', edge: 0 }] });
    expect(one.closed).toBe(false);
    expect(one.reason).toBe('Right end has no arm');
    const both = analyzeSofa(group, '24', { extraArms: [{ cellId: 'a', edge: 0 }, { cellId: 'b', edge: 2 }] });
    expect(both.closed).toBe(true);
    expect(both.reason).toBeNull();
  });

  it('measures a lone 1NA with clip-on arms by its arms, not its depth', () => {
    // 75 wide × 95 deep reads as a sofa running top-to-bottom; with two 20cm
    // arms it is 115 long, left to right.
    const lone: Cell[] = [{ id: 'a', moduleId: '1NA', x: 0, y: 0, rot: 0 }];
    const arms = [{ cellId: 'a', edge: 0 as const, widthCm: 20 }, { cellId: 'a', edge: 2 as const, widthCm: 20 }];
    expect(analyzeSofa(lone, '24', { extraArms: arms }).closed).toBe(true);
    expect(analyzeSofa(lone, '24', { extraArms: arms.map(({ cellId, edge }) => ({ cellId, edge })) }).closed).toBe(false);
  });

  it('ignores a clip-on arm that is not on an outward open end', () => {
    // a's E edge touches b: it is not an end, so an "arm" there closes nothing.
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',     x: 95, y: 0, rot: 0 },
    ];
    expect(analyzeSofa(group, '24', { extraArms: [{ cellId: 'a', edge: 2 }] }).closed).toBe(false);
    expect(analyzeSofa(group, '24', { extraArms: [{ cellId: 'b', edge: 2 }] }).closed).toBe(true);
  });

  it('flags arm-to-arm collision', () => {
    // 1A(RHF) (arm E) at x=0 touches 1A(LHF) (arm W) at x=95.
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(RHF)', x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1A(LHF)', x: 95, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.violations.some((v) => v.reason === 'Arm-to-arm')).toBe(true);
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Arms colliding');
  });

  it('flags arm-blocked-by-module when arm meets non-arm', () => {
    // 1A(RHF) (arm E) butted against 1NA (open W).
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(RHF)', x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',  x: 95, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.violations.some((v) => v.reason === 'Arm blocked by module')).toBe(true);
    expect(r.closed).toBe(false);
  });

  it('reports the accessory message for a console-only group', () => {
    const r = analyzeSofa([{ id: 'a', moduleId: 'Console', x: 0, y: 0, rot: 0 }], '24');
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Accessory needs a sofa next to it');
  });

  it('a free-standing STOOL is a closed, complete piece on its own', () => {
    const r = analyzeSofa([{ id: 'a', moduleId: 'STOOL', x: 0, y: 0, rot: 0 }], '24');
    expect(r.closed).toBe(true);
    expect(r.reason).toBeNull();
  });

  it('a stool-only group stays closed even with multiple stools', () => {
    const r = analyzeSofa(
      [
        { id: 'a', moduleId: 'STOOL', x: 0,  y: 0, rot: 0 },
        { id: 'b', moduleId: 'STOOL', x: 80, y: 0, rot: 0 },
      ],
      '24',
    );
    expect(r.closed).toBe(true);
    expect(r.reason).toBeNull();
  });

  it('a stool wedged with a console still needs a sofa (accessory rule)', () => {
    const r = analyzeSofa(
      [
        { id: 'a', moduleId: 'STOOL',   x: 0,  y: 0, rot: 0 },
        { id: 'b', moduleId: 'Console', x: 80, y: 0, rot: 0 },
      ],
      '24',
    );
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Accessory needs a sofa next to it');
  });

  it('a HEADREST-only group is not closed and needs a sofa', () => {
    const r = analyzeSofa([{ id: 'a', moduleId: 'HEADREST', x: 0, y: 0, rot: 0 }], '24');
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Accessory needs a sofa next to it');
  });

  it('HEADREST wedged with a stool still needs a sofa (accessory rule)', () => {
    const r = analyzeSofa(
      [
        { id: 'a', moduleId: 'STOOL',    x: 0,  y: 0, rot: 0 },
        { id: 'b', moduleId: 'HEADREST', x: 80, y: 0, rot: 0 },
      ],
      '24',
    );
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Accessory needs a sofa next to it');
  });
});

/* Case 8 — HEADREST free-standing accessory module (2026-06-29). */
describe('HEADREST accessory module', () => {
  it('findModule resolves HEADREST as a 50×30 accessory', () => {
    const m = findModule('HEADREST');
    expect(m).toBeDefined();
    expect(m?.group).toBe('Accessory');
    expect(m?.accessory).toBe(true);
    expect(m?.w).toBe(50);
    expect(m?.d).toBe(30);
    expect(m?.cushions).toBe(0);
  });

  it('isAccessoryModule(HEADREST) is true', () => {
    expect(isAccessoryModule('HEADREST')).toBe(true);
  });

  it('representativeArtCode(HEADREST) reuses STOOL art (temporary)', () => {
    expect(representativeArtCode('HEADREST')).toBe('STOOL');
  });

  it('HEADREST has no arms — all edges open', () => {
    const edges = cellEdges({ id: 'h', moduleId: 'HEADREST', x: 0, y: 0, rot: 0 });
    expect(edges).toEqual(['open', 'open', 'open', 'open']);
  });
});

/* Case 8 — hasArmConflict: cheap pre-check used by drop-to-mirror UI. */
describe('hasArmConflict', () => {
  it('returns true when arm meets arm', () => {
    const a: Cell = { id: 'a', moduleId: '1A(RHF)', x: 0, y: 0, rot: 0 };
    const b: Cell = { id: 'b', moduleId: '1A(LHF)', x: 95, y: 0, rot: 0 };
    expect(hasArmConflict(a, [a, b], '24')).toBe(true);
  });
  it('returns false when only opens touch', () => {
    const a: Cell = { id: 'a', moduleId: '1A(LHF)', x: 0,  y: 0, rot: 0 };
    const b: Cell = { id: 'b', moduleId: '1A(RHF)', x: 95, y: 0, rot: 0 };
    expect(hasArmConflict(a, [a, b], '24')).toBe(false);
  });
});

/* Case 9 — findSnap: snaps within SNAP_CM, no further. */
describe('findSnap threshold', () => {
  const neighbour: Cell = { id: 'n', moduleId: '1A(LHF)', x: 110, y: 0, rot: 0 };

  it('snaps when gap is within SNAP_CM', () => {
    const dragged = cellBbox({ moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 }, '24')!;
    // dragged right edge = 95, neighbour left edge = 110 → dx = 15 (< 20)
    const s = findSnap(dragged, [neighbour], 'me', '24');
    expect(s.dx).toBe(15);
    expect(s.dy).toBe(0);
  });

  it('does not snap when gap exceeds SNAP_CM', () => {
    const farNeighbour: Cell = { id: 'n', moduleId: '1A(LHF)', x: 130, y: 0, rot: 0 };
    const dragged = cellBbox({ moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 }, '24')!;
    // dragged right edge = 95, neighbour left edge = 130 → dx = 35 (> 20)
    const s = findSnap(dragged, [farNeighbour], 'me', '24');
    expect(s.dx).toBe(0);
    expect(s.dy).toBe(0);
  });

  it('snaps to flush left-edge alignment for vertical stacking', () => {
    // Dragged at x=3, y=200; neighbour at x=0, y=0 (above). flush-left dx = -3.
    const dragged = cellBbox({ moduleId: '1A(LHF)', x: 3, y: 200, rot: 0 }, '24')!;
    const above: Cell = { id: 'n', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 };
    const s = findSnap(dragged, [above], 'me', '24');
    // bottom-of-above at y=95, top-of-dragged at y=200 → dy = -105 (way > SNAP_CM).
    // But left-flush dx = 0 - 3 = -3 (within SNAP_CM only when xOverlap > -SNAP_CM).
    // xOverlap = min(98, 95) - max(3, 0) = 92 → triggers Y check; yOverlap fails.
    // Y overlap fails → no Y snap. X is gated by yOverlap. yOverlap = min(295, 95) - max(200, 0) = -105.
    // -105 > -SNAP_CM (-20)? No. So X-snap path is gated off. dx=0.
    expect(s).toEqual({ dx: 0, dy: 0 });
  });

  it('SNAP_CM is exported and equals 20', () => {
    expect(SNAP_CM).toBe(20);
  });
});

/* Case 9b — analyzeSofa: outward-open-edge check (off-axis exposure).
 * Regression for the L-shape bug Loo found 2026-05-16: a CNR + 2NA top-row
 * with a rotated 2A(LHF) descending from the corner has arms at the dominant
 * (vertical) bbox extremes but leaves the 2NA's right cushion edge exposed
 * with no armrest. The old check only inspected head/tail of the dominant
 * axis and missed it. */
describe('analyzeSofa off-axis open-edge closure', () => {
  it('flags an L-shape with an exposed right cushion edge as NOT closed', () => {
    // Top row: CNR (arm on W+N) + 2NA. 2NA's E is 'open' with no neighbour.
    // Vertical drop: 2A(LHF) rotated 270° hangs below CNR with arm on screen-S.
    // Dominant axis: vertical (bbH 253 > bbW 237). Head (N) and tail (S)
    // both armed — but 2NA's E is uncovered. Must flag.
    const group: Cell[] = [
      { id: 'cnr', moduleId: 'CNR',    x: 0,  y: 0,  rot: 0   },
      { id: '2na', moduleId: '2NA',    x: 95, y: 0,  rot: 0   },
      { id: '2a',  moduleId: '2A(LHF)', x: 0,  y: 95, rot: 270 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.closed).toBe(false);
    expect(r.reason).toBe('Right end has no arm');
  });

  it('accepts an L-shape that does close every outward open edge', () => {
    // 2A(LHF) (W=arm) + L(RHF) (L-cap on E). Standard 2+L bundle. No exposed
    // open edges anywhere.
    const group: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 158, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.closed).toBe(true);
    expect(r.reason).toBeNull();
  });

  it('accessory open edges do NOT fail closure', () => {
    // 1A(LHF) + Console + 1A(RHF) — the console's N/S faces are 'open' by
    // design. Closure must ignore them (else 3+L bundle pricing breaks).
    const group: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'w', moduleId: 'Console',  x: 95,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1A(RHF)', x: 140, y: 0, rot: 0 },
    ];
    const r = analyzeSofa(group, '24');
    expect(r.closed).toBe(true);
    expect(r.reason).toBeNull();
  });
});

describe('mirror helpers (Quick Pick L↔R flip)', () => {
  it('mirrorCode swaps LHF↔RHF for dash + parens forms, leaves no-hand codes', () => {
    expect(mirrorCode('2A(LHF)')).toBe('2A(RHF)');
    expect(mirrorCode('L(RHF)')).toBe('L(LHF)');
    expect(mirrorCode('1A(P)(LHF)')).toBe('1A(P)(RHF)');
    expect(mirrorCode('1NA')).toBe('1NA');
    expect(mirrorCode('WC-45')).toBe('WC-45');
    expect(mirrorCode('CNR')).toBe('CNR');
  });

  it('mirrorModules reverses slot order and swaps each hand', () => {
    expect(mirrorModules([['2A(LHF)'], ['L(RHF)']])).toEqual([['L(LHF)'], ['2A(RHF)']]);
    expect(mirrorModules([['2A(LHF)', '2A(RHF)'], ['L(LHF)', 'L(RHF)']]))
      .toEqual([['L(RHF)', 'L(LHF)'], ['2A(RHF)', '2A(LHF)']]);
  });

  it('canMirror is false for symmetric layouts, true for asymmetric', () => {
    expect(canMirror([['2A(LHF)'], ['2A(RHF)']])).toBe(false);
    expect(canMirror([['1A(LHF)'], ['1A(RHF)']])).toBe(false);
    expect(canMirror([['2A(LHF)'], ['L(RHF)']])).toBe(true);
    expect(canMirror([['1A(LHF)'], ['2A(RHF)']])).toBe(true);
  });
});

describe('mirror price-invariance (à-la-carte fallback)', () => {
  it('prices a mirrored layout identically when only one hand is priced', () => {
    // Only the LHF hands carry a price; the RHF rows are absent.
    const oneHand = pricing({
      compartments: [
        { compartmentId: '2A(LHF)', active: true, priceSen: RM(2400) },
        { compartmentId: 'L(LHF)',  active: true, priceSen: RM(1900) },
      ],
      bundles: [],
      combos: [],
    });
    // 2A(LHF) + L(RHF) laid out left→right.
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: 'L(RHF)',  x: 188, y: 0, rot: 0 },
    ];
    // Its mirror: L(LHF) + 2A(RHF).
    const mirrored: Cell[] = [
      { id: 'a', moduleId: 'L(LHF)',  x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2A(RHF)', x: 188, y: 0, rot: 0 },
    ];
    const t1 = computeSofaPrice(cells, '24', oneHand).total;
    const t2 = computeSofaPrice(mirrored, '24', oneHand).total;
    expect(t1).toBeGreaterThan(0);
    expect(t2).toBe(t1); // 2400 + 1900 both ways, thanks to the mirror fallback
  });
});

/* Case 10 — cellsToPoSkus: bundle-first PO line translation. */
describe('cellsToPoSkus', () => {
  it('empty cells → empty', () => {
    expect(cellsToPoSkus([], '24')).toEqual([]);
  });

  it('1A(LHF) + 1A(RHF) closed pair → ONE line of 2S (bundle wins)', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,  y: 0, rot: 0 },
      { id: 'b', moduleId: '1A(RHF)', x: 95, y: 0, rot: 0 },
    ];
    const skus = cellsToPoSkus(cells, '24');
    expect(skus).toEqual([{ sku: '2S', label: '2-Seater', qty: 1 }]);
  });

  it('1A(LHF) alone → 1S bundle (single-cell still bundle-matched)', () => {
    const cells: Cell[] = [{ id: 'a', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 }];
    expect(cellsToPoSkus(cells, '24')).toEqual([{ sku: '1S', label: '1-Seater', qty: 1 }]);
  });

  it('canonical 3+L cells → ONE line of 3+L', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '1NA',    x: 158, y: 0, rot: 0 },
      { id: 'c', moduleId: 'L(RHF)',  x: 233, y: 0, rot: 0 },
    ];
    expect(cellsToPoSkus(cells, '24')).toEqual([{ sku: '3+L', label: '3 + L', qty: 1 }]);
  });

  it('1B(LHF) + 2NA + 1A(RHF) (ad-hoc, no bundle match) → 3 per-cell lines', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1B(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'b', moduleId: '2NA',    x: 105, y: 0, rot: 0 },
      { id: 'c', moduleId: '1A(RHF)', x: 247, y: 0, rot: 0 },
    ];
    const skus = cellsToPoSkus(cells, '24');
    expect(skus).toEqual([
      { sku: '1B(LHF)', label: '1B · Left hand facing (wide arm)', qty: 1 },
      { sku: '2NA',    label: '2NA · No arms',                    qty: 1 },
      { sku: '1A(RHF)', label: '1A · Right hand facing',           qty: 1 },
    ]);
  });

  it('two separated sofa groups → two bundle lines', () => {
    const cells: Cell[] = [
      // group A: 1A+1A → 2S, at origin
      { id: 'a1', moduleId: '1A(LHF)', x: 0,   y: 0,    rot: 0 },
      { id: 'a2', moduleId: '1A(RHF)', x: 95,  y: 0,    rot: 0 },
      // group B: 1A alone → 1S, 500cm away (no edge contact)
      { id: 'b',  moduleId: '1A(LHF)', x: 1000, y: 0,   rot: 0 },
    ];
    const skus = cellsToPoSkus(cells, '24');
    expect(skus).toEqual([
      { sku: '2S', label: '2-Seater', qty: 1 },
      { sku: '1S', label: '1-Seater', qty: 1 },
    ]);
  });

  it('accessory (Console) wedged in a closed bundle → bundle line + accessory line', () => {
    // 3+L canonical with a console wedged in — bundle still detects because
    // signature ignores accessories. PO must still mention the Console.
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
      { id: 'w', moduleId: 'Console',  x: 95,  y: 0, rot: 0 },
      { id: 'b', moduleId: '2NA',    x: 140, y: 0, rot: 0 },
      { id: 'c', moduleId: 'L(RHF)',  x: 282, y: 0, rot: 0 },
    ];
    const skus = cellsToPoSkus(cells, '24');
    // Order: accessories come out first (split-off pass), then the bundle line.
    expect(skus).toEqual([
      { sku: 'Console', label: 'Wood console · 45cm', qty: 1 },
      { sku: '3+L',   label: '3 + L',               qty: 1 },
    ]);
  });

  it('only-accessory group → accessory line, no bundle', () => {
    const cells: Cell[] = [{ id: 'w', moduleId: 'Console', x: 0, y: 0, rot: 0 }];
    const skus = cellsToPoSkus(cells, '24');
    expect(skus).toEqual([{ sku: 'Console', label: 'Wood console · 45cm', qty: 1 }]);
  });
});

describe('fabricSurchargeFor', () => {
  const withFabrics = pricing({
    fabrics: [
      { fabricId: 'linen',   active: true,  surcharge: 0,   colourIds: ['sand', 'stone'] },
      { fabricId: 'velvet',  active: true,  surcharge: 300, colourIds: ['sand'] },
      { fabricId: 'retired', active: false, surcharge: 999, colourIds: [] },
    ],
  });

  it('returns the surcharge of an active fabric', () => {
    expect(fabricSurchargeFor(withFabrics, 'velvet')).toBe(300);
    expect(fabricSurchargeFor(withFabrics, 'linen')).toBe(0);
  });

  it('returns 0 for missing, unknown, or inactive fabric', () => {
    expect(fabricSurchargeFor(withFabrics, undefined)).toBe(0);
    expect(fabricSurchargeFor(withFabrics, 'nope')).toBe(0);
    expect(fabricSurchargeFor(withFabrics, 'retired')).toBe(0);
  });

  it('handles a Model with no fabrics array', () => {
    expect(fabricSurchargeFor(pricing(), 'velvet')).toBe(0);
  });
});

describe('fabricColourSuffix', () => {
  it('formats fabric + colour', () => {
    expect(fabricColourSuffix('Velvet', 'Sand')).toBe(' · Velvet / Sand');
  });
  it('returns empty when either is missing', () => {
    expect(fabricColourSuffix(null, null)).toBe('');
    expect(fabricColourSuffix('Velvet', null)).toBe('');
    expect(fabricColourSuffix(undefined, 'Sand')).toBe('');
  });
});

/* 2026-06-01 — pool-sourced compartments now first-class in SOFA_MODULES:
 * 12 new codes (3 whole-unit presets + 9 functional 1-seater variants) + the
 * WC-45 → Console rename. */
describe('pool-sourced modules (12 new) + Console rename', () => {
  it('findModule resolves all 12 new codes with explicit dims', () => {
    expect(findModule('1S')).toMatchObject({ group: '1-seater', w: 115, d: 95, cushions: 1 });
    expect(findModule('2S')).toMatchObject({ group: '2-seater', w: 174, d: 95, cushions: 2 });
    expect(findModule('3S')).toMatchObject({ group: '3-seater', w: 220, d: 95, cushions: 3 });
    for (const id of ['1A(P)(LHF)', '1A(P)(RHF)', '1A(R)(LHF)', '1A(R)(RHF)', '1A(L)(LHF)', '1A(L)(RHF)']) {
      expect(findModule(id)).toMatchObject({ group: '1-seater', w: 95, d: 95, cushions: 1 });
    }
    for (const id of ['1NA(P)', '1NA(R)', '1NA(L)']) {
      expect(findModule(id)).toMatchObject({ group: '1-seater', w: 75, d: 95, cushions: 1 });
    }
  });
  it('classifySofaCompartment buckets new codes (parens form normalizes to dash)', () => {
    expect(classifySofaCompartment('1S')).toBe('1-seater');
    expect(classifySofaCompartment('2S')).toBe('2-seater');
    expect(classifySofaCompartment('3S')).toBe('3-seater');
    expect(classifySofaCompartment('1A(P)(LHF)')).toBe('1-seater');
    expect(classifySofaCompartment('1A(L)(RHF)')).toBe('1-seater');
    expect(classifySofaCompartment('1NA(L)')).toBe('1-seater');
  });
  it('Console replaces WC-45: resolvable accessory, WC-45 gone', () => {
    expect(findModule('WC-45')).toBeUndefined();
    expect(isAccessoryModule('Console')).toBe(true);
    expect(findModule('Console')).toMatchObject({ group: 'Accessory', w: 45, accessory: true });
  });
  it('a placed lone whole-unit cell does NOT match a bundle (namespace check)', () => {
    // The 1S/2S/3S BUNDLE signatures are 1A / 2A / 1A+2A — NOT the literal codes,
    // so a laid-out cell carrying "1S"/"2S"/"3S" prices à-la-carte, never as a bundle.
    expect(detectBundle(['1S'])).toBeNull();
    expect(detectBundle(['2S'])).toBeNull();
    expect(detectBundle(['3S'])).toBeNull();
  });
});

/* A5 — placed whole-unit cells: price + combo-match + label, end-to-end. */
describe('whole-unit preset cells — placement, combo match, labelling', () => {
  it('prices a placed 1S cell from its compartment price (a-la-carte, no bundle)', () => {
    const p = pricing({
      compartments: [{ compartmentId: '1S', active: true, priceSen: RM(1111) }],
      bundles: [],
    });
    const g = computeSofaPrice([{ id: 'a', moduleId: '1S', x: 0, y: 0, rot: 0 }], '24', p).groups[0]!;
    expect(g.basis).toBe('a_la_carte');
    expect(g.finalPrice).toBe(RM(1111));
  });

  it('a combo defined with the whole-unit code 1S applies to a built 1S cell', () => {
    const p = pricing({
      compartments: [{ compartmentId: '1S', active: true, priceSen: RM(1111) }],
      bundles: [],
      baseModel: '',
      fabricTier: 'PRICE_2',
      comboHeight: '24',
      combos: [{
        id: 'c1s', baseModel: '', modules: [['1S']], tier: 'PRICE_2', customerId: null,
        pricesByHeight: { '24': 90000 }, label: null, effectiveFrom: '2026-01-01', deletedAt: null,
      }],
    });
    const g = computeSofaPrice([{ id: 'a', moduleId: '1S', x: 0, y: 0, rot: 0 }], '24', p).groups[0]!;
    expect(g.basis).toBe('combo');
    expect(g.comboPrice).toBe(RM(900)); // 90000 centi / 100
  });

  it('describeSofaLine lists a placed 1S cell by its own code, not a bundle name', () => {
    expect(describeSofaLine({ cells: [{ id: 'a', moduleId: '1S', x: 0, y: 0, rot: 0 }], depth: '24' })).toBe('1S');
  });
});

describe('sofaModuleSellingPricesFromSkus (2026-06-01)', () => {
  it('prefers per-(depth,tier) sellingPriceSen, falls back to flat sell, then drops 0', () => {
    const rows = [
      { code: 'OMMBUC-1S', sellPriceSen: 120000, seatHeightPrices: [
        { height: '24', priceSen: 50000, tier: 'PRICE_1' as const, sellingPriceSen: 99000 },
      ]},
      { code: 'OMMBUC-2S', sellPriceSen: 150000, seatHeightPrices: null }, // flat fallback
      { code: 'OMMBUC-1NA', sellPriceSen: null, seatHeightPrices: null },  // unpriced → dropped
    ];
    const map = sofaModuleSellingPricesFromSkus(rows, 'Ommbuc', '24', 'PRICE_1');
    expect(map['1S']).toBe(99000);   // seat selling wins
    expect(map['2S']).toBe(150000);  // flat sell fallback
    expect(map['1NA']).toBeUndefined(); // unpriced → no entry
  });
  it('a cost-only seat row (no sellingPriceSen) falls back to flat sell, never leaks priceSen', () => {
    const rows = [
      { code: 'OMMBUC-1A(LHF)', sellPriceSen: 70000, seatHeightPrices: [
        { height: '24', priceSen: 50000, tier: 'PRICE_2' as const }, // cost-only
      ]},
    ];
    const map = sofaModuleSellingPricesFromSkus(rows, 'Ommbuc', '24', 'PRICE_2');
    expect(map['1A(LHF)']).toBe(70000); // flat sell, NOT the 50000 cost
  });
});

describe('isWideArmSeat (B-variant auto-convert guard, Loo 2026-06-03)', () => {
  // detectBundle collapses 1B->1A / 2B->2A for matching, but the canonical SKU
  // breakdown only emits A/NA families. The CustomBuilder auto-convert must skip
  // any group containing a B-variant seat, or it silently swaps the customer's
  // 1B/2B for a 1A/2A — showing a different compartment than they picked.
  it('flags 1B / 2B (wide-arm) seats', () => {
    expect(isWideArmSeat('1B(LHF)')).toBe(true);
    expect(isWideArmSeat('1B(RHF)')).toBe(true);
    expect(isWideArmSeat('2B(LHF)')).toBe(true);
    expect(isWideArmSeat('2B(RHF)')).toBe(true);
  });

  it('does NOT flag A / NA / L / accessory families', () => {
    expect(isWideArmSeat('1A(LHF)')).toBe(false);
    expect(isWideArmSeat('2A(RHF)')).toBe(false);
    expect(isWideArmSeat('1NA')).toBe(false);
    expect(isWideArmSeat('L(LHF)')).toBe(false);
    expect(isWideArmSeat('CNR')).toBe(false);
    expect(isWideArmSeat('Console')).toBe(false);
  });

  it('2A(LHF) + 1B(RHF) still detects as 3S (pricing preserved) AND trips the guard', () => {
    // The bug repro: this build matches a bundle (so it prices right), but it
    // carries a 1B the auto-convert would otherwise overwrite. The guard must fire.
    expect(detectBundle(['2A(LHF)', '1B(RHF)'])?.id).toBe('3S');
    expect(['2A(LHF)', '1B(RHF)'].some(isWideArmSeat)).toBe(true);
  });
});

describe('representativeArtCode — base art key for custom/one-shot codes', () => {
  it('returns the code itself for a standard module', () => {
    expect(representativeArtCode('1A(LHF)')).toBe('1A(LHF)');
  });
  it('falls back to the base family representative for a custom code', () => {
    expect(representativeArtCode('1A(LHF)(SEAT)(EXTEND)(40CM)')).toBe('1A(LHF)');
  });
  it('handles armless / single-token families', () => {
    expect(representativeArtCode('1NA(TALL)')).toBe('1NA');
  });
  it('passes through an unknown family unchanged (no representative)', () => {
    expect(representativeArtCode('Console')).toBe('Console');
  });
});

describe('lCapEdgeOf — outer arm cap of an L-Shape chaise (rotation-aware)', () => {
  it('L(RHF) caps on E, L(LHF) caps on W at rot 0', () => {
    expect(lCapEdgeOf('L(RHF)', 0)).toBe(EDGE_E);
    expect(lCapEdgeOf('L(LHF)', 0)).toBe(EDGE_W);
  });
  it('rotates the cap edge +1 index per 90° CW (same as rotateEdges)', () => {
    expect(lCapEdgeOf('L(RHF)', 90)).toBe(EDGE_S);
    expect(lCapEdgeOf('L(RHF)', 180)).toBe(EDGE_W);
    expect(lCapEdgeOf('L(RHF)', 270)).toBe(EDGE_N);
    expect(lCapEdgeOf('L(LHF)', 90)).toBe(EDGE_N);
  });
  it('the cap edge is the chaise’s only non-back/front open end (matches cellEdges)', () => {
    // L(RHF) base edges = [open, back, open, front]; the W end mates with the
    // main sofa, so the cap must be the OTHER open end (E). Cross-check that the
    // resolved cap edge really is an 'open' edge in the rotated frame.
    for (const rot of [0, 90, 180, 270] as const) {
      const cap = lCapEdgeOf('L(RHF)', rot);
      const edges = cellEdges({ id: 't', moduleId: 'L(RHF)', x: 0, y: 0, rot } as Cell);
      expect(edges[cap as number]).toBe('open');
    }
  });
  it('returns -1 for any non-L module', () => {
    expect(lCapEdgeOf('2A(LHF)', 0)).toBe(-1);
    expect(lCapEdgeOf('CNR', 90)).toBe(-1);
    expect(lCapEdgeOf('Console', 0)).toBe(-1);
  });
});

/* ─── orderSofaCellsLeftToRight (Loo 2026-06-12) ───────────────────────────
   Compartment sequences read like the customer facing the sofa: leftmost arm
   first, walked along the connected chain to the rightmost arm. */
describe('orderSofaCellsLeftToRight', () => {
  // The exact prod shape Loo circled (BOOQIT Quick Pick, 28"): the corner is
  // laid out by cellsFromComboModules in slot order [CNR, 2A(RHF), 1B(LHF)] —
  // CNR top-left, 2A top-right, 1B chaise hanging bottom-left (rot 270).
  // At 28" the CNR is 105cm wide, so the 2A sits at x=105.
  const CORNER_LHF_28: Cell[] = [
    { id: 'cnr', moduleId: 'CNR',     x: 0,   y: 0,  rot: 0 },
    { id: '2a',  moduleId: '2A(RHF)', x: 105, y: 0,  rot: 0 },
    { id: '1b',  moduleId: '1B(LHF)', x: 0,   y: 95, rot: 270 },
  ];

  it('walks an L-corner chaise-first — NOT the naive (x, y) sort', () => {
    expect(orderSofaCellsLeftToRight(CORNER_LHF_28, '28').map((c) => c.moduleId))
      .toEqual(['1B(LHF)', 'CNR', '2A(RHF)']);
  });

  it('mirrored corner (RHF chaise right) starts at the left 2-seater', () => {
    // cellsFromComboModules chaiseRight branch at 28": 2A w=178, CNR at 178,
    // chaise at totalW − chaiseW = 283 − 95 = 188, rot 90.
    const mirrored: Cell[] = [
      { moduleId: '2A(LHF)', x: 0,   y: 0,  rot: 0 },
      { moduleId: 'CNR',     x: 178, y: 0,  rot: 0 },
      { moduleId: '1B(RHF)', x: 188, y: 95, rot: 90 },
    ];
    expect(orderSofaCellsLeftToRight(mirrored, '28').map((c) => c.moduleId))
      .toEqual(['2A(LHF)', 'CNR', '1B(RHF)']);
  });

  it('straight run stored right-to-left comes back left-to-right', () => {
    const cells: Cell[] = [
      { moduleId: '2A(RHF)', x: 95, y: 0, rot: 0 },
      { moduleId: '1A(LHF)', x: 0,  y: 0, rot: 0 },
    ];
    expect(orderSofaCellsLeftToRight(cells, '24').map((c) => c.moduleId))
      .toEqual(['1A(LHF)', '2A(RHF)']);
  });

  it('U-shape walks left chaise → across the back → right chaise', () => {
    const u: Cell[] = [
      { moduleId: '1B(RHF)', x: 237, y: 95, rot: 90 },  // right chaise
      { moduleId: 'CNR',     x: 0,   y: 0,  rot: 0 },   // NW corner
      { moduleId: '2NA',     x: 95,  y: 0,  rot: 0 },   // back run
      { moduleId: 'CNR',     x: 237, y: 0,  rot: 90 },  // NE corner
      { moduleId: '1B(LHF)', x: 0,   y: 95, rot: 270 }, // left chaise
    ];
    expect(orderSofaCellsLeftToRight(u, '24').map((c) => c.moduleId))
      .toEqual(['1B(LHF)', 'CNR', '2NA', 'CNR', '1B(RHF)']);
  });

  it('north-facing (rot 180) build still reads from the customer LHF end', () => {
    // Whole build rotated to face north: canvas-left is the customer's RIGHT,
    // so canvas x must NOT pick the start — the opposite end hands decide.
    const north: Cell[] = [
      { moduleId: '2A(RHF)', x: 0,   y: 0, rot: 180 },
      { moduleId: '1A(LHF)', x: 158, y: 0, rot: 180 },
    ];
    expect(orderSofaCellsLeftToRight(north, '24').map((c) => c.moduleId))
      .toEqual(['1A(LHF)', '2A(RHF)']);
  });

  it('orders disconnected pieces (free-standing stool) group-by-position', () => {
    const cells: Cell[] = [
      { moduleId: 'STOOL', x: 250, y: 0, rot: 0 },
      { moduleId: '2S',    x: 0,   y: 0, rot: 0 },
    ];
    expect(orderSofaCellsLeftToRight(cells, '24').map((c) => c.moduleId))
      .toEqual(['2S', 'STOOL']);
  });

  it('keeps the stored order when geometry is missing or a module is unknown', () => {
    const noGeo: Cell[] = [
      { moduleId: '2A(RHF)', x: Number.NaN, y: 0, rot: 0 },
      { moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 },
    ];
    expect(orderSofaCellsLeftToRight(noGeo, '24').map((c) => c.moduleId))
      .toEqual(['2A(RHF)', '1A(LHF)']);
    const unknown: Cell[] = [
      { moduleId: 'XWZ-99',  x: 200, y: 0, rot: 0 },
      { moduleId: '1A(LHF)', x: 0,   y: 0, rot: 0 },
    ];
    expect(orderSofaCellsLeftToRight(unknown, '24').map((c) => c.moduleId))
      .toEqual(['XWZ-99', '1A(LHF)']);
  });

  it('never reorders the input array in place', () => {
    const input = [...CORNER_LHF_28];
    orderSofaCellsLeftToRight(input, '28');
    expect(input.map((c) => c.moduleId)).toEqual(['CNR', '2A(RHF)', '1B(LHF)']);
  });
});

describe('centerCellsWithin', () => {
  const depth: Depth = '24';
  // Two 1-seaters in a straight row, anchored at the top-left (as
  // cellsFromComboModules emits before a layout is loaded into the room).
  const row: Cell[] = [
    { id: 'a', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 },
    { id: 'b', moduleId: '1A(RHF)', x: 95, y: 0, rot: 0 },
  ];

  it('centers the layout bounding box within the given area', () => {
    const centered = centerCellsWithin(row, depth, 600, 480);
    const bb = cellsBbox(centered, depth)!;
    expect(bb.x + bb.w / 2).toBeCloseTo(300, 6); // room mid-X
    expect(bb.y + bb.h / 2).toBeCloseTo(240, 6); // room mid-Y
  });

  it('is a pure translation — relative geometry is preserved', () => {
    const before = cellsBbox(row, depth)!;
    const centered = centerCellsWithin(row, depth, 600, 480);
    const after = cellsBbox(centered, depth)!;
    // Same size, same inter-cell offsets, just shifted.
    expect(after.w).toBeCloseTo(before.w, 6);
    expect(after.h).toBeCloseTo(before.h, 6);
    expect(centered[1]!.x - centered[0]!.x).toBe(95);
    expect(centered[1]!.y - centered[0]!.y).toBe(0);
  });

  it('does not mutate the input array', () => {
    const snapshot = row.map((c) => ({ ...c }));
    centerCellsWithin(row, depth, 600, 480);
    expect(row).toEqual(snapshot);
  });

  it('returns the cells unchanged when there is no measurable footprint', () => {
    expect(centerCellsWithin([], depth, 600, 480)).toEqual([]);
  });
});

/* Case 9 — headrestBackTarget: headrest attaches to a sofa group's back (2026-06-30). */
describe('headrestBackTarget', () => {
  // depth '24' → no width offset, so footprints equal base dims.
  const hr = (x: number, y: number): Cell => ({ id: 'h', moduleId: 'HEADREST', x, y, rot: 0 });

  it('attaches above a single sofa and returns that sofa full width (95)', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 }, // 95×95, top=130
      hr(200, 100), // 50×30, bottom=130 flush with sofa top
    ];
    const bb = headrestBackTarget(hr(200, 100), cells, '24');
    expect(bb).not.toBeNull();
    expect(bb!.w).toBe(95);
    expect(bb!.x).toBe(200);
    expect(bb!.y).toBe(130);
  });

  it('returns the FULL width of a multi-module sofa group (158+158 = 316)', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 100, y: 130, rot: 0 }, // open right
      { id: 'b', moduleId: '2A(RHF)', x: 258, y: 130, rot: 0 }, // open left — joins a
      hr(150, 100),
    ];
    const bb = headrestBackTarget(hr(150, 100), cells, '24');
    expect(bb).not.toBeNull();
    expect(bb!.w).toBe(316);
  });

  it('returns null when far from any sofa (vertical gap beyond tolerance)', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 },
      hr(200, 400),
    ];
    expect(headrestBackTarget(hr(200, 400), cells, '24')).toBeNull();
  });

  it('returns null when there is no horizontal overlap', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 }, // spans 200..295
      hr(500, 100), // spans 500..550 — no overlap
    ];
    expect(headrestBackTarget(hr(500, 100), cells, '24')).toBeNull();
  });

  it('picks the nearer sofa back when two qualify', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 }, // top 130, gap |130-100|=30
      { id: 'b', moduleId: '1A(RHF)', x: 230, y: 120, rot: 0 }, // top 120, gap |120-100|=20 (nearer)
      hr(210, 100),
    ];
    const bb = headrestBackTarget(hr(210, 100), cells, '24');
    expect(bb).not.toBeNull();
    expect(bb!.y).toBe(120); // group b
  });
});

/* Case 10 — headrestSeatRect: a headrest fills ONE seat (cushion), not the whole
   sofa (Loo 2026-06-30). One headrest = one seat compartment. */
describe('headrestSeatRect', () => {
  const hr = (x: number, y: number): Cell => ({ id: 'h', moduleId: 'HEADREST', x, y, rot: 0 });

  it('covers only the RIGHT cushion of a 2-seater (158 → seat 79), not full width', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '2A(LHF)', x: 100, y: 130, rot: 0 }, // 158×95, seats [100,179] [179,258]
      hr(193, 100), // 50 wide, center 218 → over right seat
    ];
    const seat = headrestSeatRect(hr(193, 100), cells, '24');
    expect(seat).not.toBeNull();
    expect(seat!.w).toBe(79);
    expect(seat!.x).toBe(179);
    expect(seat!.y).toBe(130);
  });

  it('covers only the LEFT cushion of a 2-seater', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '2A(LHF)', x: 100, y: 130, rot: 0 },
      hr(114, 100), // center 139 → over left seat [100,179]
    ];
    const seat = headrestSeatRect(hr(114, 100), cells, '24');
    expect(seat).not.toBeNull();
    expect(seat!.w).toBe(79);
    expect(seat!.x).toBe(100);
  });

  it('fills the whole single-cushion 1-seater (95)', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 }, // 95×95, 1 cushion
      hr(200, 100),
    ];
    const seat = headrestSeatRect(hr(200, 100), cells, '24');
    expect(seat).not.toBeNull();
    expect(seat!.w).toBe(95);
    expect(seat!.x).toBe(200);
  });

  it('picks one cushion of a multi-module group, never the full 316 span', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '2A(LHF)', x: 100, y: 130, rot: 0 }, // seats [100,179][179,258]
      { id: 'b', moduleId: '2A(RHF)', x: 258, y: 130, rot: 0 }, // seats [258,337][337,416]
      hr(300, 100), // center 325 → over seat [258,337]
    ];
    const seat = headrestSeatRect(hr(300, 100), cells, '24');
    expect(seat).not.toBeNull();
    expect(seat!.w).toBe(79);
    expect(seat!.x).toBe(258);
  });

  it('returns null when free-standing (no attached sofa)', () => {
    const cells: Cell[] = [
      { id: 's', moduleId: '1A(RHF)', x: 200, y: 130, rot: 0 },
      hr(200, 400),
    ];
    expect(headrestSeatRect(hr(200, 400), cells, '24')).toBeNull();
  });
});

describe('centerCellsWithin — "Change product" reseed (2990-0032/0033)', () => {
  it('moves a saved top-left layout to mid-room without breaking the join', () => {
    const cells = [
      { id: 'a', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 },
      { id: 'b', moduleId: '1A(RHF)', x: 70, y: 0, rot: 0 },
    ] as Parameters<typeof centerCellsWithin>[0];
    const out = centerCellsWithin(cells, '24', 600, 480);
    const bb = cellsBbox(out, '24')!;
    expect(bb.x + bb.w / 2).toBeCloseTo(300);
    expect(bb.y + bb.h / 2).toBeCloseTo(240);
    expect(out[1]!.x - out[0]!.x).toBe(70);
  });
});
