import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MutationObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Outlet, RouterProvider, type RouteObject } from 'react-router';
import { Suspense, useEffect } from 'react';
import { HANDOVER_FORM_SNAPSHOT_KEY } from './handover-helpers';

const { auth, saveCartNow } = vi.hoisted(() => {
  const readers = new Set<() => void>();
  return {
    auth: {
      user: null as { id: string } | null,
      read: (changed: () => void) => { readers.add(changed); return () => { readers.delete(changed); }; },
      signIn(id: string | null) { this.user = id ? { id } : null; readers.forEach((changed) => changed()); },
    },
    saveCartNow: vi.fn(),
  };
});
vi.mock('./auth', async () => {
  const { useSyncExternalStore } = await import('react');
  return { useAuth: () => ({ user: useSyncExternalStore(auth.read, () => auth.user) }) };
});
vi.mock('./cart-sync', () => ({ saveCartNow }));

/* ── The browser's side: a service worker registration and its saved files ── */

const HTML = () => new Response('<!DOCTYPE html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
const JS = () => new Response('export {}', { headers: { 'content-type': 'application/javascript' } });
const CHUNK = 'https://pos.test/assets/Configurator-new.js';

class Worker extends EventTarget {
  postMessage = vi.fn();
}
class Registration extends EventTarget {
  active: Worker | null = new Worker();
  waiting: Worker | null = null;
  installing: Worker | null = null;
  update = vi.fn(async () => {});
}
let reg: Registration;
let container: EventTarget & { register: () => Promise<Registration> };
let files: Map<string, Response>;
let reload: ReturnType<typeof vi.fn>;
let queries: QueryClient;
/** Lets a save that is on its way be answered. */
let answer: () => void;
/** Screens the running version opened, in order. */
let opened: string[];
/** Timers the test started. Taking over leaves one that reloads 3 s later, which on a slow
 *  machine went off in a later test. */
let timers: ReturnType<typeof setTimeout>[];

/** How long ago this page was loaded. */
const age = (ms: number) => {
  Object.defineProperty(performance, 'timeOrigin', { configurable: true, get: () => Date.now() - ms });
};

/** Timers and the date only: a faked `performance` would lose the page's age. */
const fakeClock = () => vi.useFakeTimers({
  shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
});

/** A deploy reaches this device: the new worker has downloaded and waits. */
const deploy = async () => {
  const worker = new Worker();
  reg.installing = worker;
  reg.dispatchEvent(new Event('updatefound'));
  reg.installing = null;
  reg.waiting = worker;
  await act(async () => { worker.dispatchEvent(new Event('statechange')); await new Promise((r) => setTimeout(r)); });
  return worker;
};

const start = async (at = '/catalog', more: () => Promise<RouteObject[]> = async () => []) => {
  vi.resetModules();
  const { useAutoUpdate, watchForUpdates } = await import('./app-update');
  const Root = () => (useAutoUpdate() ? <p>Updating</p> : <Outlet />);
  const Screen = ({ name }: { name: string }) => {
    useEffect(() => { opened.push(name); }, [name]);
    return <><p>{name}</p><input aria-label="Search" /><input aria-label="Slip" type="file" /><button type="button">Pick size</button></>;
  };
  const names = ['/catalog', '/my-orders', '/cart', '/handover', '/handover-confirmed/SO-1', '/configure/1'];
  const router = createMemoryRouter(
    [{ element: <Root />, errorElement: <p>This screen could not open.</p>,
      children: [...names.map((path) => ({ path, element: <Screen name={path} /> })), ...await more()] }],
    { initialEntries: [at] },
  );
  render(<QueryClientProvider client={queries}><RouterProvider router={router} /></QueryClientProvider>);
  await act(async () => { await watchForUpdates(); });
  return {
    go: (to: string) => act(async () => { await router.navigate(to); }),
    back: () => act(async () => { await router.navigate(-1); }),
    signIn: (id: string | null) => act(async () => { auth.signIn(id); }),
  };
};

beforeEach(() => {
  timers = [];
  const startTimer = globalThis.setTimeout;
  vi.stubGlobal('setTimeout', (...args: Parameters<typeof setTimeout>) => {
    const timer = startTimer(...args);
    timers.push(timer);
    return timer;
  });
  auth.signIn('ana');
  saveCartNow.mockReset().mockResolvedValue(true);
  sessionStorage.clear();
  age(3 * 60 * 60_000);
  opened = [];
  queries = new QueryClient();
  reg = new Registration();
  container = Object.assign(new EventTarget(), { register: async () => reg });
  files = new Map([[CHUNK, JS()]]);
  reload = vi.fn();
  vi.stubEnv('PROD', true);
  vi.stubGlobal('location', { ...window.location, reload });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  answer = () => {};
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method === 'PUT') await new Promise<void>((r) => { answer = r; });
    return JS();
  }));
  vi.stubGlobal('caches', {
    keys: async () => ['workbox-precache'],
    open: async () => ({
      keys: async () => [...files.keys()].map((url) => ({ url })),
      match: async ({ url }: { url: string }) => files.get(url),
      put: async ({ url }: { url: string }, res: Response) => { files.set(url, res); },
    }),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers(); // first: it puts back the setTimeout it found
  timers.forEach((timer) => clearTimeout(timer));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The browser hands the page to the new worker once told to. */
const changesOver = async (worker: Worker) => {
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' }));
  expect(reload).not.toHaveBeenCalled();
  container.dispatchEvent(new Event('controllerchange'));
  expect(reload).toHaveBeenCalled();
};

describe('a new version takes over when the salesperson moves on', () => {
  it('opens the next screen in the new version, not in the old one first', async () => {
    const { go } = await start();
    const worker = await deploy();
    expect(worker.postMessage).not.toHaveBeenCalled(); // nothing happens under their hands

    await go('/configure/1');
    expect(screen.getByText('Updating')).toBeInTheDocument();
    await changesOver(worker);
    expect(opened).toEqual(['/catalog']);
  });

  it('leaves navigation alone when there is no new version', async () => {
    const { go } = await start();
    await go('/my-orders');

    expect(opened).toEqual(['/catalog', '/my-orders']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('takes over on a category or tab change too', async () => {
    const { go } = await start();
    const worker = await deploy();
    await go('/catalog?cat=sofa');
    await changesOver(worker);
  });

  it('but not if something was typed on that screen', async () => {
    const { go } = await start();
    const worker = await deploy();
    act(() => { screen.getByLabelText('Search').dispatchEvent(new Event('input', { bubbles: true })); });
    await go('/catalog?cat=sofa');
    expect(screen.getByText('/catalog')).toBeInTheDocument();

    await go('/my-orders'); // leaving gives it up anyway
    await changesOver(worker);
  });

  it.each(['waiting', 'installing'] as const)('knows a version that was already %s when the app opened', async (state) => {
    const worker = new Worker();
    reg[state] = worker;
    const { go } = await start();
    if (state === 'installing') {
      reg.installing = null;
      reg.waiting = worker;
      await act(async () => { worker.dispatchEvent(new Event('statechange')); await new Promise((r) => setTimeout(r)); });
    }
    await go('/my-orders');
    await changesOver(worker);
  });

  it('knows a version that had finished downloading before the browser said so', async () => {
    const { go } = await start();
    reg.waiting = new Worker();
    await act(async () => { reg.dispatchEvent(new Event('updatefound')); await new Promise((r) => setTimeout(r)); });
    await go('/my-orders');
    await changesOver(reg.waiting);
  });

  it('not on the way back, which returns to a place in a list', async () => {
    const { go, back } = await start();
    await go('/configure/1');
    const worker = await deploy();
    await back();
    expect(screen.getByText('/catalog')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();

    await go('/configure/1');
    await changesOver(worker);
  });

  it('takes over when a salesperson signs in on the tablet', async () => {
    auth.signIn(null);
    const { signIn } = await start();
    const worker = await deploy();
    await signIn('ben');
    await changesOver(worker);
  });
});

describe('it never costs the salesperson their work', () => {
  it.each(['/cart', '/handover', '/handover-confirmed/SO-1'])('waits on the way to %s, and takes over after', async (step) => {
    const { go } = await start();
    const worker = await deploy();
    await go(step);
    expect(screen.getByText(step)).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();

    await go('/catalog');
    await changesOver(worker);
  });

  it('waits while a handover has a customer\'s details, even back on the catalogue', async () => {
    const { go } = await start('/cart');
    const worker = await deploy();
    sessionStorage.setItem(HANDOVER_FORM_SNAPSHOT_KEY, JSON.stringify({ name: 'Mdm Lim', phone: '' }));
    await go('/catalog');
    expect(screen.getByText('/catalog')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();

    sessionStorage.removeItem(HANDOVER_FORM_SNAPSHOT_KEY); // order placed, or cart cleared
    await go('/my-orders');
    await changesOver(worker);
  });

  it('a handover opened with nothing filled in does not hold it', async () => {
    const { go } = await start('/cart');
    const worker = await deploy();
    sessionStorage.setItem(HANDOVER_FORM_SNAPSHOT_KEY, JSON.stringify({ name: '', phone: '' }));
    await go('/catalog');
    await changesOver(worker);
  });

  it('does not reload with a cart it could not save, and does not ask again on every screen', async () => {
    saveCartNow.mockResolvedValue(false);
    const { go } = await start();
    const worker = await deploy();
    await go('/my-orders');
    await waitFor(() => expect(screen.getByText('/my-orders')).toBeInTheDocument());
    await go('/catalog');

    expect(screen.getByText('/catalog')).toBeInTheDocument();
    expect(saveCartNow).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a cart that takes too long to save does not keep the next screen away', async () => {
    saveCartNow.mockReturnValue(new Promise(() => {}));
    const { go } = await start();
    const worker = await deploy();
    fakeClock();
    await go('/my-orders');
    expect(screen.getByText('Updating')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });

    expect(screen.getByText('/my-orders')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('lets a save that is on its way finish first', async () => {
    const { go } = await start();
    const worker = await deploy();
    let finish = () => {};
    const save = new MutationObserver(queries, { mutationFn: () => new Promise<void>((r) => { finish = r; }) });
    void save.mutate();
    await go('/my-orders');
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
    expect(worker.postMessage).not.toHaveBeenCalled();

    finish();
    await changesOver(worker);
  });

  it('waits while the tablet is offline', async () => {
    const { go } = await start();
    const worker = await deploy();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    await go('/my-orders');

    expect(screen.getByText('/my-orders')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('when another tab takes over first, this one waits for its own next screen', async () => {
    const { go } = await start();
    await act(async () => { container.dispatchEvent(new Event('controllerchange')); await new Promise((r) => setTimeout(r)); });
    expect(reload).not.toHaveBeenCalled();

    await go('/my-orders');
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });
});

describe('it never leaves a tablet on a broken version', () => {
  it('fetches a script again that was saved as a web page, then takes over', async () => {
    files.set(CHUNK, HTML());
    const { go } = await start();
    const worker = await deploy();
    expect(files.get(CHUNK)?.headers.get('content-type')).toBe('application/javascript');

    await go('/my-orders');
    await changesOver(worker);
  });

  it('stays on the old version while that script is still missing', async () => {
    files.set(CHUNK, HTML());
    vi.mocked(fetch).mockImplementation(async () => HTML());
    const { go } = await start();
    const worker = await deploy();
    await go('/my-orders');

    expect(screen.getByText('/my-orders')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('a version that does not take over is not tried on every screen', async () => {
    sessionStorage.setItem('__switchedAt', String(Date.now() - 5_000)); // reloaded for it just now
    const { go } = await start();
    const worker = await deploy();
    await go('/my-orders');

    expect(screen.getByText('/my-orders')).toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('reloads anyway if the new worker never takes control', async () => {
    const { go } = await start();
    const worker = await deploy();
    fakeClock();
    await go('/my-orders');
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(3_100);

    expect(reload).toHaveBeenCalled();
  });

  it('the first worker a device ever gets is not an update', async () => {
    reg.active = null;
    const { go } = await start();
    act(() => { container.dispatchEvent(new Event('controllerchange')); });
    await go('/my-orders');

    expect(screen.getByText('/my-orders')).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('looking for a new version', () => {
  it('asks when the salesperson moves on, at most once a minute', async () => {
    const { go } = await start();
    await go('/my-orders');
    await go('/catalog');
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('asks every few minutes on a tablet nobody touches', async () => {
    fakeClock();
    await start();
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 100);
    expect(reg.update).toHaveBeenCalled();
  });
});

const hide = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Timers and the clock are the test's from here; the page is loaded three hours ago. */
const still = async (at?: string) => {
  fakeClock();
  const app = await start(at);
  return { ...app, worker: await deploy() };
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** Left alone until the new version is told to take over. In small steps: one long jump can also run the
 *  three seconds after which the page reloads without waiting for the new worker. */
const leftAlone = async (worker: Worker) => {
  await pass(9 * 60_000);
  for (let s = 0; s < 120 && !worker.postMessage.mock.calls.length; s += 1) await pass(1_000);
};
const comeBack = async (ms: number) => { act(() => hide(true)); await pass(ms); await act(async () => { hide(false); }); };
const type = (label: string, value: string) =>
  act(async () => { fireEvent.input(screen.getByLabelText(label), { target: { value } }); });

describe('a tablet put away or left alone takes the new version there and then', () => {
  afterEach(() => hide(false));

  it('when it comes back after two minutes, on the same screen', async () => {
    const { worker } = await still();
    await comeBack(2 * 60_000);
    await changesOver(worker);
    expect(screen.getByText('Updating')).toBeInTheDocument();
    expect(opened).toEqual(['/catalog']);
  });

  it('not after a shorter look away', async () => {
    const { worker } = await still();
    await comeBack(60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('after ten minutes left alone', async () => {
    const { worker } = await still();
    await pass(9 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
    for (let i = 0; i < 90 && !worker.postMessage.mock.calls.length; i += 1) await pass(1_000);
    await changesOver(worker);
  });

  it.each(['/cart', '/handover', '/configure/1', '/my-orders'])('%s: an untouched screen follows the same rules as a change of screen', async (at) => {
    const { worker } = await still(at);
    if (at !== '/cart' && at !== '/handover') { await leftAlone(worker); return changesOver(worker); }
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('keeps what was typed', async () => {
    const { worker } = await still();
    await type('Search', 'sofa');
    await pass(11 * 60_000);
    await comeBack(3 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Search')).toHaveValue('sofa');
  });

  it('keeps a picked file', async () => {
    const { worker } = await still();
    const slip = screen.getByLabelText('Slip');
    Object.defineProperty(slip, 'value', { configurable: true, get: () => 'C:\\fakepath\\slip.jpg' });
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('keeps a screen that was worked on by tapping', async () => {
    const { worker } = await still();
    fireEvent.click(screen.getByRole('button', { name: 'Pick size' }));
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('does not cut a save in flight, nor one that just finished', async () => {
    const { worker } = await still();
    void window.fetch('/pos-cart', { method: 'PUT' });
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
    await act(async () => { answer(); });
    await comeBack(2 * 60_000);
    await changesOver(worker);
  });

  it('not within two hours of the last load, on any of the three moments', async () => {
    age(30 * 60_000);
    const { worker, go } = await still();
    await go('/my-orders');
    await comeBack(3 * 60_000);
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('does not try again a version the page is still old after', async () => {
    const first = await still();
    await leftAlone(first.worker);
    await changesOver(first.worker);

    cleanup();
    reload.mockClear();
    sessionStorage.removeItem('__switchedAt');
    const again = await still();
    await pass(11 * 60_000);
    await again.go('/my-orders');
    expect(again.worker.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads by itself when the tab cannot remember', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('refused'); });
    const { worker } = await still();
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
    set.mockRestore();
  });
});

describe('the bar, and a screen file that is missing', () => {
  const missing = async () => {
    const { reloadForMissingFile } = await import('./app-update');
    const event = new Event('vite:preloadError', { cancelable: true });
    act(() => { reloadForMissingFile(event); });
    return event;
  };
  const withBar = async () => {
    const app = await start();
    const { NewVersionBar } = await import('../components/NewVersionBar');
    render(<NewVersionBar />);
    return app;
  };
  const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

  it('says a newer version is waiting, and Later puts it away for half an hour', async () => {
    fakeClock();
    age(30 * 60_000);
    await withBar();
    await deploy();
    expect(screen.getByRole('status')).toHaveTextContent('A newer version is ready. It will load by itself when you are free.');
    await press('Later');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await pass(30 * 60_000 + 100);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('Refresh now takes it at once when nothing would be lost', async () => {
    age(60_000);
    await withBar();
    const worker = await deploy();
    await press('Refresh now');
    await changesOver(worker);
  });

  it('Refresh now asks first when something is typed', async () => {
    await withBar();
    const worker = await deploy();
    await type('Search', 'sofa');
    await press('Refresh now');
    expect(screen.getByRole('status')).toHaveTextContent('Leave without saving?');
    expect(worker.postMessage).not.toHaveBeenCalled();
    await press('Discard and refresh');
    await changesOver(worker);
  });

  it('reloads for a missing file when nothing would be lost', async () => {
    await start();
    const event = await missing();
    expect(event.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalled();
  });

  it('keeps a form and shows the bar instead', async () => {
    await withBar();
    await type('Search', 'sofa');
    await missing();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByLabelText('Search')).toHaveValue('sofa');
  });

  it('a file fetched only because a mouse rested on a link reloads nothing', async () => {
    await start();
    const { lazyPage, preloadPage } = await import('./lazy-page');
    let fail = () => {};
    lazyPage('/guess', () => new Promise((_, reject) => { fail = () => reject(new Error('gone')); }));
    const fetching = preloadPage('/guess');
    const event = await missing();
    fail();
    await fetching;
    expect(event.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

/** A screen whose file is gone, failing the way Vite makes it fail. */
const missingScreen = async (): Promise<RouteObject[]> => {
  const { reloadForMissingFile } = await import('./app-update');
  const { lazyPage } = await import('./lazy-page');
  window.addEventListener('vite:preloadError', reloadForMissingFile);
  const Gone = lazyPage('/gone', () => {
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented
      ? Promise.resolve(undefined as never)
      : Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
  });
  return [{ path: '/gone', element: <Suspense fallback={null}><Gone /></Suspense> }];
};

describe('a screen that cannot be opened because its file is gone', () => {
  it('a cart that cannot be saved: no reload, and the screen says so', async () => {
    saveCartNow.mockResolvedValue(false);
    const { go } = await start('/catalog', missingScreen);
    await go('/gone');
    await screen.findByText('This screen could not open.');
    const { refreshNow, useCartNotSaved } = await import('./app-update');
    const notSaved = renderHook(() => useCartNotSaved());
    await act(() => refreshNow());
    expect(notSaved.result.current).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it('search typed, then a product with a missing file: saves the cart and reloads onto it', async () => {
    const { go } = await start('/catalog', missingScreen);
    await type('Search', 'sofa');
    await go('/gone');
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(saveCartNow).toHaveBeenCalled();
  });
});

describe('what else holds, or does not hold, a new version back', () => {
  afterEach(() => hide(false));

  it('a click anywhere on the screen holds until the address changes', async () => {
    fakeClock();
    const { go } = await start();
    act(() => { fireEvent.click(screen.getByText('/catalog')); });
    await go('/catalog?category=sofa');
    const worker = await deploy();
    await pass(11 * 60_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('a dialog that is not displayed is not an open dialog', async () => {
    const { worker } = await still();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.style.display = 'none';
    document.body.append(dialog);
    await leftAlone(worker);
    dialog.remove();
    await changesOver(worker);
  });

  it('Refresh now does not ask because the screen was only clicked', async () => {
    const { worker } = await still();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Pick size' })); });
    const { hasUnsaved } = await import('./app-update');
    expect(hasUnsaved()).toBe(false);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});
