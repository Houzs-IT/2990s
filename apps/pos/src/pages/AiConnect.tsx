// "Allow Claude to use 2990's as you?" (owner 2026-12-25). An app's sign-in lands
// here (apps/api/src/routes/mcp.ts › /mcp/authorize), behind the POS's own lock
// screen. A tablet or a computer can be left signed in, so whoever presses Allow
// also shows it is them: their PIN, or having just signed in. The server checks it.

import { useState, type FormEvent } from 'react';
import { useSearchParams, Link } from 'react-router';
import { useAuth } from '../lib/auth';
import { useAnswerConsent, useConsent } from '../lib/ai-connector-api';
import o from '../components/opex/Opex.module.css';
import a from '../components/ai/ai.module.css';

/** Another site showing this page inside its own could trick someone into pressing Allow. */
const framed = (): boolean => window.top !== window.self;

export const AiConnect = () => {
  const [params] = useSearchParams();
  const request = params.get('request') ?? '';
  const { signOut } = useAuth();
  const [pin, setPin] = useState('');
  const ask = useConsent(request);
  const answer = useAnswerConsent(request);
  const reply = (allow: boolean) => answer.mutate({ allow, ...(allow && pin ? { pin } : {}) }, {
    onSuccess: (to) => window.location.assign(to),
    // What it takes to allow it may have changed while this was open: a sign-in counts for minutes only.
    onError: () => { setPin(''); void ask.refetch(); },
  });
  const allow = (e: FormEvent) => { e.preventDefault(); reply(true); };
  const d = ask.data;
  const busy = answer.isPending || answer.isSuccess;

  return (
    <main className={a.ask}>
      <section className={a.askCard} aria-busy={ask.isLoading}>
        <span className="t-eyebrow">2990's · AI Connector</span>
        {framed() ? <p className={a.text}>Please open this page in a window of its own.</p>
          : ask.isLoading ? <p className={o.muted}>Loading…</p>
            : !d ? (
              <>
                <h1 className={a.askTitle}>This request cannot be opened</h1>
                <p className={a.text}>{ask.error?.message || 'Start again from the app.'}</p>
                <Link to="/catalog" className={o.btn} style={{ alignSelf: 'flex-start' }}>Go to the POS</Link>
              </>
            ) : (
              <>
                <h1 className={a.askTitle}>{d.level === 'off' ? `${d.app} cannot connect yet` : `Allow ${d.app} to use 2990's as you?`}</h1>
                <p className={a.text}>
                  Signed in as <strong>{d.name}</strong>.{' '}
                  <button type="button" className={a.link} style={{ minHeight: 0 }} onClick={() => void signOut()}>Not you?</button>
                </p>
                {d.level === 'off' ? (
                  <>
                    <p className={a.text}>Your account is not allowed to use the AI Connector. Please ask the Owner or a Super Admin, then try again.</p>
                    {answer.error && <p className={o.error} role="alert">{answer.error.message}</p>}
                    <div className={a.askButtons}><button type="button" className={o.btn} disabled={busy} onClick={() => reply(false)}>Back to {d.app}</button></div>
                  </>
                ) : (
                  <form onSubmit={allow} style={{ display: 'contents' }}>
                    <ul className={a.askList}>
                      <li>It can look up what you can open in the POS, such as orders and customers, prices and product stories.</li>
                      <li>{d.level === 'change' ? 'It can make changes, such as an order, a payment or a price. Every change asks you first.' : 'It cannot change anything (Read only).'}</li>
                      <li>Everything it does is written down, and you can disconnect it at any time, in the POS under AI Connector.</li>
                      {d.paused && <li>The AI Connector is paused right now, so it will not work until it is switched on again.</li>}
                    </ul>
                    {['localhost', '127.0.0.1'].includes(d.returnsTo)
                      ? <p className={o.notice}>This goes back to a program on this computer. Allow it only if you have just started it yourself.</p>
                      : <p className={a.soft}>After this you go back to <strong>{d.returnsTo}</strong>.</p>}
                    {d.proof === 'pin' && (
                      <label className={a.pin}>
                        Enter your PIN to allow it
                        <input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
                      </label>
                    )}
                    {d.proof === 'signIn' && <p className={a.text}>To allow it, sign in again first, so we know it is you.</p>}
                    {answer.error && !(d.proof === 'signIn' && answer.variables?.allow) && <p className={o.error} role="alert">{answer.error.message}</p>}
                    <div className={a.askButtons}>
                      <button type="button" className={o.btn} disabled={busy} onClick={() => reply(false)}>Do not allow</button>
                      {d.proof === 'signIn'
                        ? <button type="button" className={`${o.btn} ${o.btnPrimary}`} onClick={() => void signOut()}>Sign in again</button>
                        : <button type="submit" className={`${o.btn} ${o.btnPrimary}`} disabled={busy || (d.proof === 'pin' && pin.length < 6)}>{busy ? 'One moment…' : 'Allow'}</button>}
                    </div>
                  </form>
                )}
              </>
            )}
      </section>
    </main>
  );
};
