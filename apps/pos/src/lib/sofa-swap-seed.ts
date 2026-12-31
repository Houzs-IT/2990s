import { groupSofas, orderSofaCellsLeftToRight, type Cell, type Depth } from '@2990s/shared';
import { cellsFromComboModules } from './sofa-combo-cells';
import { resizeModules } from './sofa-quick-pick-layout';
import { centerCellsInRoom } from '../pages/CustomBuilder';

/** `depth`: its seat size as the order has it. */
export interface SwapCellIn { moduleId: string; x: number; y: number; rot: number; depth?: string }

/* "Change product → Same Model" re-opens a saved order's sofa on the canvas
   (2990-0032 / 0033). Module widths grow with seat depth, so the cells must be
   read at the depth they were laid out at — a 24" read of a 28" build leaves a
   gap. If the saved geometry still doesn't form one sofa (older orders, drift),
   fall back to the flush default row/L of the same modules, in saved order.
   Then centre in the room (pure translation). */
export const seedSwapCells = (cellsIn: SwapCellIn[], depth: Depth, newId: () => string): Cell[] => {
  const own = (c: SwapCellIn) => (c.depth && c.depth !== depth ? { depth: c.depth } : {});
  let cells = cellsIn.map((c) => ({ id: newId(), moduleId: c.moduleId, x: c.x, y: c.y, rot: c.rot, ...own(c) } as Cell));
  if (groupSofas(cells, depth).length > 1) {
    cells = cellsFromComboModules(cellsIn.map((c) => [c.moduleId]), depth).map((c) => ({ ...c, id: newId() }));
    // Laid out in one size, then each takes its own: the seams stay closed.
    cellsIn.forEach((c, i) => {
      if (own(c).depth && cells[i]?.moduleId === c.moduleId) cells = resizeModules(cells, new Set([cells[i]!.id!]), c.depth!, depth);
    });
  }
  return centerCellsInRoom(cells, depth);
};

/* Keep the seat-depth tab within the Model's offered depths. While the Model is
   still loading, depthOptions is only the ['24'] placeholder: clamping then
   knocked a 28" Change-product seed back to 24", so the saved cells were
   re-read at the wrong width and drew apart (2990-0032). */
export const clampDepth = (active: Depth, options: Depth[], loading: boolean): Depth =>
  loading || options.includes(active) ? active : (options[0] ?? '24');

/* The SO stores a build's seat depth as variants.seatHeight (Backend canonical
   name); variants.depth is only there on some older lines. Reading `depth`
   alone gave undefined for 2990-SO-2611-002, so a 30" build was read at 24". */
export const swapDepthOf = (v: Record<string, unknown> | null | undefined): string | undefined => {
  const d = v?.depth ?? v?.seatHeight;
  // A sofa of several seat sizes reads 36" + 32" as a whole: the first is its tab.
  return (typeof d === 'string' && d.split('"')[0]!.trim()) || undefined;
};

/* Depth and cells for the Change-product seed. A build saved at a depth the
   Model doesn't offer (2990-SO-2611-002: seat 30, Model offers 24/28) lands on
   the nearest offered tab; the cells are then read at THAT depth, so the pieces
   re-flush instead of keeping gaps sized for the old depth. */
export const planSwapSeed = (cellsIn: SwapCellIn[], savedDepth: Depth, options: Depth[], newId: () => string): { depth: Depth; cells: Cell[] } | null => {
  if (cellsIn.length === 0) return null;
  const depth = clampDepth(savedDepth, options, false);
  // Its own size only where the Model sells it and the sofa is of several.
  const several = new Set(cellsIn.map((c) => c.depth ?? savedDepth)).size > 1;
  const cells = cellsIn.map(({ depth: own, ...c }) => (several && own && options.includes(own) ? { ...c, depth: own } : c));
  return { depth, cells: seedSwapCells(cells, depth, newId) };
};

/* Switching the seat-depth tab changes every module's width, so a layout that
   was flush opens gaps (2990-0032). When the switch breaks a join, re-lay the
   pieces flush at the new depth, keeping each cell's id so accessories stay put.
   Layouts the switch leaves intact are returned untouched. */
export const reflowOnDepthChange = (cells: Cell[], prev: Depth, next: Depth): Cell[] => {
  if (cells.length < 2 || groupSofas(cells, next).length <= groupSofas(cells, prev).length) return cells;
  const ordered = orderSofaCellsLeftToRight(cells, prev);
  const left = [...ordered];
  let n = 0;
  const lay = seedSwapCells(ordered.map((c) => ({ moduleId: c.moduleId, x: c.x, y: c.y, rot: c.rot, ...(c.depth ? { depth: c.depth } : {}) })), next, () => `lay-${n++}`);
  return lay.map((c) => {
    const i = left.findIndex((o) => o.moduleId === c.moduleId);
    const [src] = i >= 0 ? left.splice(i, 1) : [];
    return src ? { ...src, x: c.x, y: c.y, rot: c.rot } : c;
  });
};
