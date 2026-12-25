import { describe, expect, it } from 'vitest';
import { analyzeSofa, type Cell } from '@2990s/shared';
import {
  accessoriesStillNeeded,
  accessoriesTotalSen,
  accessoryLines,
  accessoryRects,
  boundsWithArms,
  comboAccessoryChoices,
  extraArmsOf,
  describeNeeded,
  fmtAccessoryPrice,
  guessAccessoryRole,
  moveAccessory,
  nearestSlotFor,
  neededKindsOf,
  nextSlotFor,
  orderHave,
  orderPiecesByModel,
  pruneAccessories,
  readAccessoryOnSofa,
  readAccessoryPlacement,
  readSofaAccessoriesNeeded,
  readSofaAccessoryIds,
  remapAccessories,
  unpricedAccessories,
  type AccessoryFabric,
  type PlacedAccessory,
  type SofaAccessoryOption,
} from './sofa-accessories';

const opt = (modelId: string, role: SofaAccessoryOption['role'], priceSen: number | null = 13500): SofaAccessoryOption => ({
  modelId, productId: `sku-${modelId}`, code: modelId.toUpperCase(), name: modelId, priceSen, role, armWidthCm: 20,
});
const BC = opt('bc06', 'back');
const SB = opt('sb01', 'back-support', 16000);
const AR = opt('ar01', 'arm', 8000);
const LP = opt('lp', 'lumbar', 19000);
const options = new Map([BC, SB, AR, LP].map((o) => [o.modelId, o]));

