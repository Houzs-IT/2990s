// ----------------------------------------------------------------------------
// The Marketing section's data, read and written against 2990's own API
// (apps/api/src/routes/marketing.ts, tables in migrations 0217–0221) —
// including the showroom list itself, which the section keeps (owner
// 2026-10-09: a record, not Houzs's venue master), and the sofa Category →
// Function lists its Maintenance tab keeps (0219).
//
// ── WHY A BARE fetch AND NOT authedFetch ────────────────────────────────────
// Same wall commission-api.ts documents: `authedFetch` resolves to the HOUZS
// base and stamps `X-Company-Id`, which is not on 2990's CORS allowHeaders —
// the preflight fails and the browser reports a generic "Failed to fetch". So:
// bare fetch at VITE_API_URL, bearer only. The bearer is the caller's HOUZS
// session; 2990's route checks it with Houzs /auth/me (lib/houzs-identity.ts).
// ----------------------------------------------------------------------------

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bearerToken } from './apiClient';
import {
  asMatch, marketingStateOf, requestBody, toDisplay, toRequest,
  type DisplayEdit, type FloorplanMeta, type MarketingState, type NewDisplay, type ShowroomOption, type SofaCategoryOption, type WireDisplay, type WireRequest, type WireState,
} from '@2990s/shared/pos/marketing-wire';
import type { LaunchRequest, PhotoMatch, PreparedImage, RequestStatus } from '../components/marketing/marketing-model';

/* What travels, and how it is read, is @2990s/shared/pos/marketing-wire: the AI Connector sends the same. */
export { piecesOut, requestBody } from '@2990s/shared/pos/marketing-wire';
export type { DisplayEdit, FloorplanMeta, MarketingState, NewDisplay, ShowroomOption, SofaCategoryOption } from '@2990s/shared/pos/marketing-wire';

const API_URL = import.meta.env.VITE_API_URL as string | undefined;

/** The message a refused call throws. A 401 keeps its "401 " lead so main.tsx's
 *  isSessionExpiredError sends the caller back to sign in, instead of leaving a
 *  dead session on screen (Hub 2990-0066). */
export const refusalMessage = (status: number, statusText: string, reason: string): string =>
  status === 401 ? `401 ${reason || statusText}` : reason || `${status} ${statusText}`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error('VITE_API_URL is not set');
  const token = await bearerToken();
  if (!token) throw new Error('not_authenticated');
  const res = await fetch(`${API_URL}/marketing${path}`, {
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      authorization: `Bearer ${token}`,
      ...(typeof init?.body === 'string' ? { 'content-type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    let reason = text;
    try {
      const j = JSON.parse(text) as { reason?: string; error?: string };
      reason = j.reason ?? j.error ?? text;
    } catch { /* not JSON */ }
    throw new Error(refusalMessage(res.status, res.statusText, reason));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/* ── hooks ────────────────────────────────────────────────────────────────── */

const KEY = ['marketing', 'state'] as const;

export function useMarketingState(enabled = true) {
  return useQuery<MarketingState>({
    queryKey: KEY,
    enabled,
    staleTime: 15_000,
    // No realtime anywhere in this app (CLAUDE.md); Management and Marketing
    // see each other's edits on the next poll.
    refetchInterval: 30_000,
    queryFn: async () => marketingStateOf(await call<WireState>('/state')),
  });
}

/** A launch request's photo, with how closely the coming sofa matches it. */
export interface RequestPhoto { dataUrl: string; fileName: string; match: PhotoMatch; note: string }

const photoKey = (requestId: string | null, version: string | null) => ['marketing', 'request-photo', requestId, version] as const;

async function fetchRequestPhoto(requestId: string): Promise<RequestPhoto | null> {
  const body = await call<{ photo: { dataUrl: string; fileName: string; match: string; note: string } | null }>(
    `/requests/${encodeURIComponent(requestId)}/photo`,
  );
  const p = body.photo;
  return p ? { dataUrl: p.dataUrl, fileName: p.fileName, match: asMatch(p.match), note: p.note } : null;
}

/** One request's photo, as a data: URL — the form's, or a display's through
 *  the request it arrived from. `version` (the photo's upload time) keys the
 *  cache; null fetches nothing. */
export function useRequestPhoto(requestId: string | null, version: string | null) {
  return useQuery<RequestPhoto | null>({
    queryKey: photoKey(requestId, version),
    enabled: !!requestId && !!version,
    staleTime: Infinity,
    queryFn: () => fetchRequestPhoto(requestId!),
  });
}

/** The same read, on demand: Duplicate copies a source's photo into a form. */
export function useFetchRequestPhoto() {
  const qc = useQueryClient();
  return (requestId: string, version: string) => qc.fetchQuery<RequestPhoto | null>({
    queryKey: photoKey(requestId, version),
    staleTime: Infinity,
    queryFn: () => fetchRequestPhoto(requestId),
  });
}

/** One showroom's floor plan image, as a data: URL. Only fetched when the
 *  showroom has one (per /state). */
export function useFloorplan(venueId: string | null, version: string | null) {
  return useQuery<string | null>({
    queryKey: ['marketing', 'floorplan', venueId, version],
    enabled: !!venueId && !!version,
    staleTime: Infinity,
    queryFn: async () => {
      const body = await call<{ floorplan: { dataUrl: string } }>(`/floorplans/${encodeURIComponent(venueId!)}`);
      return body.floorplan?.dataUrl ?? null;
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['marketing'] });
}

/** Add a showroom (no `id`) or rename one. Resolves to the saved row. */
export function useSaveShowroom() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ id, name, area }: { id?: string; name: string; area: string }) =>
      (id
        ? call<{ showroom: ShowroomOption }>(`/showrooms/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name, area }) })
        : call<{ showroom: ShowroomOption }>('/showrooms', { method: 'POST', body: JSON.stringify({ name, area }) })
      ).then((r) => r.showroom),
    onSuccess: done,
  });
}

/** Take a showroom off the list. The server refuses while it still has a
 *  piece on display or an open launch request. */
export function useRemoveShowroom() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => call<{ ok: true }>(`/showrooms/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: done,
  });
}

export function useAddDisplay() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (d: NewDisplay) => call<{ display: WireDisplay }>('/displays', { method: 'POST', body: JSON.stringify(d) })
      .then((r) => toDisplay(r.display)),
    onSuccess: done,
  });
}

