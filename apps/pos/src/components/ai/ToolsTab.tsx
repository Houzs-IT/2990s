// Everything an app can do here, one part of the POS after the other (owner 2026-12-25).
// The list is the server's own, apps/api/src/lib/ai-tools.ts.

import { ChevronRight } from 'lucide-react';
import { useAiTools, useSwitchArea, useSwitchTool, type AiTool } from '../../lib/ai-connector-api';
import { Switch } from './parts';
import o from '../opex/Opex.module.css';
import a from './ai.module.css';

const HALVES = [['read', 'Look up'], ['change', 'Change']] as const;
const on = (list: AiTool[]): boolean | 'some' => (list.every((t) => t.on) ? true : list.some((t) => t.on) ? 'some' : false);

export const ToolsTab = ({ manager, toast }: { manager: boolean; toast: (t: string) => void }) => {
  const tools = useAiTools();
  if (tools.error) return <p className={o.error} role="alert">Could not load the tools: {tools.error.message}</p>;
  if (!tools.data) return <p className={o.muted}>Loading…</p>;
  const areas = [...new Set(tools.data.map((t) => t.area))];
  return (
    <div className={o.stack}>
      <section className={o.card}>
        <div className={o.cardHead}><h2 className={o.cardTitle}>What an app can do</h2><span className={o.chip}>{tools.data.length} tools</span></div>
        <p className={a.soft}>It can do for a person what the POS already lets them do, and no more. Every change is shown to them first, and nothing is saved until they say yes.</p>
        <div className={a.rows}>
          {areas.map((area) => <Area key={area} area={area} tools={tools.data.filter((t) => t.area === area)} manager={manager} toast={toast} />)}
        </div>
      </section>
      <section className={o.card}>
        <h2 className={o.cardTitle}>Only a person can</h2>
        <ul className={a.steps}>
          <li>Change a PIN or a password.</li>
          <li>Sign for a customer. An order placed by an app is printed and signed afterwards.</li>
          <li>Choose who may use this connector, and which tools are on.</li>
        </ul>
        <p className={a.soft}>Stock, purchasing, deliveries, invoices and accounts are in Houzs ERP, which has an AI Connector of its own.</p>
      </section>
    </div>
  );
};

const Area = ({ area, tools, manager, toast }: { area: string; tools: AiTool[]; manager: boolean; toast: (t: string) => void }) => {
  const one = useSwitchTool();
  const all = useSwitchArea();
  const failed = { onError: (e: Error) => toast(e.message) };
  const open = manager ? tools : tools.filter((t) => t.yours);
  const halves = HALVES.map(([kind, word]) => ({ kind, word, list: open.filter((t) => t.kind === kind) })).filter((h) => h.list.length);
  return (
    <div className={a.area}>
      <details className={a.more}>
        <summary>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className={a.main}>
            <span className={a.name}>{area}</span>
            <span className={a.caption}>{open.length ? open.map((t) => t.title).join(' · ') : 'Not open to your account'}</span>
          </span>
        </summary>
        <ul className={a.rows}>
          {tools.map((t) => (
            <li key={t.name} className={a.row}>
              <div className={a.main}>
                <span className={a.name}>{t.title}</span>
                <span className={a.caption} style={{ color: 'var(--c-ink)' }}>{t.about}</span>
                <span className={a.caption}>{t.kind === 'read' ? 'Looks up' : t.removes ? 'Takes something away' : 'Changes'} · {manager || t.yours ? t.who : 'Not open to your account'}</span>
              </div>
              {manager
                ? <Switch on={t.on} label={t.title} onChange={(v) => one.mutate({ name: t.name, on: v }, failed)} />
                : <span className={a.status}>{t.on ? 'On' : 'Off'}</span>}
            </li>
          ))}
        </ul>
      </details>
      <div className={a.areaSide}>
        {halves.map(({ kind, word, list }) => (
          <div key={kind} className={a.half} data-kind={kind}>
            <span className={a.caption} aria-hidden="true">{word}</span>
            {manager
              ? <Switch on={on(list)} label={`${area}: ${word}`} onChange={(v) => all.mutate({ area, kind, on: v }, failed)} />
              : <span className={a.status}>{on(list) === 'some' ? 'Some' : on(list) ? 'On' : 'Off'}</span>}
          </div>
        ))}
      </div>
    </div>
  );
};
