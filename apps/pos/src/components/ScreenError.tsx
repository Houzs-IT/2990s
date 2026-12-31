// Stands in for a screen that failed, so that the POS is never left on a page without a way
// back: the installed app has no refresh button of its own.

import { refreshNow, useCartNotSaved } from '../lib/app-update';
import { NewVersionBar } from './NewVersionBar';

export function ScreenError() {
  const notSaved = useCartNotSaved();
  return (
    <>
      <NewVersionBar />
      <div role="alert" style={{ minHeight: '60vh', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 12, padding: 16, fontFamily: 'var(--font-sans)' }}>
        <p>This screen could not open.</p>
        <button type="button" style={{ minHeight: 44, padding: '8px 20px' }} onClick={() => void refreshNow()}>Refresh now</button>
        {notSaved && <p>Your cart is not saved yet. Check the internet and try again.</p>}
      </div>
    </>
  );
}