/** 1A(LHF) + 1NA + 1A(RHF) — three seats, arms at both ends. */
const threeSeater: Cell[] = [
  { id: 'a', moduleId: '1A(LHF)', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1NA',     x: 195, y: 100, rot: 0 },
  { id: 'c', moduleId: '1A(RHF)', x: 270, y: 100, rot: 0 },
];
/** 1NA + 1NA — armless at both ends. */
const armless: Cell[] = [
  { id: 'a', moduleId: '1NA', x: 100, y: 100, rot: 0 },
  { id: 'b', moduleId: '1NA', x: 175, y: 100, rot: 0 },
];

let n = 0;
const piece = (modelId: string, cellId: string, slot: number, fabric?: AccessoryFabric): PlacedAccessory =>
  ({ id: `p${++n}`, modelId, cellId, slot, ...(fabric ? { fabric } : {}) });

describe('reading the Model settings', () => {
  it('guesses the role of the 2990 pieces from their names', () => {
    expect(guessAccessoryRole('ARM REST 01', 'AR01')).toBe('arm');
    expect(guessAccessoryRole('BACK CUSHION 06', 'BC06')).toBe('back');
    expect(guessAccessoryRole('BACK CUSHION 07-MF', 'BC07-MF')).toBe('back');
    expect(guessAccessoryRole('SAND BACK 01', 'SB01')).toBe('back-support');
    expect(guessAccessoryRole('LONG PILLOW (12"X24") (CUSTOM)', 'LP 12"X24"')).toBe('lumbar');
    expect(guessAccessoryRole('LUMBAR SUPPORT 01')).toBe('lumbar');
    expect(guessAccessoryRole('SOMETHING ELSE', 'XX9')).toBe('back');
  });

  it('reads placement and the sofa ticks, ignoring anything malformed', () => {
    expect(readAccessoryPlacement({ placement: { role: 'arm', armWidthCm: '22' } })).toEqual({ role: 'arm', armWidthCm: 22 });
    expect(readAccessoryPlacement({ placement: { role: 'back' } })).toEqual({ role: 'back' });
    expect(readAccessoryPlacement({ placement: { role: 'lumbar' } })).toEqual({ role: 'lumbar' });
    expect(readAccessoryPlacement({ placement: { role: 'seat' } })).toBeNull();
    expect(readAccessoryPlacement(null)).toBeNull();
    expect(readSofaAccessoryIds({ sofa_accessories: ['m1', '', 3, 'm2'] })).toEqual(['m1', 'm2']);
    expect(readSofaAccessoryIds({})).toEqual([]);
  });

  it('a piece is on the sofa unless it is switched off', () => {
    expect(readAccessoryOnSofa({ on_sofa: false, placement: { role: 'back' } })).toBe(false);
    expect(readAccessoryOnSofa({ on_sofa: true })).toBe(true);
    // every accessory saved before the switch existed
    expect(readAccessoryOnSofa({ placement: { role: 'arm' } })).toBe(true);
    expect(readAccessoryOnSofa(null)).toBe(true);
    expect(readAccessoryOnSofa({ on_sofa: 'no' })).toBe(true);
  });

  it('shows a price to the sen only when it has sen', () => {
    expect(fmtAccessoryPrice(13500)).toBe('RM 135');
    expect(fmtAccessoryPrice(3950)).toBe('RM 39.50');
    expect(fmtAccessoryPrice(123456)).toBe('RM 1,234.56');
  });

  it('offers a kind for each kind of piece the sofa offers, in a fixed order', () => {
    const MF = opt('bc06-mf', 'back');
    expect(neededKindsOf([LP, SB, MF, BC, AR])).toEqual(['arm', 'back', 'back-support', 'lumbar']);
    expect(neededKindsOf([MF, BC])).toEqual(['back']);
    expect(neededKindsOf([])).toEqual([]);
  });

  it('reads the kinds a sofa must carry, out of those it offers', () => {
    const offered = [BC, SB, AR];
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: ['back-support', 'arm'] }, offered)).toEqual(['arm', 'back-support']);
    // a kind the sofa no longer offers no longer counts
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: ['arm', 'back'] }, [BC])).toEqual(['back']);
    expect(readSofaAccessoriesNeeded({}, offered)).toEqual([]);
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: ['seat', 3, null] }, offered)).toEqual([]);
    // #819 stored accessory Model ids: each reads as its piece's kind
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: ['bc06', 'sb01'] }, offered)).toEqual(['back', 'back-support']);
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: ['ar01', 'gone'] }, [BC])).toEqual([]);
    // #818 stored a word: it reads as those kinds
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: 'full_set' }, offered)).toEqual(['arm', 'back']);
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: 'back_cushions' }, offered)).toEqual(['back']);
    expect(readSofaAccessoriesNeeded({ sofa_accessories_needed: 'everything' }, offered)).toEqual([]);
  });

  it('a needed kind takes any piece of it — one ticked by id under #819 included', () => {
    const MF = opt('bc06-mf', 'back');
    const offered = [BC, MF, SB];
    const kinds = readSofaAccessoriesNeeded({ sofa_accessories_needed: ['bc06-mf'] }, offered);
    const needed = offered.filter((o) => kinds.includes(o.role));
    expect(needed).toEqual([BC, MF]);
    expect(accessoriesStillNeeded(needed, { armEachEnd: false, pieces: new Set(['bc06']) })).toBeNull();
    expect(accessoriesStillNeeded(needed, { armEachEnd: false, pieces: new Set(['sb01']) })?.full).toBe('Needs a back cushion (BC06 or BC06-MF)');
  });
});

