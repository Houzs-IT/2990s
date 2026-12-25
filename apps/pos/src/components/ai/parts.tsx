// Pieces the AI Connector's tabs share (owner 2026-12-25).

import { daysAgo, fmtDate } from '@2990s/shared';
import { useDisconnectApp, type AiApp, type AiLevel } from '../../lib/ai-connector-api';
import a from './ai.module.css';

export const LEVELS: AiLevel[] = ['off', 'read', 'change'];
export const LEVEL_NAME: Record<AiLevel, string> = { off: 'Off', read: 'Read only', change: 'Can change' };

export const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} className={a.switch} onClick={() => onChange(!on)}>
    <span className={a.switchWord} aria-hidden="true">{on ? 'On' : 'Off'}</span>
    <span className={a.track} aria-hidden="true" />
  </button>
);

/** One connected app, and the way to cut it off. `whose`: said when it may not be your own. */
export const ConnectedApp = ({ app, whose, toast }: { app: AiApp; whose?: string; toast: (t: string) => void }) => {
  const end = useDisconnectApp();
  return (
    <>
      <span className={a.caption}>
        {app.app} · connected {fmtDate(app.createdAt)} · {app.lastUsedAt ? `last used ${daysAgo(app.lastUsedAt)}` : 'not used yet'}
      </span>
      <button
        type="button" className={a.link} disabled={end.isPending} aria-label={`Disconnect ${app.app}${whose ? `, ${whose}` : ''}`}
        // Not mutate's own callbacks: this row leaves the screen before they would run.
        onClick={() => void end.mutateAsync(app.id).then(() => toast(`${app.app} is disconnected`), (e: Error) => toast(e.message))}
      >
        Disconnect
      </button>
    </>
  );
};
