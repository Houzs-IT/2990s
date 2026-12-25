// 2990's own routes, as the person who connected the app: the same handlers the POS's
// screens call, with the same checks (see ./kit.ts).

import { Hono } from 'hono';
import type { Env, Variables } from '../../env';
import { campaignPromos } from '../../routes/campaign-promos';
import { commission } from '../../routes/commission';
import { marketing } from '../../routes/marketing';
import { productStories } from '../../routes/product-stories';
import { actingFor, type HouzsCaller } from '../houzs-identity';
import { Refusal, type Call, type SentFile } from './kit';

const inside = new Hono<{ Bindings: Env; Variables: Variables }>()
  .route('/marketing', marketing).route('/product-stories', productStories)
  .route('/commission', commission).route('/campaign-promos', campaignPromos);

async function ask(env: Env, caller: HouzsCaller, { method, path, body, headers }: Omit<Call, 'method'> & { method: string }): Promise<Response> {
  const plain = !(body instanceof Uint8Array);
  const res = await inside.fetch(actingFor(new Request(`https://inside${path}`, {
    method,
    // campaign-promos knows its callers by their Origin, and by nothing else.
    headers: { origin: env.ALLOWED_ORIGINS.split(',')[0]!.trim(), ...(plain ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(body === undefined ? {} : { body: plain ? JSON.stringify(body) : body as Uint8Array<ArrayBuffer> }),
  }), caller), env);
  if (res.ok) return res;
  const out = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
  const why = out.reason ?? out.error ?? `It could not be done (${res.status}).`;
  // A 5xx is not a no: a save may have gone through and only its answer been lost.
  if (res.status >= 500) throw new Error(why);
  throw new Refusal(why, out.error, out);
}

/** Do one thing through the route a screen uses, as this person. */
export const act = async <T>(env: Env, caller: HouzsCaller, call: Omit<Call, 'method'> & { method: string }): Promise<T> =>
  (await ask(env, caller, call)).json().catch(() => ({})) as Promise<T>;

export async function ownPicture(env: Env, caller: HouzsCaller, path: string): Promise<SentFile> {
  const res = await ask(env, caller, { method: 'GET', path });
  return { name: path.split('/').at(-1) ?? 'photo', type: res.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg', data: new Uint8Array(await res.arrayBuffer()) };
}
