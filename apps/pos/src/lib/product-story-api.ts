// Product stories, read and written against 2990's own API
// (apps/api/src/routes/product-stories.ts). A bare fetch with the bearer only —
// lib/marketing-api.ts says why authedFetch cannot be used here.

import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bearerToken } from './apiClient';
import { getHouzsStaffId } from './houzsSession';
import { withLastAnswer } from './last-answer';
import { refusalMessage } from './marketing-api';
import { storySeries, visibleHomes } from '../components/story/story-model';
import type { Series, SeriesInfo, SpecLine, StoryContent, StoryMedia, StoryView, SuggestionGroup } from '../components/story/story-model';

const API_URL = import.meta.env.VITE_API_URL as string | undefined;
const BASE = `${API_URL ?? ''}/product-stories`;

export interface Story {
  id: string; modelId: string; modelName: string; category: string; series: Series;
  content: StoryContent; updatedAt: string; updatedByName: string | null;
}
export interface StoriesState {
  /** Which stories these are, and as of when: another one means that something has changed. */
  stamp?: string;
  stories: Story[]; lists: Record<string, SuggestionGroup[]>;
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
/** `series` is sent only when this writer changed it: someone may have set the
 *  product's series from the list while the story was open. */
export interface StoryDraft { modelId: string; modelName: string; category: string; series?: Series; content: StoryContent }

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

export const useSaveStory = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string | null; baseUpdatedAt: string | null; draft: StoryDraft }) =>
      call<{ story: Story }>(v.id ? `/${v.id}` : '', {
        method: v.id ? 'PUT' : 'POST',
        body: JSON.stringify({ ...v.draft, baseUpdatedAt: v.baseUpdatedAt }),
      }).then((r) => r.story),
    onSuccess: (story) => {
      qc.setQueryData<StoriesState>(KEY, (o) => o && ({
        ...o, stories: [story, ...o.stories.filter((x) => x.id !== story.id)], seriesOf: { ...o.seriesOf, [story.modelId]: story.series },
      }));
    },
  });
};

/** Put a product in a series. The list shows it at once, and puts it back if the
 *  save is refused. Saved one after another, so the last choice is the one kept. */
export const useSetSeries = () => {
  const qc = useQueryClient();
  const show = (modelId: string, series: Series) => qc.setQueryData<StoriesState>(KEY, (o) => o && ({
    ...o, seriesOf: { ...o.seriesOf, [modelId]: series }, stories: o.stories.map((x) => (x.modelId === modelId ? { ...x, series } : x)),
  }));
  return useMutation({
    scope: { id: 'product-series' },
    mutationFn: (v: { modelId: string; modelName: string; series: Series }) =>
      call(`/models/${encodeURIComponent(v.modelId)}/series`, { method: 'PUT', body: JSON.stringify({ modelName: v.modelName, series: v.series }) }),
    onMutate: async (v): Promise<Series> => {
      await qc.cancelQueries({ queryKey: KEY });
      const was = qc.getQueryData<StoriesState>(KEY)?.seriesOf[v.modelId] ?? 0;
      show(v.modelId, v.series);
      return was;
    },
    onSuccess: (_r, v) => { show(v.modelId, v.series); },
    onError: (_e, v, was) => { show(v.modelId, was ?? 0); },
  });
};

/** What an Atelier design is shown at, once its story is written in Marketing View. null: back to "From RM 4,990". */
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

/** Save what is written about a series. */
export const useSaveSeries = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ series, updatedAt, updatedByName: _, ...words }: SeriesInfo) =>
      call<{ series: SeriesInfo }>(`/series/${series}`, { method: 'PUT', body: JSON.stringify({ ...words, baseUpdatedAt: updatedAt }) }).then((r) => r.series),
    onSuccess: (info) => {
      qc.setQueryData<StoriesState>(KEY, (o) => o && ({ ...o, series: [...o.series.filter((x) => x.series !== info.series), info] }));
    },
    // Refused because someone else saved it first: have theirs ready to reopen.
    onError: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
};

export const useSaveList = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { category: string; groups: SuggestionGroup[] }) => call('/lists', { method: 'PUT', body: JSON.stringify(v) }),
    onSuccess: (_r, v) => {
      qc.setQueryData<StoriesState>(KEY, (o) => o && ({ ...o, lists: { ...o.lists, [v.category]: v.groups } }));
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

/** The photo the product already has, ready to use in its story. */
export const modelPhoto = (photo: string): Promise<StoryMedia> =>
  call('/media/model', { method: 'POST', body: JSON.stringify({ photo }) });

/* ── uploading ────────────────────────────────────────────────────────────── */

export const ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm';
/** R2 wants every part but the last the same size, 5 MB or more. */
const PART = 10 * 1024 * 1024;
const LONG_EDGE = 2400;

const lengthOf = (file: File): Promise<number | undefined> => new Promise((done) => {
  const v = document.createElement('video');
  const url = URL.createObjectURL(file);
  const end = (n?: number) => { URL.revokeObjectURL(url); done(n); };
  const timer = window.setTimeout(() => end(), 8_000);
  v.preload = 'metadata';
  v.onloadedmetadata = () => { window.clearTimeout(timer); end(Number.isFinite(v.duration) ? v.duration : undefined); };
  v.onerror = () => { window.clearTimeout(timer); end(); };
  v.src = url;
});

/** A photo straight off a phone is far larger than any screen: send a JPEG with a
 *  2400-pixel long edge. It is also how an iPad's HEIC becomes a photo anyone can open. */
async function lighter(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, LONG_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return out ?? file;
  } catch {
    throw new Error('This photo could not be opened. Use a JPG or PNG photo.');
  } finally { URL.revokeObjectURL(url); }
}

const again = async <T,>(work: () => Promise<T>): Promise<T> => {
  for (let i = 0; ; i++) {
    try { return await work(); } catch (e) {
      if (i >= 2 || (e instanceof Error && e.message.startsWith('401'))) throw e;
      await new Promise((r) => setTimeout(r, 1_000 * (i + 1)));
    }
  }
};

/** Upload one photo or video in parts, so a long video is not held to one
 *  request's limit. `onProgress` gets 0 to 1. */
export async function uploadMedia(file: File, onProgress: (done: number) => void): Promise<StoryMedia> {
  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(file.name);
  const body: Blob = isVideo ? file : await lighter(file);
  const ext = file.name.split('.').pop()?.toLowerCase();
  const contentType = body.type || (ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : isVideo ? 'video/mp4' : 'image/jpeg');
  const dur = isVideo ? await lengthOf(file) : undefined;
  const up = await call<{ key: string; kind: 'image' | 'video'; uploadId: string }>('/media', { method: 'POST', body: JSON.stringify({ contentType }) });
  const parts: Array<{ partNumber: number; etag: string }> = [];
  for (let at = 0, n = 1; at < body.size; at += PART, n++) {
    const q = new URLSearchParams({ key: up.key, uploadId: up.uploadId, part: String(n) });
    parts.push(await again(() => call<{ partNumber: number; etag: string }>(`/media/part?${q}`, { method: 'PUT', body: body.slice(at, at + PART) })));
    onProgress(Math.min(1, (at + PART) / body.size));
  }
  if (!parts.length) throw new Error('This file is empty.');
  await call('/media/done', { method: 'POST', body: JSON.stringify({ key: up.key, uploadId: up.uploadId, parts }) });
  return { key: up.key, kind: up.kind, ...(dur ? { dur } : {}) };
}
