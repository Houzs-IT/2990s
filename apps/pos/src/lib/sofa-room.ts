// Where the modules stand in the Customize room. On a phone + puts a module where it belongs and
// − closes the gap, in place of dragging each one from the middle (owner 2026-12-27). What joins,
// what collides and what is a finished sofa is sofa-build.ts's; prices know nothing of this file.
import {
  EDGE_E, EDGE_N, EDGE_S, EDGE_W,
  analyzeSofa, cellBbox, cellEdges, cellEffectiveBbox, cellsBbox, edgeContacts, findModule, groupSofas, hasArmConflict,
  headrestBackTarget, headrestSeatRect, isAccessoryModule, lCapEdgeOf, cellDepth, moduleFootprint,
  type Bbox, type Cell, type Depth, type EdgeIdx, type ExtraArm, type Rot,
} from '@2990s/shared';

export const ROOM_W_CM = 600;   // 6 m wide
export const ROOM_H_CM = 480;   // 4.8 m deep

// TV anchors the room's "front" — sofas face the TV. Fixed 140×30 block,
// 30cm from the bottom wall, horizontally centered.
export const TV_W = 140;
export const TV_H = 30;
export const TV_BOTTOM_MARGIN = 30;

export interface Room { w: number; h: number; /** The TV and the little arrow over it. */ tv: Bbox }

export const roomOf = (scale: number): Room => {
  const w = ROOM_W_CM * scale;
  const h = ROOM_H_CM * scale;
  return { w, h, tv: { x: (w - TV_W) / 2, y: h - TV_BOTTOM_MARGIN - TV_H - 14, w: TV_W, h: TV_H + 14 } };
};

type Arms = readonly ExtraArm[];
type Shift = { x: number; y: number };

/** Pieces that do not belong together stand this far apart: within 2cm they count as joined. */
const GAP_CM = 10;
const SEARCH_STEP_CM = 5;

const EDGES: EdgeIdx[] = [EDGE_W, EDGE_N, EDGE_E, EDGE_S];
const opposite = (e: EdgeIdx): EdgeIdx => ((e + 2) % 4) as EdgeIdx;
const isCorner = (c: Cell): boolean => findModule(c.moduleId)?.group === 'Corner';
const joins = (a: Cell, b: Cell, depth: Depth): boolean => groupSofas([a, b], depth).length === 1;
const moved = (c: Cell, by: Shift): Cell => ({ ...c, x: c.x + by.x, y: c.y + by.y });
const middleOf = (b: Bbox): Shift => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
/** Nearer than `gap`; with a gap under 0, over each other by more than that. */
const near = (a: Bbox, b: Bbox, gap: number): boolean =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/* ─── Turning and moving ───────────────────────────────────────────── */

// Rotate every cell in a group 90° clockwise around the group's bbox center.
// Each cell's footprint may swap w/h after the rot change (1A's 95×95 stays;
// 2A(LHF)'s 190×95 → 95×190), so the new top-left re-derives from the
// post-rotation footprint and the new center to keep the group anchored at
// its original centroid. Without `ids`, all of them.
export function turnSofa(cells: Cell[], depth: Depth, ids?: ReadonlySet<string>): Cell[] {
  const mine = (c: Cell) => !ids || (c.id != null && ids.has(c.id));
  const box = cellsBbox(cells.filter(mine), depth);
  if (!box) return cells;
  const { x: cx, y: cy } = middleOf(box);
  return cells.map((c) => {
    const m = findModule(c.moduleId);
    if (!m || !mine(c)) return c;
    const was = middleOf(cellBbox(c, depth)!);
    const rot = ((c.rot + 90) % 360) as Rot;
    const fp = moduleFootprint(m, rot, cellDepth(c, depth));
    // Screen-coord 90° CW around (cx, cy): (x,y) → (cx+cy-y, cy-cx+x)
    return { ...c, x: cx + cy - was.y - fp.w / 2, y: cy - cx + was.x - fp.h / 2, rot };
  });
}

