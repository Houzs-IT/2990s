// The AI Connector page's data (owner 2026-12-25), from 2990's own API
// (apps/api/src/routes/ai-connector.ts). A bare fetch with the bearer only —
// lib/marketing-api.ts says why authedFetch cannot be used here. The staff list is
// Houzs's own, by its users.id, which is what a person is known by here.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { authedFetch, bearerToken, IS_HOUZS } from './apiClient';
import { useAuth } from './auth';
import { refusalMessage } from './marketing-api';

/** off · read: look things up · change: and make changes, each after a yes. */
export type AiLevel = 'off' | 'read' | 'change';
export interface AiApp { id: string; userId: number; app: string; createdAt: string; lastUsedAt: string | null }
export interface AiMe { name: string; manager: boolean; level: AiLevel; paused: boolean; address: string; apps: AiApp[] }
export interface AiTool { name: string; title: string; area: string; kind: 'read' | 'change'; removes: boolean; about: string; who: string; on: boolean; yours: boolean }
export interface AiPerson {
  userId: number; name: string; title: string | null;
  /** Their own level; null follows the default. */
  level: AiLevel | null;
  setByName: string | null; setAt: string | null;
  /** Owner or Super Admin: starts at `change`, and runs this page. */
  manager: boolean;
}
export interface AiPeople { paused: boolean; defaultLevel: AiLevel; updatedAt: string | null; updatedByName: string | null; apps: AiApp[]; people: AiPerson[] }
export type AiCallStatus = 'running' | 'waiting' | 'done' | 'refused' | 'failed' | 'cancelled' | 'unanswered' | 'unfinished';
export interface AiCall {
  id: string; at: string; userId: number; name: string; app: string; kind: 'read' | 'change'; title: string;
  what: string; status: AiCallStatus; note: string | null;
  /** It got as far as saying what would change (useAiLines). */
  planned: boolean;
}
export interface AiLine { what: string; from: string; to: string }
/** `proof`: what shows it is really them. A PIN session gives the PIN, an old email one signs in again. */
export interface AiConsent { name: string; app: string; returnsTo: string; level: AiLevel; paused: boolean; proof: 'pin' | 'signIn' | null }

