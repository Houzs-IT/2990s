// The product list, kept from Houzs so the AI Connector can find a product by its
// name (0237, owner 2026-12-25). Houzs holds the real one and an AI app brings no
// Houzs session, so the list is read with the session of whoever opens a POS screen
// that asks for the product stories: every sales person, all day.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../env';

const EVERY_MS = 30 * 60_000;
let tried = 0;

/** Read the list again, after the reply has gone, at most once in thirty minutes. */
export function refreshDirectory(
  c: { env: Env; executionCtx: { waitUntil: (p: Promise<unknown>) => void } }, sb: SupabaseClient, bearer: string | null,
): void {
  const now = Date.now();
  if (!bearer || now - tried < EVERY_MS) return;
  tried = now;
  const work = readDirectory(c.env, sb, bearer, now).catch((e: unknown) => {
    tried = now - EVERY_MS + 60_000; // try again in a minute
    console.warn('[product-directory] not refreshed:', e instanceof Error ? e.message : String(e));
  });
  try { c.executionCtx.waitUntil(work); } catch { /* outside a Worker there is nothing to keep alive */ }
}

export async function readDirectory(env: Env, sb: SupabaseClient, bearer: string, now: number): Promise<void> {
  const last = await sb.from('product_directory').select('read_at').order('read_at', { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw new Error(last.error.message);
  const at = (last.data as { read_at?: string } | null)?.read_at;
  if (at && now - Date.parse(at) < EVERY_MS) return;
  const ask = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${env.HOUZS_API_ROOT.replace(/\/+$/, '')}${path}`, { headers: { Authorization: `Bearer ${bearer}`, 'X-Company-Id': env.HOUZS_COMPANY_ID } });
    if (!res.ok) throw new Error(`Houzs answered ${res.status}`);
    return (await res.json()) as T;
  };
  // Houzs does not refuse someone who is not at 2990's: it answers for their own company.
  const { activeCompanyId } = await ask<{ activeCompanyId?: number | null }>('/companies');
  if (String(activeCompanyId) !== env.HOUZS_COMPANY_ID) throw new Error("this person is not at 2990's");
  const [{ models }, { products }] = await Promise.all([
    ask<{ models?: Array<Record<string, unknown>> }>('/scm/product-models'),
    // What the Catalog lists: a code is on it once someone has switched its product on in Modular.
    ask<{ products?: Array<{ model_id?: unknown }> }>('/scm/pos-pools/mfg-catalog?slim=1'),
  ]);
  const shelf = new Set((products ?? []).map((p) => String(p.model_id)));
  const read_at = new Date(now).toISOString();
  const rows = (models ?? []).filter((m) => m.id && m.name).map((m) => ({
    model_id: String(m.id), code: String(m.model_code ?? ''), name: String(m.name),
    category: String(m.category ?? ''), active: m.active !== false, on_pos: shelf.has(String(m.id)), read_at,
  }));
  // An empty answer is a fault at the other end, never "2990's sells nothing".
  if (!rows.some((r) => r.on_pos)) throw new Error('Houzs sent no products');
  const { error } = await sb.from('product_directory').upsert(rows, { onConflict: 'model_id' });
  if (error) throw new Error(error.message);
}
