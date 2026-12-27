// ----------------------------------------------------------------------------
// Photos and documents for the AI Connector (owner 2026-12-25).
//
// Claude and ChatGPT cannot hand on a photo a person gives them. So `upload_link` makes
// a link: the person opens it on their phone or computer and sends one file, and the app
// gets on with the file's id. The link is sealed for that person and lasts half an hour;
// the file waits in R2 under `ai-uploads/`, for that person's own calls only, until the
// change that uses it, and is cleared away after two days.
// ----------------------------------------------------------------------------

import type { Env } from '../../env';
import { openUp, sealUp } from '../ai-connector';
import { Refusal, type SentFile } from './kit';

const MB = 1024 * 1024;
const LASTS = 30 * 60_000;
const KEPT = 2 * 86_400_000;
const AT = 'ai-uploads/';

/** What a link can be for. A picture is made smaller in the browser before it is sent: Houzs takes 2 MB for a product's photo and 5 MB for a slip. */
export const KINDS = ['photo', 'payment slip or document', 'video'] as const;
export type Kind = (typeof KINDS)[number];
const PICTURES = ['image/jpeg', 'image/png', 'image/webp'];
const TAKES: Record<Kind, { types: string[]; accept: string; most: number }> = {
  photo: { types: PICTURES, accept: 'image/*', most: 3 * MB },
  'payment slip or document': { types: [...PICTURES, 'application/pdf'], accept: 'image/*,application/pdf', most: 5 * MB },
  video: { types: ['video/mp4', 'video/quicktime', 'video/webm'], accept: 'video/*', most: 80 * MB },
};

const keyOf = (userId: number, id: string): string => `${AT}${userId}/${id}`;

/** What the bytes are, whatever the sender calls them. */
export function typeOf(b: Uint8Array): string | null {
  const head = String.fromCharCode(...b.subarray(0, 12));
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (head.startsWith('\x89PNG')) return 'image/png';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  if (head.startsWith('\x1a\x45\xdf\xa3')) return 'video/webm';
  if (head.slice(4, 8) !== 'ftyp') return null;
  if (/^(hei|mif|msf|avi)/.test(head.slice(8))) return null;
  return head.slice(8) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
}

/** A link that takes one file from this person. */
export async function uploadLink(env: Env, site: string, userId: number, kind: Kind, what: string): Promise<{ link: string; id: string }> {
  const id = crypto.randomUUID();
  return { id, link: `${site}/mcp/upload/${await sealUp(env, 'upload', [userId, id, kind, what], LASTS)}` };
}

export interface Upload { userId: number; id: string; kind: Kind; what: string }
export async function openUpload(env: Env, sealed: string): Promise<Upload | null> {
  const v = await openUp<[number, string, Kind, string]>(env, 'upload', sealed);
  return v && { userId: v[0], id: v[1], kind: v[2], what: v[3] };
}

/** Keep what was sent, or say in words why not. One link takes one file. */
export async function keepUpload(env: Env, u: Upload, name: string, sent: Request): Promise<string | null> {
  const takes = TAKES[u.kind];
  const key = keyOf(u.userId, u.id);
  const files = env.SO_ITEM_PHOTOS;
  const wrong = u.kind === 'video' ? 'Send a video: MP4, MOV or WebM.' : u.kind === 'photo' ? 'Send a photo: JPG, PNG or WebP.' : 'Send a photo or a PDF.';
  const large = `The file is larger than ${takes.most / MB} MB.`;
  if (Number(sent.headers.get('content-length') ?? 0) > takes.most) return large;
  const customMetadata = { name: name.slice(0, 200) };
  if (u.kind === 'video') {
    if (await files.head(key)) return USED;
    // Straight into R2, which looks at its first bytes afterwards: whole, a video is too large to hold here.
    const says = sent.headers.get('content-type') ?? '';
    await files.put(key, sent.body, { httpMetadata: { contentType: takes.types.includes(says) ? says : takes.types[0] }, customMetadata });
    const start = await files.get(key, { range: { offset: 0, length: 12 } });
    if (start && takes.types.includes(typeOf(new Uint8Array(await start.arrayBuffer())) ?? '')) return null;
    await files.delete(key);
    return wrong;
  }
  const data = new Uint8Array(await sent.arrayBuffer());
  if (!data.byteLength) return 'The file is empty.';
  if (data.byteLength > takes.most) return large;
  const type = typeOf(data);
  if (!type || !takes.types.includes(type)) return wrong;
  if (await files.head(key)) return USED;
  await files.put(key, data, { httpMetadata: { contentType: type }, customMetadata });
  return null;
}
const USED = 'This link was used already. Ask for a new one.';