const API_URL = import.meta.env.VITE_API_URL as string | undefined;

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (!API_URL) throw new Error('VITE_API_URL is not set');
  const token = await bearerToken();
  if (!token) throw new Error('not_authenticated');
  const res = await fetch(`${API_URL}/ai-connector${path}`, {
    cache: 'no-store', method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const out = (await res.json().catch(() => ({}))) as { reason?: string; error?: string };
  if (!res.ok) throw new Error(refusalMessage(res.status, res.statusText, out.reason ?? out.error ?? ''));
  return out as T;
}

/** Kept apart by person: signing out empties nothing, and on a shared tablet the
 *  next one must never see the last one's. */
const useKey = (part: string): QueryKey => ['ai-connector', useAuth().user?.id, part];

/** Asked on every catalog visit too: it decides whether the link shows, and keeps an
 *  allowed person's permissions up to date for their app. */
export const useAiMe = (enabled = true) => useQuery({
  queryKey: useKey('me'), enabled: enabled && IS_HOUZS, staleTime: 10 * 60_000, retry: false, queryFn: () => call<AiMe>('/me'),
});
export const useAiTools = () => useQuery({ queryKey: useKey('tools'), staleTime: 30_000, queryFn: () => call<{ tools: AiTool[] }>('/tools').then((r) => r.tools) });
export const useAiPeople = (enabled = true) => useQuery({ queryKey: useKey('people'), enabled, staleTime: 30_000, queryFn: () => call<AiPeople>('/people') });

/** Everyone who works at 2990's now, as Houzs has them. */
export const useAiStaff = () => useQuery({
  queryKey: ['staff', 'ai-connector'], staleTime: 5 * 60_000,
  queryFn: async (): Promise<Array<{ userId: number; name: string; staffCode: string }>> => {
    const { staff } = await authedFetch<{ staff?: Array<{ userId?: number | null; name: string; staffCode?: string; active?: boolean }> }>('/staff/pickable');
    return (staff ?? []).flatMap((s) => (s.userId != null && s.active !== false ? [{ userId: Number(s.userId), name: s.name, staffCode: s.staffCode ?? '' }] : []));
  },
});

export interface ActivityFilter { who: number | null; show: '' | 'changes' | 'refused' }
export const useAiActivity = (f: ActivityFilter) => useInfiniteQuery({
  queryKey: [...useKey('activity'), f], staleTime: 0, refetchInterval: 30_000,
  initialPageParam: '',
  queryFn: ({ pageParam }) => {
    const q = new URLSearchParams({ ...(pageParam ? { before: pageParam } : {}), ...(f.who === null ? {} : { who: String(f.who) }), ...(f.show ? { show: f.show } : {}) });
    return call<{ calls: AiCall[]; more: boolean }>(`/activity?${q}`);
  },
  getNextPageParam: (last) => (last.more ? last.calls.at(-1)?.at : undefined),
});

/** One change, before and after, in full. Read when it is opened: a story can be long. */
export const useAiLines = (id: string, enabled: boolean) => useQuery({
  queryKey: useKey(`lines ${id}`), enabled, staleTime: Infinity, queryFn: () => call<{ lines: AiLine[] }>(`/activity/${id}/lines`).then((r) => r.lines),
});

const SCOPE = 'ai-connector';
/** A setting shows its new value at once, and goes back if the save is refused. */
function useSetting<V, D>(part: string, send: (v: V) => Promise<unknown>, apply: (d: D, v: V) => D) {
  const qc = useQueryClient();
  const queryKey = useKey(part);
  return useMutation({
    // One after another, so the last choice is the one kept.
    scope: { id: SCOPE },
    mutationFn: send,
    onMutate: async (v: V) => {
      await qc.cancelQueries({ queryKey });
      qc.setQueryData<D>(queryKey, (d) => d && apply(d, v));
    },
    // Read back after the last of them: a reply in between does not know the ones still waiting.
    onSettled: () => (qc.isMutating({ predicate: (m) => m.options.scope?.id === SCOPE }) > 1 ? undefined : qc.invalidateQueries({ queryKey: ['ai-connector'] })),
  });
}
export const useSetLevel = () => useSetting<{ userId: number; name: string; level: AiLevel | null }, AiPeople>(
  'people', ({ userId, ...v }) => call(`/people/${userId}`, 'PUT', v),
  (d, v) => {
    const was = d.people.find((p) => p.userId === v.userId) ?? { userId: v.userId, name: v.name, title: null, setByName: null, setAt: null, manager: false };
    return { ...d, people: [...d.people.filter((p) => p.userId !== v.userId), { ...was, level: v.level }] };
  },
);
export const useSaveAiSettings = () => useSetting<{ paused?: boolean; defaultLevel?: AiLevel }, AiPeople>('people', (v) => call('/settings', 'PUT', v), (d, v) => ({ ...d, ...v }));
export const useSwitchTool = () => useSetting<{ name: string; on: boolean }, AiTool[]>(
  'tools', (v) => call(`/tools/${v.name}`, 'PUT', { on: v.on }), (d, v) => d.map((t) => (t.name === v.name ? { ...t, on: v.on } : t)),
);
/** One half of a part of the POS: all it looks up, or all it changes. */
export const useSwitchArea = () => useSetting<{ area: string; kind: 'read' | 'change'; on: boolean }, AiTool[]>(
  'tools', (v) => call('/tools', 'PUT', v), (d, v) => d.map((t) => (t.area === v.area && t.kind === v.kind ? { ...t, on: v.on } : t)),
);
export const useDisconnectApp = () => useSetting<string, AiMe>('me', (id) => call(`/apps/${id}/disconnect`, 'POST', {}), (d, id) => ({ ...d, apps: d.apps.filter((x) => x.id !== id) }));

/** An app waiting to be let in: who is asking, and the answer that sends the person back to it.
 *  Never from memory: signing in again is what changes the answer. */
export const useConsent = (request: string) => useQuery({
  queryKey: useKey('consent'), enabled: !!request, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  queryFn: () => call<AiConsent>(`/consent?${new URLSearchParams({ request })}`),
});
export const useAnswerConsent = (request: string) => useMutation({
  mutationFn: (v: { allow: boolean; pin?: string }) => call<{ redirect: string }>('/consent', 'POST', { request, ...v }).then((r) => r.redirect),
});
