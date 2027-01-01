import type { MiddlewareHandler } from 'hono';
import type { Env, Variables } from '../env';
import { addressPattern, errorType, recordError } from '../lib/error-counts';

/**
 * Count every 5xx answer, whether a handler threw (app.onError) or returned it itself.
 * /health/db is left out: its 503 is the hub's own probe, which the hub already alarms on.
 */
export const countServerErrors: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  await next();
  if (c.res.status < 500 || c.req.path === '/health/db') return;
  const work = recordError(c.env?.SO_ITEM_PHOTOS, {
    source: 'api',
    path: addressPattern(c.req.path),
    name: errorType(c.error?.name),
    version: '',
    status: String(c.res.status),
  });
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work; // no execution context outside a Worker
  }
};
