// ----------------------------------------------------------------------------
// /ai-connector — the POS page that runs the AI Connector (owner 2026-12-25):
// connect an app, choose who is allowed and how far, see its tools and switch them
// off, and read everything it did. The apps themselves use /mcp.
//
// ── WHO MAY DO WHAT ─────────────────────────────────────────────────────────
//   · their own apps and activity, and the list of tools   any signed-in member
//   · everyone's, and every setting    managers: the Houzs wildcard `*`, which is
//                                      Owner and Super Admin
// An AI app cannot come in here: this takes a Houzs session, and it has none.
//
// ── IS IT REALLY THEM ───────────────────────────────────────────────────────
// Allow gives an app weeks of access, and a tablet or a computer can be left signed
// in. So a session begun with a PIN is asked for the PIN again. For one begun by email
// Houzs says only when the PERSON last signed in, on any device, so that has to be just
// now. A "view as" session changes nothing here at all.
// ----------------------------------------------------------------------------

import { Hono, type Context } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Env, Variables } from '../env';
import {
  LEVELS, allowSignIn, db, endConnection, freshen, isManager, levelOf, linkHouzs, logEvent, openSignIn, readConnections, readPeople, readPerson, readSettings,
  saveSettings, setLevel, switchTools, unlinkHouzs, vouch,
} from '../lib/ai-connector';
import { OTHER_TITLES } from '../lib/ai-run';
import { AREAS, type Line } from '../lib/ai/kit';
import { TOOLS } from '../lib/ai-tools';
import { bearerOf, callerOf, type HouzsCaller } from '../lib/houzs-identity';
import { backToApp } from './mcp';

type App = { Bindings: Env; Variables: Variables };
type Ctx = Context<App>;

export const aiConnector = new Hono<App>();

type Gate = { ok: true; caller: HouzsCaller; sb: SupabaseClient; name: string } | { ok: false; res: Response };

async function member(c: Ctx): Promise<Gate> {
  const r = await callerOf(c);
  if (!r.ok) return { ok: false, res: c.json({ error: 'unauthenticated', reason: r.reason }, r.status) };
  return { ok: true, caller: r.caller, sb: db(c.env), name: r.caller.name || 'Staff' };
}
/** The person's own session: not a Super Admin's "view as", nor one opened for a single purpose. */
const isOwn = (caller: HouzsCaller): boolean => caller.session?.viewedAs === false && [null, 'pos'].includes(caller.session.origin);
async function own(c: Ctx): Promise<Gate> {
  const g = await member(c);
  if (!g.ok || isOwn(g.caller)) return g;
  return { ok: false, res: c.json({ error: 'forbidden', reason: 'Sign in as yourself first. This cannot be done while viewing as someone else.' }, 403) };
}
async function manager(c: Ctx): Promise<Gate> {
  const g = await own(c);
  return g.ok && !isManager(g.caller) ? { ok: false, res: c.json({ error: 'forbidden', reason: 'Only the Owner and Super Admin can change this.' }, 403) } : g;
}
const json = (c: Ctx): Promise<unknown> => c.req.json().catch(() => undefined);
const bad = (c: Ctx, reason: string) => c.json({ error: 'validation_failed', reason }, 400);
const gone = (c: Ctx, reason: string) => c.json({ error: 'not_found', reason }, 404);

/* ── one person ───────────────────────────────────────────────────────────── */

/** Every POS screen that shows the link asks this, so it is also what keeps an allowed person's
 *  permissions up to date for their app (`vouch`), and gives their app its session in Houzs
 *  when it has none (`linkHouzs`). */