/** Edit a piece: what was picked, its remarks, the diagram's W × D (both null
 *  = back to the computed size) and its own photo. */
export function useEditDisplay() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (p: { id: string } & DisplayEdit) => {
      const { id, ...body } = p;
      return call<{ display: WireDisplay }>(`/displays/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
    },
    onSuccess: done,
  });
}

/** A piece's own photo as a data: URL; `version` keys the cache, null fetches nothing. */
export function useDisplayPhoto(id: string | null, version: string | null) {
  return useQuery<string | null>({
    queryKey: ['marketing', 'display-photo', id, version],
    enabled: !!id && !!version,
    staleTime: Infinity,
    queryFn: () => call<{ photo: { dataUrl: string } | null }>(`/displays/${encodeURIComponent(id!)}/photo`).then((r) => r.photo?.dataUrl ?? null),
  });
}

export function useRemoveDisplay() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => call<{ ok: true }>(`/displays/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: done,
  });
}

export function usePutFloorplan() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (p: { venueId: string; contentType: string; dataB64: string; fileName: string }) =>
      call<{ floorplan: FloorplanMeta }>(`/floorplans/${encodeURIComponent(p.venueId)}`, {
        method: 'PUT',
        body: JSON.stringify({ contentType: p.contentType, dataB64: p.dataB64, fileName: p.fileName }),
      }),
    onSuccess: done,
  });
}

export function useDeleteFloorplan() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (venueId: string) => call<{ ok: true }>(`/floorplans/${encodeURIComponent(venueId)}`, { method: 'DELETE' }),
    onSuccess: done,
  });
}

/** Save a request: an edit of a saved one, or a new one. Resolves to the
 *  requests saved — one, or, for a new product going to several showrooms, one
 *  for each of them. */
export function useSaveRequest() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ draft, status }: { draft: LaunchRequest; status: RequestStatus }) =>
      (draft.id
        ? call<{ request: WireRequest; requests?: WireRequest[] }>(`/requests/${encodeURIComponent(draft.id)}`, { method: 'PUT', body: JSON.stringify(requestBody(draft, status)) })
        : call<{ request: WireRequest; requests?: WireRequest[] }>('/requests', { method: 'POST', body: JSON.stringify(requestBody(draft, status)) })
      ).then((r) => (r.requests ?? [r.request]).map(toRequest)),
    onSuccess: done,
  });
}

export function useDeleteRequest() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => call<{ ok: true }>(`/requests/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: done,
  });
}

export function useArriveRequest() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) =>
      call<{ displayId: string | null; removedName: string | null }>(`/requests/${encodeURIComponent(id)}/arrive`, { method: 'POST' }),
    onSuccess: done,
  });
}

/** Save a sofa category with its whole function list, in one transaction
 *  (0221): no `id` adds the category. Each function with an `id` keeps (or
 *  renames) that one, one without adds it, and one left out comes off the
 *  list. Maintenance tab. */
export function useSaveSofaCategory() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: ({ id, name, functions }: { id: string | null; name: string; functions: Array<{ id?: string; name: string }> }) =>
      (id
        ? call<{ category: SofaCategoryOption }>(`/sofa-categories/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ name, functions }) })
        : call<{ category: SofaCategoryOption }>('/sofa-categories', { method: 'POST', body: JSON.stringify({ name, functions }) })
      ).then((r) => r.category),
    onSuccess: done,
  });
}

/** Take a category, with its functions, off the lists. */
export function useRemoveSofaOption() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => call<{ ok: true }>(`/sofa-options/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: done,
  });
}

/* ── image upload prep ────────────────────────────────────────────────────── */

/** Longest edge of a stored floor plan. A design-team layout is read on a
 *  tablet in a 360px-high frame; 2000px keeps room labels legible zoomed in
 *  while keeping the stored image well under the 3 MB server cap. */
const PLAN_MAX_EDGE = 2000;

/** Longest edge of a launch request's photo: enough to read stitching and
 *  arm shape full-screen on a tablet, a few hundred KB as JPEG. */
const PHOTO_MAX_EDGE = 1600;

/** Downscale (never upscale) an image file and encode it for upload. PNG stays
 *  PNG (line drawings compress badly as JPEG); anything else becomes JPEG. */
export const prepareFloorplan = (file: File): Promise<PreparedImage> => prepareImage(file, PLAN_MAX_EDGE, true);

/** The same for a photo of a sofa — always JPEG, a photo compresses well. */
export const preparePhoto = (file: File): Promise<PreparedImage> => prepareImage(file, PHOTO_MAX_EDGE, false);

async function prepareImage(file: File, maxEdge: number, keepPng: boolean): Promise<PreparedImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('This file is not an image the browser can open.'));
      i.src = url;
    });
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the image.');
    const contentType = keepPng && file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    if (contentType === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL(contentType, 0.86);
    return { contentType, dataB64: dataUrl.slice(dataUrl.indexOf(',') + 1), fileName: file.name };
  } finally {
    URL.revokeObjectURL(url);
  }
}
