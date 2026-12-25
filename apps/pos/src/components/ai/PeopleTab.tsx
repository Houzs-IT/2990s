// Who may use the AI Connector, and how far (owner 2026-12-25). Managers only.
// The names are Houzs's own staff list; anyone it no longer has, but who was set
// here or still has an app connected, stays on the list so they can be switched off.

import { useState } from 'react';
import { useAiPeople, useAiStaff, useSaveAiSettings, useSetLevel, type AiLevel } from '../../lib/ai-connector-api';
import { ConnectedApp, LEVELS, LEVEL_NAME, Switch } from './parts';
import o from '../opex/Opex.module.css';
import a from './ai.module.css';

const EVERYONE: Record<AiLevel, string> = {
  off: 'Nobody can use it, except the people you set below.',
  read: 'Everyone can look things up, within what they can already open in the POS.',
  change: 'Everyone can also make changes. Each change asks them first.',
};

export const PeopleTab = ({ toast }: { toast: (t: string) => void }) => {
  const people = useAiPeople();
  const staff = useAiStaff();
  const save = useSaveAiSettings();
  const setLevel = useSetLevel();
  const [search, setSearch] = useState('');
  if (people.error) return <p className={o.error} role="alert">Could not load the list: {people.error.message}</p>;
  if (!people.data || staff.isLoading) return <p className={o.muted}>Loading…</p>;

  const { paused, defaultLevel, apps, updatedByName } = people.data;
  const failed = { onError: (e: Error) => toast(e.message) };
  const known = new Map(people.data.people.map((p) => [p.userId, p]));
  const code = new Map((staff.data ?? []).map((s) => [s.userId, s.staffCode]));
  const rows = [
    ...(staff.data ?? []).map((s) => known.get(s.userId) ?? { userId: s.userId, name: s.name, title: null, level: null, setByName: null, setAt: null, manager: false }),
    ...people.data.people.filter((p) => !code.has(p.userId)),
  ].map((p) => ({ ...p, apps: apps.filter((x) => x.userId === p.userId) }));
  const gone = (userId: number) => !!staff.data && !code.has(userId);
  const q = search.trim().toLowerCase();
  const first = (p: (typeof rows)[number]) => (p.level !== null || p.apps.length ? 0 : 1);
  const shown = rows.filter((p) => !q || `${p.name} ${p.title ?? ''} ${code.get(p.userId) ?? ''}`.toLowerCase().includes(q))
    .sort((x, y) => first(x) - first(y) || x.name.localeCompare(y.name));

  return (
    <div className={o.stack}>
      <section className={o.card}>
        <div className={`${a.row} ${a.lone}`}>
          <div className={a.main}>
            <h2 className={o.cardTitle}>{paused ? 'The AI Connector is paused' : 'The AI Connector is on'}</h2>
            <p className={a.soft}>Switching it off stops every app at once, for everyone. The apps stay connected, and work again when it is switched on.</p>
          </div>
          <Switch on={!paused} label="AI Connector" onChange={(on) => save.mutate({ paused: !on }, failed)} />
        </div>
      </section>

      <section className={o.card}>
        <fieldset className={a.levels}>
          <legend>
            <h2 className={o.cardTitle}>Everyone, unless set by name below</h2>
          </legend>
          {LEVELS.map((l) => (
            <label key={l} className={a.level}>
              <input type="radio" name="ai-default" checked={defaultLevel === l} onChange={() => save.mutate({ defaultLevel: l }, failed)} />
              <span className={a.name}>{LEVEL_NAME[l]}</span>
              <span className={a.caption}>{EVERYONE[l]}</span>
            </label>
          ))}
        </fieldset>
        {updatedByName && <p className={a.soft}>Last changed by {updatedByName}</p>}
      </section>

      <section className={o.card}>
        <div className={o.cardHead}>
          <h2 className={o.cardTitle}>By name</h2>
          <input type="search" className={a.search} placeholder="Search a name" aria-label="Search a name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <p className={a.soft}>The Owner and Super Admins start at Can change, and are the only ones who see this page.</p>
        {staff.error && <p className={o.error} role="alert">Could not load the staff list from Houzs, so only people already set are shown: {staff.error.message}</p>}
        {shown.length === 0 && <p className={o.muted}>No one matches.</p>}
        <ul className={a.rows}>
          {shown.map((p) => (
            <li key={p.userId} className={`${a.row} ${a.person}`}>
              <div className={a.main}>
                <span className={a.name}>{p.name}</span>
                <span className={a.caption}>
                  {[p.title ?? code.get(p.userId), p.manager ? 'runs this page' : '', p.level !== null && p.setByName ? `set by ${p.setByName}` : '', gone(p.userId) ? "not on 2990's staff list now" : ''].filter(Boolean).join(' · ')}
                </span>
                {p.apps.map((x) => <span key={x.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0 10px' }}><ConnectedApp app={x} whose={p.name} toast={toast} /></span>)}
              </div>
              <div className={a.side}>
                <select
                  className={a.select} aria-label={`What an app may do for ${p.name}`} value={p.level ?? 'default'}
                  onChange={(e) => {
                    const level = LEVELS.find((l) => l === e.target.value) ?? null;
                    setLevel.mutate({ userId: p.userId, name: p.name, level }, { ...failed, onSuccess: () => toast(`${p.name}: ${level ? LEVEL_NAME[level] : 'Default'}`) });
                  }}
                >
                  <option value="default">Default ({LEVEL_NAME[p.manager ? 'change' : defaultLevel]})</option>
                  {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_NAME[l]}</option>)}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
