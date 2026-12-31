import {
  EDGE_E, EDGE_N, EDGE_S, EDGE_W,
  cellBbox, cellDepth, cellEdges, findModule, headrestBackTarget, isWideArmSeat, lCapEdgeOf,
  type Bbox, type Cell, type Depth, type EdgeIdx,
} from '@2990s/shared';
import { isMixed, seatSizeText } from '../../lib/sofa-mixed-sizes';
import { splitHand } from '../../lib/sofa-module-words';
import styles from './ModuleCodes.module.css';

const BACK_CM = 15;
const WIDE_ARM_CM = 34;

/** How far a box reaches in from a side of another. */
const depthFrom = (side: EdgeIdx, of: Bbox, box: Bbox): number => (
  side === EDGE_N ? box.y + box.h - of.y : side === EDGE_S ? of.y + of.h - box.y
    : side === EDGE_W ? box.x + box.w - of.x : of.x + of.w - box.x);

/** Every module in the room carries its code, on the part of its seat that is free: clear of the
    back, the arms and the cushions (phones, owner 2026-12-27). */
export function ModuleCodes({ cells, pieces, depth }: {
  cells: Cell[];
  /** The accessories on them. */
  pieces: ReadonlyArray<{ cellId: string; role: string; rect: Bbox }>;
  depth: Depth;
}) {
  const mixed = isMixed(cells, depth);
  return cells.map((c) => {
    const box = cellBbox(c, depth);
    const m = findModule(c.moduleId);
    if (!box || !m || (c.moduleId === 'HEADREST' && headrestBackTarget(c, cells, depth))) return null;
    const types = cellEdges(c);
    const cushions = pieces.filter((p) => p.cellId === c.id && p.role !== 'arm');
    const taken = (side: EdgeIdx): number => {
      if (types[side] === 'back') return Math.max(m.bare ? 0 : BACK_CM, ...cushions.map((p) => depthFrom(side, box, p.rect)));
      if (types[side] !== 'arm' && lCapEdgeOf(c.moduleId, c.rot) !== side) return 0;
      return isWideArmSeat(c.moduleId) ? WIDE_ARM_CM : BACK_CM;
    };
    const { base, hand } = splitHand(c.moduleId);
    const w = box.w - taken(EDGE_W) - taken(EDGE_E);
    return (
      <span
        key={c.id}
        aria-hidden
        className={`${styles.seat} ${w < 60 && base.length > 3 ? styles.narrow : ''}`}
        style={{ left: box.x + taken(EDGE_W), top: box.y + taken(EDGE_N), width: w, height: box.h - taken(EDGE_N) - taken(EDGE_S) }}
      >
        <b>{base}{hand && <span>{hand}</span>}{mixed && <span>{seatSizeText(cellDepth(c, depth))}</span>}</b>
      </span>
    );
  });
}
