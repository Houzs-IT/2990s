import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app, instead, start, writes } from '../../../test/connector';

vi.mock('@supabase/supabase-js', async () => (await import('../../../test/connector')).supabase);
beforeEach(() => start());
afterEach(() => { vi.unstubAllGlobals(); });

const ROW = { code: 'IT-7', type: 'bug', priority: 'medium', status: 'resolved', title: 'The order will not save', created_at: '2026-12-20T02:00:00Z', updated_at: '2026-12-21T02:00:00Z', assignee_name: 'Amir', unread: true };
const hub = () => {
  instead['GET ~/it-support/tickets'] = () => ({ tickets: [ROW] });
  instead['GET ~/it-support/tickets/IT-7'] = () => ({ ticket: { ...ROW, description: 'It stops at Save.' }, events: [
    { id: 1, kind: 'created', author_kind: 'reporter', author_name: 'Me', body: null, from_value: null, to_value: null, created_at: '2026-12-20T02:00:00Z', attachments: [] },
    { id: 2, kind: 'status', author_kind: 'developer', author_name: 'Amir', body: 'Try again now.', from_value: 'open', to_value: 'resolved', created_at: '2026-12-21T02:00:00Z', attachments: [{ id: 9, event_id: 2, filename: 'fixed.png', mime: 'image/png', size: 10 }] },
  ] });
};

describe('IT Support', () => {
  it('lists what this person reported, and reads one', async () => {
    hub();
    const sales = await app('sales');
    expect(await sales.look('it_requests')).toMatchObject({ requests: [{ request: 'IT-7', stage: 'Done, please confirm', urgency: 'Medium', handled_by: 'Amir', new_reply: 'Yes' }] });
    const one = await sales.look('it_requests', { request: 'order will not' });
    expect(one.conversation).toEqual([{ when: '2026-12-20', who: 'You', did: 'sent this request' }, { when: '2026-12-21', who: 'Amir', did: 'changed it to Done, please confirm', said: 'Try again now.', files: ['fixed.png'] }]);
    expect(one.next).toContain('answer_it');
  });

  it('reports a problem with its screenshot', async () => {
    instead['POST ~/it-support/tickets'] = () => ({ code: 'IT-8' });
    const sales = await app('sales');
    const file = await sales.file('image/jpeg', 'screen.jpg');
    const ask = await sales.propose('report_to_it', { title: 'Cart is empty', details: 'After lunch.', urgency: 'High', files: [file] });
    expect(ask.shown).toContain('screen.jpg');
    expect(await ask.yes()).toContain('The request is IT-8');
    const body = writes()[0]!.body as FormData;
    expect(Object.fromEntries(['title', 'description', 'type', 'priority'].map((x) => [x, body.get(x)]))).toEqual({ title: 'Cart is empty', description: 'After lunch.', type: 'bug', priority: 'high' });
    expect((body.get('files') as unknown as File).name).toBe('screen.jpg');
    // The person's name and session stay where they were: Houzs knows who asks.
    expect([...body.keys()].sort()).toEqual(['description', 'files', 'occurred_at', 'page_url', 'priority', 'title', 'type']);
  });

  it('replies, or confirms a fix that IT has marked as done', async () => {
    hub();
    instead['POST ~/it-support/tickets/IT-7/confirm'] = () => ({ ok: true });
    instead['POST ~/it-support/tickets/IT-7/replies'] = () => ({ ok: true });
    const sales = await app('sales');
    expect(await sales.refused('answer_it', { request: 'IT-7' })).toMatch(/Write a reply/);
    await (await sales.propose('answer_it', { request: 'IT-7', reply: 'Still broken' })).yes();
    expect((writes()[0]!.body as FormData).get('body')).toBe('Still broken');
    expect((await sales.propose('answer_it', { request: 'IT-7', it_is_fixed: true })).shown).toContain('Done, please confirm → Closed');
    instead['GET ~/it-support/tickets'] = () => ({ tickets: [{ ...ROW, status: 'open' }] });
    expect(await sales.refused('answer_it', { request: 'IT-7', it_is_fixed: true })).toMatch(/has not marked IT-7 as done yet/);
  });
});

describe('photos and files', () => {
  it('gives a link to send a file with, and shows what was sent', async () => {
    const sales = await app('sales');
    const got = await sales.look('upload_link', { kind: 'payment slip or document', for: 'Slip for Mr Tan' });
    expect(got.link).toMatch(/^https:\/\/api\.test\/mcp\/upload\/.+/);
    expect((await sales.look('see_photo', { file_id: got.file_id })).refused).toMatch(/No file has arrived/);
    expect(await sales.look('see_photo', { file_id: await sales.file('image/jpeg', 'slip.jpg') })).toMatchObject({ file: 'slip.jpg' });
    expect(await sales.look('see_photo', { file_id: await sales.file('application/pdf', 'slip.pdf') })).toMatchObject({ type: 'application/pdf', note: expect.stringContaining('only a photo') });
    // One person's file is nobody else's.
    const other = await sales.file();
    const boss = await app('boss');
    expect((await boss.look('see_photo', { file_id: other })).refused).toMatch(/No file has arrived/);
  });

  it('shows a product\'s photo, or says it has none', async () => {
    const boss = await app('boss');
    expect((await boss.look('see_photo', { product: 'BOOQIT', compartment: 'CNR' })).refused).toMatch(/has no photo of its own/);
    expect((await boss.look('see_photo', {})).refused).toMatch(/Say one thing to look at/);
  });
});
