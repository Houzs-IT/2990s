// AI Connector (owner 2026-12-25): connect Claude or ChatGPT to 2990's, choose who
// is allowed and whether an app may only look or also change things, see its tools,
// and read everything it did. The server is apps/api/src/routes/ai-connector.ts, and
// it is what decides; hiding a tab here only saves a refusal.

import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Check, ChevronRight, Copy } from 'lucide-react';
import { Topbar } from '../components/Topbar';
import { Toast, useToast } from '../components/marketing/Toast';
import { ActivityTab } from '../components/ai/ActivityTab';
import { PeopleTab } from '../components/ai/PeopleTab';
import { ToolsTab } from '../components/ai/ToolsTab';
import { ConnectedApp } from '../components/ai/parts';
import { useAiMe, type AiMe } from '../lib/ai-connector-api';
import o from '../components/opex/Opex.module.css';
import a from '../components/ai/ai.module.css';

const TABS = [['connect', 'Connect'], ['people', 'People'], ['tools', 'Tools'], ['activity', 'Activity']] as const;

export const AiConnector = () => {
  const { tab: asked } = useParams();
  const me = useAiMe();
  const { toast, show } = useToast();
  const tabs = TABS.filter(([id]) => id !== 'people' || me.data?.manager);
  const tab = tabs.find(([id]) => id === asked)?.[0] ?? 'connect';
  const open = me.data && (me.data.manager || me.data.level !== 'off' || me.data.apps.length > 0);
  return (
    <>
      <Topbar />
      <div className={o.page}>
        <div className={o.titleBlock}>
          <Link to="/catalog" className={o.backBtn}><ArrowLeft size={16} strokeWidth={1.75} /> <span>Catalog</span></Link>
          <div>
            <h1 className={o.title}>AI Connector</h1>
            <p className={o.subtitle}>Claude or ChatGPT, working with 2990's as you</p>
          </div>
        </div>

        {me.error && <p className={o.error} role="alert">Could not load the AI Connector: {me.error.message}</p>}
        {me.isLoading && <p className={o.muted}>Loading…</p>}
        {me.data && !open && <p className={o.notice}>Your account is not allowed to use the AI Connector yet. Please ask the Owner or a Super Admin.</p>}
        {me.data && open && (
          <>
            <nav className={a.tabs} aria-label="AI Connector">
              {tabs.map(([id, name]) => (
                <Link key={id} to={`/ai-connector/${id}`} replace className={a.tab} aria-current={id === tab ? 'page' : undefined}>{name}</Link>
              ))}
            </nav>
            {me.data.paused && tab !== 'people' && (
              <p className={o.notice}>The AI Connector is paused, so no app can use it right now.{me.data.manager ? ' Switch it on again under People.' : ''}</p>
            )}
            {tab === 'connect' && <ConnectTab me={me.data} toast={show} />}
            {tab === 'people' && <PeopleTab toast={show} />}
            {tab === 'tools' && <ToolsTab manager={me.data.manager} toast={show} />}
            {tab === 'activity' && <ActivityTab manager={me.data.manager} />}
          </>
        )}
      </div>
      <Toast message={toast} />
    </>
  );
};

const ConnectTab = ({ me, toast }: { me: AiMe; toast: (t: string) => void }) => {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    // Refused, or a browser without it: the address is on the page, and one tap selects all of it.
    navigator.clipboard?.writeText(me.address).then(() => setCopied(true), () => toast('Not copied. Press and hold the address to copy it.'));
  };
  return (
    <div className={o.stack}>
      {me.level === 'off' ? (
        <p className={o.notice}>Your account is switched off here, so an app cannot do anything as you.</p>
      ) : (
        <section className={o.card}>
          <h2 className={o.cardTitle}>Connect Claude</h2>
          <p className={a.text}>{me.level === 'change' ? 'As you, it can look things up and make changes. Every change asks you first.' : 'As you, it can look things up. It cannot change anything.'}</p>
          <div className={a.address}>
            <code>{me.address}</code>
            <button type="button" className={o.btn} onClick={copy}>
              {copied ? <Check size={16} strokeWidth={1.75} aria-hidden="true" /> : <Copy size={16} strokeWidth={1.75} aria-hidden="true" />}
              <span aria-live="polite">{copied ? 'Copied' : 'Copy address'}</span>
            </button>
          </div>
          <ol className={a.steps}>
            <li>In Claude, open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Customize, Connectors</a>.</li>
            <li>Press <strong>Add</strong>, then <strong>Add custom connector</strong>.</li>
            <li>Paste the address and press <strong>Continue</strong>. Keep what is marked Detected, and press <strong>Add</strong>.</li>
            <li>Press <strong>Connect</strong>. Sign in to the POS, then press <strong>Allow</strong>.</li>
          </ol>
          <p className={a.soft}>On a Team or Enterprise plan, an Owner of the Claude organization adds the address once, under <a href="https://claude.ai/admin-settings/connectors" target="_blank" rel="noreferrer">Organization settings, Connectors</a>. Everyone else then only does step 4.</p>
          <details className={a.more}>
            <summary><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />Connect ChatGPT</summary>
            <ol className={a.steps}>
              <li>In ChatGPT on the web, open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins</a>, press <strong>+</strong>, then <strong>Add custom MCP server</strong>.</li>
              <li>Give it a name, paste the address as the server URL, and choose <strong>OAuth</strong>.</li>
              <li>Sign in to the POS when it asks, then press <strong>Allow</strong>.</li>
            </ol>
            <p className={a.soft} style={{ marginTop: 8 }}>ChatGPT has this on its Business, Enterprise and Edu plans. A workspace admin may have to allow it first.</p>
          </details>
        </section>
      )}
      <section className={o.card}>
        <h2 className={o.cardTitle}>Your connected apps</h2>
        {me.apps.length === 0 && <p className={o.muted}>None yet.</p>}
        <ul className={a.rows}>
          {me.apps.map((x) => <li key={x.id} className={a.row}><ConnectedApp app={x} toast={toast} /></li>)}
        </ul>
      </section>
    </div>
  );
};