describe('what a sofa must carry to be ordered', () => {
  const MF = opt('bc06-mf', 'back');
  const nothing = { armEachEnd: false, pieces: new Set<string>() };

  it('nothing ticked: always fine', () => {
    expect(accessoriesStillNeeded([], nothing)).toBeNull();
  });

  it('names what is missing, shortly for a button and in full', () => {
    expect(accessoriesStillNeeded([AR, BC], nothing)).toEqual({
      short: 'Needs arm rests + back cushion',
      full: 'Needs an arm rest at each end (AR01) and a back cushion (BC06)',
    });
    expect(accessoriesStillNeeded([AR, BC], { armEachEnd: true, pieces: new Set() })?.short).toBe('Needs back cushion');
    expect(accessoriesStillNeeded([AR, BC], { armEachEnd: true, pieces: new Set(['bc06']) })).toBeNull();
    // the sand back too
    expect(accessoriesStillNeeded([BC, SB], { armEachEnd: false, pieces: new Set(['bc06']) })?.full).toBe('Needs a back support (SB01)');
    expect(accessoriesStillNeeded([BC, SB], { armEachEnd: false, pieces: new Set(['bc06', 'sb01']) })).toBeNull();
  });

  it('pieces of one kind are alternatives', () => {
    expect(accessoriesStillNeeded([BC, MF], { armEachEnd: false, pieces: new Set(['bc06-mf']) })).toBeNull();
    expect(accessoriesStillNeeded([BC, MF], nothing)?.full).toBe('Needs a back cushion (BC06 or BC06-MF)');
    // a piece outside the list does not count
    expect(accessoriesStillNeeded([BC], { armEachEnd: false, pieces: new Set(['bc06-mf']) })?.full).toBe('Needs a back cushion (BC06)');
  });

  it('describes the rule in words', () => {
    expect(describeNeeded([AR, BC, MF, SB])).toBe('an arm rest at each end (AR01), a back cushion (BC06 or BC06-MF) and a back support (SB01)');
    expect(describeNeeded([BC, LP])).toBe('a back cushion (BC06) and a lumbar pillow (LP)');
  });

  it('a lumbar pillow does not stand in for a back cushion', () => {
    expect(accessoriesStillNeeded([BC], { armEachEnd: true, pieces: new Set(['lp']) })?.short).toBe('Needs back cushion');
  });

  it('reads the pieces already on an order by its offered codes', () => {
    const lines = [{ code: 'AR01', qty: 2 }, { code: 'BC06', qty: 3 }, { code: 'XX9', qty: 1 }];
    const pieces = orderPiecesByModel(lines, [BC, AR]);
    expect([...pieces]).toEqual([['ar01', 2], ['bc06', 3]]);
    expect(orderHave([AR, BC], pieces)).toEqual({ arms: 2, pieces: new Set(['ar01', 'bc06']) });
    expect(orderHave([BC], null)).toEqual({ arms: 0, pieces: new Set() });
  });
});

/** Tap "+" `times` times; the places it picked, as `${cellId}${slot}`. */
const tap = (option: SofaAccessoryOption, cells: Cell[], times: number, start: PlacedAccessory[] = []) => {
  let placed = start;
  const order: string[] = [];
  for (let i = 0; i < times; i++) {
    const s = nextSlotFor(option, cells, placed, options, '24');
    if (!s) break;
    order.push(`${s.cellId}${s.slot}`);
    placed = pruneAccessories([...placed, piece(option.modelId, s.cellId, s.slot)], cells, options, '24');
  }
  return { order, placed };
};

describe('where "+" puts a piece', () => {
  it('fills back cushions seat by seat, then keeps going — there is no limit', () => {
    // seats first, left to right; then one more wherever a cushion has the most room
    expect(tap(BC, threeSeater, 6).order).toEqual(['a0', 'b0', 'c0', 'a1', 'c1', 'b1']);
    expect(tap(BC, threeSeater, 40).placed).toHaveLength(40);
  });

  it('puts one cushion per seat of a 2-seater module, then shares its back out', () => {
    const two: Cell[] = [{ id: 'z', moduleId: '2A(LHF)', x: 0, y: 0, rot: 0 }];
    expect(tap(BC, two, 3).order).toEqual(['z0', 'z1', 'z2']);
  });

  it('only stacks a back support where a back cushion already is, one behind each', () => {
    expect(nextSlotFor(SB, threeSeater, [], options, '24')).toBeNull();
    const placed = [piece('bc06', 'b', 0)];
    expect(nextSlotFor(SB, threeSeater, placed, options, '24')).toEqual({ cellId: 'b', slot: 0 });
    expect(nextSlotFor(SB, threeSeater, [...placed, piece('sb01', 'b', 0)], options, '24')).toBeNull();
    // past the seats too: four cushions on a 7FT take four supports
    const base: Cell[] = [{ id: 'f', moduleId: '7FT', x: 0, y: 0, rot: 0 }];
    const { placed: four } = tap(BC, base, 4);
    expect(tap(SB, base, 6, four).order).toEqual(['f0', 'f1', 'f2', 'f3']);
  });

  it('clips an extra arm onto armless ends only', () => {
    expect(nextSlotFor(AR, threeSeater, [], options, '24')).toBeNull();
    expect(nextSlotFor(AR, armless, [], options, '24')).toEqual({ cellId: 'a', slot: 0 });
    expect(nextSlotFor(AR, armless, [piece('ar01', 'a', 0)], options, '24')).toEqual({ cellId: 'b', slot: 2 });
    // the seam between the two modules is not an end
    const half: Cell[] = [armless[0]!, { id: 'c', moduleId: '1A(RHF)', x: 175, y: 100, rot: 0 }];
    expect(nextSlotFor(AR, half, [], options, '24')).toEqual({ cellId: 'a', slot: 0 });
    expect(nextSlotFor(AR, half, [piece('ar01', 'a', 0)], options, '24')).toBeNull();
  });

  it('never puts a back piece or a pillow on a corner or a stool', () => {
    const odd: Cell[] = [
      { id: 'k', moduleId: 'CNR', x: 0, y: 0, rot: 0 },
      { id: 's', moduleId: 'STOOL', x: 300, y: 0, rot: 0 },
    ];
    expect(nextSlotFor(BC, odd, [], options, '24')).toBeNull();
    expect(nextSlotFor(LP, odd, [], options, '24')).toBeNull();
  });

  // Owner 2026-12-25: a lumbar pillow attaches as a back cushion does, on the
  // front of the seat.
  it('puts a lumbar pillow on each seat, back cushion or not, and keeps going', () => {
    expect(tap(LP, threeSeater, 4).order).toEqual(['a0', 'b0', 'c0', 'a1']);
    // the places cushions take are their own: three cushions leave every seat free
    const { placed } = tap(BC, threeSeater, 3);
    expect(tap(LP, threeSeater, 3, placed).order).toEqual(['a0', 'b0', 'c0']);
  });
});

