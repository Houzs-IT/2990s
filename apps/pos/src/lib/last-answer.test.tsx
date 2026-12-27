import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Component, type ReactNode } from 'react';

vi.mock('./supabase', () => ({ supabase: {} }));

/** The browser's Cache storage, as far as the POS uses it. */
function cacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return { put: async (url: string, r: Response) => { stores.get(name)!.set(url, r); } };
    },
    match: async (url: string, { cacheName }: { cacheName: string }) => stores.get(cacheName)?.get(url)?.clone(),
    delete: async (name: string) => stores.delete(name),
  };
}

const HOUR = 3_600_000;
let store: ReturnType<typeof cacheStorage>;
let server: ReturnType<typeof vi.fn>;
/** The answers the server gives, in the order they are let go. */
let answers: Array<(body: unknown) => void>;

/** The POS opened afresh on the same device: its modules start over, what is kept stays. */
async function open(at: number) {
  vi.setSystemTime(at);
  vi.resetModules();
  const session = await import('./houzsSession');
  const last = await import('./last-answer');
  return { ...session, ...last };
}
type Pos = Awaited<ReturnType<typeof open>>;

const clients: QueryClient[] = [];
function screen(pos: Pos, mine?: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(qc);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const read = pos.withLastAnswer(async (ask) => (await ask<{ names: string[] }>('/names')).names.map((n) => n.toUpperCase()), { mine });
  return renderHook(() => {
    const q = useQuery({ queryKey: ['names'], staleTime: 30_000, ...read });
    return { data: q.data, isLoading: q.isLoading, old: pos.isLastAnswer(q.dataUpdatedAt), error: q.error };
  }, { wrapper }).result;
}
const answer = async (body: unknown) => {
  await waitFor(() => expect(answers.length).toBeGreaterThan(0));
  await act(async () => { answers.shift()!(body); await vi.advanceTimersByTimeAsync(0); });
};
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubEnv('VITE_BACKEND_TARGET', 'houzs');
  vi.stubEnv('VITE_HOUZS_API_URL', 'https://houzs.test/api/scm');
  store = cacheStorage();
  vi.stubGlobal('caches', store);
  answers = [];
  server = vi.fn(() => new Promise<Response>((resolve, reject) => {
    answers.push((body) => (body instanceof Error ? reject(body) : resolve(Response.json(body))));
  }));
  vi.stubGlobal('fetch', server);
  localStorage.setItem('houzs-pos-token', 'token');
  localStorage.setItem('houzs-pos-staff-id', 'ann');
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const T = Date.parse('2026-12-27T10:00:00+08:00');

describe('the answer of the last visit', () => {
  it('opens with it at once, and changes to the new one', async () => {
    const first = screen(await open(T));
    expect(first.current.isLoading).toBe(true);
    await answer({ names: ['annsa'] });
    expect(first.current).toMatchObject({ data: ['ANNSA'], old: false });
    await later(2_500);
    cleanup();

    const second = screen(await open(T + 3 * HOUR));
    await waitFor(() => expect(second.current).toMatchObject({ data: ['ANNSA'], old: true, isLoading: false }));
    // It was asked for again all the same.
    expect(server).toHaveBeenCalledTimes(2);
    await answer({ names: ['annsa', 'booqit'] });
    expect(second.current).toMatchObject({ data: ['ANNSA', 'BOOQIT'], old: false });
  });

  it('is what the server sent, not what an older version of the screen made of it', async () => {
    const first = screen(await open(T));
    await answer({ names: ['annsa'] });
    await later(2_500);
    expect(first.current.data).toEqual(['ANNSA']);
    const [kept] = [...store.stores.get('pos-last-answers')!.values()];
    expect(await kept!.clone().json()).toEqual({ names: ['annsa'] });
  });

  it('gives way to an answer that comes in first', async () => {
    screen(await open(T));
    await answer({ names: ['old'] });
    await later(2_500);
    cleanup();
    let give: () => void = () => {};
    const match = store.match;
    store.match = (...args) => new Promise((r) => { give = () => r(match(...args)); });
    const second = screen(await open(T + HOUR));
    await answer({ names: ['new'] });
    await act(async () => { give(); await vi.advanceTimersByTimeAsync(0); });
    expect(second.current).toMatchObject({ data: ['NEW'], old: false });
  });

  it('is not used after a week', async () => {
    screen(await open(T));
    await answer({ names: ['annsa'] });
    await later(2_500);
    cleanup();
    const second = screen(await open(T + 8 * 24 * HOUR));
    await later(50);
    expect(second.current).toMatchObject({ data: undefined, isLoading: true });
  });

  it('stays known as old when the new one cannot be had', async () => {
    screen(await open(T));
    await answer({ names: ['annsa'] });
    await later(2_500);
    cleanup();
    const second = screen(await open(T + HOUR));
    await waitFor(() => expect(second.current.data).toEqual(['ANNSA']));
    await answer(new Error('no network'));
    expect(second.current).toMatchObject({ data: ['ANNSA'], old: true });
    expect(second.current.error).toBeTruthy();
  });

  it('is written down once for as long as it stays the same', async () => {
    const pos = await open(T);
    const put = vi.fn();
    store.open = async () => ({ put });
    const { queryFn } = pos.withLastAnswer((ask) => ask<{ names: string[] }>('/names'));
    for (const names of [['a'], ['a'], ['b']]) {
      const asked = queryFn();
      await later(0);
      await answer({ names });
      await asked;
      await later(2_500);
    }
    expect(put).toHaveBeenCalledTimes(2);
  });
});