/** Moves the modules in `ids` (without it, all) together, no further than the walls. */
export function moveSofa(cells: Cell[], dx: number, dy: number, depth: Depth, room: Room, ids?: ReadonlySet<string>): Cell[] {
  const mine = (c: Cell) => !ids || (c.id != null && ids.has(c.id));
  const b = cellsBbox(cells.filter(mine), depth);
  if (!b) return cells;
  const inside = (at: number, most: number) => Math.max(0, Math.min(at, most));
  const by = { x: inside(b.x + dx, room.w - b.w) - b.x, y: inside(b.y + dy, room.h - b.h) - b.y };
  return by.x || by.y ? cells.map((c) => (mine(c) ? moved(c, by) : c)) : cells;
}

/** What a module takes up: with its footrest open and an arm clipped on. */
function reach(cell: Cell, depth: Depth, arms: Arms): Bbox {
  let { x, y, w, h } = cellEffectiveBbox(cell, depth) ?? { x: cell.x, y: cell.y, w: 0, h: 0 };
  for (const { cellId, edge, widthCm = 0 } of arms) {
    if (cellId !== cell.id) continue;
    if (edge === EDGE_W) x -= widthCm;
    if (edge === EDGE_N) y -= widthCm;
    if (edge === EDGE_W || edge === EDGE_E) w += widthCm; else h += widthCm;
  }
  return { x, y, w, h };
}

/** Moves `pieces` together by `want`, or as near to that as there is a free place: inside the
 *  room, clear of `others` and the TV. Null: there is none. */
function place(pieces: Cell[], others: Cell[], want: Shift, depth: Depth, room: Room, arms: Arms): Cell[] | null {
  const boxes = pieces.map((c) => reach(c, depth, arms));
  const taken = [...others.map((c) => reach(c, depth, arms)), room.tv];
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + b.w)) - left;
  const height = Math.max(...boxes.map((b) => b.y + b.h)) - top;
  const free = (by: Shift): boolean => left + by.x >= 0 && top + by.y >= 0
    && left + by.x + width <= room.w && top + by.y + height <= room.h
    && boxes.every((b) => taken.every((t) => !near({ ...b, x: b.x + by.x, y: b.y + by.y }, t, GAP_CM)));
  if (free(want)) return pieces.map((c) => moved(c, want));
  let best: Shift | null = null;
  let far = Infinity;
  // From the bottom up: of two places as near, the one before the sofa and not behind it.
  for (let y = room.h - height; y >= 0; y -= SEARCH_STEP_CM) {
    for (let x = 0; x <= room.w - width; x += SEARCH_STEP_CM) {
      const by = { x: x - left, y: y - top };
      const d = Math.hypot(by.x - want.x, by.y - want.y);
      if (d < far && free(by)) { best = by; far = d; }
    }
  }
  return best && pieces.map((c) => moved(c, best));
}

/* ─── The ends of a sofa ───────────────────────────────────────────── */

/** Which way a module's back faces, seen from its side `edge`: null when that is its own back or
 *  front. A corner has two backs; the one that runs on past this side counts. */
function backOf(cell: Cell, edge: EdgeIdx): EdgeIdx | null {
  const types = cellEdges(cell);
  const across = EDGES.filter((e) => e !== edge && e !== opposite(edge));
  if (isCorner(cell)) return across.find((e) => types[e] === 'arm') ?? null;
  // A console is open all round, yet it has a front too: it is made to stand between two seats.
  const back = isAccessoryModule(cell.moduleId) ? EDGES[(EDGE_N + cell.rot / 90) % 4]! : EDGES.find((e) => types[e] === 'back');
  return back !== undefined && across.includes(back) ? back : null;
}

const canJoin = (cell: Cell, edge: EdgeIdx): boolean =>
  cellEdges(cell)[edge] === 'open' && lCapEdgeOf(cell.moduleId, cell.rot) !== edge && backOf(cell, edge) !== null;