aiConnector.get('/me', async (c) => {
  const g = await member(c);
  if (!g.ok) return g.res;
  const [settings, person, apps] = await Promise.all([readSettings(g.sb), readPerson(g.sb, g.caller.userId), readConnections(g.sb, g.caller.userId)]);
  const level = levelOf(settings, person?.level ?? null, g.caller);
  // Also for someone now off: what was written down about them before must not outlive it.
  if (level !== 'off' || person?.caller) await vouch(g.sb, g.caller);
  if (level !== 'off' && apps.length && !person?.houzsKey && isOwn(g.caller)) await linkHouzs(c.env, g.sb, g.caller.userId, bearerOf(c.req)!);
  return c.json({ name: g.name, manager: isManager(g.caller), level, paused: settings.paused, address: `${new URL(c.req.url).origin}/mcp`, apps });
});

/** Their own app, or anyone's for a manager. */
aiConnector.post('/apps/:id{[0-9a-f-]{36}}/disconnect', async (c) => {
  const g = await own(c);
  if (!g.ok) return g.res;
  const ended = await endConnection(g.sb, c.req.param('id'), g.name, isManager(g.caller) ? undefined : g.caller.userId);
  if (!ended) return gone(c, 'This app is no longer connected.');
  await logEvent(g.sb, ended, 'disconnect', `by ${g.name}`);
  if (!(await readConnections(g.sb, ended.userId)).length) await unlinkHouzs(c.env, g.sb, ended.userId);
  return c.json({ ok: true });
});

/* ── "Allow?" ─────────────────────────────────────────────────────────────── */

const EXPIRED = 'This request has ended, or was answered already. Start again from the app.';
/** Time to come back from the sign-in screen and press Allow, and little more. */
const RECENT = 5 * 60_000;

/** What the person has to do before Allow counts: enter their PIN, sign in again, or nothing. */
const proofNeeded = (caller: HouzsCaller): 'pin' | 'signIn' | null => {
  if (caller.session?.origin === 'pos') return 'pin';
  const at = caller.session?.emailSignInAt;
  return at != null && Math.abs(Date.now() - at) < RECENT ? null : 'signIn';
};

/** Null when Houzs says the PIN is this person's, else why not, in words. Houzs counts the wrong ones. */
async function pinRefused(c: Ctx, pin: string): Promise<string | null> {
  const res = await fetch(`${c.env.HOUZS_API_ROOT.replace(/\/+$/, '')}/pos/verify-pin`, {
    method: 'POST', headers: { authorization: `Bearer ${bearerOf(c.req) ?? ''}`, 'content-type': 'application/json', 'X-Company-Id': c.env.HOUZS_COMPANY_ID },
    body: JSON.stringify({ pin }),
  }).catch(() => null);
  if (res?.status === 429) return 'Too many wrong PINs. Please wait a while and try again.';
  if (!res?.ok) return 'Your PIN could not be checked. Please try again.';
  const { valid } = (await res.json().catch(() => ({}))) as { valid?: boolean };
  return valid === true ? null : 'That is not your PIN.';
}

aiConnector.get('/consent', async (c) => {
  const g = await own(c);
  if (!g.ok) return g.res;
  const [ask, settings, person] = await Promise.all([openSignIn(c.env, c.req.query('request') ?? ''), readSettings(g.sb), readPerson(g.sb, g.caller.userId)]);
  if (!ask) return gone(c, EXPIRED);
  return c.json({
    name: g.name, app: ask.app, returnsTo: new URL(ask.redirectUri).hostname, level: levelOf(settings, person?.level ?? null, g.caller),
    paused: settings.paused, proof: proofNeeded(g.caller),
  });
});

