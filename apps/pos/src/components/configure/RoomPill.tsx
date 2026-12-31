import { Palette, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import type { Bbox } from '@2990s/shared';
import { seatSizeText } from '../../lib/sofa-mixed-sizes';
import styles from './RoomPill.module.css';

/** The room as it is on the screen: `scale` px for a cm, and `zoom` times the usual room. */
export interface RoomView { w: number; h: number; scale: number; zoom: number }

const HEIGHT = 52;

/** Where the pill goes, in px: over the sofa when what is picked is at its top, else under what is
    picked, under the sofa or over what is picked. The first of these that is free, or else the one
    that hides least of the modules when it is pushed back into the room. */
export function pillPlace(picked: Bbox, sofa: Bbox | null, others: readonly Bbox[], { w, h, scale, zoom }: RoomView, width: number) {
  const inside = (at: number, most: number) => Math.max(4, Math.min(at, most));
  const left = inside((picked.x + picked.w / 2) * scale - width / 2, w * scale - 4 - width);
  const lowest = h * scale - 4 - HEIGHT;
  const under = (box: Bbox) => (box.y + box.h) * scale + 8;
  const spots = [
    ...(sofa && picked.y <= sofa.y + 10 ? [(sofa.y - 30 * zoom) * scale - 4 - HEIGHT] : []), // over its length in cm
    under(picked),
    ...(sofa ? [under(sofa)] : []),
    picked.y * scale - 8 - HEIGHT,
  ];
  const shared = (from: number, to: number, at: number, size: number) => Math.max(0, Math.min(to, (at + size) * scale) - Math.max(from, at * scale));
  const hides = (top: number) => [picked, ...others].reduce((sum, m) => sum + shared(left, left + width, m.x, m.w) * shared(top, top + HEIGHT, m.y, m.h), 0);
  const top = spots.find((at) => at >= 2 && at <= lowest && hides(at) === 0)
    ?? spots.map((at) => inside(at, lowest)).sort((a, b) => hides(a) - hides(b))[0]!;
  return { left, top };
}

/** The white pill by what is picked in the room on a phone (owner 2026-12-27). */
export function RoomPill({ label, name, picked, sofa, others = [], view, seat, onTurn, onColour, onRemove, removeLabel = 'Remove', word }: {
  label: string;
  /** Which piece it is, when the drawing does not say. */
  name?: string;
  picked: Bbox;
  /** The whole sofa it belongs to, if it is a part of one. */
  sofa: Bbox | null;
  /** The modules that are not picked: they stay in reach. */
  others?: readonly Bbox[];
  view: RoomView;
  /** The seat size of the module, where it can have one of its own. */
  seat?: { sizes: readonly string[]; value: string; onChange: (size: string) => void };
  onTurn?: (left: boolean) => void;
  onColour?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  /** The black button at the end: Edit, or Done. */
  word?: { text: string; onClick: () => void };
}) {
  const buttons = (onTurn ? 2 : 0) + (onColour ? 1 : 0) + (onRemove ? 1 : 0);
  const width = 4 + buttons * 48 + (seat ? 76 : 0) + (word ? 76 : 0) + (name ? 16 + name.length * 8 : 0);
  return (
    <div role="group" aria-label={label} className={styles.pill} style={pillPlace(picked, sofa, others, view, width)}>
      {name && <span className={styles.name}>{name}</span>}
      {seat && (
        <select aria-label={`Seat size of ${label}`} className={styles.seat} value={seat.value} onChange={(e) => seat.onChange(e.target.value)}>
          {seat.sizes.map((s) => <option key={s} value={s}>{seatSizeText(s)}</option>)}
        </select>
      )}
      {onTurn && (
        <>
          <button type="button" aria-label="Rotate left" onClick={() => onTurn(true)}><RotateCcw size={20} strokeWidth={1.75} /></button>
          <button type="button" aria-label="Rotate right" onClick={() => onTurn(false)}><RotateCw size={20} strokeWidth={1.75} /></button>
        </>
      )}
      {onColour && <button type="button" aria-label={`Colour of ${label}`} onClick={onColour}><Palette size={20} strokeWidth={1.75} /></button>}
      {onRemove && <button type="button" aria-label={removeLabel} className={styles.bin} onClick={onRemove}><Trash2 size={20} strokeWidth={1.75} /></button>}
      {word && <button type="button" className={styles.word} onClick={word.onClick}>{word.text}</button>}
    </div>
  );
}