describe('where a dropped piece lands', () => {
  // 1B(LHF) + 1NA + L(RHF), what 8213 is built from; the chaise is 165 deep.
  const withChaise: Cell[] = [
    { id: 'a', moduleId: '1B(LHF)', x: 100, y: 100, rot: 0 },
    { id: 'b', moduleId: '1NA', x: 205, y: 100, rot: 0 },
    { id: 'c', moduleId: 'L(RHF)', x: 280, y: 100, rot: 0 },
  ];

  it('takes the seat it is dropped on, wherever on it', () => {
    for (const [x, y, cellId] of [[150, 185, 'a'], [240, 110, 'b'], [240, 190, 'b'], [320, 110, 'c'], [320, 260, 'c']] as const) {
      expect(nearestSlotFor(BC, { x, y }, withChaise, [], options, '24')).toEqual({ cellId, slot: 0 });
      expect(nearestSlotFor(LP, { x, y }, withChaise, [], options, '24')).toEqual({ cellId, slot: 0 });
    }
  });

  it('goes back where it was when dropped off the sofa', () => {
    expect(nearestSlotFor(LP, { x: 320, y: 400 }, withChaise, [], options, '24')).toBeNull();
  });

  it('a back support lands behind the cushion of the seat it is dropped on', () => {
    const placed = [piece('bc06', 'c', 0)];
    expect(nearestSlotFor(SB, { x: 320, y: 260 }, withChaise, placed, options, '24')).toEqual({ cellId: 'c', slot: 0 });
  });
});

