import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, env, start } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
const at = async (link: string, init?: RequestInit): Promise<Response> => {
  const { mcp } = await import('../../routes/mcp');
  return mcp.request(new URL(link).pathname.replace(/^\/mcp/, ''), init, env);
};
const send = (link: string, body: Uint8Array<ArrayBuffer>, name = 'slip.jpg') => at(link, { method: 'POST', body, headers: { 'x-file-name': encodeURIComponent(name) } });

describe('sending a file through a link', () => {
  it('shows a page that says what is wanted, and takes one file from it', async () => {
    const sales = await app('sales');
    const { link, file_id } = await sales.look('upload_link', { kind: 'photo', for: 'Mr <Tan>\'s slip' });
    const page = await at(link);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<h1>Mr &#60;Tan&#62;&#39;s slip</h1>');
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");

    expect(await (await send(link, new TextEncoder().encode('<html>') as Uint8Array<ArrayBuffer>)).json()).toEqual({ error: 'refused', reason: 'Send a photo: JPG, PNG or WebP.' });
    expect((await send(link, JPEG, '付款.jpg')).status).toBe(200);
    expect(await sales.look('see_photo', { file_id })).toMatchObject({ file: '付款.jpg' });
    expect(await (await send(link, JPEG)).json()).toMatchObject({ reason: 'This link was used already. Ask for a new one.' });
  });

  it('ends after half an hour, and is only ever the link that was given', async () => {
    const sales = await app('sales');
    const { link } = await sales.look('upload_link', { kind: 'photo', for: 'x' });
    const other = link.replace(/\/upload\/./, (x: string) => `${x.slice(0, -1)}${x.endsWith('A') ? 'B' : 'A'}`);
    expect((await at(other)).status).toBe(410);
    expect((await send(other, JPEG)).status).toBe(410);
    vi.useFakeTimers({ now: Date.now() + 31 * 60_000, toFake: ['Date'] });
    const late = await at(link);
    expect(late.status).toBe(410);
    expect(await late.text()).toContain('This link has ended');
  });

  it('takes a video straight in, and only a video', async () => {
    const boss = await app('boss');
    const video = async (bytes: number[]): Promise<{ sent: any; file_id: string }> => {
      const { link, file_id } = await boss.look('upload_link', { kind: 'video', for: 'The recliner' });
      const res = await at(link, { method: 'POST', body: new Uint8Array(bytes), headers: { 'content-type': 'video/quicktime', 'x-file-name': 'seat.mov' } });
      return { sent: await res.json(), file_id };
    };
    const film = await video([0, 0, 0, 20, ...'ftypqt  '].map((x) => (typeof x === 'string' ? x.charCodeAt(0) : x)));
    expect(film.sent).toEqual({ ok: true });
    expect(await boss.look('see_photo', { file_id: film.file_id })).toMatchObject({ file: 'seat.mov', type: 'video/quicktime', note: expect.stringMatching(/only a photo can be shown/) });
    const page = await video([...'<html>not a film'].map((x) => x.charCodeAt(0)));
    expect(page.sent).toEqual({ error: 'refused', reason: 'Send a video: MP4, MOV or WebM.' });
    expect((await boss.look('see_photo', { file_id: page.file_id })).refused).toMatch(/No file has arrived/);
  });

  it('refuses a file that is too large before reading it', async () => {
    const sales = await app('sales');
    const { link } = await sales.look('upload_link', { kind: 'photo', for: 'x' });
    const res = await at(link, { method: 'POST', body: JPEG, headers: { 'content-length': String(50 * 1024 * 1024) } });
    expect(await res.json()).toMatchObject({ reason: 'The file is larger than 3 MB.' });
  });
});
