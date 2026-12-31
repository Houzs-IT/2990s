import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const refreshNow = vi.hoisted(() => vi.fn());
const refused = vi.hoisted(() => ({ now: false }));
vi.mock('../lib/app-update', () => ({
  refreshNow, useCartNotSaved: () => refused.now, hasUnsaved: () => false, useNewerVersion: () => true, useMissingFiles: () => 0,
}));
import { ScreenError } from './ScreenError';

describe('a screen that failed', () => {
  afterEach(cleanup);
  it('keeps the bar and a button of its own', () => {
    render(<ScreenError />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('alert').querySelector('button')!);
    expect(refreshNow).toHaveBeenCalled();
  });

  it('says why when Refresh now could not go ahead', () => {
    refused.now = true;
    render(<ScreenError />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your cart is not saved yet. Check the internet and try again.');
  });
});
