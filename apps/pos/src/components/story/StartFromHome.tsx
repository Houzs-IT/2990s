// "Start from this layout", under what is known of a customer's home: to Choose layout with that sofa on
// its canvas (../StartedFromHome.tsx), or why it is not sold now. No price is shown here, and never what
// that home paid: Choose layout works out today's.

import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { canStart, startFrom, startQuery, type Start } from '@2990s/shared/pos/start-from-home';
import { useSofaToday } from '../../lib/start-from-home';
import { outlined } from './parts';
import type { Series, StoryHome } from './story-model';
import css from './HomesView.module.css';

/** `sku`: the one that Choose layout opens; undefined when the product is not on the POS. */
export const StartFromHome = ({ h, sku, name, series }: { h: StoryHome; sku: string | undefined; name: string; series: Series }) => {
  const navigate = useNavigate();
  const { today, failed } = useSofaToday(sku);
  const from = canStart(h.facts) ? h.facts : null;
  const start = useMemo((): Start | null => (!from ? null : !sku ? { ok: false, why: `${name} is not on the POS now.` } : today && startFrom(from, today)), [from, sku, name, today]);
  if (!from || (failed && !start)) return null;
  if (start && !start.ok) return <p role="status" className={css.unsold}><b>Not sold now</b>{start.why}</p>;
  return (
    <div>
      {start?.note && <p className={css.open}>{start.note} You choose the fabric.</p>}
      <button type="button" disabled={!start} onClick={() => void navigate(`/configure/${sku}?${startQuery(from)}`)} style={{ ...outlined(series), width: '100%', fontSize: 16, opacity: start ? 1 : 0.5 }}>Start from this layout</button>
    </div>
  );
};
