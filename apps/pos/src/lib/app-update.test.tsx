import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MutationObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { useEffect } from 'react';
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
/** Screens the running version opened, in order. */
let opened: string[];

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

const start = async (at = '/catalog') => {
  vi.resetModules();
  const { useAutoUpdate, watchForUpdates } = await import('./app-update');
  const Root = () => (useAutoUpdate() ? <p>Updating</p> : <Outlet />);
  const Screen = ({ name }: { name: string }) => {
    useEffect(() => { opened.push(name); }, [name]);
    return <><p>{name}</p><input aria-label="Search" /></>;
  };
  const names = ['/catalog', '/my-orders', '/cart', '/handover', '/handover-confirmed/SO-1', '/configure/1'];
  const router = createMemoryRouter(
    [{ element: <Root />, children: names.map((path) => ({ path, element: <Screen name={path} /> })) }],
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
  auth.signIn('ana');
  saveCartNow.mockReset().mockResolvedValue(true);
  sessionStorage.clear();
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
  vi.stubGlobal('fetch', vi.fn(async () => JS()));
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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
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
    act(() => { container.dispatchEvent(new Event('controllerchange')); });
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start();
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 100);
    expect(reg.update).toHaveBeenCalled();
  });
});