describe('a screen that fails', () => {
  /** What the router does with a failed screen: it says so in the screen's place. */
  class Router extends Component<{ children: ReactNode }, { said?: string }> {
    override state: { said?: string } = {};
    static getDerivedStateFromError(e: Error) { return { said: `failed: ${e.message}` }; }
    override render() { return this.state.said ?? this.props.children; }
  }
  function show(pos: Pos, Screen: (p: { data: { names: string[]; hues: string[] } }) => ReactNode) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(qc);
    const read = pos.withLastAnswer((ask) => ask<{ names: string[]; hues: string[] }>('/names'));
    const Page = () => {
      const { data } = useQuery({ queryKey: ['names'], staleTime: 30_000, ...read });
      return data ? <Screen data={data} /> : 'Loading…';
    };
    return render(<QueryClientProvider client={qc}><Router><pos.LastAnswerGuard client={qc}><Page /></pos.LastAnswerGuard></Router></QueryClientProvider>).container;
  }
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('on an answer from before a deploy starts again without it', async () => {
    screen(await open(T));
    await answer({ names: ['annsa'] });
    await later(2_500);
    cleanup();

    // The new version shows a field that the answers did not have until now.
    const drawn = vi.fn();
    const page = show(await open(T + HOUR), ({ data }) => { drawn(data); return data.hues.join(); });
    await waitFor(() => expect(drawn).toHaveBeenCalledWith({ names: ['annsa'] }));
    await later(50);
    expect(page.textContent).toBe('Loading…');
    expect([...store.stores.keys()]).toEqual([]);
    answers.splice(0, answers.length - 1);
    await answer({ names: ['annsa'], hues: ['sand'] });
    expect(page.textContent).toBe('sand');
    // The new one is kept for the next opening.
    await later(2_500);
    cleanup();
    const next = show(await open(T + 2 * HOUR), ({ data }) => data.hues.join());
    await waitFor(() => expect(next.textContent).toBe('sand'));
  });

  it('on today’s answer goes on to the router', async () => {
    const page = show(await open(T), ({ data }) => data.hues.join());
    await answer({ names: ['annsa'] });
    expect(page.textContent).toMatch(/^failed: /);
    expect(server).toHaveBeenCalledTimes(1);
  });
});

describe('a list that says more than the shelf does', () => {
  it('is gone from the device when they sign out, and the shop’s lists stay', async () => {
    const pos = await open(T);
    screen(pos);
    await answer({ names: ['shelf'] });
    screen(pos, true);
    await answer({ names: ['cost'] });
    await later(2_500);
    expect([...store.stores.keys()].sort()).toEqual(['pos-last-answers', 'pos-last-answers-ann']);
    pos.clearHouzsToken();
    await later(0);
    expect([...store.stores.keys()]).toEqual(['pos-last-answers']);
  });

  it('is not written down for someone who has signed out, or for the next one', async () => {
    const pos = await open(T);
    screen(pos, true);
    await answer({ names: ['cost'] });
    pos.clearHouzsToken();
    pos.setHouzsStaffId('ben');
    await later(2_500);
    expect([...store.stores.keys()]).toEqual([]);
  });

  it('is not shown to anyone else', async () => {
    screen(await open(T), true);
    await answer({ names: ['cost'] });
    await later(2_500);
    cleanup();
    localStorage.setItem('houzs-pos-staff-id', 'ben');
    const second = screen(await open(T + HOUR), true);
    await later(50);
    expect(second.current.data).toBeUndefined();
  });
});

it('works as before where the browser keeps nothing', async () => {
  vi.stubGlobal('caches', { open: async () => { throw new Error('denied'); }, match: async () => { throw new Error('denied'); }, delete: async () => { throw new Error('denied'); } });
  const pos = await open(T);
  const first = screen(pos);
  await answer({ names: ['annsa'] });
  await later(2_500);
  expect(first.current).toMatchObject({ data: ['ANNSA'], old: false });
  pos.clearHouzsToken();
  await later(0);
});
