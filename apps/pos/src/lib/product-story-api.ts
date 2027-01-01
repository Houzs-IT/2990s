// Product stories, read from 2990's own API (apps/api/src/routes/product-stories.ts);
// Marketing View writes them. A bare fetch with the bearer only —
// lib/marketing-api.ts says why authedFetch cannot be used here.

import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bearerToken } from './apiClient';
import { getHouzsStaffId } from './houzsSession';
import { withLastAnswer } from './last-answer';
import { refusalMessage } from './marketing-api';
import { storySeries, visibleHomes } from '../components/story/story-model';
import type { Series, SeriesInfo, SpecLine, StoryContent, StoryMedia, StoryView } from '../components/story/story-model';

const API_URL = import.meta.env.VITE_API_URL as string | undefined;
const BASE = `${API_URL ?? ''}/product-stories`;

export interface Story {
  id: string; modelId: string; modelName: string; category: string; series: Series;
  content: StoryContent; updatedAt: string; updatedByName: string | null;
}
export interface StoriesState {
  /** Which stories these are, and as of when: another one means that something has changed. */
  stamp?: string;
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

/** A customer's home. A signed-in device keeps the ones it has shown, for when it has no network
 *  (`?keep`: vite.config.ts). The phone that opens a link keeps nobody's home. */
export const homePhotoUrl = (key: string): string => {
  const url = mediaUrl({ key, kind: 'image' });
  return url.startsWith(BASE) && getHouzsStaffId() ? `${url}?keep` : url;
};
const KEPT_HOMES = 'story-homes';
/** Those no story shows any more leave the device as well. Our API answers by origin (`Vary`), and a photo kept
 *  from such an answer is found by its address only when that is told to be left aside. */
async function forgetHomes(stories: Story[]): Promise<void> {
  if (!('caches' in globalThis) || !(await caches.has(KEPT_HOMES))) return;
  const shown = new Set(stories.flatMap((s) => visibleHomes(s.content).flatMap(({ photo }) => [photo!.key, photo!.small].map((key) => key && homePhotoUrl(key)))));
  const kept = await caches.open(KEPT_HOMES);
  for (const { url } of await kept.keys()) if (!shown.has(url)) await kept.delete(url, { ignoreVary: true });
}

const KEY = ['product-stories'] as const;
/** A photo that is taken down has two minutes to be gone from every screen, and the portal and the database take one and a half of them. */
const LOOK_AGAIN_MS = 20_000;

export const useStories = (enabled = true) => useQuery({
  queryKey: KEY, enabled, staleTime: LOOK_AGAIN_MS,
  ...withLastAnswer((ask) => ask<StoriesState>(''), { server: {
    name: '2990/product-stories',
    ask: async <T,>(path: string, asSent: (text: string) => void) => {
      const answer = await call<T>(path, undefined, asSent);
      void forgetHomes((answer as StoriesState).stories).catch(() => { /* not allowed here: then nothing is kept either */ });
      return answer;
    },
  } }),
});

/** For as long as a story is on the screen: has any of them changed? Then they are read again. Without an
 *  answer the screen stays as it is, and is asked about the next time. */
export const useStoriesKeptFresh = (): void => {
  const qc = useQueryClient();
  useEffect(() => {
    const look = async () => {
      if (document.hidden) return;
      const { stamp } = await call<{ stamp: string }>('/stamp');
      if (stamp !== qc.getQueryData<StoriesState>(KEY)?.stamp) await qc.invalidateQueries({ queryKey: KEY });
    };
    const ask = () => { look().catch(() => { /* the next time */ }); };
    const every = window.setInterval(ask, LOOK_AGAIN_MS);
    window.addEventListener('online', ask);
    document.addEventListener('visibilitychange', ask);
    return () => { window.clearInterval(every); window.removeEventListener('online', ask); document.removeEventListener('visibilitychange', ask); };
  }, [qc]);
};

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

/** What a customer's link opens. No sign-in. null: it is closed, and a page that is open goes too. When there
 *  is no answer at all, the page stays as it is. */
export const usePublicStory = (token: string | undefined) => useQuery({
  queryKey: ['public-story', token], enabled: !!token, retry: 1, refetchInterval: LOOK_AGAIN_MS, refetchOnWindowFocus: 'always',
  queryFn: async (): Promise<StoryView | null> => {
    const res = await fetch(`${BASE}/public/${encodeURIComponent(token!)}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) return refuse(res);
    const { story } = (await res.json()) as { story: StoryView };
    return { ...story, spec: story.spec ?? [], seriesName: storySeries(story.series, story.seriesName), content: { ...story.content, photos: [] } };
  },
});