aiConnector.post('/consent', async (c) => {
  const g = await own(c);
  if (!g.ok) return g.res;
  const body = z.object({ request: z.string().max(8000), allow: z.boolean(), pin: z.string().max(12).optional() }).safeParse(await json(c));
  if (!body.success) return bad(c, 'Choose Allow or Do not allow.');
  const { request, allow, pin } = body.data;
  const ask = await openSignIn(c.env, request);
  if (!ask) return gone(c, EXPIRED);
  const back = (answer: Record<string, string>) => c.json({ redirect: backToApp(ask.redirectUri, ask.state, new URL(c.req.url).origin, answer) });
  if (!allow) return back({ error: 'access_denied', error_description: 'The person did not allow it.' });

  const [settings, person] = await Promise.all([readSettings(g.sb), readPerson(g.sb, g.caller.userId)]);
  if (levelOf(settings, person?.level ?? null, g.caller) === 'off') {
    return c.json({ error: 'forbidden', reason: 'Your account is not allowed to use the AI Connector yet. Please ask the Owner or a Super Admin.' }, 403);
  }
  const proof = proofNeeded(g.caller);
  if (proof === 'signIn') return c.json({ error: 'sign_in_again', reason: 'Please sign in again first, so we know it is you.' }, 403);
  const refused = proof === 'pin' ? await pinRefused(c, pin ?? '') : null;
  if (refused) return c.json({ error: 'wrong_pin', reason: refused }, 403);
  // Were their last session over without anyone having noticed, this app would end with the ones before it.
  const now = person && await freshen(c.env, g.sb, { ...person, vouchedAt: null });
  // Before the code exists: it belongs to a person on record.
  await vouch(g.sb, g.caller);
  const code = await allowSignIn(g.sb, request, ask, g.caller.userId);
  if (code && !now?.houzsKey) await linkHouzs(c.env, g.sb, g.caller.userId, bearerOf(c.req)!);
  return code ? back({ code }) : gone(c, EXPIRED);
});

/* ── tools ────────────────────────────────────────────────────────────────── */

aiConnector.get('/tools', async (c) => {
  const g = await member(c);
  if (!g.ok) return g.res;
  const { toolsOff } = await readSettings(g.sb);
  return c.json({
    tools: [...TOOLS].sort((x, y) => AREAS.indexOf(x.area) - AREAS.indexOf(y.area))
      .map((t) => ({ name: t.name, title: t.title, area: t.area, kind: t.kind, removes: t.removes === true, about: t.about, who: t.who, on: !toolsOff.includes(t.name), yours: t.may(g.caller) })),
  });
});

aiConnector.put('/tools/:name{[a-z_]{1,40}}', async (c) => {
  const g = await manager(c);
  if (!g.ok) return g.res;
  const body = z.object({ on: z.boolean() }).safeParse(await json(c));
  const name = c.req.param('name');
  if (!body.success || !TOOLS.some((t) => t.name === name)) return bad(c, 'There is no tool by that name.');
  await switchTools(g.sb, [name], body.data.on, g.name);
  return c.json({ ok: true });
});

/** A whole part of the POS at once: all of its tools, or only the ones that change things. */
aiConnector.put('/tools', async (c) => {
  const g = await manager(c);
  if (!g.ok) return g.res;
  const body = z.object({ area: z.enum(AREAS), kind: z.enum(['read', 'change']).optional(), on: z.boolean() }).safeParse(await json(c));
  if (!body.success) return bad(c, 'There is no part by that name.');
  const { area, kind, on } = body.data;
  await switchTools(g.sb, TOOLS.filter((t) => t.area === area && (!kind || t.kind === kind)).map((t) => t.name), on, g.name);
  return c.json({ ok: true });
});

/* ── who is allowed ───────────────────────────────────────────────────────── */

aiConnector.get('/people', async (c) => {
  const g = await manager(c);
  if (!g.ok) return g.res;
  const [settings, people, apps] = await Promise.all([readSettings(g.sb), readPeople(g.sb), readConnections(g.sb)]);
  return c.json({
    paused: settings.paused, defaultLevel: settings.defaultLevel, updatedAt: settings.updatedAt, updatedByName: settings.updatedByName, apps,
    people: people.map(({ userId, name, title, level, setByName, setAt, vouchedAt, caller }) => ({ userId, name, title, level, setByName, setAt, vouchedAt, manager: !!caller && isManager(caller) })),
  });
});

const level = z.enum(LEVELS);