/** The sides where another module can go on, the right one first. */
function openEnds(group: Cell[], depth: Depth, arms: Arms): Array<{ cell: Cell; edge: EdgeIdx }> {
  const at = ({ cell, edge }: { cell: Cell; edge: EdgeIdx }) => {
    const b = cellBbox(cell, depth)!;
    return { x: edge === EDGE_E ? b.x + b.w : edge === EDGE_W ? b.x : b.x + b.w / 2, y: b.y };
  };
  return group
    .filter((c) => c.moduleId !== 'STOOL' && c.moduleId !== 'HEADREST')
    .flatMap((cell) => EDGES.filter((edge) => canJoin(cell, edge)
      && !arms.some((a) => a.cellId === cell.id && a.edge === edge)
      && !group.some((o) => o !== cell && edgeContacts(cell, o, depth).some((c) => c.edgeA === edge)))
      .map((edge) => ({ cell, edge })))
    .sort((a, b) => at(b).x - at(a).x || at(b).y - at(a).y);
}

/** The module against that side of `cell`, turned so that their backs are in line. */
function lay(moduleId: string, id: string, cell: Cell, edge: EdgeIdx, depth: Depth): Cell | null {
  const back = backOf(cell, edge);
  const b = cellBbox(cell, depth)!;
  for (const rot of [0, 90, 180, 270] as Rot[]) {
    const next: Cell = { id, moduleId, x: 0, y: 0, rot };
    if (!canJoin(next, opposite(edge)) || backOf(next, opposite(edge)) !== back) continue;
    const { w, h } = moduleFootprint(findModule(moduleId)!, rot, depth);
    return {
      ...next,
      x: edge === EDGE_E ? b.x + b.w : edge === EDGE_W ? b.x - w : back === EDGE_E ? b.x + b.w - w : b.x,
      y: edge === EDGE_S ? b.y + b.h : edge === EDGE_N ? b.y - h : back === EDGE_S ? b.y + b.h - h : b.y,
    };
  }
  return null;
}

/* ─── A module added ───────────────────────────────────────────────── */

/** The sofa with the module at its first open end that takes it. */
function atAnEnd(group: Cell[], moduleId: string, id: string, depth: Depth, arms: Arms): Cell[] | null {
  for (const { cell, edge } of openEnds(group, depth, arms)) {
    const next = lay(moduleId, id, cell, edge, depth);
    if (!next || hasArmConflict(next, group, depth)) continue;
    const box = cellBbox(next, depth)!;
    if (group.some((c) => near(cellBbox(c, depth)!, box, -1))) continue;
    return [...group, next];
  }
  return null;
}

/** The straight sides of a sofa that has corners, the one that belongs at the back first: the one
 *  between two corners, else the longer. */
function sidesOf(group: Cell[], depth: Depth): Cell[][] {
  const corners = group.filter(isCorner);
  const length = (side: Cell[]) => { const b = cellsBbox(side, depth)!; return side[0]!.rot % 180 === 0 ? b.w : b.h; };
  const between = (side: Cell[]) => corners.filter((k) => side.some((c) => joins(c, k, depth))).length > 1;
  return groupSofas(group.filter((c) => !isCorner(c)), depth)
    .sort((a, b) => Number(between(b)) - Number(between(a)) || length(b) - length(a) || a[0]!.rot - b[0]!.rot);
}

/** At a corner the long side stays at the back and the short one comes forward, as the AI
 *  Connector lays a sofa (standing() in apps/api's ai/layout.ts). Not when it was turned by hand. */
function longSideAtTheBack(before: Cell[], after: Cell[], depth: Depth): Cell[] {
  const sides = sidesOf(after, depth);
  if (sides.length < 2 || (sidesOf(before, depth)[0]?.[0]?.rot ?? 0) !== 0) return after;
  let out = after;
  for (let rot = sides[0]![0]!.rot; rot % 360 !== 0; rot += 90) out = turnSofa(out, depth);
  return out;
}

