// Everything an app can do here, in the two halves the levels are made of
// (owner 2026-12-25). The list is the server's own, apps/api/src/lib/ai-tools.ts.

import { useAiTools, useSwitchTool } from '../../lib/ai-connector-api';
import { Switch } from './parts';
import o from '../opex/Opex.module.css';
import a from './ai.module.css';

const HALVES = [
  ['read', 'Look things up', 'For everyone who is allowed, within what they can already open in the POS.'],
  ['change', 'Make changes', 'Only for people set to Can change. The app shows what would change, and nothing is saved until they say yes.'],
] as const;

export const ToolsTab = ({ manager, toast }: { manager: boolean; toast: (t: string) => void }) => {
  const tools = useAiTools();
  const set = useSwitchTool();
  if (tools.error) return <p className={o.error} role="alert">Could not load the tools: {tools.error.message}</p>;
  if (!tools.data) return <p className={o.muted}>Loading…</p>;
  return (
    <div className={o.stack}>
      {HALVES.map(([kind, title, hint]) => {
        const list = tools.data.filter((t) => t.kind === kind);
        return (
          <section key={kind} className={o.card}>
            <div className={o.cardHead}><h2 className={o.cardTitle}>{title}</h2><span className={o.chip}>{list.length} tools</span></div>
            <p className={a.soft}>{hint}</p>
            <ul className={a.rows}>
              {list.map((t) => (
                <li key={t.name} className={a.row}>
                  <div className={a.main}>
                    <span className={a.name}>{t.title}</span>
                    <span className={a.caption} style={{ color: 'var(--c-ink)' }}>{t.about}</span>
                    <span className={a.caption}>{t.area} · {manager || t.yours ? t.who : 'Not open to your account'}</span>
                  </div>
                  {manager
                    ? <Switch on={t.on} label={t.title} onChange={(on) => set.mutate({ name: t.name, on }, { onError: (e) => toast(e.message) })} />
                    : <span className={a.status}>{t.on ? 'On' : 'Off'}</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section className={o.card}>
        <h2 className={o.cardTitle}>What it never does</h2>
        <ul className={a.steps}>
          <li>Delete or remove anything, or touch a photo.</li>
          <li>Switch a voucher campaign on, or change what a voucher is worth.</li>
          <li>Change commission.</li>
          <li>Look up orders, customers, stock, deliveries or selling prices. Those are in Houzs ERP, which has an AI Connector of its own.</li>
        </ul>
      </section>
    </div>
  );
};
