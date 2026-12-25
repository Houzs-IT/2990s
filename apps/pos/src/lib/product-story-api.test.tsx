import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('./apiClient', () => ({ bearerToken: async () => 'token' }));
vi.stubEnv('VITE_API_URL', 'https://api.test');

const { useSetSeries, useStories } = await import('./product-story-api');

const story = { id: 's1', modelId: 'm1', series: 1, content: {} };
let answer: Array<() => Response>;
const sent: Array<{ url: string; body: unknown }> = [];
beforeEach(() => {
  answer = []; sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ stories: [story], lists: {}, series: [], seriesOf: { m1: 1 } });
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return (answer.shift() ?? (() => Response.json({ ok: true })))();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => ({ state: useStories(), set: useSetSeries() }), { wrapper });
  await waitFor(() => expect(result.current.state.data).toBeDefined());
  return result;
};

it('shows a product in its new series at once, its story with it, and keeps the last choice', async () => {
  const at = await open();
  await act(async () => {
    await Promise.all([
      at.current.set.mutateAsync({ modelId: 'm1', modelName: 'BOOQIT', series: 2 }),
      at.current.set.mutateAsync({ modelId: 'm1', modelName: 'BOOQIT', series: 3 }),
    ]);
  });
  expect(sent).toEqual([2, 3].map((series) => ({ url: 'https://api.test/product-stories/models/m1/series', body: { modelName: 'BOOQIT', series } })));
  await waitFor(() => expect(at.current.state.data?.seriesOf).toEqual({ m1: 3 }));
  expect(at.current.state.data?.stories[0]?.series).toBe(3);
});

it('puts a product back when the save is refused', async () => {
  const at = await open();
  answer = [() => Response.json({ error: 'forbidden', reason: 'Only Marketing can change a product story.' }, { status: 403 })];
  await act(async () => {
    await expect(at.current.set.mutateAsync({ modelId: 'm2', modelName: 'ARIA', series: 2 })).rejects.toThrow('Only Marketing can change a product story.');
  });
  await waitFor(() => expect(at.current.state.data?.seriesOf).toEqual({ m1: 1, m2: 0 }));
});