/** A file this person sent, by the id its link was given with. */
export async function sentFile(env: Env, userId: number, id: string): Promise<SentFile> {
  const key = keyOf(userId, id);
  const kept = /^[0-9a-f-]{36}$/i.test(id) ? await env.SO_ITEM_PHOTOS.head(key) : null;
  if (!kept) throw new Refusal('No file has arrived under that id. Ask the person to open the link upload_link gave and send the file, then try again.');
  return {
    name: kept.customMetadata?.name || 'file', type: kept.httpMetadata?.contentType ?? 'application/octet-stream', size: kept.size,
    read: async (from = 0, length = kept.size - from) => {
      const part = await env.SO_ITEM_PHOTOS.get(key, { range: { offset: from, length: Math.min(length, kept.size - from) } });
      if (!part) throw new Refusal('That file is no longer kept. Ask for it again with upload_link.');
      return new Uint8Array(await part.arrayBuffer());
    },
  };
}

/** Clear away what was sent more than two days ago. */
export async function sweepUploads(env: Env, now: number): Promise<number> {
  let gone = 0;
  let cursor: string | undefined;
  do {
    const page = await env.SO_ITEM_PHOTOS.list({ prefix: AT, cursor, limit: 500 });
    const old = page.objects.filter((o) => now - o.uploaded.getTime() > KEPT).map((o) => o.key);
    if (old.length) await env.SO_ITEM_PHOTOS.delete(old);
    gone += old.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return gone;
}

export const base64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/* ── the page behind the link ─────────────────────────────────────────────── */

const safe = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Null: the link has run out, or was never one of ours. */
export function uploadPage(u: Upload | null, nonce: string): string {
  const body = u ? `
<h1>${safe(u.what || 'Send a file')}</h1>
<p>Choose ${u.kind === 'video' ? 'the video' : u.kind === 'photo' ? 'or take the photo' : 'the slip or document, or take a photo of it'}. Only the AI app you connected can use it, for this one thing.</p>
<label class="pick"><input id="file" type="file" accept="${TAKES[u.kind].accept}"><span>${u.kind === 'video' ? 'Choose a video' : u.kind === 'photo' ? 'Choose or take a photo' : 'Choose a file or take a photo'}</span></label>
<img id="shown" alt="" hidden>
<button id="send" hidden>Send</button>
<p id="said" role="status"></p>
<script nonce="${nonce}">
const MOST = ${TAKES[u.kind].most}, el = (id) => document.getElementById(id), say = (t, bad) => { el('said').textContent = t; el('said').className = bad ? 'bad' : ''; };
let blob = null, name = '';
const smaller = async (f) => {
  const img = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  for (const q of [.86, .7, .5]) { const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q)); if (b && b.size <= Math.min(MOST, 1.9 * 1048576)) return b; }
  throw new Error('too large');
};
el('file').onchange = async () => {
  const f = el('file').files[0]; if (!f) return;
  blob = null; el('send').hidden = true; el('shown').hidden = true; name = f.name; say('Getting it ready…');
  try { blob = /^(video|application)\\//.test(f.type) ? f : await smaller(f); } catch { return say('This file could not be read. Please choose another one.', true); }
  if (blob.size > MOST) { blob = null; return say('This file is larger than ' + MOST / 1048576 + ' MB.', true); }
  if (blob.type.startsWith('image/')) { el('shown').src = URL.createObjectURL(blob); el('shown').hidden = false; }
  el('send').hidden = false; say(name);
};
el('send').onclick = async () => {
  el('send').disabled = true; say('Sending…');
  try {
    const r = await fetch(location.pathname, { method: 'POST', headers: { 'content-type': blob.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: blob });
    const o = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(o.reason || '');
    document.querySelector('.pick').hidden = true; el('send').hidden = true; say('Sent. Go back to your AI app and tell it the file is in.');
  } catch (e) { el('send').disabled = false; say(e.message && e.message !== 'Failed to fetch' ? e.message : 'It was not sent. Check the connection and try again.', true); }
};
</script>` : '<h1>This link has ended</h1><p>A link works for half an hour and takes one file. Ask your AI app for a new one.</p>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>2990's</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FFF9EB;color:#221F20;font:16px/1.5 system-ui,sans-serif}
main{box-sizing:border-box;width:min(440px,100%);padding:32px 24px}h1{font-size:24px;line-height:1.25;margin:0 0 8px}p{margin:0 0 20px;color:#5c5557}
.pick{display:block;border:1.5px dashed #A6471E;border-radius:12px;padding:28px 16px;text-align:center;color:#A6471E;font-weight:600;cursor:pointer;background:#fff}
.pick input{position:absolute;opacity:0;width:1px;height:1px}.pick:focus-within{outline:3px solid #E3D0A6}.pick[hidden],img[hidden],button[hidden]{display:none}
img{display:block;max-width:100%;max-height:320px;margin:20px auto 0;border-radius:8px}
button{width:100%;margin-top:20px;padding:14px;border:0;border-radius:999px;background:#221F20;color:#FFF9EB;font:600 16px system-ui,sans-serif;cursor:pointer}button:disabled{opacity:.5}
#said{margin:16px 0 0;overflow-wrap:anywhere}.bad{color:#B71C1C}
</style></head><body><main>${body}</main></body></html>`;
}