describe('drawing the pieces', () => {
  it('lays a back cushion against the backrest, and moves it forward over a support', () => {
    const placed = [piece('bc06', 'b', 0)];
    const [alone] = accessoryRects(placed, threeSeater, options, '24');
    expect(alone!.rect.y).toBe(100 + 15);
    const [cushion, support] = accessoryRects([...placed, piece('sb01', 'b', 0)], threeSeater, options, '24');
    expect(support!.rect.y).toBe(115);
    expect(cushion!.rect.y).toBe(115 + 8);
  });

  it('turns with the module: at 90° the backrest is on the right', () => {
    const turned: Cell[] = [{ id: 'r', moduleId: '1NA', x: 0, y: 0, rot: 90 }];
    const [r] = accessoryRects([piece('bc06', 'r', 0)], turned, options, '24');
    // 1NA is 75 wide × 95 deep; turned, the box is 95 wide × 75 tall.
    expect(r!.rect.x + r!.rect.w).toBe(95 - 15);
    expect(r!.rect.h).toBeGreaterThan(r!.rect.w);
  });

  it('draws an extra arm outside the end it closes', () => {
    const [left] = accessoryRects([piece('ar01', 'a', 0)], armless, options, '24');
    expect(left!.rect).toEqual({ x: 80, y: 100, w: 20, h: 95 });
  });

  it('starts a cushion after the arm beside it, not on it', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1A(LHF)', x: 0, y: 0, rot: 0 },
      { id: 'b', moduleId: '1B(LHF)', x: 200, y: 0, rot: 0 },
      { id: 'c', moduleId: '1B(RHF)', x: 400, y: 0, rot: 0 },
      { id: 'd', moduleId: 'L(LHF)', x: 600, y: 0, rot: 0 },
      { id: 'e', moduleId: 'L(RHF)', x: 800, y: 0, rot: 0 },
    ];
    const span = (id: string) => {
      const [r] = accessoryRects([piece('bc06', id, 0)], cells, options, '24');
      const x = cells.find((c) => c.id === id)!.x;
      return [r!.rect.x - x, r!.rect.x + r!.rect.w - x];
    };
    expect(span('a')).toEqual([16, 93.5]);
    // the wide soft arm of a 1B, 105 long
    expect(span('b')).toEqual([26, 103.5]);
    expect(span('c')).toEqual([1.5, 79]);
    // a chaise's arm is at its outer end, 95 long
    expect(span('d')).toEqual([16, 93.5]);
    expect(span('e')).toEqual([1.5, 79]);
  });

  it('shares out the stretch between the arms once there are more cushions than seats', () => {
    const wide: Cell[] = [{ id: 'b', moduleId: '1B(LHF)', x: 0, y: 0, rot: 0 }];
    const { placed } = tap(BC, wide, 2);
    const widths = accessoryRects(placed, wide, options, '24').map((r) => r.rect.w);
    expect(widths).toEqual([36.5, 36.5]);
  });

  it('lays a lumbar pillow against the backrest, or in front of the back cushion on its seat', () => {
    const rectOf = (placed: PlacedAccessory[], cells: Cell[] = threeSeater) =>
      accessoryRects(placed, cells, options, '24').find((r) => r.role === 'lumbar')!.rect;
    const pillow = piece('lp', 'b', 0);
    // 24" long, in the middle of a 75cm seat
    expect(rectOf([pillow])).toEqual({ x: 195 + 7, y: 100 + 15, w: 61, h: 14 });
    expect(rectOf([pillow, piece('bc06', 'b', 0)]).y).toBe(115 + 18);
    expect(rectOf([pillow, piece('bc06', 'b', 0), piece('sb01', 'b', 0)]).y).toBe(115 + 8 + 18);
    // a cushion on the next seat is not behind it
    expect(rectOf([pillow, piece('bc06', 'a', 0)]).y).toBe(115);
    const two: Cell[] = [{ id: 'z', moduleId: '2NA', x: 0, y: 0, rot: 0 }];
    expect(rectOf([piece('lp', 'z', 0), piece('bc06', 'z', 0)], two).y).toBe(15 + 18);
    expect(rectOf([piece('lp', 'z', 1), piece('bc06', 'z', 0)], two).y).toBe(15);
    // a bare base has no backrest
    const base: Cell[] = [{ id: 'f', moduleId: '7FT', x: 0, y: 0, rot: 0 }];
    expect(rectOf([piece('lp', 'f', 0)], base).y).toBe(0);
    expect(rectOf([piece('lp', 'f', 0), piece('bc06', 'f', 0)], base).y).toBe(18);
  });

  it('turns a lumbar pillow with its module, still in front of the cushion', () => {
    const turned: Cell[] = [{ id: 'r', moduleId: '1NA', x: 0, y: 0, rot: 90 }];
    const [cushion, pillow] = accessoryRects([piece('bc06', 'r', 0), piece('lp', 'r', 0)], turned, options, '24');
    // the back is on the right, so the front is to the left
    expect(pillow!.rect.x + pillow!.rect.w).toBe(cushion!.rect.x);
    expect(pillow!.rect).toMatchObject({ w: 14, h: 61 });
  });

  it('shares the back out evenly once a module has more cushions than seats', () => {
    const two: Cell[] = [{ id: 'z', moduleId: '1NA', x: 0, y: 0, rot: 0 }];
    const { placed } = tap(BC, two, 3);
    const xs = accessoryRects(placed, two, options, '24').map((r) => [r.rect.x, r.rect.w]);
    // 1NA is 75 wide: three shares of 25, a 1.5cm gap each side
    expect(xs).toEqual([[1.5, 22], [26.5, 22], [51.5, 22]]);
  });
});

