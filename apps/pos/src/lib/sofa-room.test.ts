import { describe, expect, it } from 'vitest';
import {
  EDGE_E, analyzeSofa, cellBbox, cellsBbox, groupSofas, headrestBackTarget, headrestSeatRect,
  moduleFootprint, findModule, orderSofaCellsLeftToRight,
  type Cell, type Depth,
} from '@2990s/shared';
import { addModule, moveSofa, roomOf, takeOff, turnSofa } from './sofa-room';

const ROOM = roomOf(1);

/** Taps + on each code in turn. */
const tap = (codes: string[], depth: Depth = '24', from: Cell[] = [], room = ROOM): Cell[] =>
  codes.reduce((cells, code) => {
    const next = addModule(cells, code, `${code} #${cells.length + 1}`, depth, room);
    if (!next) throw new Error(`no place for ${code}`);
    return next.cells;
  }, from);

const sofas = (cells: Cell[], depth: Depth = '24') => groupSofas(cells, depth).map((g) => ({
  codes: orderSofaCellsLeftToRight(g, depth).map((c) => c.moduleId), ...analyzeSofa(g, depth),
}));
const oneSofa = (cells: Cell[], depth: Depth = '24') => {
  const all = sofas(cells, depth);
  expect(all).toHaveLength(1);
  return all[0]!;
};
const middle = (cells: Cell[], depth: Depth = '24') => {
  const b = cellsBbox(cells, depth)!;
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
};
const box = (cells: Cell[], code: string, depth: Depth = '24') => cellBbox(cells.find((c) => c.moduleId === code)!, depth)!;
const of = (cells: Cell[], code: string) => cells.find((c) => c.moduleId === code)!;
/** How far apart two boxes are; under 0 they lie over each other. */
const apart = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));

const orders = <T,>(xs: T[]): T[][] => xs.length < 2 ? [xs]
  : xs.flatMap((x, i) => orders(xs.filter((_, n) => n !== i)).map((rest) => [x, ...rest]));