aiConnector.put('/people/:userId{[0-9]{1,9}}', async (c) => {
  const g = await manager(c);
  if (!g.ok) return g.res;
  const body = z.object({ name: z.string().trim().min(1).max(200), level: level.nullable() }).safeParse(await json(c));
  if (!body.success) return bad(c, 'Choose Default, Off, Read only or Can change.');
  const userId = Number(c.req.param('userId'));
  await setLevel(g.sb, userId, body.data.name, body.data.level, g.name);
  if (body.data.level === 'off') await unlinkHouzs(c.env, g.sb, userId);
  return c.json({ ok: true });
});

aiConnector.put('/settings', async (c) => {
  const g = await manager(c);
  if (!g.ok) return g.res;
  const body = z.object({ paused: z.boolean().optional(), defaultLevel: level.optional() }).safeParse(await json(c));
  if (!body.success || (body.data.paused === undefined && body.data.defaultLevel === undefined)) return bad(c, 'There is nothing to save.');
  const { paused, defaultLevel } = body.data;
  await saveSettings(g.sb, { ...(paused === undefined ? {} : { paused }), ...(defaultLevel === undefined ? {} : { default_level: defaultLevel }) }, g.name);
  return c.json({ ok: true });
});

/* ── activity ─────────────────────────────────────────────────────────────── */

const PAGE = 50;

aiConnector.get('/activity', async (c) => {
  const g = await member(c);
  if (!g.ok) return g.res;
  const q = z.object({ before: z.string().datetime({ offset: true }).optional(), who: z.coerce.number().int().optional(), show: z.enum(['changes', 'refused']).optional() })
    .safeParse(c.req.query());
  if (!q.success) return bad(c, 'This part of the list could not be read.');
  const { before, who, show } = q.data;
  let list = g.sb.from('ai_connector_calls')
    .select('id, at, user_id, user_name, app, tool, kind, what, status, note, expires_at, first:change->args').order('at', { ascending: false }).limit(PAGE + 1);
  const only = isManager(g.caller) ? who : g.caller.userId;
  if (only !== undefined) list = list.eq('user_id', only);
  if (before) list = list.lt('at', before);
  if (show === 'changes') list = list.eq('kind', 'change');
  if (show === 'refused') list = list.in('status', ['refused', 'failed']);
  const { data, error } = await list;
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
  const now = Date.now();
  return c.json({
    more: rows.length > PAGE,
    calls: rows.slice(0, PAGE).map((r) => ({
      id: String(r.id), at: String(r.at), userId: Number(r.user_id), name: String(r.user_name), app: String(r.app), tool: String(r.tool), kind: r.kind,
      title: TOOLS.find((t) => t.name === r.tool)?.title ?? OTHER_TITLES[String(r.tool)] ?? String(r.tool),
      what: String(r.what), note: r.note ?? null,
      /** It got as far as saying what would change: /activity/:id/lines has that, before and after. */
      planned: r.first != null,
      // Nobody comes back to mark these two, so their age says it.
      status: r.status === 'waiting' && Date.parse(String(r.expires_at)) < now ? 'unanswered'
        : r.status === 'running' && Date.parse(String(r.at)) < now - 20 * 60_000 ? 'unfinished' : r.status,
    })),
  });
});

/** One change, every word of it: this is where someone reads what they are asked to agree to. */
aiConnector.get('/activity/:id{[0-9a-f-]{36}}/lines', async (c) => {
  const g = await member(c);
  if (!g.ok) return g.res;
  const q = g.sb.from('ai_connector_calls').select('id, lines:change->lines').eq('id', c.req.param('id'));
  const { data, error } = await (isManager(g.caller) ? q : q.eq('user_id', g.caller.userId)).maybeSingle();
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  if (!data) return gone(c, 'This is no longer on the list.');
  return c.json({ lines: ((data as unknown as { lines: Line[] | null }).lines ?? []).map((l) => ({ what: l.what, from: l.from, to: l.to })) });
});
