// What a newer version may not cost on the Model page: the option chips are buttons held in
// memory until "Save changes", and its supplier window is a file of its own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NewVersionBanner, type PageChanges } from '../components/NewVersionBanner';
import { ProductModelDetail } from './ProductModelDetail';

const { idle } = vi.hoisted(() => ({ idle: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, isError: false }) }));
const { model, nothing } = vi.hoisted(() => ({ nothing: { data: undefined }, model: {
  model: {
    id: 'm1', model_code: 'DEMO', name: 'Demo frame', category: 'BEDFRAME', active: true,
    branding: null, description: null, photo_url: null, allowed_options: {}, updated_at: '1',
  },
  skus: [],
} }));
vi.mock('../lib/product-models-queries', () => ({
  useProductModel: () => ({ data: model, isLoading: false, error: null }),
  useUpdateProductModel: idle, useDeleteProductModel: idle, useGenerateModelSkus: idle,
  useActivateOneShot: idle, useBrandingPool: () => ({ pool: [] }),
}));
vi.mock('../lib/mfg-products-queries', () => ({
  useMaintenanceConfig: () => nothing, useUpdateMfgProductStatus: idle, useSpecialAddons: () => nothing,
}));
vi.mock('../lib/queries', () => ({ useFabricLibrary: () => nothing }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../components/ConfirmDialog', () => ({ useConfirm: () => vi.fn() }));
vi.mock('../components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));
/* The window's file, gone since the last deploy. */
vi.mock('./ProductModels', () => ({
  ModularAssignSupplierDialog: () => { throw new TypeError('Failed to fetch dynamically imported module'); },
}));

let reload: ReturnType<typeof vi.fn>;
let live: string;
const router: PageChanges = {
  state: { location: { pathname: '/product-models/m1', search: '' } },
  subscribe: () => () => {},
};
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function open() {
  render(
    <MemoryRouter>
      <NewVersionBanner router={router} />
      <ErrorBoundary><ProductModelDetail modelId="m1" onClose={() => {}} /></ErrorBoundary>
    </MemoryRouter>,
  );
  await pass(10);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  sessionStorage.clear();
  live = 'old';
  document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>';
  reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(`<script type="module" crossorigin src="/assets/index-${live}.js"></script>`)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the Model page and a newer version', () => {
  it('Refresh now asks first once an option chip was switched', async () => {
    await open();
    live = 'new';
    await pass(2 * 60_000);
    fireEvent.click(screen.getByRole('button', { name: 'SK' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Leave without saving?');
  });

  it('does not ask when nothing was changed', async () => {
    await open();
    live = 'new';
    await pass(2 * 60_000);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a missing supplier window closes only the window and keeps what was typed', async () => {
    await open();
    const name = screen.getByDisplayValue('Demo frame');
    fireEvent.input(name, { target: { value: 'Demo frame two' } });
    fireEvent.click(screen.getByRole('button', { name: /Assign supplier/ }));
    await pass(100);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Demo frame two')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('A newer version is ready.');
  });
});