describe('a bare base (8210 7FT…4FT): no backrest, no arms', () => {
  const base: Cell[] = [{ id: 'f', moduleId: '7FT', x: 100, y: 100, rot: 0 }];

  it('takes back cushions right at its back, as many as wanted', () => {
    const { order, placed } = tap(BC, base, 5);
    expect(order).toEqual(['f0', 'f1', 'f2', 'f3', 'f4']);
    const rects = accessoryRects(placed, base, options, '24');
    expect(rects.every((r) => r.rect.y === 100)).toBe(true);
    // 213cm shared five ways
    expect(rects.map((r) => Math.round(r.rect.w * 10) / 10)).toEqual([39.6, 39.6, 39.6, 39.6, 39.6]);
    // a support goes right at the back and moves its cushion forward
    const cushion = placed[0]!;
    const withSupport = [...placed, piece('sb01', 'f', cushion.slot)];
    const drawn = accessoryRects(withSupport, base, options, '24');
    expect(drawn.find((r) => r.role === 'back-support')!.rect.y).toBe(100);
    expect(drawn.find((r) => r.id === cushion.id)!.rect.y).toBe(108);
  });

  it('takes an extra arm at either end', () => {
    expect(tap(AR, base, 3).order).toEqual(['f0', 'f2']);
  });

  it('a drop anywhere along a full back adds one more there', () => {
    const { placed } = tap(BC, base, 3);
    const dragged = piece('bc06', 'f', 9);
    // the far left of the back, 140cm from where a fourth would end up
    expect(nearestSlotFor(BC, { x: 110, y: 110 }, base, [...placed, dragged], options, '24', dragged.id)).toEqual({ cellId: 'f', slot: 3 });
  });

  it('closes up the places when a cushion is taken off, its support going with it', () => {
    const { placed } = tap(BC, base, 4);
    const supports = placed.map((p) => piece('sb01', 'f', p.slot));
    const left = pruneAccessories([...placed, ...supports].filter((p) => p.id !== placed[1]!.id), base, options, '24');
    const cushions = left.filter((p) => p.modelId === 'bc06').map((p) => p.slot);
    const backed = left.filter((p) => p.modelId === 'sb01').map((p) => p.slot);
    // three cushions left on a 7FT: back on its three usual places, supports with them
    expect(cushions).toEqual([0, 1, 2]);
    expect(backed).toEqual([0, 1, 2]);
    expect(pruneAccessories(left, base, options, '24')).toBe(left);
  });
});

describe('lumbar pillows among the other pieces', () => {
  it('stay on their seat when the cushion behind them is moved or taken off', () => {
    const cushion = piece('bc06', 'a', 0);
    const pillow = piece('lp', 'a', 0);
    const moved = moveAccessory([cushion, pillow], cushion.id, { cellId: 'c', slot: 0 }, options);
    expect(moved.map((p) => `${p.modelId}@${p.cellId}${p.slot}`)).toEqual(['bc06@c0', 'lp@a0']);
    expect(pruneAccessories([pillow], threeSeater, options, '24')).toEqual([pillow]);
  });

  it('close up their own places, leaving the cushions theirs', () => {
    const base: Cell[] = [{ id: 'f', moduleId: '7FT', x: 0, y: 0, rot: 0 }];
    const { placed: cushions } = tap(BC, base, 2);
    const { placed } = tap(LP, base, 4, cushions);
    const pillows = placed.filter((p) => p.modelId === 'lp');
    const left = pruneAccessories(placed.filter((p) => p.id !== pillows[0]!.id), base, options, '24');
    expect(left.filter((p) => p.modelId === 'lp').map((p) => p.slot)).toEqual([0, 1, 2]);
    expect(left.filter((p) => p.modelId === 'bc06').map((p) => p.slot)).toEqual([0, 1]);
  });

  it('go when their module goes, and never close an armless end', () => {
    expect(pruneAccessories([piece('lp', 'gone', 0)], armless, options, '24')).toEqual([]);
    expect(extraArmsOf([piece('lp', 'a', 0)], armless, options)).toEqual([]);
  });
});

