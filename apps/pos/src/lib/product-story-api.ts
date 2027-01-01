// Product stories, read from 2990's own API (apps/api/src/routes/product-stories.ts);
// Marketing View writes them. A bare fetch with the bearer only —
// lib/marketing-api.ts says why authedFetch cannot be used here.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bearerToken } from './apiClient';
import { withLastAnswer } from './last-answer';
import { refusalMessage } from './marketing-api';
import { storySeries } from '../components/story/story-model';
import type { Series, SeriesInfo, SpecLine, StoryContent, StoryMedia, StoryView } from '../components/story/story-model';

const API_URL = import.meta.env.VITE_API_URL as string | undefined;
const BASE = `${API_URL ?? ''}/product-stories`;

export interface Story {
  id: string; modelId: string; modelName: string; category: string; series: Series;
  content: StoryContent; updatedAt: string; updatedByName: string | null;
}
export interface StoriesState {
  stories: Story[];
  /** What is written about each series. */
  series: SeriesInfo[];
  /** Which series a product is in, by Model id, story or no story. Absent = Non-series. */
  seriesOf: Record<string, Series>;
  /* Absent in an answer from before migration 0241. */
  /** What each product is made of, by Model id. */
  specs?: Record<string, SpecLine[]>;
  /** What an Atelier design is shown at, by Model id. */
  prices?: Record<string, number>;
  /** All of it is written in Marketing View: here it is only read. */
  fromMarketing?: boolean;
}

const refuse = async (res: Response): Promise<never> => {
  const text = await res.text();
  let reason = text;
  try {
    const j = JSON.parse(text) as { reason?: string; error?: string };
    reason = j.reason ?? j.error ?? text;
  } catch { /* not JSON */ }
  throw new Error(refusalMessage(res.status, res.statusText, reason));
};

async function call<T>(path: string, init?: RequestInit, asSent?: (text: string) => void): Promise<T> {
  if (!API_URL) throw new Error('VITE_API_URL is not set');
  const token = await bearerToken();
  if (!token) throw new Error('not_authenticated');
  const res = await fetch(`${BASE}${path}`, {
    cache: 'no-store', ...init,
    headers: { authorization: `Bearer ${token}`, ...(typeof init?.body === 'string' ? { 'content-type': 'application/json' } : {}) },
  });
  if (!res.ok) return refuse(res);
  const text = await res.text();
  const answer = JSON.parse(text) as T;
  asSent?.(text);
  return answer;
}

/** Where a photo or video is served from. Public, so <img> needs no bearer. */
export const mediaUrl = (m: StoryMedia): string =>
  (m.key.startsWith('data:') || m.key.startsWith('/') ? m.key : `${BASE}/media/${m.key.slice(m.key.indexOf('/') + 1)}`);

const KEY = ['product-stories'] as const;

export const useStories = (enabled = true) => useQuery({
  queryKey: KEY, enabled, staleTime: 30_000,
  ...withLastAnswer((ask) => ask<StoriesState>(''), { server: { name: '2990/product-stories', ask: (path, asSent) => call(path, undefined, asSent) } }),
});

/** What an Atelier design is shown at. null: back to "From RM 4,990". */
export const useSaveAtelierPrice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ modelId, ...v }: { modelId: string; modelName: string; price: number | null }) =>
      call(`/models/${encodeURIComponent(modelId)}/price`, { method: 'PUT', body: JSON.stringify(v) }),
    onSuccess: (_r, v) => {
      qc.setQueryData<StoriesState>(KEY, (o) => {
        if (!o) return o;
        const { [v.modelId]: _was, ...prices } = o.prices ?? {};
        return {
          ...o, prices: v.price === null ? prices : { ...prices, [v.modelId]: v.price },
          stories: o.stories.map((x) => (x.modelId === v.modelId ? { ...x, content: { ...x.content, price: v.price } } : x)),
        };
      });
    },
  });
};

export const shareStory = (id: string, showPrice: boolean): Promise<{ token: string; url: string }> =>
  call(`/${id}/shares`, { method: 'POST', body: JSON.stringify({ showPrice }) });

/** What a customer's link opens. No sign-in. */
export const usePublicStory = (token: string | undefined) => useQuery({
  queryKey: ['public-story', token], enabled: !!token, retry: 1,
  queryFn: async (): Promise<StoryView> => {
    const res = await fetch(`${BASE}/public/${encodeURIComponent(token!)}`, { cache: 'no-store' });
    if (!res.ok) return refuse(res);
    const { story } = (await res.json()) as { story: StoryView };
    return { ...story, spec: story.spec ?? [], seriesName: storySeries(story.series, story.seriesName), content: { ...story.content, photos: [] } };
  },
});
