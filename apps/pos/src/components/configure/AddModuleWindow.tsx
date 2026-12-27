import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Eraser, Maximize2, Minimize2, X } from 'lucide-react';
import { Segment } from '../phone/Segment';
import { Stepper } from '../phone/Stepper';
import { useDialog } from '../phone/useDialog';
import styles from './AddModuleWindow.module.css';

/** A module or a sofa accessory: what it is, and how many are in the room. */
export interface Tile {
  id: string;
  name: string;
  /** What it is in a few words, or why it cannot be added now. */
  note: string;
  price?: string;
  picture: ReactNode;
  count: number;
  /** No + now. */
  full?: boolean;
  onAdd: () => void;
  onTake: () => void;
}
export interface TileTab { value: string; label: string; modules: Tile[]; accessories: Tile[] }

function TileCard({ tile, row }: { tile: Tile; row: boolean }) {
  return (
    <div className={`${styles.tile} ${row ? styles.row : ''} ${tile.count > 0 ? styles.on : ''}`}>
      <div className={styles.what}>
        <span className={styles.picture} aria-hidden>{tile.picture}</span>
        <div className={styles.words}>
          <strong>{tile.name}</strong>
          <span>{tile.note}</span>
          {tile.price && <b>{tile.price}</b>}
        </div>
      </div>
      <Stepper
        label={tile.name}
        circle={34}
        value={tile.count}
        max={tile.full ? tile.count : undefined}
        onChange={(n) => (n > tile.count ? tile.onAdd() : tile.onTake())}
      />
    </div>
  );
}

/**
 * Add module on a phone: the room stays in sight over the modules, and the window stays open
 * while they are added (owner 2026-12-27). The room itself is the canvas of the page behind,
 * which puts it in `roomRef` for as long as this is open.
 */
export function AddModuleWindow({ status, wide, onRoom, onClear, onClose, roomRef, tabs, waiting, footer }: {
  /** "5 modules · Right end has no arm". */
  status: ReactNode;
  /** The room is the bigger one. */
  wide: boolean;
  onRoom: () => void;
  /** Left out: there is nothing to clear. */
  onClear?: () => void;
  onClose: () => void;
  roomRef: (room: HTMLElement | null) => void;
  tabs: TileTab[];
  /** In place of the modules: they are loading, or have no price. */
  waiting?: ReactNode;
  footer: ReactNode;
}) {
  const id = useId();
  const [picked, setPicked] = useState<string>();
  const tab = tabs.find((t) => t.value === picked) ?? tabs[0];
  const count = (tiles: Tile[]) => tiles.reduce((n, t) => n + t.count, 0);
  const RoomIcon = wide ? Minimize2 : Maximize2;
  return (
    <dialog {...useDialog(onClose)} className={styles.window} aria-labelledby={id} style={{ '--squares': wide ? 18 : 12 } as CSSProperties}>
      <header className={styles.head}>
        <div>
          <h2 id={id}>Add module</h2>
          <p role="status">{status}</p>
        </div>
        <button type="button" aria-label={wide ? 'Shrink room' : 'Expand room'} onClick={onRoom}><RoomIcon size={16} strokeWidth={1.75} /></button>
        <button type="button" aria-label="Clear all" disabled={!onClear} onClick={onClear}><Eraser size={16} strokeWidth={1.75} /></button>
        <button type="button" aria-label="Close add module" onClick={onClose}><X size={18} strokeWidth={1.75} /></button>
      </header>
      <div ref={roomRef} className={styles.room} />
      <section aria-label="Modules" className={styles.panel}>
        {tabs.length > 1 && (
          <Segment
            tall
            label="Module size"
            options={tabs.map((t) => ({ value: t.value, label: t.label, count: count(t.modules) + count(t.accessories) }))}
            value={tab!.value}
            onChange={setPicked}
          />
        )}
        <div key={tab?.value} className={styles.list} role="tabpanel">
          {waiting}
          {tab && tab.modules.length > 0 && (
            <div className={styles.pairs}>
              {tab.modules.map((t, i) => <TileCard key={t.id} tile={t} row={i % 2 === 0 && i === tab.modules.length - 1} />)}
            </div>
          )}
          {tab && tab.accessories.length > 0 && tab.modules.length > 0 && <h3>Sofa accessory</h3>}
          {tab?.accessories.map((t) => <TileCard key={t.id} tile={t} row />)}
        </div>
      </section>
      {footer}
    </dialog>
  );
}
