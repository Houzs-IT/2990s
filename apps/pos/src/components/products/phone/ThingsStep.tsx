import { PhoneButton } from '../../phone/PhoneButton';
import { Segment } from '../../phone/Segment';
import styles from './ThingsStep.module.css';

export interface ThingKind { id: string; label: string; items: readonly { id: string; name: string }[] }
/** What was chosen: things of one kind. */
export interface Things { kind: string; ids: readonly string[] }

/** The second step of the edit window: choose products, one kind at a time. */
export function thingsStep({ title, kinds, value, kind, onKind, onChange, onBack }: {
  title: string;
  kinds: readonly ThingKind[];
  value: Things;
  /** The tab that is open. Choosing in another kind starts afresh there. */
  kind: string;
  onKind: (kind: string) => void;
  onChange: (value: Things) => void;
  onBack: () => void;
}) {
  const now = kinds.find((k) => k.id === kind) ?? kinds[0];
  const items = now?.items ?? [];
  const on = value.kind === now?.id ? value.ids : [];
  const set = (ids: readonly string[]) => onChange({ kind: now!.id, ids });
  const every = items.length > 0 && items.every((i) => on.includes(i.id));
  return {
    title,
    onBack,
    body: (
      <>
        {kinds.length > 1 && now && (
          <div className={styles.kinds}>
            <Segment tall label="Kind" value={now.id} onChange={onKind} options={kinds.map((k) => ({ value: k.id, label: k.label, count: k.id === value.kind ? value.ids.length : 0 }))} />
          </div>
        )}
        <div className={`${styles.things} ${items.some((i) => i.name.length > 17) ? styles.long : ''}`}>
          {items.map((i) => (
            <button key={i.id} type="button" aria-pressed={on.includes(i.id)}
              onClick={() => set(items.map((x) => x.id).filter((id) => (id === i.id ? !on.includes(id) : on.includes(id))))}
            >{i.name}</button>
          ))}
          {items.length === 0 && <p>Nothing to choose here yet.</p>}
        </div>
      </>
    ),
    footer: (
      <div className={styles.foot}>
        <PhoneButton look="line" disabled={!items.length} onClick={() => set(every ? [] : items.map((i) => i.id))}>{every ? 'None' : 'All'}</PhoneButton>
        <PhoneButton onClick={onBack}>Done</PhoneButton>
      </div>
    ),
  };
}
