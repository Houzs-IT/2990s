import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { memoryDb } from '../../test/memory-db';
import type { Env } from '../env';
import { readDirectory } from './product-directory';

const env = { HOUZS_API_ROOT: 'https://h.test/api', HOUZS_COMPANY_ID: '2' } as unknown as Env;
const db = memoryDb();
const NOW = Date.parse('2026-12-25T10:00:00Z');
const names = () => db.tables.product_directory!.map((r) => `${String(r.name)} ${String(r.read_at).slice(11, 16)}${r.on_pos ? '' : ', not on the POS'}`);
/** What Houzs answers someone, by the company it takes them to be in. `shelf`: the products the Catalog lists. */
const houzs = (company: number, models: object[], shelf: string[]) => vi.stubGlobal('fetch', vi.fn(async (url: string) =>
  Response.json(url.endsWith('/companies') ? { activeCompanyId: company } : url.endsWith('/scm/pos-pools/mfg-catalog?slim=1') ? { products: [{ model_id: null }, ...shelf.map((model_id) => ({ model_id }))] } : { models })));
const read = (now = NOW) => readDirectory(env, db.client() as never, 'token', now);

beforeEach(() => { db.tables = { product_directory: [{ model_id: 'm1', code: 'ELKE', name: 'ELKE', category: 'SOFA', active: true, on_pos: true, read_at: '2026-12-25T09:00:00Z' }] }; });
afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the list as Houzs has it for 2990’s, and what has gone by its older time', async () => {
  houzs(2, [{ id: 'm2', model_code: 'HOOLU', name: 'HOOLU', category: 'SOFA', active: true }, { id: 'm3', name: '' }, { id: 'm4', name: 'UPCOMING', category: 'SOFA' }], ['m2', 'm2']);
  await read();
  expect(names()).toEqual(['ELKE 09:00', 'HOOLU 10:00', 'UPCOMING 10:00, not on the POS']);
});
it('takes nothing from someone of another company: Houzs answers them with its own products', async () => {
  houzs(1, [{ id: 'h1', model_code: 'AKEMI', name: 'AKEMI', category: 'SOFA', active: true }], ['h1']);
  await expect(read()).rejects.toThrow("not at 2990's");
  expect(names()).toEqual(['ELKE 09:00']);
});
it('does not take an empty answer, or ask again within thirty minutes', async () => {
  houzs(2, [], ['m2']);
  await expect(read()).rejects.toThrow('no products');
  // Nor one that says nothing is on the POS.
  houzs(2, [{ id: 'm2', name: 'HOOLU', category: 'SOFA' }], []);
  await expect(read()).rejects.toThrow('no products');
  expect(fetch).toHaveBeenCalledTimes(3);
  await read(Date.parse('2026-12-25T09:20:00Z'));
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(names()).toEqual(['ELKE 09:00']);
});
