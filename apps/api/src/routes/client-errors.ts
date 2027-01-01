/**
 * POST /client-errors — a screen that failed in the POS or the office app.
 *
 * ORIGIN-GATED, NOT AUTHENTICATED: the POS holds a Houzs session that this API cannot
 * check. `Origin` can be forged outside a browser, so all this can ever do is add to a
 * counter (lib/error-counts.ts), at most MAX_A_MINUTE times a minute per Worker.
 */
import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { addressPattern, errorType, recordError } from '../lib/error-counts';

export const clientErrors = new Hono<{ Bindings: Env; Variables: Variables }>();

const MAX_BYTES = 1024;
export const MAX_A_MINUTE = 30;
let minute = 0;
let taken = 0;

clientErrors.post('/', async (c) => {
  const origin = c.req.header('origin');
  if (!origin || !c.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).includes(origin)) {
    return c.json({ error: 'forbidden' }, 403);
  }
  const text = await c.req.text();
  let body: { app?: unknown; path?: unknown; name?: unknown; version?: unknown } | null = null;
  if (text.length <= MAX_BYTES) {
    try {
      body = JSON.parse(text);
    } catch {
      // refused below
    }
  }
  if (!body || (body.app !== 'pos' && body.app !== 'office') || typeof body.path !== 'string') {
    return c.json({ error: 'bad_request' }, 400);
  }
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) [minute, taken] = [now, 0];
  if (++taken <= MAX_A_MINUTE) {
    await recordError(c.env.SO_ITEM_PHOTOS, {
      source: body.app,
      path: addressPattern(body.path),
      name: errorType(body.name),
      version: typeof body.version === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(body.version) ? body.version : '',
      status: '',
    });
  }
  return c.body(null, 204);
});
