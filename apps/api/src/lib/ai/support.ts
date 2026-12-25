// IT Support, for the AI Connector: what the POS's IT Support page does. The requests are Houzs's.

import { IT_KINDS, IT_MAX_BYTES, IT_MAX_FILES, IT_URGENCY, itLabel, itStatusText, itStepLine, type ItDetail, type ItRequestRow } from '@2990s/shared/pos/it-support';
import { z } from 'zod';
import { EVERYONE, Refusal, anyone, change, dayOf, filled, name, pick, read, words, type Kit, type SentFile, type Tool } from './kit';

const KIND = Object.fromEntries(IT_KINDS.map(([v, l]) => [l, v])) as Record<string, string>;
const HOW_URGENT = Object.fromEntries(IT_URGENCY.map(([v, l]) => [l, v])) as Record<string, string>;
const filesArg = z.array(words(60)).max(IT_MAX_FILES).optional().describe(`Screenshots or files, by the file_id upload_link gave. ${IT_MAX_FILES} at most`);

const requests = async (k: Kit): Promise<ItRequestRow[]> => (await k.houzs<{ tickets?: ItRequestRow[] }>('~/it-support/tickets')).tickets ?? [];
const one = (k: Kit, code: string): Promise<ItDetail> => k.houzs<ItDetail>(`~/it-support/tickets/${encodeURIComponent(code)}`);
const pickRequest = async (k: Kit, asked: string): Promise<ItRequestRow> => pick(await requests(k), asked, (r) => [r.code, r.title], 'request of yours');

async function attached(k: Kit, ids: string[] | undefined): Promise<SentFile[]> {
  const files = await Promise.all((ids ?? []).map((id) => k.file(id)));
  const big = files.find((f) => f.size > IT_MAX_BYTES);
  if (big) throw new Refusal(`${big.name} is larger than 10 MB. IT takes files up to that size.`);
  return files;
}
const form = async (fields: Record<string, string | undefined>, files: SentFile[]): Promise<FormData> => {
  const f = new FormData();
  for (const [key, v] of Object.entries(fields)) if (v) f.set(key, v);
  for (const x of files) f.append('files', new File([await x.read()], x.name, { type: x.type }), x.name);
  return f;
};

export const SUPPORT_TOOLS: Tool[] = [
  read({
    name: 'it_requests', title: 'See requests to IT', area: 'IT Support', who: EVERYONE, may: anyone,
    about: 'The problems and changes this person reported to IT, and where each stands. Name one to read the whole conversation.',
    args: { request: words(200, 'One request, by its number or title').optional() },
    run: async (k, a) => {
      if (!a.request) return { requests: (await requests(k)).map((r) => filled({ request: r.code, title: r.title, stage: itStatusText(r.status), urgency: itLabel(r.priority), handled_by: r.assignee_name, last_change: dayOf(r.updated_at), new_reply: r.unread ? 'Yes' : '' })) };
      const { ticket: t, events } = await one(k, (await pickRequest(k, a.request)).code);
      return filled({
        request: t.code, title: t.title, details: t.description, kind: itLabel(t.type), urgency: itLabel(t.priority), stage: itStatusText(t.status), handled_by: t.assignee_name,
        conversation: events.map((s) => filled({ when: dayOf(s.created_at), who: s.author_kind === 'reporter' ? 'You' : s.author_name, did: itStepLine(s), said: s.body, files: s.attachments.map((x) => x.filename) })),
        next: t.status === 'resolved' ? 'IT says it is done. If it is fixed, say so with answer_it; if not, reply and it goes back to them.' : '',
      });
    },
  }),
  change({
    name: 'report_to_it', title: 'Report a problem to IT', area: 'IT Support', who: EVERYONE, may: anyone,
    about: 'Sends IT a problem with the system, or a change that is wanted, with screenshots.',
    hint: 'Say what was done, what was expected and what happened instead. Ask the person for a screenshot when it helps.',
    args: {
      title: name('What the problem is, in a few words'), details: words(10_000).optional(), kind: z.enum(Object.keys(KIND) as [string, ...string[]]).optional().describe('"Something is not working" if left out'),
      urgency: z.enum(Object.keys(HOW_URGENT) as [string, ...string[]]).optional().describe('Medium if left out'), files: filesArg,
    },
    plan: async (k, a) => {
      const files = await attached(k, a.files);
      const [kind, urgency] = [a.kind ?? 'Something is not working', a.urgency ?? 'Medium'];
      return {
        title: 'Send a request to IT',
        lines: [
          { what: 'Title', from: '', to: a.title }, ...(a.details ? [{ what: 'Details', from: '', to: a.details }] : []), { what: 'Kind', from: '', to: kind }, { what: 'Urgency', from: '', to: urgency },
          ...(files.length ? [{ what: 'Files', from: '', to: files.map((f) => f.name).join(', ') }] : []),
        ],
        run: async (d) => {
          const r = await d.send<{ code: string }>({ to: 'houzs', method: 'POST', path: '~/it-support/tickets', body: await form({ title: a.title, description: a.details, type: KIND[kind], priority: HOW_URGENT[urgency], occurred_at: new Date().toISOString(), page_url: k.env.POS_PORTAL_URL }, files) });
          return `The request is ${r.code}. IT answers there.`;
        },
      };
    },
  }),
  change({
    name: 'answer_it', title: 'Answer IT', area: 'IT Support', who: EVERYONE, may: anyone,
    about: 'Replies to IT on a request, or confirms that it is fixed, which closes it.',
    args: { request: name('The request, by its number or title'), reply: words(10_000).optional(), files: filesArg, it_is_fixed: z.boolean().optional().describe('true closes the request. Only after IT has marked it as done') },
    plan: async (k, a) => {
      const r = await pickRequest(k, a.request);
      if (r.status === 'closed' || r.status === 'rejected') throw new Refusal(`${r.code} is closed. If the problem is back, report it again with report_to_it.`);
      const at = `~/it-support/tickets/${encodeURIComponent(r.code)}`;
      if (a.it_is_fixed) {
        if (r.status !== 'resolved') throw new Refusal(`IT has not marked ${r.code} as done yet: it is ${itStatusText(r.status).toLowerCase()}.`);
        return { title: `Confirm that ${r.code} is fixed`, lines: [{ what: r.title, from: itStatusText(r.status), to: itStatusText('closed') }], calls: [{ to: 'houzs', method: 'POST', path: `${at}/confirm` }] };
      }
      const files = await attached(k, a.files);
      if (!a.reply && !files.length) throw new Refusal('Write a reply, or attach a file.');
      return {
        title: `Reply to IT on ${r.code}`, lines: [...(a.reply ? [{ what: r.title, from: '', to: a.reply }] : []), ...(files.length ? [{ what: 'Files', from: '', to: files.map((f) => f.name).join(', ') }] : [])],
        run: async (d) => { await d.send({ to: 'houzs', method: 'POST', path: `${at}/replies`, body: await form({ body: a.reply }, files) }); },
      };
    },
  }),
];
