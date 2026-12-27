import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { lazyPage, loadOpenedPage } from './lazy-page';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const page = (words: string) => vi.fn(async () => ({ default: () => <p>{words}</p> }));
const show = (Page: React.ComponentType) => render(<Suspense fallback="Loading…"><Page /></Suspense>);

describe('a screen in a file of its own', () => {
  it('is drawn at once when its file was fetched before', async () => {
    const orders = page('the orders');
    const Orders = lazyPage('/t-orders', orders);
    await loadOpenedPage('/t-orders?doc=1');
    show(Orders);
    expect(screen.getByText('the orders')).toBeInTheDocument();
    expect(orders).toHaveBeenCalledTimes(1);
  });

  it('says that it loads when it was not', async () => {
    const Quotes = lazyPage('/t-quotes', page('the quotes'));
    show(Quotes);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('the quotes')).toBeInTheDocument();
  });

  it('is found by the longest address that fits', async () => {
    const [short, long] = [page('handover'), page('confirmed')];
    lazyPage('/t-handover', short);
    lazyPage('/t-handover-confirmed', long);
    await loadOpenedPage('/t-handover-confirmed/SO-1');
    expect([short, long].map((f) => f.mock.calls.length)).toEqual([0, 1]);
    await loadOpenedPage('/nowhere');
  });

  it('is not waited for longer than a moment, nor when it cannot be fetched', async () => {
    vi.useFakeTimers();
    lazyPage('/t-slow', () => new Promise(() => {}));
    lazyPage('/t-broken', async () => { throw new Error('offline'); });
    const waited = vi.fn();
    void loadOpenedPage('/t-slow').then(waited);
    await act(async () => { await vi.advanceTimersByTimeAsync(699); });
    expect(waited).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(waited).toHaveBeenCalled();
    await loadOpenedPage('/t-broken');
  });
});