describe('+ on a module', () => {
  it.each(['24', '28', '36'])('makes one finished sofa of 1A(LHF), 1NA and 1A(RHF), %s" deep', (depth) => {
    const cells = tap(['1A(LHF)', '1NA', '1A(RHF)'], depth);
    expect(oneSofa(cells, depth)).toMatchObject({ closed: true, codes: ['1A(LHF)', '1NA', '1A(RHF)'] });
    expect(cells.map((c) => c.rot)).toEqual([0, 0, 0]);
    expect(new Set(cells.map((c) => c.y)).size).toBe(1); // the backs are in line
    expect(middle(cells, depth)).toEqual({ x: 300, y: 240 }); // and it stays in the middle of the room
  });

  it('puts an arm at the end it is made for, whichever is added first', () => {
    for (const codes of [['1NA', '1A(RHF)', '1A(LHF)'], ['1NA', '1A(LHF)', '1A(RHF)'], ['1A(RHF)', '1NA', '1A(LHF)'], ['2B(RHF)', '2B(LHF)']]) {
      expect(oneSofa(tap(codes)).closed).toBe(true);
    }
  });

  it('takes the right end first, then the left', () => {
    const cells = tap(['1NA', '2NA']);
    expect(box(cells, '2NA').x).toBe(box(cells, '1NA').x + 75);
    expect(oneSofa(tap(['1NA', '2NA', '2A(RHF)', '1A(LHF)'])).codes).toEqual(['1A(LHF)', '1NA', '2NA', '2A(RHF)']);
  });

  it('turns the sofa at a corner: the long side at the back, the short one forward', () => {
    const cells = tap(['1B(LHF)', 'CNR', '2A(RHF)'], '28');
    expect(oneSofa(cells, '28')).toMatchObject({ closed: true, codes: ['1B(LHF)', 'CNR', '2A(RHF)'] });
    expect(cells.map((c) => c.rot)).toEqual([270, 0, 0]);
    expect(cellsBbox(cells, '28')).toMatchObject({ w: 283, h: 210 });
    // The same three, starting from the corner or from the other end.
    expect(tap(['CNR', '2A(RHF)', '1B(LHF)'], '28').map((c) => c.rot)).toEqual([0, 0, 270]);
    expect(tap(['2A(RHF)', 'CNR', '1B(LHF)'], '28').map((c) => c.rot)).toEqual([0, 0, 270]);
  });

  it('turns to the right as well, and at two corners', () => {
    const right = tap(['2A(LHF)', 'CNR', '1B(RHF)']);
    expect(oneSofa(right)).toMatchObject({ closed: true, codes: ['2A(LHF)', 'CNR', '1B(RHF)'] });
    expect(right.map((c) => c.rot)).toEqual([0, 90, 90]);
    const both = tap(['1A(LHF)', 'CNR', '1NA', 'CNR', '1A(RHF)']);
    expect(oneSofa(both)).toMatchObject({ closed: true, codes: ['1A(LHF)', 'CNR', '1NA', 'CNR', '1A(RHF)'] });
    expect(both.map((c) => c.rot)).toEqual([270, 0, 0, 90, 90]);
  });

  it('leaves a sofa the way it was turned by hand', () => {
    const own = moveSofa(turnSofa(tap(['1B(LHF)', 'CNR'], '28'), '28'), 0, 0, '28', ROOM);
    const cells = tap(['2A(RHF)'], '28', own);
    expect(oneSofa(cells, '28').closed).toBe(true);
    expect(of(cells, '1B(LHF)').rot).toBe(90);
  });

  it('puts a chaise only at its own side', () => {
    expect(oneSofa(tap(['1NA', 'L(RHF)', '2A(LHF)']))).toMatchObject({ closed: true, codes: ['2A(LHF)', '1NA', 'L(RHF)'] });
    expect(oneSofa(tap(['1NA', 'L(LHF)', '2A(RHF)']))).toMatchObject({ closed: true, codes: ['L(LHF)', '1NA', '2A(RHF)'] });
  });

  it.each(['1NA', '2A(LHF)', 'L(LHF)', 'CNR', '1S'])('puts a %s beside a full sofa, loose, in free space', (code) => {
    const full = tap(['1A(LHF)', '1NA', '1A(RHF)']);
    const { cells, loose } = addModule(full, code, 'new', '24', ROOM)!;
    expect(loose).toBe(true);
    expect(cells.slice(0, 3)).toEqual(full);
    const piece = cellBbox(cells[3]!, '24')!;
    for (const c of full) expect(apart(piece, cellBbox(c, '24')!)).toBeGreaterThanOrEqual(10);
    expect(apart(piece, ROOM.tv)).toBeGreaterThanOrEqual(0);
    expect(piece.x >= 0 && piece.y >= 0 && piece.x + piece.w <= ROOM.w && piece.y + piece.h <= ROOM.h).toBe(true);
  });

  it('starts in the exact middle of an empty room', () => {
    const { cells, loose } = addModule([], '2A(LHF)', 'new', '24', ROOM)!;
    expect(loose).toBe(false);
    expect(middle(cells)).toEqual({ x: 300, y: 240 });
  });

  it('finishes the unfinished sofa when there are two', () => {
    const two = tap(['1A(LHF)', '1A(RHF)', '2A(LHF)', '2A(RHF)']);
    expect(sofas(two).map((s) => [s.codes.join(' + '), s.closed])).toEqual([['1A(LHF) + 1A(RHF)', true], ['2A(LHF) + 2A(RHF)', true]]);
  });

  it('leaves a stool on its own', () => {
    const { cells, loose } = addModule(tap(['1A(LHF)']), 'STOOL', 'new', '24', ROOM)!;
    expect(loose).toBe(true);
    expect(groupSofas(cells, '24')).toHaveLength(2);
  });

  it('puts a console at an open end, and between two seats of a full sofa', () => {
    expect(oneSofa(tap(['1A(LHF)', 'Console', '1A(RHF)']))).toMatchObject({ closed: true, codes: ['1A(LHF)', 'Console', '1A(RHF)'] });
    const { cells, loose } = addModule(tap(['1A(LHF)', '1NA', '1NA', '1A(RHF)']), 'Console', 'new', '24', ROOM)!;
    expect(loose).toBe(false);
    expect(oneSofa(cells)).toMatchObject({ closed: true, codes: ['1A(LHF)', '1NA', 'Console', '1NA', '1A(RHF)'] });
    expect(middle(cells)).toEqual({ x: 300, y: 240 });
    // Nothing to stand between: it is loose, and says so by itself.
    expect(addModule(tap(['2S']), 'Console', 'new', '24', ROOM)!.loose).toBe(true);
  });

  it('puts a headrest on the back of a seat that has none', () => {
    const cells = tap(['2A(LHF)', '1A(RHF)', 'HEADREST', 'HEADREST']);
    const [first, second] = cells.filter((c) => c.moduleId === 'HEADREST');
    expect(first!.x).toBeLessThan(second!.x);
    for (const h of [first!, second!]) expect(headrestBackTarget(h, cells, '24')).toEqual(cellsBbox(cells.slice(0, 2), '24'));
    expect(first!.y + 30).toBe(cells[0]!.y);
    // It keeps its seat when a console pushes that along.
    const seatOf = (from: Cell[], h: string) => headrestSeatRect(from.find((c) => c.id === h)!, from, '24')!.x - box(from, '1A(RHF)').x;
    const pair = tap(['1A(LHF)', '1A(RHF)', 'HEADREST', 'HEADREST']);
    expect(seatOf(pair, 'HEADREST #4')).toBe(0);
    expect(seatOf(tap(['Console'], '24', pair), 'HEADREST #4')).toBe(0);
  });

  it('joins the pieces sold by length, and they are finished all along', () => {
    expect(oneSofa(tap(['7FT', '6FT']))).toMatchObject({ closed: true, codes: ['7FT', '6FT'] });
    expect(oneSofa(tap(['CURVE', '4FT', '4FT'])).closed).toBe(true);
  });

  it('leaves an end alone that has an arm clipped on', () => {
    const one = tap(['1NA']);
    const { cells } = addModule(one, '1NA', 'new', '24', ROOM, [{ cellId: one[0]!.id!, edge: EDGE_E, widthCm: 20 }])!;
    expect(cells[1]!.x).toBeLessThan(cells[0]!.x);
  });

  it('moves the sofa aside when it would grow over another piece', () => {
    const stool: Cell = { id: 'stool', moduleId: 'STOOL', x: 400, y: 200, rot: 0 };
    const cells = tap(['1NA', '1NA'], '24', [{ id: 'a', moduleId: '1A(LHF)', x: 250, y: 190, rot: 0 }, stool]);
    expect(cells.find((c) => c.id === 'stool')).toEqual(stool);
    expect(oneSofa(cells.filter((c) => c.id !== 'stool')).codes).toEqual(['1A(LHF)', '1NA', '1NA']);
    for (const c of cells) if (c.id !== 'stool') expect(apart(cellBbox(c, '24')!, cellBbox(stool, '24')!)).toBeGreaterThanOrEqual(10);
  });

  it('says when the room is too small, and finds the place in the bigger one', () => {
    const wide = tap(['2A(LHF)', '2NA', '2NA', '1NA']); // 517 cm of 600
    expect(addModule(wide, '2A(RHF)', 'new', '24', ROOM)).toBeNull();
    const big = roomOf(1.5);
    const cells = addModule(moveSofa(wide, 150, 120, '24', big), '2A(RHF)', 'new', '24', big)!.cells;
    expect(oneSofa(cells).closed).toBe(true);
    expect(middle(cells)).toEqual({ x: 450, y: 360 });
  });

  it('never lies over another piece, brings two arms together or leaves the room', () => {
    const codes = ['1A(LHF)', '1B(RHF)', '1NA', '2A(RHF)', 'CNR', 'L(LHF)', 'L(RHF)', '2S', 'Console', 'STOOL', '6FT'];
    let tried = 0;
    const next = (cells: Cell[], deep: number) => {
      for (const code of codes) {
        const added = addModule(cells, code, `${deep} ${code}`, '28', ROOM);
        if (!added) continue;
        tried += 1;
        const boxes = added.cells.map((c) => cellBbox(c, '28')!);
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(apart(a, b)).toBeGreaterThan(-1)));
        expect(sofas(added.cells, '28').every((s) => s.violations.length === 0)).toBe(true);
        expect(boxes.every((b) => b.x > -1 && b.y > -1 && b.x + b.w < 601 && b.y + b.h < 481)).toBe(true);
        if (deep < 3) next(added.cells, deep + 1);
      }
    };
    next([], 1);
    expect(tried).toBeGreaterThan(1000);
  });
});

