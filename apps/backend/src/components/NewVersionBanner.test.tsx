import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NewVersionBanner, reloadForMissingFile, type PageChanges } from './NewVersionBanner';

let reload: ReturnType<typeof vi.fn>;
/** The build the server answers with. */
let live: string;
let answerSave: () => void;
let router: PageChanges & { go: (to: string, how?: string) => void };

const age = (ms: number) => {
  Object.defineProperty(performance, 'timeOrigin', { configurable: true, get: () => Date.now() - ms });
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const hide = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};
const comeBack = async (ms: number) => { act(() => hide(true)); await pass(ms); await act(async () => { hide(false); }); };
const go = async (to: string, how?: string) => { act(() => router.go(to, how)); await pass(10); };
const banner = () => screen.queryByRole('status');

async function open(at = '/dashboard') {
  const heard = new Set<Parameters<PageChanges['subscribe']>[0]>();
  router = {
    state: { location: { pathname: at, search: '' } },
    subscribe: (h) => { heard.add(h); return () => { heard.delete(h); }; },
    go: (to, how = 'PUSH') => {
      const [pathname = '', search = ''] = to.split('?');
      router.state = { location: { pathname, search } };
      heard.forEach((h) => h({ location: router.state.location, historyAction: how }));
    },
  };
  const view = render(
    <>
      <input aria-label="Remark" />
      <input aria-label="Slip" type="file" />
      <button type="button">Edit lines</button>
      <NewVersionBanner router={router} />
    </>,
  );
  await pass(10);
  return view;
}
const release = async () => { live = 'new'; await pass(2 * 60_000); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  age(3 * 60 * 60_000);
  sessionStorage.clear();
  live = 'old';
  answerSave = () => {};
  document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>';
  reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') await new Promise<void>((r) => { answerSave = r; });
    return new Response(`<script type="module" crossorigin src="/assets/index-${live}.js"></script>`);
  }));
});
afterEach(() => {
  hide(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the Backend takes a newer version by itself', () => {
  it('on going to another page, not on a tab change or on going back', async () => {
    await open();
    await release();
    await go('/dashboard?tab=two');
    await go('/products', 'POP');
    expect(reload).not.toHaveBeenCalled();
    await go('/customers');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/customers');
  });

  it('on coming back after two minutes, on the same page', async () => {
    await open('/customers');
    await release();
    await comeBack(60_000);
    expect(reload).not.toHaveBeenCalled();
    await comeBack(2 * 60_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/customers');
  });

  it('after ten minutes left alone', async () => {
    await open();
    live = 'new';
    await pass(9 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    await pass(90_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps typed text, and says it is waiting', async () => {
    await open();
    fireEvent.input(screen.getByLabelText('Remark'), { target: { value: 'call first' } });
    await release();
    await pass(11 * 60_000);
    await comeBack(3 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Remark')).toHaveValue('call first');
    expect(banner()).toHaveTextContent('It will load by itself when you are free.');
  });

  it('keeps a picked file', async () => {
    await open();
    Object.defineProperty(screen.getByLabelText('Slip'), 'value', { get: () => 'slip.jpg' });
    await release();
    await pass(11 * 60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps a page that was worked on by clicking', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Edit lines' }));
    await release();
    await pass(11 * 60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves a new form alone', async () => {
    await open('/purchase-orders/new');
    await release();
    await pass(11 * 60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('not on the way to a new form, which may just have been handed picked lines', async () => {
    await open('/grns/from-po');
    await release();
    await go('/grns/new');
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).toBeInTheDocument();
  });

  it('does not cut a save in flight', async () => {
    await open();
    await release();
    void window.fetch('/orders', { method: 'POST' });
    await pass(11 * 60_000);
    await go('/customers');
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { answerSave(); });
    await pass(11 * 60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('not within two hours of the last load', async () => {
    age(30 * 60_000);
    await open();
    await release();
    await go('/customers');
    await comeBack(3 * 60_000);
    await pass(11 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).toBeInTheDocument();
  });

  it('does not try again a version the page is still old after', async () => {
    const first = await open();
    await release();
    await go('/customers');
    expect(reload).toHaveBeenCalledTimes(1);
    first.unmount();
    reload.mockClear();
    await open();
    await pass(11 * 60_000);
    await go('/products');
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).toBeInTheDocument();
  });

  it('asks before Refresh now throws typing away, and Later puts the bar away for half an hour', async () => {
    await open();
    await release();
    fireEvent.input(screen.getByLabelText('Remark'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(banner()).toHaveTextContent('Leave without saving?');
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(banner()).not.toBeInTheDocument();
    await pass(30 * 60_000 + 100);
    expect(banner()).toBeInTheDocument();
  });

  it('a missing screen file does not reload over a form', async () => {
    await open();
    fireEvent.input(screen.getByLabelText('Remark'), { target: { value: 'x' } });
    const event = new Event('vite:preloadError', { cancelable: true });
    act(() => { reloadForMissingFile(event); });
    expect(reload).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(banner()).toBeInTheDocument();
  });
});
