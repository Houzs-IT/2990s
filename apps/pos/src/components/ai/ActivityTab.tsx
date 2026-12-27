// Every call an app made (owner 2026-12-25): who, when, what, and for a change the
// words before and after. A manager sees everyone's, anyone else only their own.

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { fmtDate, fmtTime } from '@2990s/shared';
import { useAiActivity, useAiLines, useAiPeople, type ActivityFilter, type AiCall, type AiCallStatus } from '../../lib/ai-connector-api';
import o from '../opex/Opex.module.css';
import a from './ai.module.css';

const STATUS: Record<AiCallStatus, [string, string]> = {
  done: ['Done', a.good!], waiting: ['Waiting for a yes', a.wait!], cancelled: ['Not made', ''], unanswered: ['Not answered', ''],
  refused: ['Refused', a.badly!], failed: ['Failed', a.badly!], running: ['Running', ''], unfinished: ['Did not finish', a.badly!],
};

export const ActivityTab = ({ manager }: { manager: boolean }) => {
  const [filter, setFilter] = useState<ActivityFilter>({ who: null, show: '' });
  const activity = useAiActivity(filter);
  const people = useAiPeople(manager);
  const calls = activity.data?.pages.flatMap((p) => p.calls) ?? [];
  return (
    <section className={o.card}>
      <div className={o.cardHead}>
        <h2 className={o.cardTitle}>{manager ? 'What every app did' : 'What your apps did'}</h2>
        <div className={a.filters}>
          {manager && (
            <select className={a.select} aria-label="Whose" value={filter.who ?? ''} onChange={(e) => setFilter({ ...filter, who: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Everyone</option>
              {(people.data?.people ?? []).map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          )}
          <select className={a.select} aria-label="Show" value={filter.show} onChange={(e) => setFilter({ ...filter, show: e.target.value as ActivityFilter['show'] })}>
            <option value="">Everything</option>
            <option value="changes">Changes only</option>
            <option value="refused">Refused or failed</option>
          </select>
        </div>
      </div>
      {activity.error && <p className={o.error} role="alert">Could not load the activity: {activity.error.message}</p>}
      {!activity.data && !activity.error && <p className={o.muted}>Loading…</p>}
      {activity.data && calls.length === 0 && <p className={o.muted}>{filter.show || filter.who !== null ? 'Nothing matches.' : 'Nothing yet. Every call an app makes is listed here.'}</p>}
      <ul className={a.rows}>{calls.map((c) => <Call key={c.id} c={c} manager={manager} />)}</ul>
      {activity.hasNextPage && (
        <div className={o.actions}>
          <button type="button" className={o.btn} disabled={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
            {activity.isFetchingNextPage ? 'Loading…' : 'Show older'}
          </button>
        </div>
      )}
    </section>
  );
};

const BeforeAndAfter = ({ id }: { id: string }) => {
  const [open, setOpen] = useState(false);
  const lines = useAiLines(id, open);
  return (
    <details className={a.more} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />Before and after</summary>
      {lines.error ? <p className={a.soft} role="alert">Could not load it: {lines.error.message}</p>
        : !lines.data ? <p className={a.soft}>Loading…</p> : (
          <dl className={a.changes}>
            {lines.data.map((l, i) => (
              <div key={i}>
                <dt>{l.what}</dt>
                <dd><del>{l.from || 'Empty'}</del></dd>
                <dd>{l.to || 'Empty'}</dd>
              </div>
            ))}
          </dl>
        )}
    </details>
  );
};

/** Until what would change is worked out, `what` is only what the app asked for. */
const Call = ({ c, manager }: { c: AiCall; manager: boolean }) => {
  const [word, look] = STATUS[c.status];
  return (
    <li className={a.row}>
      <time className={a.when} dateTime={c.at}>{fmtDate(c.at)} <br />{fmtTime(c.at)}</time>
      <div className={a.main}>
        <span className={a.name}>{c.planned ? c.what : c.title}</span>
        <span className={a.caption}>{[manager ? c.name : '', c.app, c.planned ? '' : c.what].filter(Boolean).join(' · ')}</span>
        {c.note && <span className={a.caption} style={{ color: 'var(--c-ink)' }}>{c.note}</span>}
        {c.planned && <BeforeAndAfter id={c.id} />}
      </div>
      <span className={`${a.status} ${look}`}>{word}</span>
    </li>
  );
};