describe('− on a module, and the bin', () => {
  it('closes the gap', () => {
    const four = tap(['1A(LHF)', '1NA', '2NA', '1A(RHF)']);
    const cells = takeOff(four, of(four, '1NA').id!, '24', ROOM);
    expect(oneSofa(cells)).toMatchObject({ closed: true, codes: ['1A(LHF)', '2NA', '1A(RHF)'] });
    expect(middle(cells)).toEqual({ x: 300, y: 240 });
  });

  it('takes an end off', () => {
    const cells = takeOff(tap(['1A(LHF)', '1NA', '1A(RHF)']), '1A(RHF) #3', '24', ROOM);
    expect(oneSofa(cells)).toMatchObject({ closed: false, codes: ['1A(LHF)', '1NA'], reason: 'Right end has no arm' });
  });

  it('leaves both sides where they are without the corner between them', () => {
    const three = tap(['1B(LHF)', 'CNR', '2A(RHF)']);
    expect(takeOff(three, 'CNR #2', '24', ROOM)).toEqual(three.filter((c) => c.moduleId !== 'CNR'));
  });

  it('does not push two arms together', () => {
    const cells: Cell[] = [
      { id: 'a', moduleId: '1S', x: 100, y: 100, rot: 0 },
      { id: 'b', moduleId: 'Console', x: 215, y: 100, rot: 0 },
      { id: 'c', moduleId: '1S', x: 260, y: 100, rot: 0 },
    ];
    expect(takeOff(cells, 'b', '24', ROOM)).toEqual([cells[0], cells[2]]);
  });

  it('takes the headrest off with its seat, and leaves another sofa alone', () => {
    const cells = tap(['1A(LHF)', '1A(RHF)', 'HEADREST', '7FT']);
    const left = takeOff(cells, '1A(LHF) #1', '24', ROOM);
    expect(left.map((c) => c.moduleId)).toEqual(['1A(RHF)', '7FT']);
    expect(of(left, '7FT')).toEqual(of(cells, '7FT'));
  });
});

describe('turning and moving a sofa', () => {
  it('is back where it was after four turns, its modules still together', () => {
    const cells = tap(['1B(LHF)', 'CNR', '2A(RHF)']);
    let turned = cells;
    for (let i = 0; i < 4; i++) {
      turned = turnSofa(turned, '24');
      expect(oneSofa(turned).closed).toBe(true);
      expect(middle(turned)).toEqual(middle(cells));
    }
    expect(turned).toEqual(cells);
  });

  it('stops at the walls', () => {
    const cells = moveSofa(tap(['7FT']), -1000, 1000, '24', ROOM);
    const { w, h } = moduleFootprint(findModule('7FT')!, 0, '24');
    expect(cells[0]).toMatchObject({ x: 0, y: ROOM.h - h });
    expect(moveSofa(cells, 1000, 0, '24', ROOM)[0]).toMatchObject({ x: ROOM.w - w });
  });
});

it('tries every order without losing a module', () => {
  for (const codes of orders(['1B(LHF)', 'CNR', '1NA', '2A(RHF)'])) expect(tap(codes)).toHaveLength(4);
});
