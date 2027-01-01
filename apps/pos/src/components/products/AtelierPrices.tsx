// What each Atelier design is shown at in its story, its links and its PDF. The one price of a
// story that is typed here, once its words are written in Marketing View (migration 0241).
// Orders go by the price list: the two are kept the same by hand (CLAUDE.md, Product story).

import { useId, useState, type FormEvent } from 'react';
import { Button } from '@2990s/design-system';
import { isLastAnswer } from '../../lib/last-answer';
import { useSaveAtelierPrice, useStories } from '../../lib/product-story-api';
import { useProductModels } from '../../lib/products/product-models-queries';
import { ATELIER_FROM, money } from '../story/story-model';
import styles from './AtelierPrices.module.css';

export function AtelierPrices() {
  const stories = useStories();
  const models = useProductModels();
  const problem = stories.error ?? models.error;
  const ready = stories.data && models.data && !isLastAnswer(stories.dataUpdatedAt);
  if (!ready) return <p className={styles.note} role={problem ? 'alert' : undefined}>{problem ? `The prices could not be loaded. ${problem.message}` : 'Loading…'}</p>;
  const { seriesOf, prices = {} } = stories.data!;
  const designs = models.data!.filter((m) => seriesOf[m.id] === 3).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <p className={styles.note}>What the story shows. Orders go by the price list. Blank reads “From RM {money(ATELIER_FROM)}”.</p>
      {designs.length === 0 && <p className={styles.note}>No product is in Atelier yet. A product’s series is chosen in Marketing View.</p>}
      {designs.map((m) => <Design key={m.id} id={m.id} name={m.name} price={prices[m.id] ?? null} />)}
    </>
  );
}

function Design({ id, name, price }: { id: string; name: string; price: number | null }) {
  const field = useId();
  const [typed, setTyped] = useState(price === null ? '' : String(price));
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const save = useSaveAtelierPrice();
  const now = typed.trim() ? Number(typed) : null;
  const keep = async (e: FormEvent) => {
    e.preventDefault();
    if (now !== null && now < ATELIER_FROM) return setSaid({ text: `The price starts from RM ${money(ATELIER_FROM)}.`, bad: true });
    try {
      await save.mutateAsync({ modelId: id, modelName: name, price: now });
      setSaid({ text: 'Saved' });
    } catch (x) { setSaid({ text: x instanceof Error ? x.message : 'Not saved. Please try again.', bad: true }); }
  };
  return (
    <form className={styles.row} onSubmit={(e) => void keep(e)}>
      <label htmlFor={field}>{name}</label>
      <span className={styles.amount}>RM <input id={field} inputMode="numeric" value={typed} placeholder={money(ATELIER_FROM)} onChange={(e) => { setTyped(e.target.value.replace(/\D/g, '').slice(0, 7)); setSaid(null); }} /></span>
      <Button type="submit" variant="secondary" disabled={now === price || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button>
      {said && <small role={said.bad ? 'alert' : 'status'} data-bad={said.bad || undefined}>{said.text}</small>}
    </form>
  );
}