/** The sofa with a console between two of its seats, the ones nearest its middle. */
function betweenSeats(group: Cell[], moduleId: string, id: string, depth: Depth): Cell[] | null {
  const mid = middleOf(cellsBbox(group, depth)!);
  const seats = group.filter((c) => !isAccessoryModule(c.moduleId) && !isCorner(c));
  const seams = seats.flatMap((a) => seats.flatMap((b) => (a === b ? [] : edgeContacts(a, b, depth))
    .filter(({ edgeA, edgeB }) => (edgeA === EDGE_E || edgeA === EDGE_S) && canJoin(a, edgeA) && canJoin(b, edgeB))
    .map(({ edgeA: edge }) => {
      const box = cellBbox(a, depth)!;
      const seam = edge === EDGE_E ? { x: box.x + box.w, y: box.y + box.h / 2 } : { x: box.x + box.w / 2, y: box.y + box.h };
      return { a, b, edge, far: Math.hypot(seam.x - mid.x, seam.y - mid.y) };
    }))).sort((p, q) => p.far - q.far);
  for (const { a, b, edge } of seams) {
    const next = lay(moduleId, id, a, edge, depth);
    if (!next) continue;
    const beyond = [b]; // everything on the other side of the seam moves up for it
    for (const c of beyond) for (const o of group) if (o !== a && !beyond.includes(o) && joins(c, o, depth)) beyond.push(o);
    const { w, h } = cellBbox(next, depth)!;
    const by = edge === EDGE_E ? { x: w, y: 0 } : { x: 0, y: h };
    return [...group.map((c) => (beyond.includes(c) ? moved(c, by) : c)), next];
  }
  return null;
}

/** A headrest on the first seat of the sofa that has none, left to right. */
function onASeat(group: Cell[], cells: Cell[], moduleId: string, id: string, depth: Depth): Cell[] | null {
  const top = cellsBbox(group, depth)!.y;
  const taken = cells.filter((c) => c.moduleId === 'HEADREST').map((c) => headrestSeatRect(c, cells, depth)?.x);
  const { w, h } = moduleFootprint(findModule(moduleId)!, 0, depth);
  const seats = group.filter((c) => c.rot === 0 && Math.abs(c.y - top) < 1 && !isAccessoryModule(c.moduleId)).flatMap((c) => {
    const n = Math.max(1, findModule(c.moduleId)!.cushions);
    const seat = cellBbox(c, depth)!.w / n;
    return Array.from({ length: n }, (_, i) => ({ x: c.x + seat * i, y: c.y, w: seat }));
  }).sort((a, b) => a.x - b.x);
  const seat = seats.find((s) => !taken.some((x) => x !== undefined && Math.abs(x - s.x) < 1));
  return seat ? [...group, { id, moduleId, x: seat.x + (seat.w - w) / 2, y: seat.y - h, rot: 0 }] : null;
}

/** The headrests on the back of a sofa: they move with it. */
function headrestsOn(group: Cell[], cells: Cell[], depth: Depth): Cell[] {
  const box = cellsBbox(group, depth)!;
  return cells.filter((c) => {
    if (c.moduleId !== 'HEADREST' || group.includes(c)) return false;
    const on = headrestBackTarget(c, cells, depth);
    return !!on && Math.abs(on.x - box.x) < 1 && Math.abs(on.y - box.y) < 1 && Math.abs(on.w - box.w) < 1;
  });
}

/**
 * Adds a module to the room: against the first open end that takes it, of the unfinished sofas
 * before the finished ones. The sofa keeps its middle where it was, and moves aside for what else
 * is in the room. What joins nowhere (a full sofa, a stool) is `loose`: it stands by itself, as
 * near the middle as there is room. Null: the room is too small.
 */
