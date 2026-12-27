// The rows of a long table. Only the ones in sight are in the page, with a few on either side:
// drawing all 650 SKUs held a tablet up for a second or two each time (owner 2026-12-27).

import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';

/** A shorter list is simply drawn. */
const LONG = 60;
const EITHER_SIDE = 12;

/** What a row's own <tr> needs from the list: see `rowProps`. */
export interface RowPlace {
  index?: number;
  measure?: (tr: HTMLTableRowElement | null) => void;
  /** A field in the row is being typed in, or no longer (null). */
  onTyping?: (id: string | null) => void;
  /** Only there for the widths of the columns. */
  unseen?: boolean;
}

export const rowProps = (id: string, { index, measure, onTyping, unseen }: RowPlace) => (unseen
  ? { 'aria-hidden': true, visibility: 'collapse' as const }
  : index === undefined ? {} : {
    ref: measure, 'data-index': index, 'aria-rowindex': index + 2,
    onFocus: () => onTyping?.(id), onBlur: () => onTyping?.(null),
  });

interface Props<T> {
  rows: readonly T[];
  idOf: (row: T) => string;
  /** About how high it is, for the length of the scroll bar. Each row is measured as it comes in sight. */
  height: (row: T) => number;
  /** The box the table scrolls in. */
  scroller: RefObject<HTMLElement | null>;
  columns: number;
  /** One row with the longest text and the highest price of every column. It is not seen, and keeps
   *  the columns as wide as the whole list needs while the rows go by. */
  widest: (rows: readonly T[]) => T;
  draw: (row: T, place: RowPlace) => ReactNode;
}

export function RowsInSight<T>(props: Props<T>) {
  if (props.rows.length > LONG) return <LongList {...props} />;
  return props.rows.map((row) => props.draw(row, {}));
}

function LongList<T>({ rows, idOf, height, scroller, columns, widest, draw }: Props<T>) {
  // The row being typed in stays, however far the list is scrolled: leaving the page it would
  // take what is in the field along, unsaved.
  const [typing, setTyping] = useState<string | null>(null);
  // While the first rows are drawn, the box around them is not in the page yet.
  const [box, setBox] = useState<HTMLElement | null>(null);
  useEffect(() => { setBox(scroller.current); }, [scroller]);
  const list = useVirtualizer<HTMLElement, HTMLTableRowElement>({
    count: rows.length,
    getScrollElement: () => box,
    estimateSize: (i) => height(rows[i]!),
    getItemKey: (i) => idOf(rows[i]!),
    initialRect: { width: 0, height: window.innerHeight },
    overscan: EITHER_SIDE,
    rangeExtractor: (range) => {
      const seen = defaultRangeExtractor(range);
      const kept = typing === null ? -1 : rows.findIndex((r) => idOf(r) === typing);
      return kept < 0 || seen.includes(kept) ? seen : [...seen, kept].sort((a, b) => a - b);
    },
  });
  const columnsHold = useMemo(() => widest(rows), [widest, rows]);
  const drawn = list.getVirtualItems();
  const gap = (from: number, to: number) => to > from && (
    <tr key={`gap-${from}`} aria-hidden style={{ height: to - from }}><td colSpan={columns} style={{ padding: 0, border: 0 }} /></tr>
  );
  return (
    <>
      {drawn.flatMap((item, n) => [
        gap(drawn[n - 1]?.end ?? 0, item.start),
        draw(rows[item.index]!, { index: item.index, measure: list.measureElement, onTyping: setTyping }),
      ])}
      {gap(drawn.at(-1)?.end ?? 0, list.getTotalSize())}
      {draw(columnsHold, { unseen: true })}
    </>
  );
}