describe('closure with extra arms', () => {
  it('an armless sofa with an arm at each end is closed', () => {
    const placed = [piece('ar01', 'a', 0), piece('ar01', 'b', 2)];
    const extra = extraArmsOf(placed, armless, options);
    expect(analyzeSofa(armless, '24').closed).toBe(false);
    expect(analyzeSofa(armless, '24', { extraArms: extra }).closed).toBe(true);
  });

  it('follows the module when it is turned', () => {
    const turned: Cell[] = [{ id: 'r', moduleId: '1NA', x: 0, y: 0, rot: 90 }];
    const placed = [piece('ar01', 'r', 0), piece('ar01', 'r', 2)];
    expect(analyzeSofa(turned, '24', { extraArms: extraArmsOf(placed, turned, options) }).closed).toBe(true);
  });
});

describe('keeping pieces in step with the modules', () => {
  it('returns the same array when every piece still fits', () => {
    const placed = [piece('bc06', 'a', 0), piece('sb01', 'a', 0), piece('ar01', 'a', 0)];
    expect(pruneAccessories(placed, armless, options, '24')).toBe(placed);
  });

  it('drops pieces whose module went, and a support whose cushion went', () => {
    const placed = [piece('bc06', 'a', 0), piece('sb01', 'b', 0), piece('bc06', 'gone', 0)];
    expect(pruneAccessories(placed, armless, options, '24').map((p) => `${p.modelId}@${p.cellId}`)).toEqual(['bc06@a']);
  });

  it('drops an extra arm once a module is pushed against that end', () => {
    const placed = [piece('ar01', 'b', 2)];
    const joined: Cell[] = [...armless, { id: 'c', moduleId: '1A(RHF)', x: 250, y: 100, rot: 0 }];
    expect(pruneAccessories(placed, joined, options, '24')).toEqual([]);
  });

  it('drops pieces of an accessory the sofa no longer offers, and doubles', () => {
    const placed = [piece('bc06', 'a', 0), piece('bc06', 'a', 0), piece('old', 'b', 0)];
    expect(pruneAccessories(placed, armless, options, '24')).toHaveLength(1);
  });

  it('moves a back cushion with its support, and snaps a drop to the nearest seat', () => {
    const cushion = piece('bc06', 'a', 0);
    const support = piece('sb01', 'a', 0);
    const moved = moveAccessory([cushion, support], cushion.id, { cellId: 'c', slot: 0 }, options);
    expect(moved.map((p) => `${p.cellId}${p.slot}`)).toEqual(['c0', 'c0']);
    // the middle seat's back is near (232, 124); a drop there takes it, one far off does not
    expect(nearestSlotFor(BC, { x: 235, y: 130 }, threeSeater, [cushion], options, '24')).toEqual({ cellId: 'b', slot: 0 });
    expect(nearestSlotFor(BC, { x: 235, y: 400 }, threeSeater, [cushion], options, '24')).toBeNull();
  });
});

describe('when the canvas rewrites the modules', () => {
  it('moves pieces onto the new modules at the same spots', () => {
    const placed = [piece('bc06', 'a', 0), piece('sb01', 'a', 0), piece('bc06', 'c', 0), piece('lp', 'c', 0)];
    // the same three-seater, re-minted with new ids (canonical combo layout)
    const rewritten = threeSeater.map((c) => ({ ...c, id: `${c.id}2` }));
    const out = remapAccessories(placed, threeSeater, rewritten, options, '24');
    expect(out.map((p) => `${p.modelId}@${p.cellId}${p.slot}`).sort()).toEqual(['bc06@a20', 'bc06@c20', 'lp@c20', 'sb01@a20']);
  });

  it('leaves the array alone when every module survived', () => {
    const placed = [piece('bc06', 'a', 0)];
    expect(remapAccessories(placed, threeSeater, threeSeater, options, '24')).toBe(placed);
  });

  it('widens a sofa outline by its clip-on arms only', () => {
    const placed = [piece('ar01', 'a', 0), piece('bc06', 'b', 0)];
    const rects = accessoryRects(placed, armless, options, '24');
    const box = { x: 100, y: 100, w: 150, h: 95 };
    expect(boundsWithArms(box, new Set(['a', 'b']), rects)).toEqual({ x: 80, y: 100, w: 170, h: 95 });
    expect(boundsWithArms(box, new Set(['b']), rects)).toEqual(box);
  });
});

