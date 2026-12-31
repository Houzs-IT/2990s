// Stands in for a screen that failed, so that the POS is never left on a page without a way
// back: the installed app has no refresh button of its own.

import { refreshNow } from '../lib/app-update';
import { NewVersionBar } from './NewVersionBar';

export function ScreenError() {
  return (
    <>
      <NewVersionBar />
      <div role="alert" style={{ minHeight: '60vh', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 12, padding: 16, fontFamily: 'var(--font-sans)' }}>
        <p>This screen could not open.</p>
        <button type="button" style={{ minHeight: 44, padding: '8px 20px' }} onClick={() => void refreshNow()}>Refresh now</button>
      </div>
    </>
  );
}
