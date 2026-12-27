// ----------------------------------------------------------------------------
// IT Support — report a problem to IT, follow it, reply, confirm the fix.
//
// Same function as Houzs ERP's IT Support page. The requests live in the Houzs
// IT Hub (support.houzscentury.com); Houzs's `/api/it-support/*` router is the
// only thing that talks to the hub. The POS calls that router with its Houzs
// session bearer + `X-Company-Id` (authedFetchRaw), so a request raised here
// lands in company 2's ("2990") hub inbox. Who is asking comes from the bearer on
// the server, never from anything this file sends.
//
// Houzs-target only: the 2990 API has no such route. Shapes and limits are
// copied from Houzs `frontend/src/lib/itSupport.ts` and `backend/src/routes/
// itSupport.ts` (nothing compiles against them — re-diff if the hub changes).
// ----------------------------------------------------------------------------
import { authedFetchRaw, houzsApiRoot, IS_HOUZS } from './apiClient';
import { IT_MAX_BYTES, IT_MAX_FILES, type ItDetail, type ItFileRef, type ItRequestRow } from '@2990s/shared/pos/it-support';

export * from '@2990s/shared/pos/it-support';

export const IT_ACCEPT = 'image/*,video/mp4,video/quicktime,application/pdf,.zip';
const itAccepted = (f: File) =>
  IT_ACCEPT.split(',').some((t) =>
    t.startsWith('.') ? f.name.toLowerCase().endsWith(t) : t.endsWith('/*') ? f.type.startsWith(t.slice(0, -1)) : f.type === t);

/** Adding files to an attachment list: the new list, or why it was refused. */
export function itAddFiles(current: File[], added: ArrayLike<File> | null): { files: File[] } | { refused: string } {
  const next = [...current, ...Array.from(added ?? [])];
  const odd = next.find((f) => !itAccepted(f));
  if (odd) return { refused: `${odd.name} is not a picture, MP4 or MOV video, PDF or ZIP.` };
  const big = next.find((f) => f.size > IT_MAX_BYTES);
  if (big) return { refused: `${big.name} is larger than 10 MB.` };
  if (next.length > IT_MAX_FILES) return { refused: `Attach at most ${IT_MAX_FILES} files.` };
  return { files: next };
}

/** The Houzs router answers `{ error }` in plain words; show that, not a status line. */
async function itFetch(path: string, init?: RequestInit): Promise<Response> {
  const root = houzsApiRoot();
  if (!IS_HOUZS || !root) throw new Error('IT Support is not available on this build.');
  const res = await authedFetchRaw(`/it-support${path}`, init, root);
  if (!res.ok) {
    let msg = 'IT Support could not be reached. Please try again in a moment.';
    try {
      const j = (await res.json()) as { error?: unknown };
      if (typeof j.error === 'string' && j.error) msg = j.error;
    } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res;
}
const itJson = async <T,>(path: string, init?: RequestInit) => (await itFetch(path, init)).json() as Promise<T>;

export const itListRequests = async () => (await itJson<{ tickets: ItRequestRow[] }>('/tickets')).tickets;
/** Reading one marks it seen on the hub. */
export const itGetRequest = (code: string) => itJson<ItDetail>(`/tickets/${encodeURIComponent(code)}`);
export const itSendRequest = (form: FormData) => itJson<{ code: string }>('/tickets', { method: 'POST', body: form });
export const itSendReply = (code: string, form: FormData) =>
  itJson(`/tickets/${encodeURIComponent(code)}/replies`, { method: 'POST', body: form });
export const itConfirmFixed = (code: string) =>
  itJson(`/tickets/${encodeURIComponent(code)}/confirm`, { method: 'POST' });
/** The download needs the Authorization header, which a plain link cannot send. */
export async function itOpenFile(a: ItFileRef): Promise<void> {
  const blob = await (await itFetch(`/attachments/${a.id}`)).blob();
  const url = URL.createObjectURL(new Blob([blob], { type: a.mime }));
  window.open(url, '_blank', 'noopener');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