describe('order lines', () => {
  const sand: AccessoryFabric = { fabricId: 'CG', colourId: 'CG-002', fabricLabel: 'CG', colourLabel: 'Sand', colourHex: '#c5b9a8' };
  const stone: AccessoryFabric = { ...sand, colourId: 'CG-003', colourLabel: 'Stone' };

  it('one line per accessory and colour, pieces counted per sofa', () => {
    const placed = [piece('bc06', 'a', 0), piece('bc06', 'b', 0), piece('bc06', 'c', 0, stone), piece('sb01', 'a', 0)];
    const lines = accessoryLines(placed, options, sand);
    expect(lines.map((l) => [l.code, l.fabric?.colourId, l.qtyPerSofa, l.unitPriceSen])).toEqual([
      ['BC06', 'CG-002', 2, 13500],
      ['BC06', 'CG-003', 1, 13500],
      ['SB01', 'CG-002', 1, 16000],
    ]);
  });

  it('carries the sofa colour KIV through, and keeps the exact sen price', () => {
    const odd = new Map([['bc06', { ...BC, priceSen: 3950 }]]);
    const [line] = accessoryLines([piece('bc06', 'a', 0)], odd, { ...sand, colourId: null, colourLabel: null });
    expect(line!.fabric?.colourId).toBeNull();
    expect(line!.unitPriceSen).toBe(3950);
    expect(accessoryLines([piece('bc06', 'a', 0)], odd, null)[0]!.fabric).toBeNull();
  });

  it('leaves unpriced pieces out of the lines and names them', () => {
    const unpriced = new Map([['bc06', { ...BC, priceSen: null }], ['ar01', AR]]);
    const placed = [piece('bc06', 'a', 0), piece('ar01', 'a', 0)];
    expect(accessoryLines(placed, unpriced, null).map((l) => l.code)).toEqual(['AR01']);
    expect(unpricedAccessories(placed, unpriced).map((o) => o.code)).toEqual(['BC06']);
    expect(accessoriesTotalSen(placed, unpriced)).toBe(8000);
  });
});

describe('what a combo of a sofa Model can include', () => {
  const model = (id: string, over: { active?: boolean; allowed_options?: unknown } = {}) =>
    ({ id, active: true, allowed_options: {}, ...over });
  const sku = (model_id: string, code: string, over: Partial<{ sell_price_sen: number | null; status: string }> = {}) =>
    ({ model_id, code, name: `${code} name`, sell_price_sen: 29000, status: 'ACTIVE', ...over });

  it('lists the accessories the Model ticks, by code, and keeps one not priced yet', () => {
    const choices = comboAccessoryChoices(
      { sofa_accessories: ['sb03', 'bc07', 'bc06'] },
      [model('sb03'), model('bc07'), model('bc06'), model('ar01')],
      [sku('sb03', 'SB03'), sku('bc07', 'BC07-MF', { sell_price_sen: null }), sku('bc06', 'BC06'), sku('ar01', 'AR01')],
    );
    expect(choices).toEqual([
      { modelId: 'bc06', code: 'BC06', name: 'BC06 name', priceSen: 29000 },
      { modelId: 'bc07', code: 'BC07-MF', name: 'BC07-MF name', priceSen: null },
      { modelId: 'sb03', code: 'SB03', name: 'SB03 name', priceSen: 29000 },
    ]);
  });

  it('leaves out what no canvas can ever offer: off the sofa, retired, or without an active SKU', () => {
    const ticked = { sofa_accessories: ['pillow', 'retired', 'dead', 'gone', 'bc06'] };
    const models = [model('pillow', { allowed_options: { on_sofa: false } }), model('retired', { active: false }), model('dead'), model('bc06')];
    const skus = [sku('pillow', 'SQUARE PILLOW'), sku('retired', 'OLD'), sku('dead', 'DEAD', { status: 'INACTIVE' }), sku('bc06', 'BC06')];
    expect(comboAccessoryChoices(ticked, models, skus).map((c) => c.code)).toEqual(['BC06']);
    expect(comboAccessoryChoices({}, models, skus)).toEqual([]);
    expect(comboAccessoryChoices(undefined, models, skus)).toEqual([]);
  });
});
