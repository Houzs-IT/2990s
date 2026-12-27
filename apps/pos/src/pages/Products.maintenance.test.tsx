// The tablet's Maintenance: a change made today is still there on the day a version starts that
// was already waiting (owner 2026-12-27). Works on the practice server, which keeps the lists by
// Houzs's rules.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { todayMY } from '@2990s/shared';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/apiClient', async (original) => {
  const { handleSimulationRequest } = await import('../simulation/api');
  const authedFetchRaw = (path: string, init?: RequestInit) => handleSimulationRequest(`http://localhost/api/scm${path}`, init);
  return {
    ...(await original<object>()), authedFetchRaw,
    authedFetch: async (path: string, init?: RequestInit) => {
      const r = await authedFetchRaw(path, init);
      if (!r.ok) throw new Error(await r.text());
      return r.status === 204 ? undefined : r.json();
    },
  };
});

import { authedFetch } from '../lib/apiClient';
import type { MaintenanceConfig, MaintenanceHistoryRow } from '../lib/products/mfg-products-queries';
import { MaintenanceTab } from './Products';

const LATER = '2099-01-01';
const versions = async () => (await authedFetch<{ history: MaintenanceHistoryRow[] }>('/maintenance-config/history?scope=master')).history;
const on = async (day: string) => (await versions()).find((v) => v.effectiveFrom <= day)!.config;
const price = (config: MaintenanceConfig, name: string) => config.divanHeights.find((o) => o.value === name)?.sellingPriceSen;
const save = (config: MaintenanceConfig, effectiveFrom: string) => authedFetch('/maintenance-config/changes', { method: 'POST', body: JSON.stringify({ scope: 'master', config, effectiveFrom }) });

const alerts = vi.fn();
let day = '';
beforeEach(async () => {
  await authedFetch('/simulation/reset', { method: 'POST' });
  day = todayMY();
  vi.stubGlobal('prompt', () => day);
  vi.stubGlobal('alert', alerts);
  const now = await on(todayMY());
  // On that day the 10 goes to RM 555.
  await save({ ...now, divanHeights: now.divanHeights.map((o) => (o.value === '10' ? { ...o, sellingPriceSen: 55500 } : o)) }, LATER);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MaintenanceTab mode="full" sectionFilter={['Bedframe']} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); alerts.mockClear(); });

const add = (name: string, rm: string) => {
  fireEvent.change(screen.getByPlaceholderText('New value'), { target: { value: name } });
  fireEvent.change(screen.getByPlaceholderText('Selling price'), { target: { value: rm } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
};
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const saved = () => waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument());

it('puts a change of today into the version that waits as well', async () => {
  add('18', '490');
  press();
  await saved();
  expect([price(await on(todayMY()), '18'), price(await on(LATER), '18')]).toEqual([49000, 49000]);
  expect(price(await on(LATER), '10')).toBe(55500);
  expect((await versions()).filter((v) => v.effectiveFrom === LATER)).toHaveLength(2);
});

it('saves nothing for a day that is not written as one, and counts a past day from today', async () => {
  const before = (await versions()).length;
  add('18', '490');
  day = '1/1/2027';
  press();
  expect(alerts).toHaveBeenCalledWith(`Write the day as YYYY-MM-DD, for example ${todayMY()}.`);
  expect(await versions()).toHaveLength(before);
  day = '2020-01-01';
  press();
  await saved();
  expect(price(await on(todayMY()), '18')).toBe(49000);
  expect(await versions()).toHaveLength(before + 2);
});

it('saves nothing when nothing was changed', async () => {
  const before = (await versions()).length;
  press();
  await saved();
  expect(await versions()).toHaveLength(before);
});