export function addModule(
  cells: Cell[], moduleId: string, id: string, depth: Depth, room: Room, arms: Arms = [],
): { cells: Cell[]; loose: boolean } | null {
  if (!findModule(moduleId)) return null;
  const sofas = groupSofas(cells, depth)
    .filter((g) => g.some((c) => c.moduleId !== 'STOOL' && c.moduleId !== 'HEADREST'))
    .map((group) => ({ group, closed: analyzeSofa(group, depth, { extraArms: arms }).closed }))
    .sort((a, b) => Number(a.closed) - Number(b.closed) || b.group.length - a.group.length)
    .map(({ group }) => group);
  const first = (grow: (group: Cell[]) => Cell[] | null) => {
    for (const group of sofas) { const after = grow(group); if (after) return { group, after }; }
    return null;
  };
  const grown = moduleId === 'STOOL' ? null
    : moduleId === 'HEADREST' ? first((g) => onASeat(g, cells, moduleId, id, depth))
      : first((g) => atAnEnd(g, moduleId, id, depth, arms))
        ?? (moduleId === 'Console' ? first((g) => betweenSeats(g, moduleId, id, depth)) : null);
  if (grown) {
    const { group, after } = grown;
    // A headrest sits only on a back at the top, so a sofa that has one is not turned.
    const laid = headrestsOn(group, cells, depth).length > 0 ? after : longSideAtTheBack(group, after, depth);
    const next = settle(cells, group, laid, depth, room, arms);
    return next && { cells: next, loose: false };
  }
  const { w, h } = moduleFootprint(findModule(moduleId)!, 0, depth);
  const piece: Cell = { id, moduleId, x: room.w / 2 - w / 2, y: room.h / 2 - h / 2, rot: 0 };
  const placed = place([piece], cells, { x: 0, y: 0 }, depth, room, arms);
  return placed && { cells: [...cells, ...placed], loose: cells.length > 0 };
}

/** The room after `before` became `after`, with the sofa's middle where it was if that is free. */
function settle(cells: Cell[], before: Cell[], after: Cell[], depth: Depth, room: Room, arms: Arms): Cell[] | null {
  const headrests = headrestsOn(before, cells, depth);
  // Each moves with the seat under it, and goes when that goes.
  const riders = headrests.flatMap((h) => {
    const seat = headrestSeatRect(h, cells, depth)!;
    const was = before.find((c) => near(cellBbox(c, depth)!, seat, -1));
    const is = was && after.find((c) => c.id === was.id);
    return is ? [moved(h, { x: is.x - was.x, y: is.y - was.y })] : [];
  });
  const own = new Set([...before, ...headrests]);
  // A headrest stands on the sofa, it is not a part of its size.
  const size = (group: Cell[]) => middleOf(cellsBbox(group.filter((c) => c.moduleId !== 'HEADREST'), depth)!);
  const want = { x: size(before).x - size(after).x, y: size(before).y - size(after).y };
  const placed = place([...after, ...riders], cells.filter((c) => !own.has(c)), want, depth, room, arms);
  if (!placed) return null;
  const now = new Map(placed.map((c) => [c.id, c]));
  const kept = cells.filter((c) => !own.has(c) || now.has(c.id)).map((c) => now.get(c.id) ?? c);
  return [...kept, ...placed.filter((c) => !cells.some((o) => o.id === c.id))];
}

/* ─── A module taken off ───────────────────────────────────────────── */

/** Takes a module out of the room. The two sides of a straight sofa close up over the gap; at a
 *  corner they cannot, so they stay where they are. */
export function takeOff(cells: Cell[], id: string, depth: Depth, room: Room, arms: Arms = []): Cell[] {
  const cell = cells.find((c) => c.id === id);
  if (!cell) return cells;
  const without = cells.filter((c) => c !== cell);
  const before = groupSofas(cells, depth).find((g) => g.includes(cell))!;
  let after = before.filter((c) => c !== cell);
  const parts = groupSofas(after, depth);
  if (parts.length === 0) return without;
  if (parts.length > 1) {
    const side = (part: Cell[]) => part.flatMap((c) => edgeContacts(cell, c, depth))[0]?.edgeA;
    const [a, b] = parts as [Cell[], Cell[]];
    const [toA, toB] = [side(a), side(b)];
    if (parts.length > 2 || toA === undefined || toB !== opposite(toA)) return without;
    const { w, h } = cellBbox(cell, depth)!;
    const by = { x: toB === EDGE_E ? -w : toB === EDGE_W ? w : 0, y: toB === EDGE_S ? -h : toB === EDGE_N ? h : 0 };
    const closer = b.map((c) => moved(c, by));
    if (closer.some((c) => hasArmConflict(c, a, depth))) return without;
    after = [...a, ...closer];
  }
  return settle(cells, before, after, depth, room, arms) ?? without;
}
